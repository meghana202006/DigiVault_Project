/**
 * fileController3.js – Upload via Rclone to MEGA (streaming rcat, no full reassembly to disk).
 * Chunks are piped directly into rclone stdin; then rclone link generates the public URL.
 * Requires: rclone configured with a MEGA remote (e.g. name "mymega").
 * Env: RCLONE_PATH or RCLONE_EXE (path to rclone.exe), RCLONE_MEGA_REMOTE (default "mymega").
 *
 * To use: In backend/src/routes/fileRoutes.js set:
 *   const { uploadFile, getUploadStatus } = require('../controllers/files/fileController3');
 * Then restart and use POST /api/files/upload.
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

const SECTION_TO_FILE_TYPE = { 'Documents': 'document', 'Images': 'image', 'Videos': 'video', 'Audio': 'audio', 'Private': 'private' };
const TEMP_DIR = path.join(__dirname, '../temp');
const UPLOAD_META_PREFIX = 'upload:meta:';
const UPLOAD_META_TTL = 3600;
const UPLOAD_STATUS_PREFIX = 'upload:status:';
const UPLOAD_STATUS_TTL = 300;

const isWin = process.platform === 'win32';
const RCLONE_EXE = process.env.RCLONE_PATH || process.env.RCLONE_EXE || (isWin ? 'D:/rclone/rclone.exe' : 'rclone');
const RCLONE_MEGA_REMOTE = process.env.RCLONE_MEGA_REMOTE || 'mymega';

async function setUploadError(fileId, errorMessage) {
    try {
        await redis.set(UPLOAD_STATUS_PREFIX + fileId, JSON.stringify({ status: 'error', error: errorMessage }), 'EX', UPLOAD_STATUS_TTL);
    } catch (e) {
        console.error('[Upload] Failed to set error status:', e.message);
    }
}

/** Remove all chunk .tmp files for this upload from TEMP_DIR. */
function cleanupChunksForUpload(safeFileId) {
    try {
        const names = fs.readdirSync(TEMP_DIR);
        for (const name of names) {
            if (name.startsWith(`chunk_${safeFileId}_`) && name.endsWith('.tmp')) {
                fs.unlinkSync(path.join(TEMP_DIR, name));
            }
        }
    } catch (e) {
        console.warn('[Upload] Chunk cleanup warning:', e.message);
    }
}

/**
 * Reassemble Chunks -> Rclone RCAT (stream to MEGA) -> Rclone LINK -> DB SAVE
 */
