/**
 * fileController07.js – Upload via rclone rcd for faster transfers.
 * Chunks are stitched on disk, then uploaded using operations/movefile (async job),
 * and the public link is generated with operations/publiclink.
 *
 * Env: USE_FILECONTROLLER_07=true, RCLONE_RC_URL, RCLONE_MEGA_REMOTE, RCLONE_RC_USER / RCLONE_RC_PASS.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const Busboy = require('busboy');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods, redis } = require('../../utils/redisCache');
const redisService = require('../../utils/redisService');
const { notifyClients } = require('../../utils/socket');
const { rclonePost } = require('../../utils/rcloneClient');
const { REMOTE_NAME } = require('../../config/rcloneConfig');
const { isUploadScanRequired, verifyScanTokenForChunk } = require('../../utils/uploadScanVerify');
const { scanWarn } = require('../../utils/scanConsoleLog');

const isWin = process.platform === 'win32';
const RCLONE_EXE = process.env.RCLONE_PATH || process.env.RCLONE_EXE || (isWin ? 'D:/rclone/rclone.exe' : 'rclone');

const SECTION_TO_FILE_TYPE = { 'Documents': 'document', 'Images': 'image', 'Videos': 'video', 'Audio': 'audio', 'Private': 'private' };
const TEMP_DIR = path.join(__dirname, '../temp');
const UPLOAD_META_PREFIX = 'upload:meta:';
const UPLOAD_META_TTL = 3600;
const UPLOAD_STATUS_PREFIX = 'upload:status:';
const UPLOAD_STATUS_TTL = 600;
const JOB_POLL_INTERVAL_MS = 1500;
const JOB_POLL_MAX_WAIT_MS = 600000; // 10 min

function sanitizeParentPath(rawValue) {
  if (rawValue == null) return '';
  let value = String(rawValue).replace(/\\/g, '/').trim();
  value = value.replace(/^\/+|\/+$/g, '');
  if (!value) return '';

  // Normalize once with a leading slash to force relative semantics.
  const normalized = path.posix.normalize(`/${value}`).replace(/^\/+|\/+$/g, '');
  if (!normalized || normalized === '.') return '';

  // Reject traversal segments after normalization.
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((s) => s === '.' || s === '..')) return '';

  const safeSegments = segments
    .map((s) => s.replace(/[<>:"\\|?*\x00-\x1F]/g, '_').trim())
    .filter(Boolean);

  return safeSegments.join('/');
}

async function setStatus(fileId, status, progress, message, extra = {}) {
  try {
    await redis.set(
      UPLOAD_STATUS_PREFIX + fileId,
      JSON.stringify({ status, progress, message, ...extra }),
      'EX',
      UPLOAD_STATUS_TTL
    );
  } catch (e) { /* silent */ }
}

async function setUploadError(fileId, errorMessage) {
  try {
    await redis.set(
      UPLOAD_STATUS_PREFIX + fileId,
      JSON.stringify({ status: 'error', error: errorMessage }),
      'EX',
      UPLOAD_STATUS_TTL
    );
  } catch (e) {
    console.error('[Upload07] Failed to set error status:', e.message);
  }
}

function cleanupChunksForUpload(safeFileId) {
  try {
    if (!fs.existsSync(TEMP_DIR)) return;
    const names = fs.readdirSync(TEMP_DIR);
    for (const name of names) {
      if (name.startsWith(`chunk_${safeFileId}_`) && name.endsWith('.tmp')) {
        try { fs.unlinkSync(path.join(TEMP_DIR, name)); } catch (_) {}
      }
    }
  } catch (e) {
    console.warn('[Upload07] Cleanup warning:', e.message);
  }
}

/**
 * Reassemble chunks → upload via rclone rcd (operations/movefile _async) → poll job/status → operations/publiclink → save DB.
 */
