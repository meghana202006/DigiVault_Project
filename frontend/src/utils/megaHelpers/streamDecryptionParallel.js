/**
 * parallelDecryption.js – For files > 5MB (any type).
 * Fetches via GET /api/files/stream-encrypted-range/:id (streamEncryptedRangeController2) with Range headers,
 * decrypts segments in parallel using workers, merges in order.
 * Chunk sizes must match fileEncryption.js (5/10/20 MB buckets).
 */

import axiosInstance, { getApiBaseURL, ensureValidToken } from '../axiosInstance';
import { prepareDecryption } from './fileDecryption';
import { getChunkIV } from './fileEncryption';
import { getWorkerPool, terminatePool } from '../../workers/decryptionPool';

const MB = 1024 * 1024;

/** In dev, use backend origin for streaming to avoid Vite proxy "Data after Connection: close" on chunked responses. */
function getStreamApiBaseURL() {
  const explicit = import.meta.env?.VITE_API_URL;
  if (explicit && typeof explicit === 'string') {
    const base = String(explicit).trim().replace(/\/$/, '');
    return base.endsWith('/api') ? base : `${base}/api`;
  }
  if (import.meta.env?.DEV) return 'http://127.0.0.1:5000/api';
  return getApiBaseURL();
}
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

/** SYNCED with fileEncryption.js: AES-GCM tags (16 bytes) at these boundaries. */
export function getChunkSizeForFileSize(fileSize) {
  const size = Number(fileSize);
  if (size >= SIZE_600_MB) return 20 * MB;
  if (size > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

/** Pro optimization: hardware-aware pool size */
const DEFAULT_POOL_SIZE = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 4) : 4;
/** Pro optimization: max parallel range requests (3 avoids overwhelming Web Workers / MSE) */
const MAX_PARALLEL_CONNECTIONS = 3;

/** Concatenate two Uint8Arrays without re-allocating large combined buffers every time. */
function concatUint8(a, b) {
  const res = new Uint8Array(a.length + b.length);
  res.set(a);
  res.set(b, a.length);
  return res;
}

/**
 * Maps requested file (raw) bytes to aligned encrypted range (chunk + 16 per block).
 * @param {number} start - Start byte (raw or encrypted depending on usage)
 * @param {number} end - End byte
 * @param {number} fileSize - Original file size (used to get chunk size)
 * @returns {{ start: number, end: number }} Aligned range in encrypted space
 */
export function alignRangeToChunkSize(start, end, fileSize) {
  const chunkSize = getChunkSizeForFileSize(fileSize);
  const encryptedChunkSize = chunkSize + 16;
  const alignedStart = Math.floor(start / chunkSize) * encryptedChunkSize;
  const alignedEnd = (Math.ceil((end + 1) / chunkSize) * encryptedChunkSize) - 1;
  return { start: alignedStart, end: alignedEnd };
}

/** Use transferables to prevent memory bloat. */
function decryptInWorker(worker, block, iv) {
  return new Promise((resolve, reject) => {
    const handler = (e) => {
      worker.removeEventListener('message', handler);
      const { type, decrypted, message } = e.data || {};
      if (type === 'decrypted') resolve(new Uint8Array(decrypted));
      else reject(new Error(message || 'Decryption failed'));
    };
    worker.addEventListener('message', handler);
    const blockCopy = new Uint8Array(block);
    const ivCopy = new Uint8Array(iv);
    worker.postMessage(
      { type: 'decrypt', encrypted: blockCopy.buffer, iv: ivCopy.buffer },
      [blockCopy.buffer, ivCopy.buffer]
    );
  });
}

/**
 * Parallel decryption transform: dispatch workers immediately, re-order results via sequencer.
 * If opts.workers is provided, uses that shared pool and does not terminate; otherwise creates and owns workers.
 * @param {CryptoKey} fileKey
 * @param {Uint8Array} masterIV
 * @param {number} fileSize
 * @param {number} [startChunkIndex=0] - For range streams, first block in this stream has this index
 * @param {{ poolSize?: number, workers?: Worker[] }} [opts]
 * @returns {Promise<TransformStream<Uint8Array, Uint8Array>>}
 */
export async function createParallelDecryptionTransform(fileKey, masterIV, fileSize, startChunkIndex = 0, opts = {}) {
  const sizeNum = Number(fileSize) || 0;
  const chunkSize = getChunkSizeForFileSize(sizeNum);
  const encryptedChunkSize = chunkSize + 16;
  const poolSize = opts.poolSize ?? DEFAULT_POOL_SIZE;
  const sharedWorkers = opts.workers && Array.isArray(opts.workers) && opts.workers.length > 0 ? opts.workers : null;

  let workers;
  if (sharedWorkers) {
    workers = sharedWorkers;
  } else {
    const keyJwk = await crypto.subtle.exportKey('jwk', fileKey);
    workers = Array.from({ length: poolSize }, () =>
      new Worker(new URL('../../workers/decryptionWorker.js', import.meta.url), { type: 'module' })
    );
    await Promise.all(workers.map((w) => new Promise((res, rej) => {
      const handler = (e) => {
        w.removeEventListener('message', handler);
        w.removeEventListener('error', errHandler);
        if (e.data?.type === 'inited') res();
        else if (e.data?.type === 'error') rej(new Error(e.data.message));
        else rej(new Error('Worker init failed'));
      };
      const errHandler = () => {
        w.removeEventListener('message', handler);
        w.removeEventListener('error', errHandler);
        rej(new Error('Worker failed to load'));
      };
      w.addEventListener('message', handler);
      w.addEventListener('error', errHandler);
      w.postMessage({ type: 'init', keyJwk });
    })));
  }

  const actualPoolSize = workers.length;
  let chunkIndex = startChunkIndex;
  let leftover = null;
  const resultsMap = new Map();
  let nextIndexToEnqueue = startChunkIndex;
  const pendingPromises = [];

  const tryFlush = (controller) => {
    while (resultsMap.has(nextIndexToEnqueue)) {
      const data = resultsMap.get(nextIndexToEnqueue);
      controller.enqueue(data);
      resultsMap.delete(nextIndexToEnqueue);
      nextIndexToEnqueue++;
    }
  };

  return new TransformStream({
    async transform(chunk, controller) {
      let data = leftover ? concatUint8(leftover, chunk) : chunk;

      while (data.length >= encryptedChunkSize) {
        const block = data.subarray(0, encryptedChunkSize);
        data = data.length > encryptedChunkSize ? data.subarray(encryptedChunkSize) : new Uint8Array(0);

        const currentIndex = chunkIndex++;
        const worker = workers[currentIndex % actualPoolSize];
        const iv = getChunkIV(masterIV, currentIndex);

        const decryptTask = decryptInWorker(worker, block, iv).then((decrypted) => {
          resultsMap.set(currentIndex, decrypted);
          tryFlush(controller);
        });
        pendingPromises.push(decryptTask);
      }
      leftover = data.length > 0 ? data : null;
    },
    async flush(controller) {
      if (leftover && leftover.length >= 16) {
        const currentIndex = chunkIndex++;
        const worker = workers[currentIndex % actualPoolSize];
        const iv = getChunkIV(masterIV, currentIndex);
        const lastTask = decryptInWorker(worker, leftover, iv).then((decrypted) => {
          resultsMap.set(currentIndex, decrypted);
          tryFlush(controller);
        });
        pendingPromises.push(lastTask);
      }

      await Promise.all(pendingPromises);
      tryFlush(controller);
      if (!sharedWorkers) {
        workers.forEach((w) => w.terminate());
      }
    }
  });
}

/**
 * Fetch a byte range of the encrypted file from the range-capable endpoint.
 * When ticketedUrl is provided (ticketed flow), no auth header is sent and no token refresh is used.
 * Otherwise uses fetch() with Bearer token; on 401 we refresh via ensureValidToken() and retry once.
 * start/end must be aligned to encryptedChunkSize (chunkSize + 16) or decryption IV will be wrong.
 * @param {string} fileId
 * @param {number} start - Byte start (inclusive)
 * @param {number} end - Byte end (inclusive)
 * @param {{ ticketedUrl?: string }} [opts] - When set, use this URL (no Auth header); from getAuthorizedStreamUrl()
 * @returns {Promise<Response>}
 */
export async function fetchEncryptedStreamRange(fileId, start, end, opts = {}) {
  const ticketedUrl = opts.ticketedUrl;
  const useTicket = !!ticketedUrl && typeof ticketedUrl === 'string';

  if (useTicket) {
    if (typeof console !== 'undefined' && console.log) {
      console.log('[Parallel]', fileId, 'range fetch (ticket) START', `${(start / 1024 / 1024).toFixed(2)}-${(end / 1024 / 1024).toFixed(2)} MB`);
    }
    const response = await fetch(ticketedUrl, {
      method: 'GET',
      credentials: 'include',
      headers: { Range: `bytes=${start}-${end}` }
    });
    if (response.status === 403) throw new Error('Ticket expired or invalid');
    if (response.status !== 206 && !response.ok) throw new Error('Network range request failed');
    if (typeof console !== 'undefined' && console.log) {
      console.log('[Parallel]', fileId, 'range fetch (ticket) OK', response.status, `${(start / 1024 / 1024).toFixed(2)}-${(end / 1024 / 1024).toFixed(2)} MB`);
    }
    return response;
  }

  await ensureValidToken();
  let token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (!token) throw new Error('Not authenticated. Please log in again.');

  const url = `${getStreamApiBaseURL()}/files/stream-encrypted-range/${fileId}`;
  if (typeof console !== 'undefined' && console.log) {
    console.log('[Parallel]', fileId, 'range fetch START', `${(start / 1024 / 1024).toFixed(2)}-${(end / 1024 / 1024).toFixed(2)} MB`);
  }

  const doFetch = (authToken) =>
    fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${authToken}`,
        Range: `bytes=${start}-${end}`
      }
    });

  let response = await doFetch(token);

  if (response.status === 401) {
    try {
      const newToken = await ensureValidToken();
      response = await doFetch(newToken || token);
    } catch (refreshErr) {
      throw new Error('Session expired. Please log in again.');
    }
  }

  if (response.status !== 206 && !response.ok) throw new Error('Network range request failed');
  if (typeof console !== 'undefined' && console.log) {
    console.log('[Parallel]', fileId, 'range fetch OK', response.status, `${(start / 1024 / 1024).toFixed(2)}-${(end / 1024 / 1024).toFixed(2)} MB`);
  }
  return response;
}

/**
 * Merge multiple ReadableStreams in order. Prefetches the next stream's first chunk
 * while outputting the current stream so all connections stay active.
 * @param {ReadableStream<Uint8Array>[]} streams
 * @returns {ReadableStream<Uint8Array>}
 */
function mergeStreamsInOrder(streams) {
  return new ReadableStream({
    async start(controller) {
      if (streams.length === 0) {
        controller.close();
        return;
      }
      const readers = streams.map((s) => s.getReader());
      let current = 0;
      let prefetch = null;

      while (current < readers.length) {
        const reader = readers[current];
        if (prefetch) {
          const result = await prefetch;
          prefetch = null;
          if (result.done) {
            current++;
            continue;
          }
          controller.enqueue(result.value);
        }
        let prefetchStarted = false;
        while (true) {
          if (current + 1 < readers.length && !prefetchStarted) {
            prefetch = readers[current + 1].read();
            prefetchStarted = true;
          }
          const { done, value } = await reader.read();
          if (done) {
            current++;
            break;
          }
          controller.enqueue(value);
        }
      }
      readers.forEach((r) => r.releaseLock());
      controller.close();
    }
  });
}

/**
 * Create a single decrypted stream using one range request (full file) and parallel decryption transform.
 * @param {string} fileId
 * @param {{ parallelConnections?: number }} [opts] - parallelConnections <= 1 uses single connection
 * @returns {Promise<ReadableStream<Uint8Array>>}
 */
export async function createParallelDecryptedStream(fileId, opts = {}) {
  const { fileKey, masterIV, size } = await prepareDecryption(fileId);
  const sizeNum = Number(size);
  if (!Number.isFinite(sizeNum) || sizeNum < 0) throw new Error('Invalid file size for decryption.');

  const chunkSize = getChunkSizeForFileSize(sizeNum);
  const encryptedChunkSize = chunkSize + 16;
  const totalChunks = Math.ceil(sizeNum / chunkSize);
  const totalFetchSize = sizeNum + totalChunks * 16;

  const parallelConnections = Math.max(1, Math.min(opts.parallelConnections ?? MAX_PARALLEL_CONNECTIONS, MAX_PARALLEL_CONNECTIONS));

  let ticketedUrl = opts.ticketedUrl;
  if (useTicketedStreamRange() && !ticketedUrl) {
    ticketedUrl = await getAuthorizedStreamUrl(fileId);
  }
  const rangeOpts = ticketedUrl ? { ticketedUrl } : {};

  if (typeof console !== 'undefined' && console.log) {
    console.log('[Parallel]', fileId, 'stream START connections=', parallelConnections, ticketedUrl ? '(ticketed)' : '', 'totalFetchSize=', (totalFetchSize / 1024 / 1024).toFixed(2), 'MB');
  }

  if (parallelConnections <= 1) {
    const response = await fetchEncryptedStreamRange(fileId, 0, totalFetchSize - 1, rangeOpts);
    if (!response.body) throw new Error('No response body for stream.');
    const transform = await createParallelDecryptionTransform(fileKey, masterIV, sizeNum, 0, opts);
    return response.body.pipeThrough(transform);
  }

  const keyJwk = await crypto.subtle.exportKey('jwk', fileKey);
  const workers = await getWorkerPool(keyJwk);

  const resultsMap = new Map();
  let nextIndexToRead = 0;

  const tryFlush = (controller) => {
    while (resultsMap.has(nextIndexToRead)) {
      const data = resultsMap.get(nextIndexToRead);
      if (data && data.length > 0) controller.enqueue(data);
      resultsMap.delete(nextIndexToRead);
      nextIndexToRead++;
    }
  };

  const segmentSize = Math.ceil(totalFetchSize / parallelConnections);
  const alignedSegmentSize = Math.ceil(segmentSize / encryptedChunkSize) * encryptedChunkSize;

  const pullSegment = async (startByte, endByte, startChunkIdx, controller, onSegmentDone) => {
    let reader = null;
    try {
      const response = await fetchEncryptedStreamRange(fileId, startByte, endByte, rangeOpts);
      if (!response.body) throw new Error('Empty response body');

      reader = response.body.getReader();
      let leftover = new Uint8Array(0);
      let currentChunkIdx = startChunkIdx;
      const pendingPromises = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        if (resultsMap.size > 30) {
          await new Promise((r) => setTimeout(r, 150));
        }

        let data = leftover.length > 0 ? concatUint8(leftover, value) : new Uint8Array(value);

        while (data.length >= encryptedChunkSize) {
          const block = data.slice(0, encryptedChunkSize);
          data = data.slice(encryptedChunkSize);

          const idx = currentChunkIdx++;
          const worker = workers[idx % workers.length];
          const iv = getChunkIV(masterIV, idx);

          const p = decryptInWorker(worker, block, iv)
            .then((decrypted) => {
              resultsMap.set(idx, decrypted);
              tryFlush(controller);
            })
            .catch((err) => controller.error(err));
          pendingPromises.push(p);
        }
        leftover = data;
      }

      if (leftover.length >= 16) {
        const idx = currentChunkIdx++;
        const worker = workers[idx % workers.length];
        const iv = getChunkIV(masterIV, idx);
        const p = decryptInWorker(worker, leftover, iv)
          .then((decrypted) => {
            resultsMap.set(idx, decrypted);
            tryFlush(controller);
          })
          .catch((err) => controller.error(err));
        pendingPromises.push(p);
      }

      await Promise.all(pendingPromises);
      tryFlush(controller);
    } catch (err) {
      controller.error(err);
    } finally {
      if (reader) try { reader.releaseLock?.(); } catch (_) {}
      onSegmentDone();
    }
  };

  return new ReadableStream({
    start(controller) {
      let completedSegments = 0;
      const onSegmentDone = () => {
        completedSegments++;
        if (typeof console !== 'undefined' && console.log) {
          console.log('[Parallel]', fileId, 'segment done', completedSegments, '/', parallelConnections);
        }
        if (completedSegments === parallelConnections) {
          tryFlush(controller);
          terminatePool();
          controller.close();
          if (typeof console !== 'undefined' && console.log) {
            console.log('[Parallel]', fileId, 'stream END all segments done');
          }
        }
      };

      for (let i = 0; i < parallelConnections; i++) {
        const start = i * alignedSegmentSize;
        if (start >= totalFetchSize) {
          onSegmentDone();
          continue;
        }
        const end = Math.min(start + alignedSegmentSize - 1, totalFetchSize - 1);
        const startChunkIdx = Math.floor(start / encryptedChunkSize);
        pullSegment(start, end, startChunkIdx, controller, onSegmentDone);
      }
    },
    cancel() {
      terminatePool();
    }
  });
}

/**
 * Get decrypted blob using parallel stream (single or multi-connection).
 * @param {string} fileId
 * @param {{ parallelConnections?: number }} [opts]
 * @returns {Promise<Blob>}
 */
export async function getDecryptedBlobParallel(fileId, opts = {}) {
  const stream = await createParallelDecryptedStream(fileId, opts);
  return await new Response(stream).blob();
}

/**
 * Create decrypted stream Response (e.g. for video or download).
 * @param {string} fileId
 * @param {{ parallelConnections?: number, contentType?: string }} [opts]
 * @returns {Promise<Response>}
 */
export async function getDecryptedStreamResponseParallel(fileId, opts = {}) {
  const stream = await createParallelDecryptedStream(fileId, opts);
  return new Response(stream, {
    headers: {
      'Content-Type': opts.contentType || 'application/octet-stream',
      'Accept-Ranges': 'none'
    }
  });
}

/** Files smaller than this use the original (faster) decryption path to avoid worker-pool/range overhead. */
export const PARALLEL_SIZE_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5MB

/** Whether to use parallel stream/decryption. Set to false to use original streamDecryptionOptimal2 path. */
export function useParallelStreamDecryption() {
  if (typeof window !== 'undefined' && window.__USE_PARALLEL_DECRYPT === false) return false;
  if (typeof window !== 'undefined' && window.__USE_PARALLEL_DECRYPT === true) return true;
  if (import.meta.env?.VITE_USE_PARALLEL_DECRYPT === 'false' || import.meta.env?.VITE_USE_PARALLEL_STREAM === 'false') return false;
  return true;
}

/** When true, use ticketed stream: one authorize call, then range requests with ticket (no JWT per request). Requires VITE_USE_TICKETED_STREAM_RANGE=true. */
export function useTicketedStreamRange() {
  if (typeof window !== 'undefined' && window.__USE_TICKETED_STREAM_RANGE === false) return false;
  if (typeof window !== 'undefined' && window.__USE_TICKETED_STREAM_RANGE === true) return true;
  return import.meta.env?.VITE_USE_TICKETED_STREAM_RANGE === 'true' || import.meta.env?.VITE_USE_TICKETED_STREAM_RANGE === '1';
}

/**
 * Get a short-lived ticketed stream URL for a file (one DB hit on backend, then Redis-only for range requests).
 * Uses axiosInstance so auth/refresh is handled. Call once per file before issuing range requests.
 * @param {string} fileId
 * @returns {Promise<string>} Full URL to use with Range header (no Auth header needed)
 */
export async function getAuthorizedStreamUrl(fileId) {
  const { data } = await axiosInstance.get(`/files/stream-authorize/${fileId}`);
  const path = data?.streamUrl;
  if (!path || typeof path !== 'string') throw new Error('Invalid stream authorize response');
  if (path.startsWith('http')) return path;
  const streamBase = getStreamApiBaseURL().replace(/\/api\/?$/, '');
  return `${streamBase}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** Use parallel path only for larger files; small files use original path for better performance.
 * Documents and images always use the non-parallel path (streamEncryptedFromMegaController) even when > 5MB.
 * @param {number} fileSize - File size in bytes
 * @param {string} [fileType] - Optional: 'document' | 'image' | 'video' | 'audio' | 'private'. When 'document' or 'image', parallel is never used.
 */
export function shouldUseParallelForFile(fileSize, fileType) {
  if (!useParallelStreamDecryption()) return false;
  if (fileType === 'document' || fileType === 'image') return false;
  const size = Number(fileSize);
  return Number.isFinite(size) && size >= PARALLEL_SIZE_THRESHOLD_BYTES;
}

/**
 * Attach parallel-decrypted stream to a video element (MediaSource) for instant playback.
 * Use when useParallelStreamDecryption() is true.
 * @param {string} fileId
 * @param {HTMLVideoElement} videoElement
 * @param {{ parallelConnections?: number }} [opts]
 * @returns {Promise<() => void>} Cleanup function
 */
export function attachStreamToVideoParallel(fileId, videoElement, opts = {}) {
  if (!videoElement || typeof videoElement.addEventListener !== 'function') {
    return Promise.reject(new Error('Invalid video element'));
  }
  if (!window.MediaSource) {
    return Promise.reject(new Error('MediaSource API not supported'));
  }

  const mediaSource = new MediaSource();
  const objectUrl = URL.createObjectURL(mediaSource);
  videoElement.src = objectUrl;

  let streamReader = null;
  let aborted = false;

  const cleanup = () => {
    aborted = true;
    if (streamReader) streamReader.cancel?.();
    try {
      if (mediaSource.readyState === 'open') mediaSource.endOfStream();
    } catch (_) {}
    URL.revokeObjectURL(objectUrl);
  };

  return new Promise((resolve, reject) => {
    mediaSource.addEventListener('sourceopen', async () => {
      const mimeTypes = [
        'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
        'video/mp4',
        'video/webm; codecs="vp8, vorbis"'
      ];
      let sourceBuffer = null;
      for (const mime of mimeTypes) {
        if (typeof MediaSource !== 'undefined' && typeof MediaSource.isTypeSupported === 'function' && MediaSource.isTypeSupported(mime)) {
          try {
            sourceBuffer = mediaSource.addSourceBuffer(mime);
            sourceBuffer.mode = 'segments';
            break;
          } catch (e) {
            continue;
          }
        }
      }
      if (!sourceBuffer) {
        reject(new Error('Codec not supported by browser'));
        return;
      }

      try {
        const stream = await createParallelDecryptedStream(fileId, opts);
        if (aborted) return;
        streamReader = stream.getReader();

        const process = async () => {
          try {
            while (!aborted) {
              const { done, value } = await streamReader.read();
              if (done) {
                if (!aborted && mediaSource.readyState === 'open') {
                  try { mediaSource.endOfStream(); } catch (_) {}
                }
                resolve(cleanup);
                break;
              }
              if (!value || value.length === 0) continue;

              // Sliding window: remove old buffered data so MSE buffer doesn't grow unbounded and crash
              if (videoElement.buffered.length > 0) {
                const currentTime = videoElement.currentTime;
                if (currentTime > 30 && !sourceBuffer.updating) {
                  sourceBuffer.remove(0, currentTime - 20);
                }
              }

              while (sourceBuffer.updating && !aborted) {
                await new Promise((r) => sourceBuffer.addEventListener('updateend', r, { once: true }));
              }
              if (aborted) break;
              const buffer = value.buffer.byteLength === value.byteLength && value.byteOffset === 0
                ? value.buffer
                : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
              sourceBuffer.appendBuffer(buffer);
            }
          } catch (err) {
            if (!aborted) {
              cleanup();
              reject(err);
            }
          }
        };
        process();
      } catch (err) {
        if (!aborted) {
          cleanup();
          reject(err);
        }
      }
    }, { once: true });

    mediaSource.addEventListener('error', () => {
      if (!aborted) {
        cleanup();
        reject(new Error('MediaSource error'));
      }
    }, { once: true });
  });
}
