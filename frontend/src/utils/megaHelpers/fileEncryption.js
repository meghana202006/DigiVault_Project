/**
 * Fast file encryption using Web Workers (hardware-accelerated AES-GCM in separate threads).
 * Chunk size: 5MB (≤100MB), 10MB (100–600MB), 20MB (≥600MB). Same for all types (docx, video, image, etc.).
 * Video playback uses a separate 500 KB / 750 KB delivery cycle in the Service Worker (MediaSource) only.
 * Upload: POST /api/files/upload only (chunked multipart with chunkedData). Status: GET /api/files/status/:fileId.
 */

import axiosInstance from "../axiosInstance";

const UPLOAD_CONCURRENCY = 6;
const MAX_WORKERS = 4;
/** First N chunks carry metadata so the server can start MEGA from whichever arrives first (First-Arrival Initialization). */
const METADATA_CHUNK_LIMIT = 3;

/** Derive per-chunk IV from master IV; must match backend/decryption. Exported for stream decryption. */
export function getChunkIV(masterIV, chunkIndex) {
  const chunkIV = new Uint8Array(masterIV);
  const view = new DataView(chunkIV.buffer);
  const currentCounter = view.getUint32(8);
  view.setUint32(8, currentCounter + chunkIndex);
  return chunkIV;
}

/** Upload one chunk to POST /api/files/upload (only upload route used). */
const uploadChunk = async (
  encryptedChunk,
  fileId,
  chunkIndex,
  masterIV,
  isLastChunk,
  wrappedKey,
  metadata,
  totalEncryptedSize
) => {
  const formData = new FormData();
  formData.append('fileId', fileId);
  formData.append('chunkId', chunkIndex);
  formData.append('isLastChunk', isLastChunk);

  if (chunkIndex < METADATA_CHUNK_LIMIT && metadata) {
    formData.append('sectionType', metadata.sectionType);
    if (metadata.parentPath) formData.append('parentPath', metadata.parentPath);
    if (totalEncryptedSize != null) formData.append('totalSize', totalEncryptedSize);
    if (masterIV) formData.append('masterIV', btoa(String.fromCharCode(...masterIV)));
    if (wrappedKey) formData.append('wrappedKey', btoa(String.fromCharCode(...new Uint8Array(wrappedKey))));
    formData.append('metadata', JSON.stringify(metadata));
  }

  formData.append('chunkedData', new Blob([encryptedChunk], { type: 'application/octet-stream' }));

  const response = await axiosInstance.post('/files/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 600000
  });
  return response.data;
};

/**
 * Poll GET /files/status/:fileId until the backend (BullMQ worker or in-process job) has finished
 * the MEGA transfer. Keeps the upload "alive" until the file is confirmed in MEGA.
 */
async function waitForFinalSync(fileId, onProgress) {
  const POLL_INTERVAL_MS = 800;
  const MAX_ATTEMPTS = 450; // ~6 min at 800ms
  let lastProgress = 50;
  onProgress?.(lastProgress);

  for (let attempts = 0; attempts < MAX_ATTEMPTS; attempts++) {
    try {
      const response = await axiosInstance.get(`/files/status/${fileId}`);
      const { status, file, error, progress } = response.data;

      if (status === 'completed') {
        onProgress?.(100);
        return file;
      }
      if (status === 'error') {
        throw new Error(error || 'Server-to-MEGA transfer failed.');
      }

      const progressNum = typeof progress === 'number' ? progress : null;
      if (progressNum !== null && (status === 'uploading' || status === 'processing')) {
        lastProgress = Math.max(lastProgress, Math.min(99, progressNum));
        onProgress?.(lastProgress);
      } else {
        const fallback = 50 + Math.min(Math.floor(attempts / 4), 49);
        lastProgress = Math.max(lastProgress, fallback);
        onProgress?.(lastProgress);
      }
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    } catch (err) {
      if (err.response?.status === 404) {
        await new Promise((r) => setTimeout(r, 1000));
      } else {
        throw err;
      }
    }
  }
  throw new Error('Upload timed out during final sync.');
}

/**
 * Encrypt one chunk in a worker. Worker must already be initialised with rawKey.
 */
function encryptInWorker(worker, file, masterIV, chunkIndex, currentChunkSize) {
  const start = chunkIndex * currentChunkSize;
  const end = Math.min(start + currentChunkSize, file.size);
  return file.slice(start, end).arrayBuffer().then((chunkBuffer) => {
    return new Promise((resolve, reject) => {
      const handler = (e) => {
        worker.removeEventListener('message', handler);
        const d = e.data;
        if (d.type === 'success') resolve(d.encryptedBuffer);
        else reject(new Error(d.message || d.error || 'Encryption failed'));
      };
      worker.addEventListener('message', handler);
      worker.postMessage(
        {
          type: 'encrypt',
          chunk: chunkBuffer,
          currentIV: Array.from(getChunkIV(masterIV, chunkIndex)),
          chunkIndex
        },
        [chunkBuffer]
      );
    });
  });
}

