/**
 * decryptionWorker.js - Hardware-accelerated AES-GCM decryption
 */

let cryptoKey = null;

self.onmessage = async (e) => {
  const { type, keyJwk, encrypted, iv } = e.data;

  try {
    if (type === 'init') {
      cryptoKey = await self.crypto.subtle.importKey(
        'jwk',
        keyJwk,
        { name: 'AES-GCM' },
        false,
        ['decrypt']
      );
      return self.postMessage({ type: 'inited' });
    }

    if (type === 'decrypt') {
      if (!cryptoKey) throw new Error('Worker not initialized with key');

      const decrypted = await self.crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: new Uint8Array(iv),
          tagLength: 128 // 128 bits = 16 bytes (matches +16 tag per chunk)
        },
        cryptoKey,
        encrypted
      );

      self.postMessage({ type: 'decrypted', decrypted }, [decrypted]);
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message });
  }
};
