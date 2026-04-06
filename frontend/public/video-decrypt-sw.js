/**
 * Video decryption service worker.
 *
 * THREE-PART SYNC (Prefetcher ↔ Decrypter ↔ Viewer)
 * --------------------------------------------------
 * 1. PREFETCHER: Reads from API via sourceReader, assembles FULL encrypted chunks
 *    (encryptedChunkSize = chunkSize+16; backend encrypts per full chunk). Calls
 *    queueDecrypt(block, idx) so each block is exactly one AES-GCM cipher chunk.
 *
 * 2. DECRYPTER: Workers or in-SW decrypt one chunk at a time; onChunkDecrypted →
 *    decryptedByIndex.set(idx) → flushDecryptedInOrder() pushes to decryptedChunks
 *    IN ORDER (nextChunkIndexToPush) so the viewer never sees out-of-order bytes.
 *
 * 3. VIEWER: ReadableStream pull() reads from decryptedChunks, enqueues to <video>.
 *    If buffer empty, waits on waitForDataResolve until pushDecrypted() resolves it.
 *    If buffer < minBufferAfterGive, waits on bufferRefillResolve before giving more.
 *
 * Sync: We only return the response after decryptedTotalBytes >= MIN_DECRYPTED_BEFORE_READY
 * (256 KB) so the video gets a stream that already has data. Full encrypted chunks only.
 */

const DECRYPT_PATH = '/decrypt-video-stream/';
const CONTEXT_TTL_MS = 5 * 60 * 1000;
/** Give the video 4MB per pull when not using ramp (kept for reference; ramp overrides) */
const ENQUEUE_CHUNK_SIZE = 4 * 1024 * 1024; // 4MB
/** Repeat 750 KB and 500 KB only — first chunk 750 KB, then 500 → 750 → 500 → 750 … till end */
const ENQUEUE_RAMP_AFTER_FIRST = [512 * 1024, 768 * 1024]; // 500 KB, 750 KB — cycle these after first
/** First enqueue: 750 KB for instant first frame, then 500/750 repeat */
const FIRST_ENQUEUE_BYTES = 768 * 1024;    // 750 KB
/** Backend encrypts in full chunks (chunkSize plaintext + 16 GCM tag). SW must use full encryptedChunkSize per block or AES-GCM decrypt fails. */
const LOG_INTERVAL_BYTES = 2 * 1024 * 1024;
/** How many chunks ahead of the video the Prefetcher must stay (Chunk N+1, N+2) */
const PREFETCH_CHUNKS_AHEAD = 2;
/** Min decrypted bytes before returning stream to video (ensures ftyp/moov available so video can display) */
const MIN_DECRYPTED_BEFORE_READY = 256 * 1024; // 256 KB
/** Start playback once we have at least MIN_DECRYPTED_BEFORE_READY (was 0 – caused "decrypted 0.00 MB" and video not displaying) */
const PRE_BUFFER_TARGET = MIN_DECRYPTED_BEFORE_READY;
/** For seek/resume: wait for this much decrypted before returning seek response so we have cushion (avoids instant underrun) */
const SEEK_PRE_BUFFER_BYTES = 6 * 1024 * 1024; // 6MB – was 1MB, caused underrun in 10s/52s when backend slow
/** For SEEK streams only: lower min buffer so we refill faster and don't stall 20MB when pipeline is slow */
const SEEK_MIN_BUFFER_AFTER_GIVE_MB = 8;
/** Min buffer before giving more to view (~30s equivalent for typical bitrate; reduces stuck/resume during network dips) */
const MIN_BUFFER_AFTER_GIVE = 12 * 1024 * 1024; // 12MB – high initial buffer to prevent resume issues
/** For large files (>= LARGE_FILE_MB): use bigger buffers so we hold more data and avoid stalls (74MB, 100MB+ etc.) */
const LARGE_FILE_MB = 50;
/** For large files: also use smaller pre-buffer so first paint is fast (4MB = one 10MB chunk is enough) */
const LARGE_PRE_BUFFER_MB = 4;
const LARGE_MIN_BUFFER_AFTER_GIVE_MB = 20;
/** Max time to wait for buffer to refill; large files can wait longer */
const MAX_WAIT_FOR_BUFFER_MS = 3000;
const LARGE_MAX_WAIT_FOR_BUFFER_MS = 6000;
/** For seek: preload only 2 encrypted chunks so resume is instant */
const ENCRYPTED_SEEK_PRELOAD_CHUNKS = 2;
/** First N bytes of decrypted file (MOOV/header) cached for metadata injection on seek */
const MOOV_HEADER_SIZE = 256 * 1024; // 256KB
const MOOV_CACHE_NAME = 'video-moov-cache';
/** Max wait for first decrypted data before returning stream (avoids infinite hang) */
const READY_TIMEOUT_MS = 20000;