async function reassembleAndMegaPut(fileId) {
  const safeFileId = String(fileId).replace(/[^a-zA-Z0-9-_]/g, '_');
  let uploadDir = null;
  let stitchedPath = null;

  try {
    const metaRaw = await redis.get(UPLOAD_META_PREFIX + fileId);
    if (!metaRaw) throw new Error('Upload metadata missing');
    const meta = JSON.parse(metaRaw);
    const { sectionType, metadata, wrappedKey, masterIV, totalSize } = meta;
    const userId = meta.userId;
    const userEmail = meta.userEmail;

    let user = null;
    if (userId && /^[a-fA-F0-9]{24}$/.test(String(userId).trim())) {
      user = await User.findById(String(userId).trim()).select('_id megaStorage');
    }
    if (!user && (userEmail || '').trim()) {
      user = await User.findOne({ email: String(userEmail).toLowerCase().trim() }).select('_id megaStorage');
    }
    if (!user || !user.megaStorage?.uuid) {
      throw new Error('MEGA not linked');
    }

    const userFolderName = `u_${user.megaStorage.uuid}`;
    const section = (sectionType || 'Private').trim().replace(/^\/+|\/+$/g, '') || 'Private';
    const parentPath = sanitizeParentPath(meta.parentPath);
    const originalName = (metadata && metadata.name)
      ? path.basename(String(metadata.name).replace(/\\/g, '/')).replace(/[<>:"/\\|?*\[\]]/g, '_').trim() || 'file.enc'
      : 'file.enc';
    const remoteFolder = `/${userFolderName}/${section}/${parentPath}/`.replace(/\/+/g, '/');
    const remoteFilePath = path.posix.join(remoteFolder, originalName).replace(/\/+/g, '/');
    const remotePathNoLead = remoteFilePath.replace(/^\//, '');
    const remoteParentDir = path.posix.dirname(remotePathNoLead);

    // OPTIMIZATION 1: Start full nested folder creation in parallel with local prep.
    const mkdirPromise =
      remoteParentDir && remoteParentDir !== '.'
        ? rclonePost('operations/mkdir', { fs: `${REMOTE_NAME}:`, remote: remoteParentDir }).catch((e) => {
            if (e.message && !/already exists/i.test(e.message)) console.warn('[Upload07] mkdir:', e.message);
          })
        : Promise.resolve();

    uploadDir = path.join(TEMP_DIR, safeFileId);
    stitchedPath = path.join(uploadDir, originalName);
    fs.mkdirSync(uploadDir, { recursive: true });

    await setStatus(fileId, 'processing', 50, 'Stitching chunks...');

    // OPTIMIZATION 2: Stitch chunks and delete each immediately after read (saves disk)
    const chunkFiles = fs
      .readdirSync(TEMP_DIR)
      .filter((f) => f.startsWith(`chunk_${safeFileId}_`) && f.endsWith('.tmp'))
      .map((f) => {
        const m = f.match(/chunk_.+_(\d+)\.tmp$/);
        return { path: path.join(TEMP_DIR, f), index: m ? parseInt(m[1], 10) : 0 };
      })
      .sort((a, b) => a.index - b.index);

    if (chunkFiles.length === 0) throw new Error('No chunks found for reassembly');

    const writeStream = fs.createWriteStream(stitchedPath);
    for (const chunk of chunkFiles) {
      const chunkPath = chunk.path;
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(chunkPath);
        rs.pipe(writeStream, { end: false });
        rs.on('end', () => {
          try {
            fs.unlinkSync(chunkPath);
          } catch (_) {}
          resolve();
        });
        rs.on('error', reject);
      });
    }
    writeStream.end();
    await new Promise((resolve, reject) => {
      writeStream.once('finish', resolve);
      writeStream.once('error', reject);
    });

    if (!fs.existsSync(stitchedPath)) throw new Error('Stitched file not created');

    await mkdirPromise; // Ensure MEGA folder is ready before move

    // Local path: absolute path so rclone rcd can find it (Windows: use forward slashes)
    const localPathForRc = path.resolve(stitchedPath).replace(/\\/g, '/');

    await setStatus(fileId, 'uploading', 65, 'Uploading to MEGA via rclone daemon...');

    // Destination must be the section folder (not full file path) so the file is placed inside it with its name – matches fileController7
    const remoteDestFolder = remoteParentDir; // e.g. u_xxx/Documents

    let moveSucceeded = false;
    try {
      // 1. Try upload via RCD movefile (async) – dest is folder so file ends up at folder/filename
      const moveResult = await rclonePost('operations/movefile', {
        srcFs: '/',
        srcRemote: localPathForRc,
        dstFs: `${REMOTE_NAME}:`,
        dstRemote: remoteDestFolder,
        _async: true
      });

      const jobId = moveResult?.jobid;
      if (jobId == null) {
        throw new Error('RCD movefile did not return job id');
      }
      console.log('[Upload07] RCD upload started, jobId:', jobId);

      // 2. Poll job/status until finished
      const startPoll = Date.now();
      let finished = false;
      while (!finished) {
        await new Promise((r) => setTimeout(r, JOB_POLL_INTERVAL_MS));
        if (Date.now() - startPoll > JOB_POLL_MAX_WAIT_MS) {
          throw new Error('Upload job timed out');
        }

        const statusData = await rclonePost('job/status', { jobid: jobId });
        finished = statusData?.finished === true;

        if (finished) {
          if (statusData?.error) {
            throw new Error(statusData.error);
          }
          moveSucceeded = true;
          break;
        }

        const progress = statusData?.progress || {};
        const pct = progress.percentage ?? progress.bytes ?? 0;
        const prog = typeof pct === 'number' ? Math.min(95, 70 + pct * 0.25) : 75;
        await setStatus(fileId, 'uploading', prog, `Uploading to MEGA: ${typeof pct === 'number' ? Math.round(pct) : '…'}%`);
      }
    } catch (rcdErr) {
      const errMsg = (rcdErr && rcdErr.message) ? rcdErr.message : String(rcdErr);
      const isObjectNotFound = /object not found|not found|no such file/i.test(errMsg);

      if (isObjectNotFound && fs.existsSync(stitchedPath)) {
        // Fallback: rcd can't see local file (e.g. Windows path), use spawn rclone copy
        console.log('[Upload07] RCD movefile failed (object not found), using spawn rclone copy');
        await setStatus(fileId, 'uploading', 70, 'Uploading to MEGA...');

        const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
        if (RCLONE_EXE.includes(path.sep) && !fs.existsSync(rclonePath)) {
          throw new Error(`Rclone not found at ${rclonePath}`);
        }
        // Copy into section folder (not full file path) so file is at folder/filename – matches fileController7
        const rcloneDestFolder = `${REMOTE_NAME}:${remoteDestFolder}`;
        const exitCode = await new Promise((resolve) => {
          const proc = spawn(rclonePath, ['copy', stitchedPath, rcloneDestFolder, '--no-check-dest'], { windowsHide: true });
          let stderr = '';
          proc.stderr.on('data', (d) => { stderr += d.toString(); });
          proc.on('close', (code) => resolve(code));
        });
        if (exitCode !== 0) {
          throw new Error(`Upload failed (rclone copy exited ${exitCode}). Check MEGA config.`);
        }
        moveSucceeded = true;
      } else {
        throw rcdErr;
      }
    }

    if (!moveSucceeded) {
      throw new Error('Upload did not complete');
    }

    // OPTIMIZATION 3: Sync MEGA state then short settle before link (bulletproof link generation)
    await setStatus(fileId, 'processing', 96, 'Synchronizing MEGA state...');

    if (remoteParentDir && remoteParentDir !== '.') {
      try {
        console.log('[Upload07] Refreshing VFS for link generation...');
        await rclonePost('vfs/refresh', {
          fs: `${REMOTE_NAME}:`,
          dir: remoteParentDir,
          recursive: 'false' // MUST be string for rclone RC
        });
        console.log('[Upload07] VFS refreshed for:', remoteParentDir);
      } catch (vfsErr) {
        try {
          await rclonePost('vfs/forget', { fs: `${REMOTE_NAME}:`, remote: remoteParentDir });
        } catch (_) {}
        console.error('[Upload07] VFS Refresh failed:', vfsErr.message);
      }
    }

    // IMPORTANT: A 1-second "settle" time gives the MEGA API a moment to index the new object
    await new Promise((r) => setTimeout(r, 1000));

    await setStatus(fileId, 'processing', 98, 'Generating public link...');

    // 3. Generate link: try RCD first, fall back to spawn rclone link if "Access violation" or similar
    let megaLink = null;
    let linkVia = null; // 'rcd' | 'spawn'
    try {
      const linkResult = await rclonePost('operations/publiclink', {
        fs: `${REMOTE_NAME}:`,
        remote: remotePathNoLead
      });
      megaLink = linkResult?.url || null;
      if (megaLink) {
        linkVia = 'rcd';
        console.log('[Upload07] Link generated via rclone rcd (operations/publiclink)');
      }
    } catch (linkErr) {
      const msg = (linkErr && linkErr.message) ? linkErr.message : String(linkErr);
      if (/access violation|publiclink|failed to create link/i.test(msg)) {
        console.log('[Upload07] RCD publiclink failed, using spawn rclone link');
        const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
        if (RCLONE_EXE.includes(path.sep) && !fs.existsSync(rclonePath)) {
          throw new Error(`Rclone not found at ${rclonePath}`);
        }
        const fullRemotePath = `${REMOTE_NAME}:${remotePathNoLead}`;
        megaLink = await new Promise((resolve) => {
          const proc = spawn(rclonePath, ['link', fullRemotePath], { windowsHide: true });
          let out = '';
          let err = '';
          proc.stdout.on('data', (d) => { out += d.toString(); });
          proc.stderr.on('data', (d) => { err += d.toString(); });
          proc.on('close', () => {
            const combined = (out + '\n' + err).trim();
            const match = combined.match(/https:\/\/mega\.(nz|co\.nz)\/#[^\s'"<>]+/);
            resolve(match ? match[0].trim() : null);
          });
        });
        if (megaLink) {
          linkVia = 'spawn';
          console.log('[Upload07] Link generated via spawn rclone link');
        }
      } else {
        throw linkErr;
      }
    }
    if (!megaLink) {
      throw new Error('Could not generate MEGA link (try again or check MEGA account)');
    }

    // 4. Save to DB and invalidate cache
    const savedFile = await saveFileAndInvalidateCache({
      user,
      data: { ...meta, sectionType: section },
      megaLink,
      remoteFilePath
    });

    const fileObj = savedFile.toObject ? savedFile.toObject() : savedFile;
    await setStatus(fileId, 'completed', 100, 'Done', { file: fileObj });
    console.log('[Upload07] Completed', fileId, linkVia ? `(link via ${linkVia})` : '');
  } catch (err) {
    console.error('[Upload07] Failed:', err.message);
    await setUploadError(fileId, err.message);
    cleanupChunksForUpload(safeFileId);
  } finally {
    if (stitchedPath && fs.existsSync(stitchedPath)) {
      try { fs.unlinkSync(stitchedPath); } catch (_) {}
    }
    if (uploadDir && fs.existsSync(uploadDir)) {
      try { fs.rmdirSync(uploadDir); } catch (_) {}
    }
    await redis.del(UPLOAD_META_PREFIX + fileId).catch(() => {});
  }
}

async function saveFileAndInvalidateCache({ user, data, megaLink, remoteFilePath }) {
  const fileType = SECTION_TO_FILE_TYPE[data.sectionType] || 'private';
  const wrappedKeyArr = data.wrappedKey ? Array.from(Buffer.from(data.wrappedKey, 'base64')) : [];
  const masterIVArr = data.masterIV ? Array.from(Buffer.from(data.masterIV, 'base64')) : [];

  const newFile = await File.create({
    user: user._id,
    name: data.metadata.name,
    originalName: data.metadata.name,
    size: data.metadata.size ?? data.totalSize,
    mimeType: data.metadata.type || 'application/octet-stream',
    fileType,
    url: megaLink,
    remotePath: remoteFilePath,
    security: {
      wrappedKey: wrappedKeyArr,
      masterIV: masterIVArr.length ? masterIVArr : undefined
    }
  });

  const userIdString = user._id.toString();
  await cacheMethods.del(userIdString);
  try {
    await redisService.addFileToRecent(userIdString, newFile.toObject(), data.sectionType || 'Private');
  } catch (err) {
    console.error('[Upload07] RecentFiles error:', err.message);
  }
  notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: data.sectionType });
  try {
    const storageData = await redisService.getStorageOverviewFromDb(userIdString);
    await redisService.setStorageOverviewInRedis(userIdString, storageData);
    const totalUsedGB = Object.keys(storageData || {}).reduce(
      (sum, section) => sum + (Number(storageData[section]?.storage) || 0),
      0
    );
    notifyClients({
      type: 'storage_update',
      userId: userIdString,
      storageData,
      totalUsedGB: Math.round(totalUsedGB * 100) / 100
    });
  } catch (err) {
    console.error('[Upload07] Storage overview update error:', err.message);
  }
  return newFile;
}

