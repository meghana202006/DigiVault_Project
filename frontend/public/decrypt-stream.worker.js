/**
 * Decryption Queue worker: decrypts one cipher block at a time.
 * SW Prefetcher hands off "Chunk #N finished downloading" → we run SubtleCrypto.decrypt()
 * so the main thread can keep fetching Chunk N+1, N+2 (parallelism).
 */

let cryptoKey = null;
let masterIV = null;

function getChunkIV(masterIVBytes, chunkIndex) {
  const chunkIV = new Uint8Array(masterIVBytes);
  const view = new DataView(chunkIV.buffer);
  const currentCounter = view.getUint32(8);
  view.setUint32(8, currentCounter + chunkIndex);
  return chunkIV;
}

self.onmessage = async (e) => {
  const { type, keyJwk, masterIV: masterIVData, encrypted, chunkIndex } = e.data || {};

  try {
    if (type === 'init') {
      cryptoKey = await self.crypto.subtle.importKey(
        'jwk',
        keyJwk,
        { name: 'AES-GCM', length: 256 },
        true,
        ['decrypt']
      );
      masterIV = new Uint8Array(masterIVData);
      self.postMessage({ type: 'inited' });
      return;
    }

    if (type === 'decrypt') {
      if (!cryptoKey || !masterIV) throw new Error('Worker not inited');
      const iv = getChunkIV(masterIV, chunkIndex);
      const decrypted = await self.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        cryptoKey,
        encrypted
      );
      self.postMessage({ type: 'decrypted', chunkIndex, decrypted }, [decrypted]);
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
