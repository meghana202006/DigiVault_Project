/**
 * Private vault unlock: exponential-style lockouts after repeated wrong passwords.
 * After 5th wrong attempt → 5 min pause; 6th → 15 min; 7th+ → 1 hour.
 * Successful unlock clears the streak. Keys use Redis (same instance as redisCache).
 */
const { redis } = require('./redisCache');

const K_FAIL = (uid) => `vault:unlock:failures:${uid}`;
const K_BLOCK = (uid) => `vault:unlock:blocked:${uid}`;

/** Idle streak expires so old failures do not accumulate forever */
const FAILURE_STREAK_TTL_SEC = Number(process.env.VAULT_UNLOCK_FAIL_STREAK_TTL_SEC || 48 * 3600);

function blockSecondsForFailureCount(n) {
  if (n >= 7) return 3600;
  if (n === 6) return 15 * 60;
  if (n === 5) return 5 * 60;
  return 0;
}

function humanDuration(seconds) {
  if (seconds >= 3600) {
    const h = Math.ceil(seconds / 3600);
    return h === 1 ? '1 hour' : `${h} hours`;
  }
  const m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? '1 minute' : `${m} minutes`;
}

function lockoutMessage(failureCount, blockSec) {
  const dur = humanDuration(blockSec);
  if (failureCount >= 7) {
    return `Wrong private vault password (${failureCount} attempts). For your security, further unlock attempts are paused for about ${dur}. Wait until the timer ends, then try again or use account recovery if you forgot this password.`;
  }
  if (failureCount === 6) {
    return `Wrong private vault password (6 attempts). Further unlock attempts are paused for about ${dur}. This protects your private files from password guessing.`;
  }
  return `Wrong private vault password (5 attempts). Further unlock attempts are paused for about ${dur}. Double-check your private password or wait and try again.`;
}

/**
 * @returns {{ failureCount: number, blockSeconds: number }}
 */
async function recordFailedVaultUnlock(userId) {
  const uid = String(userId);
  const kf = K_FAIL(uid);
  const kb = K_BLOCK(uid);
  const n = await redis.incr(kf);
  if (n === 1) {
    await redis.expire(kf, FAILURE_STREAK_TTL_SEC);
  }
  const blockSec = blockSecondsForFailureCount(n);
  if (blockSec > 0) {
    const until = Date.now() + blockSec * 1000;
    await redis.set(kb, String(until), 'EX', blockSec);
  }
  return { failureCount: n, blockSeconds: blockSec };
}

async function clearVaultUnlockBackoff(userId) {
  const uid = String(userId);
  await redis.del(K_FAIL(uid), K_BLOCK(uid));
}

/**
 * Remaining lockout in seconds, or 0 if not blocked.
 */
async function getVaultUnlockLockoutRemainingSec(userId) {
  const raw = await redis.get(K_BLOCK(String(userId)));
  if (!raw) return 0;
  const until = Number(raw);
  if (!Number.isFinite(until)) return 0;
  const left = Math.ceil((until - Date.now()) / 1000);
  return left > 0 ? left : 0;
}

/**
 * Express middleware: run after requireAuth. Returns 429 if user is in a lockout window.
 */
async function vaultUnlockBackoffGuard(req, res, next) {
  const userId = req.user?.id || req.user?._id;
  if (!userId) return next();
  try {
    const retryAfterSec = await getVaultUnlockLockoutRemainingSec(userId);
    if (retryAfterSec > 0) {
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        blockedBy: 'rateLimit',
        code: 'RATE_LIMIT_VAULT_UNLOCK',
        reason: 'vaultPrivatePassword',
        alertTitle: 'Private vault — unlock paused',
        retryAfterSeconds: retryAfterSec,
        message: `Too many wrong private vault passwords recently. Try again in about ${humanDuration(retryAfterSec)}. File browsing and the rest of your account are not affected — only unlocking the private section is paused.`,
      });
    }
  } catch (e) {
    console.error('[vaultUnlockBackoffGuard]', e);
  }
  return next();
}

module.exports = {
  recordFailedVaultUnlock,
  clearVaultUnlockBackoff,
  getVaultUnlockLockoutRemainingSec,
  vaultUnlockBackoffGuard,
  lockoutMessage,
  humanDuration,
};