const decryptContexts = new Map();
/** streamId -> { fileId, abortController, workers[] } so multiple streams per file (e.g. initial + seek) don't overwrite */
const activeStreams = new Map();
/** Initial-load dedupe: fileId -> { promise, resolve, reject }. Second request for same file gets tee'd branch so video gets one stream. */
const initialStreamDedup = new Map();
/** Use 2 decrypt workers to offload CPU and keep UI smooth (crypto.subtle in parallel) */
const DECRYPT_WORKER_COUNT = 2;

function cleanupStreamForStreamId(streamId) {
  const a = activeStreams.get(streamId);
  if (!a) return;
  try { a.abortController.abort(); } catch (_) {}
  if (a.workers) a.workers.forEach((w) => { try { w.terminate(); } catch (_) {} });
  activeStreams.delete(streamId);
  console.log('[SW] Pipeline cleared for stream', streamId);
}

/** Abort all streams for a file so a new request gets a clean pipeline; call on close or before new video */
function cleanupStreamsForFile(fileId) {
  let n = 0;
  for (const [streamId, a] of activeStreams.entries()) {
    if (a.fileId === fileId) {
      try { a.abortController.abort(); } catch (_) {}
      if (a.workers) a.workers.forEach((w) => { try { w.terminate(); } catch (_) {} });
      activeStreams.delete(streamId);
      n++;
    }
  }
  if (n) console.log('[SW] Pipeline cleared for', fileId, '(', n, 'stream(s))');
}

function getChunkSizeForFileSize(fileSize) {
  const MB = 1024 * 1024;
  if (fileSize >= 600 * MB) return 20 * MB;
  if (fileSize > 100 * MB) return 10 * MB;
  return 5 * MB;
}

/** For large files (>= LARGE_FILE_MB) return bigger buffers; for SEEK use lower minBufferAfterGive so refill is faster and we don't stall 20MB */
function getBufferConfigForFileSize(fileSize, isSeek = false) {
  const MB = 1024 * 1024;
  const isLarge = fileSize >= LARGE_FILE_MB * MB;
  const minBufferAfterGive = isSeek
    ? SEEK_MIN_BUFFER_AFTER_GIVE_MB * MB
    : (isLarge ? LARGE_MIN_BUFFER_AFTER_GIVE_MB * MB : MIN_BUFFER_AFTER_GIVE);
  return {
    preBufferTarget: isLarge ? LARGE_PRE_BUFFER_MB * MB : PRE_BUFFER_TARGET,
    minBufferAfterGive,
    maxWaitForBufferMs: isLarge ? LARGE_MAX_WAIT_FOR_BUFFER_MS : MAX_WAIT_FOR_BUFFER_MS
  };
}

function getChunkIV(masterIV, chunkIndex) {
  const chunkIV = new Uint8Array(masterIV);
  const view = new DataView(chunkIV.buffer);
  const currentCounter = view.getUint32(8);
  view.setUint32(8, currentCounter + chunkIndex);
  return chunkIV;
}

function parseRange(rangeHeader, totalSize) {
  if (!rangeHeader || !totalSize) return null;
  const m = rangeHeader.match(/bytes=(\d*)-(\d*)/);
  if (!m) return null;
  const start = m[1] === '' ? 0 : Math.min(parseInt(m[1], 10), totalSize - 1);
  const end = m[2] === '' ? totalSize - 1 : Math.min(parseInt(m[2], 10), totalSize - 1);
  if (start > end) return null;
  return { start, end, length: end - start + 1 };
}

