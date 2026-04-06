/**
 * Stream decryption optimal 2: same API as streamDecryption.js with:
 * A) Optimized buffer management: chunk array + combine only when full encrypted block; use subarray for processing.
 * B) Optional Web Worker: offload decrypt to a worker so main thread stays responsive (60fps).
 *
 * Re-exports fetch helpers and pipeline; uses createDecryptionTransformOptimized (or WithWorker) internally.
 */

import { getApiBaseURL, ensureValidToken } from '../axiosInstance';
import { prepareDecryption } from './fileDecryption';
import { getChunkIV } from './fileEncryption';

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

/** Fetch with 401 → refresh token and retry once; keeps fetch streaming, handles token expiry seamlessly. */
async function fetchWithAuthRetry(url, token, opts = {}) {
  const doFetch = (authToken) =>
    fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Authorization: `Bearer ${authToken}` },
      ...opts
    });
  let response = await doFetch(token);
  if (response.status === 401) {
    try {
      const newToken = await ensureValidToken();
      response = await doFetch(newToken || token);
    } catch (_) {
      throw new Error('Session expired. Please log in again.');
    }
  }
  return response;
}

export function getChunkSizeForFileSize(fileSize) {
  if (fileSize >= SIZE_600_MB) return 20 * MB;
  if (fileSize > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

export async function fetchEncryptedStream(fileId) {
  await ensureValidToken();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (!token) throw new Error('Not authenticated. Please log in again.');

  const url = `${getApiBaseURL()}/files/stream-encrypted/${fileId}`;
  const response = await fetchWithAuthRetry(url, token);

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(response.status === 401 ? 'Session expired. Please log in again.' : errText || `Stream failed: ${response.status}`);
  }
  return response;
}

export async function fetchEncryptedStreamFromDownload(fileId) {
  await ensureValidToken();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (!token) throw new Error('Not authenticated. Please log in again.');

  const url = `${getApiBaseURL()}/files/download/${fileId}`;
  const response = await fetchWithAuthRetry(url, token);

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(response.status === 401 ? 'Session expired. Please log in again.' : errText || `Download failed: ${response.status}`);
  }
  return response;
}

/** Fetch encrypted stream from rclone endpoint (streamEncryptedFromMega2Controller). Used for document/image > 5MB. */
export async function fetchEncryptedStreamFromRclone(fileId) {
  await ensureValidToken();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (!token) throw new Error('Not authenticated. Please log in again.');

  const url = `${getApiBaseURL()}/files/stream-encrypted-rclone/${fileId}`;
  const response = await fetchWithAuthRetry(url, token);

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(response.status === 401 ? 'Session expired. Please log in again.' : errText || `Stream failed: ${response.status}`);
  }
  return response;
}

/**
 * Optimized buffer: single persistent buffer (no array combine every time).
 * Copy incoming data into mainBuffer; decrypt only when a full encrypted block is ready.
 * Reduces memory thrashing and helps avoid stuck/play issues.
 * @param {CryptoKey} fileKey
 * @param {Uint8Array} masterIV
 * @param {number} fileSize
 * @returns {TransformStream<Uint8Array, Uint8Array>}
 */
export function createDecryptionTransformOptimized(fileKey, masterIV, fileSize) {
  const sizeNum = Number(fileSize) || 0;
  const chunkSize = getChunkSizeForFileSize(sizeNum);
  const encryptedChunkSize = chunkSize + 16;

  let chunkIndex = 0;
  const mainBuffer = new Uint8Array(encryptedChunkSize * 2);
  let mainBufferOffset = 0;

  return new TransformStream({
    async transform(chunk, controller) {
      let chunkOffset = 0;

      while (chunkOffset < chunk.length) {
        const remainingSpace = encryptedChunkSize - mainBufferOffset;
        const toCopy = Math.min(chunk.length - chunkOffset, remainingSpace);

        mainBuffer.set(chunk.subarray(chunkOffset, chunkOffset + toCopy), mainBufferOffset);
        mainBufferOffset += toCopy;
        chunkOffset += toCopy;

        if (mainBufferOffset === encryptedChunkSize) {
          const currentIV = getChunkIV(masterIV, chunkIndex);
          const decrypted = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: currentIV },
            fileKey,
            mainBuffer.subarray(0, encryptedChunkSize)
          );
          controller.enqueue(new Uint8Array(decrypted));
          chunkIndex++;
          mainBufferOffset = 0;
        }
      }
    },
    async flush(controller) {
      if (mainBufferOffset > 16) {
        const currentIV = getChunkIV(masterIV, chunkIndex);
        const decrypted = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: currentIV },
          fileKey,
          mainBuffer.subarray(0, mainBufferOffset)
        );
        controller.enqueue(new Uint8Array(decrypted));
      }
    }
  });
}

