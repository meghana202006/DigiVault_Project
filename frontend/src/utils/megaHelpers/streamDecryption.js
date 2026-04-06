/**
 * Stream decryption: fetch encrypted file from backend, decrypt chunk-by-chunk in a TransformStream.
 * Chunk sizes and IV derivation match fileEncryption.js and backend streamEncryptedFromMegaController.
 */

import { getApiBaseURL, ensureValidToken } from '../axiosInstance';
import { prepareDecryption } from './fileDecryption';
import { getChunkIV } from './fileEncryption';

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

/**
 * Get plain chunk size for a given file size. Must match backend and fileEncryption.js.
 * @param {number} fileSize - Original file size in bytes
 * @returns {number} Chunk size in bytes (5MB, 10MB, or 20MB)
 */
export function getChunkSizeForFileSize(fileSize) {
  if (fileSize >= SIZE_600_MB) return 20 * MB;
  if (fileSize > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

/**
 * Fetch encrypted stream from backend and return a ReadableStream of encrypted bytes.
 * Uses Bearer token from localStorage (same as axiosInstance).
 * @param {string} fileId - File _id
 * @returns {Promise<Response>} Fetch response; use response.body as the encrypted stream
 */
export async function fetchEncryptedStream(fileId) {
  await ensureValidToken();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (!token) throw new Error('Not authenticated. Please log in again.');

  const url = `${getApiBaseURL()}/files/stream-encrypted/${fileId}`;
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(response.status === 401 ? 'Session expired. Please log in again.' : errText || `Stream failed: ${response.status}`);
  }
  return response;
}

/**
 * Build a TransformStream that accumulates encrypted chunks (chunkSize + 16 bytes each),
 * decrypts each with AES-GCM using the per-chunk IV, and enqueues plain bytes.
 * Flush decrypts the final (possibly smaller) chunk.
 * @param {CryptoKey} fileKey - Unwrapped file key from prepareDecryption
 * @param {Uint8Array} masterIV - Master IV from metadata
 * @param {number} fileSize - Original file size (used only for chunk size)
 * @returns {TransformStream<Uint8Array, Uint8Array>}
 */
export function createDecryptionTransform(fileKey, masterIV, fileSize) {
  const sizeNum = Number(fileSize) || 0;
  const chunkSize = getChunkSizeForFileSize(sizeNum);
  const encryptedChunkSize = chunkSize + 16;

  let chunkIndex = 0;
  let buffer = new Uint8Array(0);

  return new TransformStream({
    async transform(chunk, controller) {
      const newBuffer = new Uint8Array(buffer.length + chunk.length);
      newBuffer.set(buffer);
      newBuffer.set(chunk, buffer.length);
      buffer = newBuffer;

      while (buffer.length >= encryptedChunkSize) {
        const encryptedBlock = buffer.slice(0, encryptedChunkSize);
        buffer = buffer.slice(encryptedChunkSize);

        const currentIV = getChunkIV(masterIV, chunkIndex);
        // Copy to a new ArrayBuffer so decrypt sees exactly these bytes (no shared-buffer quirks)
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
 * Full pipeline: prepare decryption (metadata + unwrap key), fetch encrypted stream,
 * pipe through decryption transform. Returns a ReadableStream of decrypted bytes.
 * @param {string} fileId - File _id
 * @returns {Promise<ReadableStream<Uint8Array>>}
 */
export async function createDecryptedStream(fileId) {
  const { fileKey, masterIV, size } = await prepareDecryption(fileId);
  const sizeNum = Number(size);
  if (!Number.isFinite(sizeNum) || sizeNum < 0) {
    throw new Error('Invalid file size for decryption.');
  }
  const response = await fetchEncryptedStream(fileId);
  const encryptedStream = response.body;

  if (!encryptedStream) throw new Error('No response body for stream.');

  const decryptionTransform = createDecryptionTransform(fileKey, masterIV, sizeNum);
  return encryptedStream.pipeThrough(decryptionTransform);
}

/**
 * Consume the decrypted stream as a Blob (e.g. for viewing or downloading).
 * @param {string} fileId - File _id
 * @returns {Promise<Blob>}
 */
export async function getDecryptedBlob(fileId) {
  const decryptedStream = await createDecryptedStream(fileId);
  return await new Response(decryptedStream).blob();
}

/**
 * Open the decrypted file in a new tab (e.g. for images/PDFs). Uses blob URL.
 * @param {string} fileId - File _id
 * @param {string} [mimeType] - Optional MIME type for the blob (from file metadata for correct display)
 */
export async function openDecryptedInNewTab(fileId, mimeType) {
  const blob = await getDecryptedBlob(fileId);
  const typedBlob = mimeType ? new Blob([blob], { type: mimeType }) : blob;
  const url = URL.createObjectURL(typedBlob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Fetch encrypted stream from the download endpoint (rclone stream from MEGA).
 * @param {string} fileId - File _id
 * @returns {Promise<Response>}
 */
export async function fetchEncryptedStreamFromDownload(fileId) {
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
 * Create decrypted stream from the download endpoint (fetch + decrypt pipeline).
 * @param {string} fileId - File _id
 * @returns {Promise<ReadableStream<Uint8Array>>}
 */
export async function createDecryptedStreamFromDownload(fileId) {
  const { fileKey, masterIV, size } = await prepareDecryption(fileId);
  const sizeNum = Number(size);
  if (!Number.isFinite(sizeNum) || sizeNum < 0) {
    throw new Error('Invalid file size for decryption.');
  }
  const response = await fetchEncryptedStreamFromDownload(fileId);
  const encryptedStream = response.body;
  if (!encryptedStream) throw new Error('No response body for download.');
  const decryptionTransform = createDecryptionTransform(fileKey, masterIV, sizeNum);
  return encryptedStream.pipeThrough(decryptionTransform);
}

/**
 * Sanitize filename for download (remove path and invalid chars).
 * @param {string} filename
 * @returns {string}
 */
function sanitizeDownloadName(filename) {
  const name = (filename || 'download').replace(/[/\\?%*:|"<>]/g, '_').trim() || 'download';
  return name;
}

/**
 * Trigger browser "Save As" using File System Access API when available (shows dialog),
 * otherwise fallback to <a download> click.
 * @param {Blob} blob - Decrypted file content
 * @param {string} filename - Suggested filename (e.g. file.originalName)
 * @param {string} [mimeType] - Optional MIME type for the saved file
 */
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
      .then((writable) => {
        return writable.write(typedBlob).then(() => writable.close());
      })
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
 * Download file: fetch encrypted stream from backend, decrypt, then trigger Save As dialog.
 * Uses the download endpoint (rclone stream from MEGA).
 * @param {string} fileId - File _id
 * @param {string} filename - Suggested filename (e.g. file.name or file.originalName)
 * @param {string} [mimeType] - Optional MIME type for the saved file (from file.mimeType)
 */
export async function downloadDecryptedFile(fileId, filename, mimeType) {
  const decryptedStream = await createDecryptedStreamFromDownload(fileId);
  const blob = await new Response(decryptedStream).blob();
  triggerSaveAs(blob, filename, mimeType);
}