self.addEventListener('message', async (event) => {
  const { type, fileId, keyJwk, masterIV, size, accessToken, streamApiOrigin } = event.data || {};

  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (type === 'CLEAR_DECRYPT_CONTEXT' && fileId) {
    decryptContexts.delete(fileId);
    const entry = initialStreamDedup.get(fileId);
    if (entry) {
      try { entry.reject(new Error('Context cleared')); } catch (_) {}
      initialStreamDedup.delete(fileId);
    }
    cleanupStreamsForFile(fileId);  // abort in-flight fetch + terminate workers immediately
    if (event.source) event.source.postMessage({ type: 'CLEAR_DECRYPT_CONTEXT_DONE', fileId });
    return;
  }

  if (type !== 'SET_DECRYPT_CONTEXT' || !fileId || !keyJwk || !masterIV || !accessToken) return;

  // Free resources for any other file so this file gets a clean pipeline (instant second video)
  for (const [streamId, a] of activeStreams.entries()) {
    if (a.fileId !== fileId) {
      try { a.abortController.abort(); } catch (_) {}
      if (a.workers) a.workers.forEach((w) => { try { w.terminate(); } catch (_) {} });
      activeStreams.delete(streamId);
    }
  }
  decryptContexts.delete(fileId);
  try {
    const fileKey = await self.crypto.subtle.importKey(
      'jwk',
      keyJwk,
      { name: 'AES-GCM', length: 256 },
      true,
      ['decrypt']
    );
    const masterIVBytes = new Uint8Array(masterIV);
    decryptContexts.set(fileId, {
      fileKey,
      keyJwk,  // for multi-worker decrypt pool (workers need JWK to init)
      masterIV: masterIVBytes,
      size: Number(size) || 0,
      accessToken,
      streamApiOrigin: streamApiOrigin && String(streamApiOrigin).trim() ? String(streamApiOrigin).replace(/\/$/, '') : null,
      at: Date.now()
    });
    if (event.source) event.source.postMessage({ type: 'DECRYPT_CONTEXT_STORED', fileId });
  } catch (err) {
    if (event.source) event.source.postMessage({ type: 'DECRYPT_CONTEXT_ERROR', fileId, message: err?.message });
  }
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;
  if (!url.includes(DECRYPT_PATH)) return;
  event.respondWith(handleStream(event.request));
});