const uploadFile = async (req, res) => {
  if (!req.user) return res.status(401).json({ message: 'Auth required' });

  let responded = false;
  const safeSend = (status, body) => {
    if (responded) return;
    responded = true;
    res.status(status).json(body);
  };

  const uploadData = {};
  const busboy = Busboy({
    headers: req.headers,
    highWaterMark: 2 * 1024 * 1024,
    limits: { fileSize: 1024 * 1024 * 1024 }
  });

  busboy.on('field', (name, value) => {
    if (name === 'metadata') {
      try { uploadData.metadata = JSON.parse(value); } catch (e) { uploadData.metadata = null; }
    } else if (name === 'parentPath') {
      uploadData.parentPath = sanitizeParentPath(value);
    } else if (name === 'isLastChunk') {
      uploadData.isLastChunk = (value === 'true' || value === true);
    } else {
      uploadData[name] = value;
    }
  });

  busboy.on('file', (fieldname, fileStream) => {
    const fileId = uploadData.fileId;
    const chunkId = uploadData.chunkId;
    if (!fileId || chunkId === undefined) {
      fileStream.resume();
      return;
    }

    fs.mkdirSync(TEMP_DIR, { recursive: true });
    const safeId = String(fileId).replace(/[^a-zA-Z0-9-_]/g, '_');
    const tempPath = path.join(TEMP_DIR, `chunk_${safeId}_${chunkId}.tmp`);
    const writeStream = fs.createWriteStream(tempPath);

    const onError = (err) => {
      console.error('[Upload07] Chunk write error:', err.message);
      if (!responded) safeSend(500, { message: 'Chunk save failed', error: err.message });
    };

    fileStream.on('error', onError);
    writeStream.on('error', onError);
    fileStream.pipe(writeStream);

    writeStream.on('finish', async () => {
      try {
        if (uploadData.metadata && uploadData.sectionType) {
          const userId =
            (req.user && req.user.id) ? String(req.user.id) : (req.user && req.user.sub) ? String(req.user.sub) : '';
          if (isUploadScanRequired()) {
            const scanCheck = await verifyScanTokenForChunk({
              fileId,
              userId,
              metadata: uploadData.metadata
            });
            if (!scanCheck.ok) {
              scanWarn('[Upload07] encrypted chunk rejected — scan token check failed', {
                fileId: String(fileId).slice(0, 12),
                code: scanCheck.code
              });
              try {
                fs.unlinkSync(tempPath);
              } catch (_) {}
              if (!responded) {
                safeSend(403, {
                  message: scanCheck.message || 'Upload blocked: scan verification failed.',
                  code: scanCheck.code || 'UPLOAD_SCAN_FAILED'
                });
              }
              return;
            }
          }
          const metadataStored = { ...uploadData.metadata };
          delete metadataStored.scanToken;

          const metaPayload = {
            totalSize: uploadData.totalSize,
            sectionType: uploadData.sectionType,
            metadata: metadataStored,
            wrappedKey: uploadData.wrappedKey,
            masterIV: uploadData.masterIV,
            parentPath: sanitizeParentPath(uploadData.parentPath),
            userEmail: (req.user && (req.user.email || req.user.sub)) ? String(req.user.email || req.user.sub).toLowerCase().trim() : '',
            userId
          };
          await redis.set(UPLOAD_META_PREFIX + fileId, JSON.stringify(metaPayload), 'EX', UPLOAD_META_TTL);
        }

        if (uploadData.isLastChunk) {
          safeSend(202, { status: 'processing', fileId });
          setTimeout(() => reassembleAndMegaPut(fileId), 200);
        } else {
          safeSend(200, { message: 'Chunk Staged' });
        }
      } catch (err) {
        console.error('[Upload07] Chunk finish error:', err.message);
        if (!responded) safeSend(500, { message: err.message || 'Chunk processing failed' });
      }
    });
  });

  busboy.on('error', (err) => {
    console.error('[Upload07] Busboy error:', err.message);
    if (!responded) safeSend(500, { message: 'Upload parse error', error: err.message });
  });

  req.pipe(busboy);
};

const { getUploadStatus } = require('./fileController3');

module.exports = { uploadFile, getUploadStatus };
