/**
 * fileController7.js – Optimized for large files (500MB+).
 * Chunks are written to disk, reassembled into one file, then uploaded via
 * 'rclone move' with 16 parallel threads for faster transfer to MEGA.
 *
 * Env: RCLONE_PATH or RCLONE_EXE, RCLONE_MEGA_REMOTE (default "mymega").
 * To use: set USE_FILECONTROLLER_7=true in .env.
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
const UPLOAD_STATUS_TTL = 600;

const isWin = process.platform === 'win32';
const RCLONE_EXE = process.env.RCLONE_PATH || process.env.RCLONE_EXE || (isWin ? 'D:/rclone/rclone.exe' : 'rclone');
const RCLONE_MEGA_REMOTE = process.env.RCLONE_MEGA_REMOTE || 'mymega';

async function setUploadError(fileId, errorMessage) {
    try {
        await redis.set(UPLOAD_STATUS_PREFIX + fileId, JSON.stringify({ status: 'error', error: errorMessage }), 'EX', UPLOAD_STATUS_TTL);
    } catch (e) {
        console.error('[Upload7] Failed to set error status:', e.message);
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
        console.warn('[Upload7] Cleanup warning:', e.message);
    }
}

/**
 * Reassemble chunks on disk → rclone move (16 threads) → link → DB.
 */
