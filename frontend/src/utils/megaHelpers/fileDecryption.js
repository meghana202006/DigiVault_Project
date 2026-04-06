/**
 * File decryption helpers: fetch metadata (wrapped key + IV), get master key, unwrap file key.
 * Used before streaming/decrypting a file. Master key stays in browser (IndexedDB).
 */

import axiosInstance from '../axiosInstance';
import { getMasterKey } from './deriveMasterKey';

/** Normalize file id to 24-char hex string for API (handles string or { $oid } from some APIs). */
function normalizeFileId(fileId) {
  if (fileId == null) return '';
  if (typeof fileId === 'string') return fileId.trim();
  if (typeof fileId?.$oid === 'string') return fileId.$oid.trim();
  return String(fileId).trim();
}

/**
 * Fetch file security metadata from the API.
 * Backend returns security.wrappedKey and security.masterIV as number arrays; convert for Web Crypto.
 * @param {string} fileId - File _id (string or object with $oid)
 * @returns {Promise<{ wrappedKeyBuffer: ArrayBuffer, masterIV: Uint8Array, size: number }>}
 */
export async function getFileSecurityInfo(fileId) {
  const id = normalizeFileId(fileId);
  if (!id || id.length !== 24 || !/^[a-fA-F0-9]{24}$/.test(id)) {
    throw new Error('Invalid file ID for metadata.');
  }
  const response = await axiosInstance.get(`/files/metadata/${id}`);
  const { security, size } = response.data;

  const wrappedKey = security?.wrappedKey ?? [];
  const masterIVArr = security?.masterIV ?? [];

  if (!Array.isArray(wrappedKey) || wrappedKey.length === 0) {
    throw new Error('File metadata missing wrapped key.');
  }
  if (!Array.isArray(masterIVArr) || masterIVArr.length !== 12) {
    throw new Error('File metadata missing or invalid master IV (expected 12 bytes).');
  }

  const wrappedKeyBuffer = new Uint8Array(wrappedKey).buffer;
  const masterIV = new Uint8Array(masterIVArr);

  return { wrappedKeyBuffer, masterIV, size: size ?? 0 };
}

/**
 * Re-export for callers that only need the master key (e.g. from this module).
 * The master key is stored in IndexedDB (DigiVault_Security) and never leaves the browser.
 */
export { getMasterKey };

/**
 * Load security metadata and master key, then unwrap the file key with AES-GCM.
 * Use the returned fileKey + masterIV/size for decryption (e.g. stream decryption).
 * @param {string} fileId - File _id
 * @returns {Promise<{ fileKey: CryptoKey, masterIV: Uint8Array, size: number }>}
 */
export async function prepareDecryption(fileId) {
  const { wrappedKeyBuffer, masterIV, size } = await getFileSecurityInfo(fileId);
  const masterKey = await getMasterKey();

  const fileKey = await window.crypto.subtle.unwrapKey(
    'raw',
    wrappedKeyBuffer,
    masterKey,
    { name: 'AES-GCM', iv: masterIV },
    { name: 'AES-GCM', length: 256 },
    true,
    ['decrypt']
  );

  return { fileKey, masterIV, size };
}