/**
 * Same optimized buffering as createDecryptionTransformOptimized, but decrypt runs in a Web Worker
 * so the main thread stays responsive (60fps).
 * @param {CryptoKey} fileKey
 * @param {Uint8Array} masterIV
 * @param {number} fileSize
 * @returns {Promise<TransformStream<Uint8Array, Uint8Array>>}
 */
export function createDecryptionTransformWithWorker(fileKey, masterIV, fileSize) {
  const sizeNum = Number(fileSize) || 0;
  const chunkSize = getChunkSizeForFileSize(sizeNum);
  const encryptedChunkSize = chunkSize + 16;

  let chunkIndex = 0;
  let worker = null;

  const mainBuffer = new Uint8Array(encryptedChunkSize);
  let mainBufferOffset = 0;

  const decryptBlockInWorker = (encryptedBlock) =>
    new Promise((resolve, reject) => {
      if (!worker) {
        reject(new Error('Worker not ready'));
        return;
      }
      const onMessage = (e) => {
        const { type, decrypted, message } = e.data || {};
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        if (type === 'decrypted') resolve(decrypted);
        else if (type === 'error') reject(new Error(message || 'Worker decryption failed'));
        else reject(new Error('Unknown worker response'));
      };
      const onError = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        reject(new Error('Worker error'));
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);

      const iv = new Uint8Array(getChunkIV(masterIV, chunkIndex));
      const blockToProcess = new Uint8Array(encryptedBlock);
      worker.postMessage(
        { type: 'decrypt', encrypted: blockToProcess.buffer, iv: iv.buffer },
        [blockToProcess.buffer, iv.buffer]
      );
      chunkIndex++;
    });

  return (async () => {
    const keyJwk = await crypto.subtle.exportKey('jwk', fileKey);
    worker = new Worker(new URL('../../workers/decryptionWorker.js', import.meta.url), { type: 'module' });

    await new Promise((resolve, reject) => {
      const onMessage = (e) => {
        const { type, message } = e.data || {};
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        if (type === 'inited') resolve();
        else if (type === 'error') reject(new Error(message || 'Worker init failed'));
        else reject(new Error('Unknown worker init response'));
      };
      const onError = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        reject(new Error('Worker failed to load'));
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({ type: 'init', keyJwk });
    });

    return new TransformStream({
      async transform(chunk, controller) {
        let chunkOffset = 0;

        while (chunkOffset < chunk.length) {
          const space = encryptedChunkSize - mainBufferOffset;
          const toCopy = Math.min(chunk.length - chunkOffset, space);

          mainBuffer.set(chunk.subarray(chunkOffset, chunkOffset + toCopy), mainBufferOffset);
          mainBufferOffset += toCopy;
          chunkOffset += toCopy;

          if (mainBufferOffset === encryptedChunkSize) {
            const decrypted = await decryptBlockInWorker(mainBuffer.subarray(0, encryptedChunkSize));
            controller.enqueue(new Uint8Array(decrypted));
            mainBufferOffset = 0;

            if (chunkIndex % 10 === 0) await new Promise((r) => setTimeout(r, 0));
          }
        }
      },
      async flush(controller) {
        if (mainBufferOffset > 16) {
          const decrypted = await decryptBlockInWorker(mainBuffer.subarray(0, mainBufferOffset));
          controller.enqueue(new Uint8Array(decrypted));
        }
        worker.terminate();
      }
    });
  })();
}

/**
 * Create decryption transform: uses Worker when supported, else optimized buffer only.
 * @param {CryptoKey} fileKey
 * @param {Uint8Array} masterIV
 * @param {number} fileSize
 * @param {{ useWorker?: boolean }} [opts] - set useWorker: true to force worker; false to force main thread
 * @returns {Promise<TransformStream<Uint8Array, Uint8Array>>} when useWorker true, else TransformStream
 */
