/**
 * Global worker pool for decryption. Create workers once at app level to avoid
 * thread-creation overhead and stuttering.
 */

const POOL_SIZE = typeof navigator !== 'undefined' ? Math.min(navigator.hardwareConcurrency || 4, 4) : 4;
let pool = [];

/**
 * Returns the worker pool, creating and initializing with keyJwk if empty.
 * Call this at stream start; call terminatePool() when the stream ends.
 * @param {object} keyJwk - JWK for the file key
 * @returns {Promise<Worker[]>}
 */
export async function getWorkerPool(keyJwk) {
  if (pool.length === 0) {
    pool = Array.from({ length: POOL_SIZE }, () =>
      new Worker(new URL('./decryptionWorker.js', import.meta.url), { type: 'module' })
    );
  }
  await initPool(keyJwk);
  return pool;
}

/**
 * Initialize all workers in the pool with the given key.
 * @param {object} keyJwk - JWK for the file key
 * @returns {Promise<void>}
 */
export function initPool(keyJwk) {
  if (pool.length === 0) return Promise.resolve();
  return Promise.all(
    pool.map(
      (w) =>
        new Promise((resolve, reject) => {
          const handler = (e) => {
            w.removeEventListener('message', handler);
            w.removeEventListener('error', errHandler);
            if (e.data?.type === 'inited') resolve();
            else if (e.data?.type === 'error') reject(new Error(e.data.message));
            else reject(new Error('Worker init failed'));
          };
          const errHandler = () => {
            w.removeEventListener('message', handler);
            w.removeEventListener('error', errHandler);
            reject(new Error('Worker failed to load'));
          };
          w.addEventListener('message', handler);
          w.addEventListener('error', errHandler);
          w.postMessage({ type: 'init', keyJwk });
        })
    )
  );
}

/**
 * Terminate all workers and clear the pool so the next getWorkerPool() creates fresh workers.
 */
export function terminatePool() {
  pool.forEach((w) => {
    try {
      w.terminate();
    } catch (_) {}
  });
  pool = [];
}