async function reassembleAndMegaPut(fileId) {
    const safeFileId = String(fileId).replace(/[^a-zA-Z0-9-_]/g, '_');

    const setStatus = async (status, progress, message) => {
        try {
            await redis.set(UPLOAD_STATUS_PREFIX + fileId, JSON.stringify({ status, progress, message }), 'EX', UPLOAD_STATUS_TTL);
        } catch (e) {
            console.error('[Upload] Status error:', e.message);
        }
    };

    let metaRaw = await redis.get(UPLOAD_META_PREFIX + fileId).catch(() => null);
    if (!metaRaw) {
        await setUploadError(fileId, 'Upload metadata missing');
        return;
    }

    let meta;
    try {
        meta = JSON.parse(metaRaw);
    } catch (e) {
        await setUploadError(fileId, 'Invalid upload metadata');
        return;
    }

    const { sectionType, metadata, wrappedKey, masterIV, userEmail, userId } = meta;
    const totalSize = meta.totalSize ? Number(meta.totalSize) : 0;

    let user = null;
    if (userId && /^[a-fA-F0-9]{24}$/.test(String(userId).trim())) {
        user = await User.findById(String(userId).trim()).select('_id megaStorage');
    }
    if (!user && (userEmail || '').trim()) {
        user = await User.findOne({ email: String(userEmail).toLowerCase().trim() }).select('_id megaStorage');
    }
    if (!user || !user.megaStorage?.uuid) {
        await setUploadError(fileId, 'Account not ready for upload. Please complete setup.');
        return;
    }

    const userFolderName = `u_${user.megaStorage.uuid}`;
    const section = (sectionType || 'Private').trim().replace(/^\/+|\/+$/g, '') || 'Private';
    const remoteFolder = `/${userFolderName}/${section}/`;
    const originalName = (metadata && metadata.name)
        ? path.basename(String(metadata.name).replace(/\\/g, '/')).replace(/[<>:"/\\|?*\[\]]/g, '_').trim() || 'upload.enc'
        : 'upload.enc';
    const remoteFilePath = path.posix.join(remoteFolder, originalName).replace(/\/+/g, '/');
    const rcloneDest = `${RCLONE_MEGA_REMOTE}:${remoteFilePath}`;

    const chunkFiles = fs.readdirSync(TEMP_DIR)
        .filter((f) => f.startsWith(`chunk_${safeFileId}_`) && f.endsWith('.tmp'))
        .map((f) => {
            const m = f.match(/chunk_.+_(\d+)\.tmp$/);
            return { path: path.join(TEMP_DIR, f), index: m ? parseInt(m[1], 10) : 0 };
        })
        .sort((a, b) => a.index - b.index);

    if (chunkFiles.length === 0) {
        await setUploadError(fileId, 'No chunks found');
        return;
    }

    const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
    if (!fs.existsSync(rclonePath) && RCLONE_EXE.indexOf(path.sep) !== -1) {
        await setUploadError(fileId, `Rclone not found at ${rclonePath}. Set RCLONE_PATH or RCLONE_EXE in .env`);
        cleanupChunksForUpload(safeFileId);
        await redis.del(UPLOAD_META_PREFIX + fileId).catch(() => {});
        return;
    }

    await setStatus('uploading', 60, 'Streaming to MEGA via Rclone...');

    let rcloneStderr = '';
    try {
        const rcloneArgs = [
            'rcat', rcloneDest,
            '--multi-thread-streams', '4',
            '--buffer-size', '64M',
            '--size', String(totalSize || 0),
            '-v'
        ];

        const rclone = spawn(rclonePath, rcloneArgs, { windowsHide: true });
        rclone.stderr.on('data', (d) => { rcloneStderr += d.toString(); });

        rclone.on('error', (err) => {
            console.error('[Upload] Rclone spawn error:', err.message);
            setUploadError(fileId, err.code === 'ENOENT' ? 'Rclone not found. Set RCLONE_PATH in .env.' : err.message);
        });

        rclone.stdin.on('error', (err) => {
            console.error('[Upload] Rclone stdin pipe error:', err.message);
            if (rcloneStderr.trim()) {
                console.error('[Upload] Rclone stderr (actual failure reason):', rcloneStderr.trim());
            }
        });

        const startTime = Date.now();
        let bytesUploaded = 0;
        const formatSpeed = (bytesPerSec) => {
            if (bytesPerSec >= 1024 * 1024 * 1024) return (bytesPerSec / (1024 ** 3)).toFixed(2) + ' GB/s';
            if (bytesPerSec >= 1024 * 1024) return (bytesPerSec / (1024 ** 2)).toFixed(2) + ' MiB/s';
            if (bytesPerSec >= 1024) return (bytesPerSec / 1024).toFixed(2) + ' KiB/s';
            return bytesPerSec.toFixed(0) + ' B/s';
        };

        for (const chunk of chunkFiles) {
            const chunkSize = fs.statSync(chunk.path).size;
            await new Promise((resolve, reject) => {
                const reader = fs.createReadStream(chunk.path);
                reader.pipe(rclone.stdin, { end: false });
                reader.on('end', () => {
                    try { fs.unlinkSync(chunk.path); } catch (_) {}
                    bytesUploaded += chunkSize;
                    const elapsedSec = (Date.now() - startTime) / 1000;
                    const rate = elapsedSec > 0 ? bytesUploaded / elapsedSec : 0;
                    const pct = totalSize > 0 ? Math.min(100, (bytesUploaded / totalSize) * 100) : 0;
                    const progressPct = Math.round(60 + (pct / 100) * 30);
                    const msg = totalSize > 0
                        ? `Uploading... ${pct.toFixed(0)}% (${formatSpeed(rate)})`
                        : `Uploading... ${formatSpeed(rate)}`;
                    setStatus('uploading', progressPct, msg).then(() => resolve(), () => resolve());
                });
                reader.on('error', reject);
            });
        }

        rclone.stdin.end();

        const exitCode = await new Promise((resolve) => rclone.on('close', (code) => resolve(code)));

        if (exitCode !== 0) {
            throw new Error(`Rclone rcat failed (${exitCode}): ${rcloneStderr.trim().slice(-500)}`);
        }

        cleanupChunksForUpload(safeFileId);

        await setStatus('uploading', 90, 'Generating public link...');

        const megaLink = await new Promise((resolve) => {
            const linker = spawn(rclonePath, ['link', rcloneDest], { windowsHide: true });
            const timer = setTimeout(() => linker.kill(), 15000);
            let out = '';
            linker.stdout.on('data', (d) => { out += d.toString(); });
            linker.stderr.on('data', (d) => { out += d.toString(); });
            linker.on('close', () => {
                clearTimeout(timer);
                const match = out.match(/https:\/\/mega\.nz\/[^\s'"]+/);
                if (match) resolve(match[0].trim());
                else resolve(out.trim() || null);
            });
        });

        if (megaLink) {
            const data = { sectionType, metadata, totalSize: meta.totalSize, wrappedKey, masterIV };
            const savedFile = await saveFileAndInvalidateCache({ user, data, megaLink, remoteFilePath });
            const fileObj = savedFile.toObject ? savedFile.toObject() : savedFile;
            await redis.set(UPLOAD_STATUS_PREFIX + fileId, JSON.stringify({ status: 'completed', file: fileObj }), 'EX', UPLOAD_STATUS_TTL);
            console.log('[Upload] Rclone flow completed:', originalName);
        } else {
            throw new Error('Link generation failed');
        }
    } catch (err) {
        const message = (err.code === 'EPIPE' && rcloneStderr.trim())
            ? rcloneStderr.trim().slice(-500)
            : err.message;
        console.error('[Upload] Rclone flow failed:', err.message);
        if (err.code === 'EPIPE' && rcloneStderr.trim()) {
            console.error('[Upload] Rclone stderr (actual failure reason):', rcloneStderr.trim());
        }
        await setUploadError(fileId, message);
        cleanupChunksForUpload(safeFileId);
    } finally {
        await redis.del(UPLOAD_META_PREFIX + fileId).catch(() => {});
    }
}

const uploadFile = async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required.' });
    }
    let responded = false;
    const safeSend = (status, body) => {
        if (responded) return;
        responded = true;
        res.status(status).json(body);
    };

    const uploadData = {};
    const busboy = Busboy({ headers: req.headers });

    busboy.on('field', (name, value) => {
        if (name === 'metadata') {
            try { uploadData.metadata = JSON.parse(value); } catch (e) { uploadData.metadata = null; }
        } else if (name === 'isLastChunk') {
            uploadData.isLastChunk = (value === 'true' || value === true);
        } else {
            uploadData[name] = value;
        }
    });

    busboy.on('file', (fieldname, fileStream) => {
        const { fileId, chunkId } = uploadData;
        if (!fileId || chunkId === undefined) {
            fileStream.resume();
            return;
        }

        fs.mkdirSync(TEMP_DIR, { recursive: true });
        const safeId = String(fileId).replace(/[^a-zA-Z0-9-_]/g, '_');
        const tempPath = path.join(TEMP_DIR, `chunk_${safeId}_${chunkId}.tmp`);
        const writeStream = fs.createWriteStream(tempPath);

        const onError = (err) => {
            console.error('[Upload] Chunk write error:', err.message);
            if (!responded) safeSend(500, { message: 'Chunk save failed', error: err.message });
        };

        fileStream.on('error', onError);
        writeStream.on('error', onError);
        fileStream.pipe(writeStream);

        writeStream.on('finish', async () => {
            try {
                if (uploadData.metadata && uploadData.sectionType) {
                    const metaPayload = {
                        totalSize: uploadData.totalSize,
                        sectionType: uploadData.sectionType,
                        metadata: uploadData.metadata,
                        wrappedKey: uploadData.wrappedKey,
                        masterIV: uploadData.masterIV,
                        userEmail: (req.user && (req.user.email || req.user.sub)) ? String(req.user.email || req.user.sub).toLowerCase().trim() : '',
                        userId: (req.user && req.user.sub) ? String(req.user.sub) : ''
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
                console.error('[Upload] Chunk finish error:', err.message);
                if (!responded) safeSend(500, { message: err.message || 'Chunk processing failed' });
            }
        });
    });

    busboy.on('error', (err) => {
        console.error('[Upload] Busboy error:', err.message);
        if (!responded) safeSend(500, { message: 'Upload parse error', error: err.message });
    });

    req.pipe(busboy);
};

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
        console.error('[RecentFiles] Error:', err.message);
    }

    notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: data.sectionType });
    try {
        const storageData = await redisService.getStorageOverviewFromDb(userIdString);
        await redisService.setStorageOverviewInRedis(userIdString, storageData);
        notifyClients({ type: 'storage_update', userId: userIdString, storageData });
    } catch (storageErr) {
        console.error('[Upload3] Storage overview update error:', storageErr.message);
    }

    return newFile;
}

async function getUploadStatus(req, res) {
    const { fileId } = req.params;
    try {
        const raw = await redis.get(UPLOAD_STATUS_PREFIX + fileId);
        if (!raw) {
            return res.json({ status: 'processing', progress: 50, message: 'Finalizing...' });
        }
        const data = JSON.parse(raw);
        if (data.status === 'uploading' || data.status === 'processing') {
            if (data.progress == null) data.progress = 50;
            if (data.message == null) data.message = 'Processing...';
        }
        return res.json(data);
    } catch (err) {
        console.error('[Upload] getUploadStatus error:', err.message);
        return res.status(500).json({ status: 'error', error: err.message });
    }
}

module.exports = {
    uploadFile,
    getUploadStatus,
    saveFileAndInvalidateCache,
    UPLOAD_STATUS_PREFIX,
    UPLOAD_STATUS_TTL
};
