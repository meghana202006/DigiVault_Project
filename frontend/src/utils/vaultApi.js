import axiosInstance from './axiosInstance';

/**
 * GET /api/vault/status
 * Returns { hasPrivateVault: boolean }
 */
export async function getVaultStatus() {
  const res = await axiosInstance.get('/vault/status');
  return res.data;
}

/**
 * POST /api/vault/setup
 * Body: { privatePassword: string, securityHint: string } (hint required, min 3 chars)
 */
export async function vaultSetup(body) {
  const res = await axiosInstance.post('/vault/setup', body);
  return res.data;
}

/**
 * POST /api/vault/verify
 * Body: { privatePassword: string }
 */
export async function vaultVerify(body) {
  const res = await axiosInstance.post('/vault/verify', body);
  return res.data;
}

/**
 * POST /api/vault/lock
 * Clears the HttpOnly vault cookie (server-side lock).
 */
export async function vaultLock() {
  const res = await axiosInstance.post('/vault/lock');
  return res.data;
}
