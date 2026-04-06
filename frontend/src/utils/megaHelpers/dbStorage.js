import { openDB } from 'idb';

const DB_NAME = 'DigiVault_Internal';
const STORE_NAME = 'session_keys';
const KEY_ALIAS = 'active_recovery_key';

/**
 * Initializes the IndexedDB for secure key storage.
 */
const dbPromise = openDB(DB_NAME, 1, {
  upgrade(db) {
    if (!db.objectStoreNames.contains(STORE_NAME)) {
      db.createObjectStore(STORE_NAME);
    }
  },
});

/**
 * Stores the unwrapped CryptoKey into IndexedDB.
 * @param {CryptoKey} recoveryKey - The non-extractable key.
 */
export const storeRecoveryKey = async (recoveryKey) => {
  try {
    const db = await dbPromise;
    await db.put(STORE_NAME, recoveryKey, KEY_ALIAS);
    console.log("Recovery key securely seated in IndexedDB.");
    return true;
  } catch (error) {
    console.error("Failed to store recovery key:", error);
    throw new Error("Local storage failed. Security handshake incomplete.");
  }
};

/**
 * Retrieves the Recovery Key for file decryption.
 */
export const getRecoveryKey = async () => {
  const db = await dbPromise;
  const key = await db.get(STORE_NAME, KEY_ALIAS);
  if (!key) throw new Error("Vault is locked. No session key found.");
  return key;
};

/**
 * Clears the session keys (Logout).
 */
export const clearVaultSession = async () => {
  const db = await dbPromise;
  await db.delete(STORE_NAME, KEY_ALIAS);
};