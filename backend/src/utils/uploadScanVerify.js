const path = require('path');
const { redis } = require('./redisCache');
const { verifyLog, verifyWarn } = require('./scanConsoleLog');

const UPLOAD_SCAN_PREFIX = 'uploadscan:';
const UPLOAD_SCAN_VERIFIED_PREFIX = 'upload:scanverified:';

function isUploadScanRequired() {
  return process.env.ENABLE_UPLOAD_SCAN === 'true' || process.env.ENABLE_UPLOAD_SCAN === '1';
}

function normalizeOriginalName(name) {
  const base = path
    .basename(String(name || '').replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\[\]]/g, '_')
    .trim();
  return base || 'file';
}

/**
 * Verify scan token for an upload chunk. Parallel metadata chunks share one fileId; only one
 * coroutine validates and deletes the token, others wait on the verified flag.
 */
async function verifyScanTokenForChunk({ fileId, userId, metadata }) {
  if (!isUploadScanRequired()) {
    return { ok: true };
  }

  const verifiedKey = UPLOAD_SCAN_VERIFIED_PREFIX + String(fileId);
  if ((await redis.get(verifiedKey)) === '1') {
    return { ok: true };
  }

  const token = metadata && metadata.scanToken;
  if (!token || typeof token !== 'string' || token.length > 128) {
    verifyWarn('chunk rejected: missing or invalid scanToken', { fileId: String(fileId).slice(0, 12) });
    return {
      ok: false,
      message: 'Upload requires a valid security scan. Please try again.',
      code: 'UPLOAD_SCAN_TOKEN_MISSING'
    };
  }

  const tokenKey = UPLOAD_SCAN_PREFIX + token;
  const processKey = `upload:scanproc:${token}:${fileId}`;
  const lockOk = await redis.set(processKey, '1', 'EX', 120, 'NX');

  if (!lockOk) {
    for (let i = 0; i < 100; i++) {
      if ((await redis.get(verifiedKey)) === '1') {
        return { ok: true };
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    verifyWarn('verify lock wait timed out', { fileId: String(fileId).slice(0, 12) });
    return {
      ok: false,
      message: 'Scan verification timed out. Please try uploading again.',
      code: 'UPLOAD_SCAN_TIMEOUT'
    };
  }

  try {
    const raw = await redis.get(tokenKey);
    if (!raw) {
      if ((await redis.get(verifiedKey)) === '1') {
        return { ok: true };
      }
      verifyWarn('invalid or expired scan token (Redis miss)', { fileId: String(fileId).slice(0, 12) });
      return {
        ok: false,
        message: 'Invalid or expired scan token. Scan the file again.',
        code: 'UPLOAD_SCAN_TOKEN_INVALID'
      };
    }

    let rec;
    try {
      rec = JSON.parse(raw);
    } catch {
      await redis.del(tokenKey);
      verifyWarn('corrupt scan token payload in Redis');
      return { ok: false, message: 'Invalid scan record.', code: 'UPLOAD_SCAN_CORRUPT' };
    }

    const uid = String(userId || '').trim();
    if (String(rec.userId) !== uid) {
      await redis.del(tokenKey);
      verifyWarn('user mismatch for scan token', { fileId: String(fileId).slice(0, 12) });
      return {
        ok: false,
        message: 'Scan token does not match this account.',
        code: 'UPLOAD_SCAN_USER_MISMATCH'
      };
    }

    const metaName = normalizeOriginalName(metadata.name);
    const recName = normalizeOriginalName(rec.originalName);
    if (metaName !== recName) {
      await redis.del(tokenKey);
      verifyWarn('name mismatch', { metaName, recName, fileId: String(fileId).slice(0, 12) });
      return {
        ok: false,
        message: 'File name does not match the scanned file.',
        code: 'UPLOAD_SCAN_NAME_MISMATCH'
      };
    }

    const metaSize = Number(metadata.size);
    const recSize = Number(rec.size);
    if (!Number.isFinite(metaSize) || metaSize !== recSize) {
      await redis.del(tokenKey);
      verifyWarn('size mismatch', { metaSize, recSize, fileId: String(fileId).slice(0, 12) });
      return {
        ok: false,
        message: 'File size does not match the scanned file.',
        code: 'UPLOAD_SCAN_SIZE_MISMATCH'
      };
    }

    await redis.set(verifiedKey, '1', 'EX', 3600);
    await redis.del(tokenKey);
    verifyLog('scan token accepted for encrypted upload', {
      fileId: String(fileId).slice(0, 12),
      name: metaName,
      bytes: recSize
    });
    return { ok: true };
  } finally {
    await redis.del(processKey).catch(() => {});
  }
}

module.exports = {
  isUploadScanRequired,
  verifyScanTokenForChunk,
  UPLOAD_SCAN_PREFIX,
  normalizeOriginalName
};
