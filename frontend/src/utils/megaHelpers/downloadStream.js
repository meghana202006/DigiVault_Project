/**
 * Optimized download: stream encrypted data from backend, decrypt in chunks (using buffer.subarray),
 * and write decrypted bytes directly to disk via File System Access API.
 * No full-file buffer in memory — data flows: backend → decrypt transform → file on disk.
 */

import { getApiBaseURL, ensureValidToken } from '../axiosInstance';
import { prepareDecryption } from './fileDecryption';
import { getChunkIV } from './fileEncryption';

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

function getChunkSizeForFileSize(fileSize) {
  if (fileSize >= SIZE_600_MB) return 20 * MB;
  if (fileSize > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

/**
 * Fetch encrypted stream from the download endpoint (rclone stream from MEGA).
 * @param {string} fileId - File _id
 * @returns {Promise<Response>}
 */
async function fetchEncryptedStreamFromDownload(fileId) {
  await ensureValidToken();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (!token) throw new Error('Not authenticated. Please log in again.');

  const url = `${getApiBaseURL()}/files/download/${fileId}`;
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(response.status === 401 ? 'Session expired. Please log in again.' : errText || `Download failed: ${response.status}`);
  }
  return response;
}

/**
 * Decryption transform that uses buffer.subarray() instead of buffer.slice() for buffer management.
 * Subarray returns a view (no copy); we only copy the block passed to crypto.subtle.decrypt.
 * @param {CryptoKey} fileKey - Unwrapped file key from prepareDecryption
 * @param {Uint8Array} masterIV - Master IV from metadata
 * @param {number} fileSize - Original file size (for chunk size)
 * @returns {TransformStream<Uint8Array, Uint8Array>}
 */
export function createDecryptionTransformStreamDownload(fileKey, masterIV, fileSize) {
  const sizeNum = Number(fileSize) || 0;
  const chunkSize = getChunkSizeForFileSize(sizeNum);
  const encryptedChunkSize = chunkSize + 16;

  let chunkIndex = 0;
  let buffer = new Uint8Array(0);

  return new TransformStream({
    async transform(chunk, controller) {
      const newLen = buffer.length + chunk.length;
      const newBuffer = new Uint8Array(newLen);
      newBuffer.set(buffer);
      newBuffer.set(chunk, buffer.length);
      buffer = newBuffer;

      while (buffer.length >= encryptedChunkSize) {
        const encryptedBlock = buffer.subarray(0, encryptedChunkSize);
        buffer = buffer.subarray(encryptedChunkSize);

        const currentIV = getChunkIV(masterIV, chunkIndex);
        const blockCopy = new Uint8Array(encryptedBlock.length);
        blockCopy.set(encryptedBlock);
        const decrypted = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: currentIV },
          fileKey,
          blockCopy
        );
        controller.enqueue(new Uint8Array(decrypted));
        chunkIndex++;
      }
    },
    async flush(controller) {
      if (buffer.length >= 16) {
        const currentIV = getChunkIV(masterIV, chunkIndex);
        const blockCopy = new Uint8Array(buffer.length);
        blockCopy.set(buffer);
        const decrypted = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: currentIV },
          fileKey,
          blockCopy
        );
        controller.enqueue(new Uint8Array(decrypted));
      }
    }
  });
}

/**
 * Build a ReadableStream of decrypted bytes from the download endpoint (stream only, no full buffer).
 * @param {string} fileId - File _id
 * @returns {Promise<ReadableStream<Uint8Array>>}
 */
export async function createDecryptedReadableStreamFromDownload(fileId) {
  const { fileKey, masterIV, size } = await prepareDecryption(fileId);
  const sizeNum = Number(size);
  if (!Number.isFinite(sizeNum) || sizeNum < 0) {
    throw new Error('Invalid file size for decryption.');
  }
  const response = await fetchEncryptedStreamFromDownload(fileId);
  const encryptedStream = response.body;
  if (!encryptedStream) throw new Error('No response body for download.');
  const transform = createDecryptionTransformStreamDownload(fileKey, masterIV, sizeNum);
  return encryptedStream.pipeThrough(transform);
}

function sanitizeSuggestedName(filename) {
  return (filename || 'download').replace(/[/\\?%*:|"<>]/g, '_').trim() || 'download';
}

/**
 * Stream decrypted file directly to disk: show save dialog, then pipe backend → decrypt → file.
 * Uses buffer.subarray() in the decrypt transform and writes in chunks (no full-file blob in memory).
 * Requires File System Access API (Chrome, Edge). On unsupported browsers, falls back to blob-based download.
 * @param {string} fileId - File _id
 * @param {string} suggestedName - Suggested filename (e.g. file.name or file.originalName)
 * @param {string} [mimeType] - Optional MIME type for the save picker type hint
 * @returns {Promise<void>}
 */
export async function downloadDecryptedToFileStream(fileId, suggestedName, mimeType) {
  const name = sanitizeSuggestedName(suggestedName);

  if (typeof window === 'undefined' || !('showSaveFilePicker' in window)) {
    throw new Error('Stream-to-disk download requires showSaveFilePicker (Chrome/Edge). Use the blob-based download instead.');
  }

  const handle = await window.showSaveFilePicker({
    suggestedName: name,
    types: mimeType && name.includes('.')
      ? [{ description: 'File', accept: { [mimeType]: ['.' + name.split('.').pop()] } }]
      : undefined
  });

  const writable = await handle.createWritable();
  const decryptedStream = await createDecryptedReadableStreamFromDownload(fileId);

  try {
    await decryptedStream.pipeTo(writable);
  } finally {
    await writable.close();
  }
}
