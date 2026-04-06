const crypto = require('crypto');
const { redis } = require('../../utils/redisCache');
const { UPLOAD_SCAN_PREFIX, normalizeOriginalName } = require('../../utils/uploadScanVerify');
const { scanLog, scanWarn } = require('../../utils/scanConsoleLog');
const {
  runParallelScans,
  yaraEnabled,
  clamEnabled,
  summaryErrors
} = require('../../utils/scanEnginesParallel');

const UPLOAD_SCAN_TTL = parseInt(process.env.UPLOAD_SCAN_TOKEN_TTL_SEC || '600', 10);

function isTruthy(v) {
  return v === 'true' || v === '1' || v === 1;
}

function isUploadScanRequired() {
  return isTruthy(process.env.ENABLE_UPLOAD_SCAN);
}

function scannersBothOff() {
  return !yaraEnabled() && !clamEnabled();
}

/**
 * POST /api/scan — multer must populate req.file (memory storage).
 * YARA + ClamAV run in parallel (Promise.all) when both are enabled; response always includes `engines`.
 */
async function scanUpload(req, res) {
  try {
    if (!req.file || !req.file.buffer) {
      scanWarn('POST /api/scan rejected: no file in multipart body (field name must be "file")');
      return res.status(400).json({ message: 'No file uploaded', code: 'SCAN_NO_FILE' });
    }

    const buf = req.file.buffer;
    const clientName = req.body && (req.body.clientName || req.body.displayName);
    const originalName = normalizeOriginalName(clientName || req.file.originalname || 'file');
    const userId =
      (req.user && req.user.id) ? String(req.user.id) : (req.user && req.user.sub) ? String(req.user.sub) : '';

    if (!userId) {
      scanWarn('POST /api/scan: JWT has no user id (id/sub)');
      return res.status(401).json({ message: 'User id missing from session' });
    }

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

    scanLog('start', {
      userId: userId.length > 12 ? `${userId.slice(0, 8)}…` : userId,
      name: originalName,
      bytes: buf.length,
      sha256: `${sha256.slice(0, 12)}…`,
      yara: yaraEnabled(),
      clamav: clamEnabled(),
      parallel: yaraEnabled() && clamEnabled(),
      backendRequiresToken: isUploadScanRequired()
    });

    if (scannersBothOff()) {
      if (isUploadScanRequired()) {
        scanWarn('YARA and ClamAV both off — issuing token WITHOUT scanning (set YARA_RULES_PATH / enable ClamAV).');
      } else {
        scanLog('engines off; token issued (ENABLE_UPLOAD_SCAN not required on backend)');
      }
      const token = crypto.randomUUID();
      await redis.set(
        UPLOAD_SCAN_PREFIX + token,
        JSON.stringify({
          userId,
          sha256,
          size: buf.length,
          originalName
        }),
        'EX',
        UPLOAD_SCAN_TTL
      );
      const enginesOff = {
        yara: { status: 'skipped', reason: 'engines_disabled' },
        clamav: { status: 'skipped', reason: 'engines_disabled' }
      };
      scanLog('token issued (no engine scan)', { tokenPrefix: token.slice(0, 8), expiresInSec: UPLOAD_SCAN_TTL });
      return res.status(200).json({
        ok: true,
        scanToken: token,
        expiresIn: UPLOAD_SCAN_TTL,
        plaintextSha256: sha256,
        engines: enginesOff,
        summary: 'No scanners configured (passthrough token)'
      });
    }

    scanLog('running scans (YARA and ClamAV in parallel when both enabled)…');
    const scanResult = await runParallelScans(buf);

    scanLog('parallel scan finished', {
      yara: scanResult.engines.yara,
      clamav: scanResult.engines.clamav
    });

    if (scanResult.hasInfraFailure) {
      scanWarn('scanner infrastructure failure', scanResult.engines);
      return res.status(503).json({
        code: 'SCAN_ENGINE_UNAVAILABLE',
        message: 'One or more security scanners failed to run. See `engines` for details.',
        engines: scanResult.engines,
        summary: summaryErrors(scanResult.engines)
      });
    }

    if (scanResult.hasThreat) {
      scanWarn('file rejected by scanner(s)', { summary: scanResult.summaryThreat, engines: scanResult.engines });
      return res.status(403).json({
        code: 'SCAN_REJECTED',
        message: 'File blocked by security scan.',
        threat: scanResult.firstThreat,
        engines: scanResult.engines,
        summary: scanResult.summaryThreat
      });
    }

    const token = crypto.randomUUID();
    await redis.set(
      UPLOAD_SCAN_PREFIX + token,
      JSON.stringify({
        userId,
        sha256,
        size: buf.length,
        originalName
      }),
      'EX',
      UPLOAD_SCAN_TTL
    );

    scanLog('all checks passed — token issued', {
      tokenPrefix: token.slice(0, 8),
      expiresInSec: UPLOAD_SCAN_TTL,
      name: originalName,
      summary: scanResult.summaryClean
    });

    return res.status(200).json({
      ok: true,
      scanToken: token,
      expiresIn: UPLOAD_SCAN_TTL,
      plaintextSha256: sha256,
      engines: scanResult.engines,
      summary: scanResult.summaryClean
    });
  } catch (err) {
    scanWarn('unexpected error', err.message);
    return res.status(500).json({ message: err.message || 'Scan failed', code: 'SCAN_INTERNAL' });
  }
}

module.exports = { scanUpload };
