/**
 * Optimal stream decrypter: uses a ReadableStream to process encrypted data in real-time.
 * Keeps RAM low (only a few MB regardless of file size) and allows the user to see results quickly.
 * Use with the rclone stream endpoint: GET /api/files/stream-encrypted-rclone/:id
 *
 * This file is separate from streamDecryption.js; the existing implementation is unchanged.
 */

import { getChunkIV } from './fileEncryption';
import { prepareDecryption } from './fileDecryption';
import { getApiBaseURL, ensureValidToken } from '../axiosInstance';

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

/**
 * Get original (plain) chunk size for a given file size. Must match backend and fileEncryption.js.
 * @param {number} fileSize - Plaintext file size in bytes
 * @returns {number} Chunk size in bytes (5MB, 10MB, or 20MB)
 */
function getOriginalChunkSize(fileSize) {
  if (fileSize >= SIZE_600_MB) return 20 * MB;
  if (fileSize > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

/**
 * Decrypts a stream from the rclone backend in real-time using a ReadableStream.
 * Low memory: only buffers up to one encrypted chunk at a time.
 *
 * @param {ReadableStream<Uint8Array>} encryptedStream - The stream from fetch (e.g. response.body)
 * @param {CryptoKey} fileKey - The unwrapped AES-GCM file key
 * @param {Uint8Array} masterIV - The master IV from metadata (12 bytes)
 * @param {number} fileSize - Plaintext file size in bytes
 * @returns {ReadableStream<Uint8Array>} A ReadableStream of decrypted bytes
 */
export function decryptStream(encryptedStream, fileKey, masterIV, fileSize) {
  const sizeNum = Number(fileSize) || 0;
  const originalChunkSize = getOriginalChunkSize(sizeNum);
  const encryptedChunkSize = originalChunkSize + 16;

  const reader = encryptedStream.getReader();
  let buffer = new Uint8Array(0);
  let chunkIndex = 0;

  return new ReadableStream({
    async pull(controller) {
      while (true) {
        const { done, value } = await reader.read();

        if (value && value.length > 0) {
          const newBuffer = new Uint8Array(buffer.length + value.length);
          newBuffer.set(buffer);
          newBuffer.set(value, buffer.length);
          buffer = newBuffer;
        }

        while (buffer.length >= encryptedChunkSize || (done && buffer.length > 0)) {
          const isLastChunk = done && buffer.length <= encryptedChunkSize;
          const currentSize = isLastChunk ? buffer.length : encryptedChunkSize;
          const chunkToDecrypt = buffer.slice(0, currentSize);
          buffer = buffer.slice(currentSize);

          try {
            const iv = getChunkIV(masterIV, chunkIndex);
            const decrypted = await window.crypto.subtle.decrypt(
              { name: 'AES-GCM', iv },
              fileKey,
              chunkToDecrypt
            );
            controller.enqueue(new Uint8Array(decrypted));
            chunkIndex++;
          } catch (err) {
            controller.error(new Error('Decryption failed: integrity check error.'));
            return;
          }

          if (isLastChunk) break;
        }

        if (done) {
          controller.close();
          break;
        }
        if (buffer.length < encryptedChunkSize) break;
      }
    },
    cancel() {
      reader.cancel();
    }
  });
}

/**
 * Fetch encrypted stream from the rclone backend (stream-encrypted-rclone).
 * @param {string} fileId - File _id
 * @returns {Promise<Response>} Fetch response; use response.body as the encrypted stream
 */
export async function fetchEncryptedStreamRclone(fileId) {
  await ensureValidToken();
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (!token) throw new Error('Not authenticated. Please log in again.');

  const url = `${getApiBaseURL()}/files/stream-encrypted-rclone/${fileId}`;
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(
      response.status === 401 ? 'Session expired. Please log in again.' : errText || `Stream failed: ${response.status}`
    );
  }
  return response;
}

/**
 * Full pipeline: prepare decryption (metadata + unwrap key), fetch from rclone endpoint,
 * decrypt stream in real-time. Returns a ReadableStream of decrypted bytes.
 *
 * @param {string} fileId - File _id
 * @returns {Promise<ReadableStream<Uint8Array>>}
 */
export async function createDecryptedStreamRclone(fileId) {
  const { fileKey, masterIV, size } = await prepareDecryption(fileId);
  const sizeNum = Number(size);
  if (!Number.isFinite(sizeNum) || sizeNum < 0) {
    throw new Error('Invalid file size for decryption.');
  }
  const response = await fetchEncryptedStreamRclone(fileId);
  const encryptedStream = response.body;
  if (!encryptedStream) throw new Error('No response body for stream.');
  return decryptStream(encryptedStream, fileKey, masterIV, sizeNum);
}

/**
 * Download and decrypt a file using the rclone stream; saves as a blob and triggers download.
 *
 * @param {string} fileId - File _id
 * @param {string} [downloadName] - Suggested filename for the download (e.g. from file metadata)
 * @returns {Promise<void>}
 */
export async function downloadAndDecrypt(fileId, downloadName = 'decrypted_file.dat') {
  const decryptedStream = await createDecryptedStreamRclone(fileId);
  const blob = await new Response(decryptedStream).blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName;
  a.click();
  setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
}

/**
 * Consume the decrypted rclone stream as a Blob (e.g. for viewing or downloading).
 *
 * @param {string} fileId - File _id
 * @returns {Promise<Blob>}
 */
export async function getDecryptedBlobRclone(fileId) {
  const decryptedStream = await createDecryptedStreamRclone(fileId);
  return await new Response(decryptedStream).blob();
}

/**
 * Open the decrypted file in a new tab (e.g. for images/PDFs). Uses rclone stream + optimal decrypter.
 *
 * @param {string} fileId - File _id
 * @param {string} [mimeType] - Optional MIME type for the blob
 */
export async function openDecryptedInNewTabRclone(fileId, mimeType) {
  const blob = await getDecryptedBlobRclone(fileId);
  const typedBlob = mimeType ? new Blob([blob], { type: mimeType }) : blob;
  const url = URL.createObjectURL(typedBlob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
