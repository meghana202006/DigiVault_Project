/**
 * Re-wrap the same recovery AES-GCM key with a new master key derived from newPassword.
 * Used when changing account password while keeping file encryption working.
 */
import { generateRandomSalt } from './megaHelpers/saltGenerator';
import { deriveMasterKey } from './megaHelpers/genMasterKey';

/**
 * @param {CryptoKey} recoveryKey - Unwrapped recovery key (from IndexedDB after login)
 * @param {string} newPassword
 * @returns {Promise<{ security: { salt: number[], recoveryVault: number[], vaultIv: number[] }, rawKeyArray: number[] }>}
 */
export async function rekeyVaultWithRecoveryCryptoKey(recoveryKey, newPassword) {
  const newSalt = generateRandomSalt();
  const newMasterKey = await deriveMasterKey(newPassword.trim(), newSalt);
  const newVaultIv = crypto.getRandomValues(new Uint8Array(12));
  const wrappedVaultBuffer = await crypto.subtle.wrapKey(
    'raw',
    recoveryKey,
    newMasterKey,
    { name: 'AES-GCM', iv: newVaultIv }
  );
  const rawBuf = await crypto.subtle.exportKey('raw', recoveryKey);
  return {
    security: {
      salt: Array.from(newSalt),
      recoveryVault: Array.from(new Uint8Array(wrappedVaultBuffer)),
      vaultIv: Array.from(newVaultIv),
    },
    rawKeyArray: Array.from(new Uint8Array(rawBuf)),
  };
}

/**
 * @param {Uint8Array} rawKeyBytes - From recovery certificate
 * @param {string} newPassword
 */
export async function rekeyVaultFromRawRecoveryBytes(rawKeyBytes, newPassword) {
  const keyToWrap = await crypto.subtle.importKey(
    'raw',
    rawKeyBytes,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']
  );
  return rekeyVaultWithRecoveryCryptoKey(keyToWrap, newPassword);
}