/**
 * Run one worker over its assigned chunk indices; write results into encryptedChunks
 * and resolve the corresponding chunkResolvers so upload can start as soon as each chunk is ready.
 */
async function runWorker(worker, indices, file, masterIV, currentChunkSize, encryptedChunks, chunkResolvers) {
  for (const i of indices) {
    const enc = await encryptInWorker(worker, file, masterIV, i, currentChunkSize);
    encryptedChunks[i] = enc;
    if (chunkResolvers && chunkResolvers[i]) chunkResolvers[i]();
  }
}

export async function encryptFile(file, masterKey, section, onProgress, displayName, options = {}) {
  const MB = 1024 * 1024;
  const SIZE_100_MB = 100 * MB;
  const SIZE_600_MB = 600 * MB;
  let currentChunkSize;
  if (file.size >= SIZE_600_MB) {
    currentChunkSize = 20 * MB;
  } else if (file.size > SIZE_100_MB) {
    currentChunkSize = 10 * MB;
  } else {
    currentChunkSize = 5 * MB;
  }

  const totalChunks = Math.ceil(file.size / currentChunkSize);
  const totalEncryptedSize = file.size + totalChunks * 16;

  const fileKey = await window.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]
  );
  const masterIV = window.crypto.getRandomValues(new Uint8Array(12));
  const wrappedKey = await window.crypto.subtle.wrapKey(
    "raw", fileKey, masterKey, { name: "AES-GCM", iv: masterIV }
  );

  const rawKey = await window.crypto.subtle.exportKey("raw", fileKey);

  const fileId = crypto.randomUUID();
  // Use only the filename (strip any path like C:\fakepath\ or /path/) so backend never sees a "local path"
  const safeName = (displayName != null && String(displayName).trim() !== '')
    ? String(displayName).replace(/^.*[/\\]/, '').trim()
    : (file.name ? String(file.name).replace(/^.*[/\\]/, '').trim() : 'file');
  const metadata = {
    name: safeName || 'file',
    size: file.size,
    type: file.type,
    sectionType: section,
    parentPath: options?.parentPath || '',
    ...(options?.scanToken ? { scanToken: options.scanToken } : {})
  };

  const workerCount = Math.min(MAX_WORKERS, navigator.hardwareConcurrency || 4, totalChunks);
  const workers = Array.from({ length: workerCount }, () =>
    new Worker(new URL('./encrypt.worker.js', import.meta.url))
  );

  try {
    await Promise.all(workers.map((worker) => {
      return new Promise((resolve, reject) => {
        const handler = (e) => {
          worker.removeEventListener('message', handler);
          if (e.data.type === 'ready') resolve();
          else if (e.data.type === 'error') reject(new Error(e.data.message));
        };
        worker.addEventListener('message', handler);
        worker.postMessage({ type: 'init', rawKey });
      });
    }));

    const encryptedChunks = new Array(totalChunks);
    const chunkResolvers = new Array(totalChunks);
    const chunkPromises = Array.from({ length: totalChunks }, (_, i) => new Promise((r) => { chunkResolvers[i] = r; }));
    const indicesPerWorker = Array.from({ length: workerCount }, () => []);
    for (let i = 0; i < totalChunks; i++) {
      indicesPerWorker[i % workerCount].push(i);
    }

    let uploadedCount = 0;
    const uploadChunkAtIndex = async (i) => {
      await uploadChunk(
        encryptedChunks[i],
        fileId,
        i,
        i < METADATA_CHUNK_LIMIT ? masterIV : null,
        i === totalChunks - 1,
        i < METADATA_CHUNK_LIMIT ? wrappedKey : null,
        i < METADATA_CHUNK_LIMIT ? metadata : null,
        i < METADATA_CHUNK_LIMIT ? totalEncryptedSize : undefined
      ).catch((err) => {
        console.error(`Upload error at chunk ${i}:`, err);
        throw new Error(err.response?.data?.message || `Upload failed at chunk ${i}`);
      });
      uploadedCount++;
      onProgress?.(Math.round((uploadedCount / totalChunks) * 50));
    };

    const runWorkersPromise = Promise.all(
      workers.map((w, idx) => runWorker(w, indicesPerWorker[idx], file, masterIV, currentChunkSize, encryptedChunks, chunkResolvers))
    );

    const concurrency = Math.min(UPLOAD_CONCURRENCY, totalChunks);
    const uploadWorkers = Array.from({ length: concurrency }, (_, workerId) =>
      (async () => {
        for (let i = workerId; i < totalChunks; i += concurrency) {
          await chunkPromises[i];
          await uploadChunkAtIndex(i);
        }
      })()
    );

    await Promise.all([runWorkersPromise, ...uploadWorkers]);

    const finalFile = await waitForFinalSync(fileId, onProgress);
    onProgress?.(100);
    return { success: true, file: finalFile };
  } finally {
    workers.forEach((w) => w.terminate());
  }
}