export async function createDecryptionTransform(fileKey, masterIV, fileSize, opts = {}) {
  const useWorker = opts.useWorker !== false && typeof Worker !== 'undefined';
  if (useWorker) {
    try {
      return await createDecryptionTransformWithWorker(fileKey, masterIV, fileSize);
    } catch (_) {
      return createDecryptionTransformOptimized(fileKey, masterIV, fileSize);
    }
  }
  return createDecryptionTransformOptimized(fileKey, masterIV, fileSize);
}

/**
 * Full pipeline: prepare decryption, fetch stream, pipe through optimized (or worker) transform.
 * @param {string} fileId
 * @param {{ useWorker?: boolean }} [opts]
 * @returns {Promise<ReadableStream<Uint8Array>>}
 */
export async function createDecryptedStream(fileId, opts = {}) {
  const { fileKey, masterIV, size } = await prepareDecryption(fileId);
  const sizeNum = Number(size);
  if (!Number.isFinite(sizeNum) || sizeNum < 0) throw new Error('Invalid file size for decryption.');

  const response = opts.useRcloneEndpoint
    ? await fetchEncryptedStreamFromRclone(fileId)
    : await fetchEncryptedStream(fileId);
  const encryptedStream = response.body;
  if (!encryptedStream) throw new Error('No response body for stream.');

  const decryptionTransform = await createDecryptionTransform(fileKey, masterIV, sizeNum, opts);
  return encryptedStream.pipeThrough(decryptionTransform);
}

/**
 * Consume decrypted stream as Blob (e.g. for viewing or downloading).
 * @param {string} fileId
 * @param {{ useWorker?: boolean, useRcloneEndpoint?: boolean }} [opts] - useRcloneEndpoint: true to fetch via stream-encrypted-rclone (rclone cat) for document/image > 5MB
 * @returns {Promise<Blob>}
 */
export async function getDecryptedBlob(fileId, opts = {}) {
  const decryptedStream = await createDecryptedStream(fileId, opts);
  return await new Response(decryptedStream).blob();
}

/**
 * Create a Response from the decrypted stream (e.g. for Service Worker or fetch).
 * For video, prefer attachStreamToVideo for instant playback via MediaSource.
 * @param {string} fileId
 * @param {{ useWorker?: boolean, contentType?: string }} [opts]
 * @returns {Promise<Response>}
 */
export async function getDecryptedStreamResponse(fileId, opts = {}) {
  const decryptedStream = await createDecryptedStream(fileId, opts);
  const contentType = opts.contentType || 'video/mp4';
  return new Response(decryptedStream, {
    headers: {
      'Content-Type': contentType,
      'Accept-Ranges': 'none'
    }
  });
}

/**
 * Attach a decrypted stream to a video element using MediaSource for instant playback.
 * Feeds decrypted chunks to the video as they arrive so playback can start before the full file is downloaded.
 * @param {string} fileId
 * @param {HTMLVideoElement} videoElement
 * @param {{ useWorker?: boolean }} [opts]
 * @returns {Promise<() => void>} Cleanup function (revoke object URL, abort MediaSource)
 */