async function reassembleAndMegaPut(fileId) {
    const safeFileId = String(fileId).replace(/[^a-zA-Z0-9-_]/g, '_');

    const setStatus = async (status, progress, message) => {
        try {
            await redis.set(UPLOAD_STATUS_PREFIX + fileId, JSON.stringify({ status, progress, message }), 'EX', UPLOAD_STATUS_TTL);
        } catch (e) { /* ignore */ }
    };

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
        const originalName = (metadata && metadata.name)
            ? path.basename(String(metadata.name).replace(/\\/g, '/')).replace(/[<>:"/\\|?*\[\]]/g, '_').trim() || 'file.enc'
            : 'file.enc';
        const remoteFolder = `/${userFolderName}/${section}/`.replace(/\/+/g, '/');
        const remoteFilePath = path.posix.join(remoteFolder, originalName).replace(/\/+/g, '/');

        uploadDir = path.join(TEMP_DIR, safeFileId);
        stitchedPath = path.join(uploadDir, originalName);
        fs.mkdirSync(uploadDir, { recursive: true });

        await setStatus('processing', 50, 'Stitching chunks on server...');

        const chunkFiles = fs.readdirSync(TEMP_DIR)
            .filter((f) => f.startsWith(`chunk_${safeFileId}_`) && f.endsWith('.tmp'))
            .map((f) => {
                const m = f.match(/chunk_.+_(\d+)\.tmp$/);
                return { path: path.join(TEMP_DIR, f), index: m ? parseInt(m[1], 10) : 0 };
            })
            .sort((a, b) => a.index - b.index);

        if (chunkFiles.length === 0) throw new Error('No chunks found for reassembly');

        // Optimized stitching using streams (zero-copy, no full-file read into memory)
        const writeStream = fs.createWriteStream(stitchedPath);
        for (const chunk of chunkFiles) {
            const readStream = fs.createReadStream(chunk.path);
            await new Promise((resolve, reject) => {
                readStream.pipe(writeStream, { end: false });
                readStream.on('end', resolve);
                readStream.on('error', reject);
            });
            fs.unlinkSync(chunk.path);
        }
        writeStream.end();
        await new Promise((resolve, reject) => {
            writeStream.once('finish', resolve);
            writeStream.once('error', reject);
        });
        const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
        if (RCLONE_EXE.includes(path.sep) && !fs.existsSync(rclonePath)) {
            throw new Error(`Rclone not found at ${rclonePath}`);
        }

        await setStatus('uploading', 65, 'Multi-threaded upload to MEGA...');

        const rcloneDest = `${RCLONE_MEGA_REMOTE}:${remoteFolder}`;
        const rcloneArgs = [
            'move', stitchedPath, rcloneDest,
            // --- ELITE SPEED TUNING ---
            '--multi-thread-streams', '16',   // Use 16 parallel connections
            '--multi-thread-cutoff', '5M',    // Force multi-threading for everything over 5MB
            '--transfers', '32',              // Allow more parallel actions
            // --- MEMORY LATENCY REDUCTION ---
            '--buffer-size', '64M',           // Larger buffer to keep the upload pipe full
            '--use-mmap',                     // Use memory-mapped files for faster disk reading
            '--mega-use-https',               // Use the fastest protocol confirmed by your version
            '--no-check-dest',                // Skip checking if file exists (saves 1-2 seconds)
            // --- LOGGING ---
            '--stats', '1s',
            '-v'
        ];

        const rclone = spawn(rclonePath, rcloneArgs, { windowsHide: true });

        let rcloneStderr = '';
        rclone.stderr.on('data', (d) => {
            const output = d.toString();
            rcloneStderr += output;
            const pctMatch = output.match(/([0-9]+)%/);
            if (pctMatch) {
                const p = parseInt(pctMatch[1], 10);
                const progress = Math.min(95, 70 + p * 0.25);
                setStatus('uploading', progress, `Uploading to MEGA: ${p}%`).catch(() => {});
            }
        });

        const exitCode = await new Promise((res) => rclone.on('close', res));
        if (exitCode !== 0) {
            console.error(`[Upload7] Rclone move failed code=${exitCode}. Stderr:`, rcloneStderr.trim() || '(none)');
            throw new Error(`Rclone move failed with code ${exitCode}. ${rcloneStderr.trim().slice(-300) || 'Check MEGA token/config.'}`);
        }

        await setStatus('processing', 96, 'Generating public link...');

        const fullRemotePath = `${RCLONE_MEGA_REMOTE}:${remoteFilePath}`;
        const megaLink = await new Promise((resolve) => {
            const linker = spawn(rclonePath, ['link', fullRemotePath], { windowsHide: true });
            let out = '';
            let err = '';
            linker.stdout.on('data', (d) => { out += d.toString(); });
            linker.stderr.on('data', (d) => { err += d.toString(); });
            linker.on('close', () => {
                const combined = (out + '\n' + err).trim();
                const match = combined.match(/https:\/\/mega\.(nz|co\.nz)\/#[^\s'"<>]+/);
                resolve(match ? match[0].trim() : null);
            });
        });

        if (!megaLink) throw new Error('Could not generate MEGA link');

        const savedFile = await saveFileAndInvalidateCache({
            user,
            data: { ...meta, sectionType: section },
            megaLink,
            remoteFilePath
        });

        const fileObj = savedFile.toObject ? savedFile.toObject() : savedFile;
        await redis.set(UPLOAD_STATUS_PREFIX + fileId, JSON.stringify({ status: 'completed', file: fileObj }), 'EX', UPLOAD_STATUS_TTL);
        console.log('[Upload7] Completed', fileId);

    } catch (err) {
        console.error('[Upload7] Failed:', err.message);
        await setUploadError(fileId, err.message);
        cleanupChunksForUpload(safeFileId);
        if (stitchedPath && fs.existsSync(stitchedPath)) try { fs.unlinkSync(stitchedPath); } catch (_) {}
        if (uploadDir && fs.existsSync(uploadDir)) try { fs.rmdirSync(uploadDir); } catch (_) {}
    } finally {
        if (stitchedPath && fs.existsSync(stitchedPath)) try { fs.unlinkSync(stitchedPath); } catch (_) {}
        if (uploadDir && fs.existsSync(uploadDir)) try { fs.rmdirSync(uploadDir); } catch (_) {}
        await redis.del(UPLOAD_META_PREFIX + fileId).catch(() => {});
    }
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
        highWaterMark: 2 * 1024 * 1024,       // 2MB internal buffer (faster for 16GB RAM)
        limits: {
            fileSize: 1024 * 1024 * 1024      // 1GB limit
        }
    });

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
            console.error('[Upload7] Chunk write error:', err.message);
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
                        userId: (req.user && req.user.id) ? String(req.user.id) : (req.user && req.user.sub) ? String(req.user.sub) : ''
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
                console.error('[Upload7] Chunk finish error:', err.message);
                if (!responded) safeSend(500, { message: err.message || 'Chunk processing failed' });
            }
        });
    });

    busboy.on('error', (err) => {
        console.error('[Upload7] Busboy error:', err.message);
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
        console.error('[Upload7] RecentFiles error:', err.message);
    }
    notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: data.sectionType });
    try {
        const storageData = await redisService.getStorageOverviewFromDb(userIdString);
        await redisService.setStorageOverviewInRedis(userIdString, storageData);
        notifyClients({ type: 'storage_update', userId: userIdString, storageData });
    } catch (storageErr) {
        console.error('[Upload7] Storage overview update error:', storageErr.message);
    }
    return newFile;
}

const { getUploadStatus } = require('./fileController3');

module.exports = { uploadFile, getUploadStatus };