async function handleStream(request) {
  const url = new URL(request.url);
  const pathParts = url.pathname.split(DECRYPT_PATH);
  const fileId = pathParts[1]?.split('/')[0]?.trim();
  if (!fileId) return new Response('Missing file id', { status: 400 });

  const ctx = decryptContexts.get(fileId);
  if (!ctx) return new Response('Decryption context not ready. Reload and try again.', { status: 403 });
  if (Date.now() - ctx.at > CONTEXT_TTL_MS) {
    decryptContexts.delete(fileId);
    return new Response('Context expired', { status: 403 });
  }

  const totalSize = ctx.size;
  const rangeHeader = request.headers.get('Range');
  const range = parseRange(rangeHeader, totalSize);

  const chunkSize = getChunkSizeForFileSize(totalSize);
  const encryptedChunkSize = chunkSize + 16;
  const totalChunks = Math.ceil(totalSize / chunkSize);
  const totalEncryptedSize = totalSize + totalChunks * 16;

  // C. Force chunk-boundary fetching: round down requested start to chunk start (decrypted then encrypted)
  const isSeek = range && range.start > 0;
  const isInitial = !isSeek;

  let dedupeEntry = null;
  if (isInitial) {
    if (initialStreamDedup.has(fileId)) {
      const existing = initialStreamDedup.get(fileId);
      try {
        const { stream, headers } = await existing.promise;
        console.log('[SW Stream]', fileId, 'dedupe: reusing stream for duplicate request');
        return new Response(stream, { status: 206, statusText: 'Partial Content', headers });
      } catch (e) {
        initialStreamDedup.delete(fileId);
      }
    }
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    dedupeEntry = { promise, resolve, reject, at: Date.now() };
    initialStreamDedup.set(fileId, dedupeEntry);
  }

  let actualEncryptedStart = 0;
  let actualEncryptedEnd = totalEncryptedSize - 1;
  let chunkIndexStart = 0;
  let actualStartDecrypted = 0;

  if (range) {
    // actualStartByte (decrypted) = start of chunk containing range.start
    actualStartDecrypted = Math.floor(range.start / chunkSize) * chunkSize;
    chunkIndexStart = Math.floor(range.start / chunkSize);
    actualEncryptedStart = chunkIndexStart * encryptedChunkSize;
    const chunkIndexEnd = Math.floor(range.end / chunkSize);
    actualEncryptedEnd = Math.min(totalEncryptedSize - 1, (chunkIndexEnd + 1) * encryptedChunkSize - 1);
  }

  const requestRange = `bytes=${actualEncryptedStart}-${actualEncryptedEnd}`;

  // Use streamApiOrigin when set (e.g. dev backend URL) to bypass Vite proxy and avoid "Data after Connection: close" on streaming
  const base = ctx.streamApiOrigin || url.origin;
  const apiUrl = `${base}/api/files/stream-encrypted-range/${fileId}`;

  const streamId = fileId + ':' + Date.now() + ':' + Math.random();
  const abortController = new AbortController();
  activeStreams.set(streamId, { fileId, abortController, workers: [] });

  console.log('[SW Stream]', fileId, isSeek ? 'SEEK' : 'START', apiUrl, requestRange);
  let response;
  try {
    response = await fetch(apiUrl, {
      method: 'GET',
      credentials: 'include',
      signal: abortController.signal,
      headers: {
        Authorization: `Bearer ${ctx.accessToken}`,
        Range: requestRange
      }
    });
  } catch (err) {
    activeStreams.delete(streamId);
    if (dedupeEntry) {
      dedupeEntry.reject(err);
      initialStreamDedup.delete(fileId);
    }
    if (err.name === 'AbortError') return new Response(null, { status: 499 });
    console.log('[SW Stream]', fileId, 'fetch FAIL', err?.message);
    return new Response('Stream fetch failed', { status: 502 });
  }

  if (!response.ok) {
    activeStreams.delete(streamId);
    if (dedupeEntry) {
      dedupeEntry.reject(new Error('response not ok'));
      initialStreamDedup.delete(fileId);
    }
    console.log('[SW Stream]', fileId, 'response not ok', response.status);
    return new Response(response.body || 'Backend error', { status: response.status });
  }

  const body = response.body;
  if (!body) {
    activeStreams.delete(streamId);
    if (dedupeEntry) {
      dedupeEntry.reject(new Error('no body'));
      initialStreamDedup.delete(fileId);
    }
    console.log('[SW Stream]', fileId, 'no body');
    return new Response('No body', { status: 502 });
  }
  console.log('[SW Stream]', fileId, 'body received, totalSize=', totalSize);

  try {
  // Quick-Start: initial = only 500KB encrypted so first frame decrypts and displays instantly; seek = 2 full chunks
  const encryptedPreloadTarget = isSeek
    ? ENCRYPTED_SEEK_PRELOAD_CHUNKS * encryptedChunkSize
    : encryptedChunkSize;  // must be full chunk: backend encrypts per full chunk; partial → decrypt fails

  const bodyReader = body.getReader();
  const encryptedPreload = [];
  let encryptedPreloadBytes = 0;
  const t0 = performance.now();
  while (encryptedPreloadBytes < encryptedPreloadTarget) {
    const { value, done } = await bodyReader.read();
    if (done) break;
    encryptedPreload.push(value);
    encryptedPreloadBytes += value.length;
  }
  const t1 = performance.now();
  const targetMB = (encryptedPreloadTarget / 1024 / 1024).toFixed(2);
  console.log('[SW Stream]', fileId, 'encrypted pre-load', (encryptedPreloadBytes / 1024 / 1024).toFixed(2), 'MB (target', targetMB, 'MB) in', ((t1 - t0) / 1000).toFixed(2), 's (backend→SW speed)');

  const sourceStream = new ReadableStream({
    start(controller) {
      for (const chunk of encryptedPreload) controller.enqueue(chunk);
    },
    async pull(controller) {
      const { value, done } = await bodyReader.read();
      if (done) {
        controller.close();
        return;
      }
      controller.enqueue(value);
    }
  });
  const sourceReader = sourceStream.getReader();

  const { fileKey, masterIV } = ctx;
  const rangeStart = range ? range.start : 0;
  const rangeLength = range ? range.length : totalSize;
  const isRangeResponse = range !== null;

  const bufferConfig = getBufferConfigForFileSize(totalSize, isSeek);
  const preBufferTarget = isSeek ? SEEK_PRE_BUFFER_BYTES : bufferConfig.preBufferTarget;
  const minBufferAfterGive = bufferConfig.minBufferAfterGive;
  const maxWaitForBufferMs = bufferConfig.maxWaitForBufferMs;

  // --- Dual-Buffer Pipeline: shared state ---
  const decryptedChunks = [];        // buffer that feeds the ReadableStream (decrypted bytes "pushed" here)
  let decryptedOffset = 0;
  let decryptedTotalBytes = 0;
  let encryptedChunks = [];
  let encryptedLength = 0;
  let chunkIndex = chunkIndexStart;   // C. Start at chunk boundary (first block from API is this chunk)
  let bytesDeliveredToVideo = 0;     // for "video on Chunk #N" (deliverChunkIndex = floor(this / chunkSize))
  let bodyDone = false;
  let pendingDecrypts = 0;
  let lastDecryptedLogged = 0;
  let readyPromiseResolve = null;
  const readyPromise = new Promise((r) => { readyPromiseResolve = r; });
  const readyTimeout = setTimeout(() => {
    if (readyPromiseResolve) {
      console.warn('[SW Stream]', fileId, 'ready timeout after', (READY_TIMEOUT_MS / 1000), 's – returning stream');
      readyPromiseResolve();
      readyPromiseResolve = null;
    }
  }, READY_TIMEOUT_MS);
  const clearReadyTimeout = () => {
    clearTimeout(readyTimeout);
  };
  let waitForDataResolve = null;
  let bufferRefillResolve = null;
  let workerError = null;
  let moovCachedForFile = false;
  /** First block = full encrypted chunk (backend sends chunkSize+16 per chunk; partial block → AES-GCM fails) */
  const firstBlockSize = encryptedChunkSize;
  let nextBlockSize = firstBlockSize;
  /** A. Resolved when MOOV cache put has finished (so first seek can rely on it if needed) */
  let moovCachePutPromise = null;

  /**
   * Push decrypted bytes into the pipeline buffer.
   * ReadableStream pull() reads from this buffer — "push decrypted bytes as they become ready".
   * B. Uses preBufferTarget (20MB initial, 1MB on seek for instant resume).
   * A. On initial load, caches first MOOV_HEADER_SIZE bytes; we await this before returning so seek is ready.
   */
  function pushDecrypted(data) {
    if (data.length === 0) return;
    decryptedChunks.push(data);
    decryptedTotalBytes += data.length;
    if (decryptedTotalBytes - lastDecryptedLogged >= LOG_INTERVAL_BYTES) {
      console.log('[SW Stream]', fileId, 'decrypted buffered ~', (decryptedTotalBytes / 1024 / 1024).toFixed(2), 'MB');
      lastDecryptedLogged = decryptedTotalBytes;
    }
    if (readyPromiseResolve && (decryptedTotalBytes >= preBufferTarget)) {
      clearReadyTimeout();
      readyPromiseResolve();
      readyPromiseResolve = null;
    }
    if (waitForDataResolve) {
      waitForDataResolve();
      waitForDataResolve = null;
    }
    if (bufferRefillResolve && decryptedTotalBytes >= minBufferAfterGive) {
      bufferRefillResolve();
      bufferRefillResolve = null;
    }
    // Cache MOOV after first load – deferred to next tick so we don't block stream return (instant display first)
    if (!isSeek && !moovCachedForFile && decryptedTotalBytes >= MOOV_HEADER_SIZE) {
      moovCachedForFile = true;
      const cacheKey = `${origin}${DECRYPT_PATH}${fileId}/moov`;
      const chunksRef = decryptedChunks;
      setTimeout(() => {
        let copied = 0;
        const headerBytes = new Uint8Array(MOOV_HEADER_SIZE);
        for (let i = 0; i < chunksRef.length && copied < MOOV_HEADER_SIZE; i++) {
          const chunk = chunksRef[i];
          const take = Math.min(chunk.length, MOOV_HEADER_SIZE - copied);
          headerBytes.set(chunk.subarray(0, take), copied);
          copied += take;
        }
        caches.open(MOOV_CACHE_NAME).then((cache) => {
          cache.put(cacheKey, new Response(headerBytes, { headers: { 'Content-Type': 'video/mp4' } }));
          console.log('[SW Stream]', fileId, 'MOOV cached', (MOOV_HEADER_SIZE / 1024).toFixed(0), 'KB (after display)');
        }).catch(() => {});
      }, 0);
    }
  }

  // Service Worker has no Worker constructor; decrypt in-SW with crypto.subtle and preserve chunk order
  const decryptedByIndex = new Map();
  let nextChunkIndexToPush = chunkIndexStart;

  function flushDecryptedInOrder() {
    while (decryptedByIndex.has(nextChunkIndexToPush)) {
      const decryptedArr = decryptedByIndex.get(nextChunkIndexToPush);
      decryptedByIndex.delete(nextChunkIndexToPush);
      nextChunkIndexToPush++;
      const idx = nextChunkIndexToPush - 1;
      const chunkStart = idx * chunkSize;
      if (isRangeResponse) {
        const chunkEnd = chunkStart + decryptedArr.length - 1;
        if (chunkEnd >= rangeStart) {
          const startInChunk = Math.max(0, rangeStart - chunkStart);
          const endInChunk = Math.min(decryptedArr.length, rangeStart + rangeLength - chunkStart);
          if (startInChunk < endInChunk) pushDecrypted(decryptedArr.subarray(startInChunk, endInChunk));
        }
      } else {
        pushDecrypted(decryptedArr);
      }
    }
    if (bodyDone && pendingDecrypts === 0 && readyPromiseResolve && decryptedTotalBytes > 0) {
      clearReadyTimeout();
      readyPromiseResolve();
      readyPromiseResolve = null;
    }
  }

  async function decryptChunkInSW(encryptedBuf, idx) {
    const iv = getChunkIV(masterIV, idx);
    return await self.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      fileKey,
      encryptedBuf
    );
  }

  function onChunkDecrypted(decryptedBuf, idx) {
    pendingDecrypts--;
    const decryptedArr = new Uint8Array(decryptedBuf);
    decryptedByIndex.set(idx, decryptedArr);
    flushDecryptedInOrder();
  }

  // Optional: 2 decrypt workers to offload CPU (crypto.subtle in parallel); fallback to in-SW decrypt
  let workers = [];
  let nextWorkerIndex = 0;
  let useWorkers = false;
  if (ctx.keyJwk) {
    try {
      const workerUrl = new URL('/decrypt-stream.worker.js', self.registration.scope).href;
      for (let i = 0; i < DECRYPT_WORKER_COUNT; i++) {
        const w = new Worker(workerUrl);
        w.onmessage = (e) => {
          const d = e.data;
          if (d.type === 'decrypted') onChunkDecrypted(d.decrypted, d.chunkIndex);
          else if (d.type === 'error') {
            pendingDecrypts--;
            workerError = d.message || String(d);
            console.warn('[SW Stream]', fileId, 'decrypt worker error:', workerError);
            if (readyPromiseResolve) { clearReadyTimeout(); readyPromiseResolve(); readyPromiseResolve = null; }
            if (waitForDataResolve) { waitForDataResolve(); waitForDataResolve = null; }
            if (bufferRefillResolve) { bufferRefillResolve(); bufferRefillResolve = null; }
          }
        };
        workers.push(w);
      }
      await Promise.all(workers.map((w) => new Promise((resolve, reject) => {
        w.postMessage({ type: 'init', keyJwk: ctx.keyJwk, masterIV: Array.from(ctx.masterIV) });
        const handler = (e) => {
          const d = e.data;
          if (d.type === 'inited') { w.removeEventListener('message', handler); resolve(); }
          else if (d.type === 'error') { w.removeEventListener('message', handler); reject(new Error(d.message)); }
        };
        w.addEventListener('message', handler);
      })));
      useWorkers = true;
      const a = activeStreams.get(streamId);
      if (a) a.workers = workers;
      console.log('[SW Stream]', fileId, 'using', DECRYPT_WORKER_COUNT, 'decrypt workers');
    } catch (err) {
      workers.forEach((w) => w.terminate());
      workers = [];
    }
  }

  function queueDecrypt(encryptedBuf, idx) {
    pendingDecrypts++;
    if (useWorkers && workers.length > 0) {
      workers[nextWorkerIndex].postMessage({ type: 'decrypt', encrypted: encryptedBuf, chunkIndex: idx }, [encryptedBuf]);
      nextWorkerIndex = (nextWorkerIndex + 1) % workers.length;
    } else {
      decryptChunkInSW(encryptedBuf, idx)
        .then((decrypted) => onChunkDecrypted(decrypted, idx))
        .catch((err) => {
          workerError = err?.message || String(err);
          pendingDecrypts--;
          console.warn('[SW Stream]', fileId, 'decrypt error:', workerError);
          if (readyPromiseResolve) { clearReadyTimeout(); readyPromiseResolve(); readyPromiseResolve = null; }
          if (waitForDataResolve) { waitForDataResolve(); waitForDataResolve = null; }
          if (bufferRefillResolve) { bufferRefillResolve(); bufferRefillResolve = null; }
        });
    }
  }

  /**
   * PREFETCHER: Always looking ahead. First block = 500KB encrypted (instant display); then full chunks.
   * Reads from the network, assembles blocks; as soon as a block is ready it's handed off to decryption.
   */
  async function prefetcherLoop() {
    while (!workerError) {
      while (encryptedLength < nextBlockSize && !bodyDone) {
        let value, done;
        try {
          ({ value, done } = await sourceReader.read());
        } catch (e) {
          if (e.name === 'AbortError') console.log('[SW Stream]', fileId, 'fetch aborted (cleanup)');
          bodyDone = true;
          workerError = true;
          if (readyPromiseResolve) { clearReadyTimeout(); readyPromiseResolve(); readyPromiseResolve = null; }
          break;
        }
        if (done) {
          bodyDone = true;
          break;
        }
        encryptedChunks.push(value);
        encryptedLength += value.length;
      }
      if (bodyDone && encryptedLength < 16) break;
      if (encryptedLength >= nextBlockSize) {
        const combined = new Uint8Array(encryptedLength);
        let off = 0;
        for (const c of encryptedChunks) {
          combined.set(c, off);
          off += c.length;
        }
        const block = combined.subarray(0, nextBlockSize);
        const remainder = combined.subarray(nextBlockSize);
        encryptedChunks = remainder.length > 0 ? [remainder] : [];
        encryptedLength = remainder.length;
        if (nextBlockSize === firstBlockSize) nextBlockSize = encryptedChunkSize;  // after first block use full chunk
        const copy = new Uint8Array(block).buffer;
        const idx = chunkIndex++;
        queueDecrypt(copy, idx);
      } else if (encryptedLength >= 16) {
        const combined = new Uint8Array(encryptedLength);
        let off = 0;
        for (const c of encryptedChunks) {
          combined.set(c, off);
          off += c.length;
        }
        encryptedChunks = [];
        encryptedLength = 0;
        const copy = new Uint8Array(combined).buffer;
        const idx = chunkIndex++;
        queueDecrypt(copy, idx);
        break;
      }
    }
    // Do NOT resolve readyPromise here: we return the response only when we have decrypted data
    // (pushDecrypted resolves when decryptedTotalBytes >= preBufferTarget, or flushDecryptedInOrder when bodyDone && pendingDecrypts === 0)
  }
  prefetcherLoop();

  await readyPromise;
  // MOOV is cached in background (setTimeout in pushDecrypted) – no wait, instant display first
  const t2 = performance.now();
  const deliverChunkIndex = Math.floor(bytesDeliveredToVideo / chunkSize);
  console.log('[SW Stream]', fileId, 'pipeline ready | decrypted', (decryptedTotalBytes / 1024 / 1024).toFixed(2), 'MB in', ((t2 - t1) / 1000).toFixed(2), 's | Prefetcher has chunks 0..' + (chunkIndex - 1), 'queued/decrypted, video will start at chunk', deliverChunkIndex);

  let firstPullDone = false;
  /** Cycle index for 500 KB / 750 KB repeat (no 4 MB, no overload) */
  let enqueueRampIndex = 0;
  /**
   * READABLE STREAM: The "secret sauce" for <video>. We give the player this stream;
   * we push decrypted bytes into it as they become ready from the Decryption Queue.
   * pull() serves from decryptedChunks (the buffer we fill in pushDecrypted).
   */
  const streamWithPreBuffer = new ReadableStream({
    cancel() {
      cleanupStreamForStreamId(streamId);
    },
    async pull(controller) {
      while (true) {
        if (workerError) {
          controller.close();
          return;
        }
        if (decryptedChunks.length > 0) {
          const first = decryptedChunks[0];
          // Cap take only when buffer > minBufferAfterGive so we don't stall; otherwise deliver (fixes 74MB stuck + small files)
          const maxTakeToKeepMin = decryptedTotalBytes > minBufferAfterGive
            ? Math.max(0, decryptedTotalBytes - minBufferAfterGive)
            : Number.POSITIVE_INFINITY;
          // Repeat 500 KB / 750 KB only: no big chunks, cycle till end to avoid overload
          const enqueueCap = !firstPullDone
            ? FIRST_ENQUEUE_BYTES
            : ENQUEUE_RAMP_AFTER_FIRST[enqueueRampIndex % ENQUEUE_RAMP_AFTER_FIRST.length];
          const takeLen = Math.min(
            enqueueCap,
            first.length - decryptedOffset,
            maxTakeToKeepMin
          );
          if (takeLen > 0) {
            if (firstPullDone) enqueueRampIndex++;
            firstPullDone = true;
            controller.enqueue(first.subarray(decryptedOffset, decryptedOffset + takeLen));
            decryptedOffset += takeLen;
            decryptedTotalBytes -= takeLen;
            bytesDeliveredToVideo += takeLen;
            if (decryptedOffset >= first.length) {
              decryptedChunks.shift();
              decryptedOffset = 0;
            }
            // Buffer stays >= minBufferAfterGive when we cap takeLen, so no refill wait needed
            return;
          }
          // Exhausted first chunk: shift and serve next
          if (first.length - decryptedOffset === 0) {
            decryptedChunks.shift();
            decryptedOffset = 0;
            continue;
          }
          // takeLen 0 because buffer would go below minBufferAfterGive → wait for pipeline to refill
          if (decryptedTotalBytes < minBufferAfterGive && !bodyDone) {
            await new Promise((r) => {
              const resolveRef = r;
              const t = setTimeout(() => {
                if (bufferRefillResolve) {
                  bufferRefillResolve = null;
                  resolveRef();
                }
              }, maxWaitForBufferMs);
              bufferRefillResolve = () => {
                clearTimeout(t);
                bufferRefillResolve = null;
                resolveRef();
              };
            });
          }
          return;
        }
        if (bodyDone && pendingDecrypts === 0) {
          cleanupStreamForStreamId(streamId);
          controller.close();
          return;
        }
        const underrunStart = performance.now();
        await new Promise((r) => { waitForDataResolve = r; });
        console.log('[SW Stream]', fileId, 'buffer underrun resolved in', (performance.now() - underrunStart).toFixed(0), 'ms');
      }
    }
  });

  const headers = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes'
  };

  // Seek: return exact range with correct Content-Range (no MOOV prepend – browser already has init from first load; prepending causes stuck resume)
  if (isRangeResponse) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${totalSize}`;
    headers['Content-Length'] = String(range.length);
    return new Response(streamWithPreBuffer, { status: 206, statusText: 'Partial Content', headers });
  }

  headers['Content-Range'] = `bytes 0-${totalSize - 1}/${totalSize}`;
  headers['Content-Length'] = String(totalSize);
  if (dedupeEntry) {
    const [branch1, branch2] = streamWithPreBuffer.tee();
    dedupeEntry.resolve({ stream: branch2, headers: { ...headers } });
    initialStreamDedup.delete(fileId);
    return new Response(branch1, { status: 206, statusText: 'Partial Content', headers });
  }
  return new Response(streamWithPreBuffer, { status: 206, statusText: 'Partial Content', headers });
  } catch (e) {
    if (dedupeEntry) {
      dedupeEntry.reject(e);
      initialStreamDedup.delete(fileId);
    }
    activeStreams.delete(streamId);
    console.error('[SW Stream]', fileId, 'pipeline error', e?.message || e);
    return new Response('Stream failed', { status: 502 });
  }
}