export function attachStreamToVideo(fileId, videoElement, opts = {}) {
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
        'video/mp4',
        'video/mp4; codecs="avc1.42E01E"',
        'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
        'video/mp4; codecs="avc1.4D401E, mp4a.40.2"',
        'video/mp4; codecs="avc1.64001E, mp4a.40.2"',
        'video/mp4; codecs="avc1.4D401E"',
        'video/mp4; codecs="avc1.64001E"',
        'video/mp4; codecs="mp4a.40.2"',
        'video/mp4; codecs="avc1.42E01E, mp4a.40.5"',
        'video/mp4; codecs="avc1.4D401F, mp4a.40.2"'
      ];
      let sourceBuffer = null;
      for (const mimeType of mimeTypes) {
        if (typeof MediaSource.isTypeSupported === 'function' && !MediaSource.isTypeSupported(mimeType)) continue;
        try {
          sourceBuffer = mediaSource.addSourceBuffer(mimeType);
          break;
        } catch (_) {
          continue;
        }
      }
      if (!sourceBuffer) {
        for (const mimeType of mimeTypes) {
          try {
            sourceBuffer = mediaSource.addSourceBuffer(mimeType);
            break;
          } catch (_) {
            continue;
          }
        }
      }
      if (!sourceBuffer) {
        reject(new Error('SourceBuffer not supported or invalid codecs. Try a different browser or use download.'));
        return;
      }

      const appendQueue = [];
      let appending = false;

      const isSourceUsable = () => !aborted && mediaSource.readyState === 'open';

      const tryAppend = (buffer) => {
        if (!isSourceUsable()) return;
        if (appending) {
          appendQueue.push(buffer);
          return;
        }
        try {
          appending = true;
          sourceBuffer.appendBuffer(buffer);
        } catch (e) {
          appending = false;
          if (!aborted) console.warn('[attachStreamToVideo] appendBuffer error:', e?.message);
        }
      };

      sourceBuffer.addEventListener('updateend', () => {
        appending = false;
        if (!isSourceUsable() || appendQueue.length === 0) return;
        const next = appendQueue.shift();
        try {
          appending = true;
          sourceBuffer.appendBuffer(next);
        } catch (e) {
          appending = false;
          if (!aborted) console.warn('[attachStreamToVideo] appendBuffer (updateend) error:', e?.message);
        }
      });

      try {
        const stream = await createDecryptedStream(fileId, opts);
        if (aborted) return;
        streamReader = stream.getReader();

        while (!aborted) {
          const { done, value } = await streamReader.read();
          if (done) {
            if (isSourceUsable()) {
              try {
                mediaSource.endOfStream();
              } catch (_) {}
            }
            resolve(cleanup);
            break;
          }
          if (!value || value.length === 0) continue;
          const buffer = value.buffer.byteLength === value.byteLength && value.byteOffset === 0
            ? value.buffer
            : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
          tryAppend(buffer);
        }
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

/**
 * Open decrypted file in new tab (blob URL).
 * @param {string} fileId
 * @param {string} [mimeType]
 * @param {{ useWorker?: boolean }} [opts]
 */
export async function openDecryptedInNewTab(fileId, mimeType, opts = {}) {
  const blob = await getDecryptedBlob(fileId, opts);
  const typedBlob = mimeType ? new Blob([blob], { type: mimeType }) : blob;
  const url = URL.createObjectURL(typedBlob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Create decrypted stream from download endpoint (rclone stream from MEGA).
 * @param {string} fileId
 * @param {{ useWorker?: boolean }} [opts]
 * @returns {Promise<ReadableStream<Uint8Array>>}
 */
export async function createDecryptedStreamFromDownload(fileId, opts = {}) {
  const { fileKey, masterIV, size } = await prepareDecryption(fileId);
  const sizeNum = Number(size);
  if (!Number.isFinite(sizeNum) || sizeNum < 0) throw new Error('Invalid file size for decryption.');

  const response = await fetchEncryptedStreamFromDownload(fileId);
  const encryptedStream = response.body;
  if (!encryptedStream) throw new Error('No response body for download.');

  const decryptionTransform = await createDecryptionTransform(fileKey, masterIV, sizeNum, opts);
  return encryptedStream.pipeThrough(decryptionTransform);
}

function sanitizeDownloadName(filename) {
  const name = (filename || 'download').replace(/[/\\?%*:|"<>]/g, '_').trim() || 'download';
  return name;
}

export function triggerSaveAs(blob, filename, mimeType) {
  const name = sanitizeDownloadName(filename);
  const typedBlob = mimeType ? new Blob([blob], { type: mimeType }) : blob;

  if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
    const ext = name.includes('.') ? '.' + name.split('.').pop() : '';
    window
      .showSaveFilePicker({
        suggestedName: name,
        types: mimeType && ext ? [{ description: 'File', accept: { [mimeType]: [ext] } }] : undefined
      })
      .then((handle) => handle.createWritable())
      .then((writable) => writable.write(typedBlob).then(() => writable.close()))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        console.error('[triggerSaveAs] showSaveFilePicker failed:', err);
        fallbackSaveAs(typedBlob, name);
      });
    return;
  }
  fallbackSaveAs(typedBlob, name);
}

function fallbackSaveAs(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Download file: fetch encrypted from download endpoint, decrypt, trigger Save As.
 * @param {string} fileId
 * @param {string} filename
 * @param {string} [mimeType]
 * @param {{ useWorker?: boolean }} [opts]
 */
export async function downloadDecryptedFile(fileId, filename, mimeType, opts = {}) {
  const decryptedStream = await createDecryptedStreamFromDownload(fileId, opts);
  const blob = await new Response(decryptedStream).blob();
  triggerSaveAs(blob, filename, mimeType);
}
