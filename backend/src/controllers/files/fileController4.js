/**
 * fileController4.js – In-memory streaming upload to MEGA via Rclone (no temp files).
 * Chunks are buffered in RAM, reordered via outOfOrderMap, and written directly to
 * rclone stdin. More efficient for large files when chunks can arrive out of order.
 *
 * Env: RCLONE_PATH or RCLONE_EXE, RCLONE_MEGA_REMOTE (default "mymega").
 * Uses same Redis status keys as fileController3 so GET /status/:fileId works.
 *
 * To test: In fileRoutes.js use fileController4 for upload instead of fileController2/3.
 */
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const Busboy = require('busboy');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods, redis } = require('../../utils/redisCache');
const redisService = require('../../utils/redisService');
const { notifyClients } = require('../../utils/socket');

const SECTION_TO_FILE_TYPE = { 'Documents': 'document', 'Images': 'image', 'Videos': 'video', 'Audio': 'audio', 'Private': 'private' };
const UPLOAD_STATUS_PREFIX = 'upload:status:';
const UPLOAD_STATUS_TTL = 300;
const STALE_UPLOAD_MS = 300000;  // 5 min
const CLEANUP_INTERVAL_MS = 60000;

/** Chunks that arrived before we had metadata (fileId -> Map index -> buffer) */
const pendingChunks = new Map();

const isWin = process.platform === 'win32';
const RCLONE_EXE = process.env.RCLONE_PATH || process.env.RCLONE_EXE || (isWin ? 'D:/rclone/rclone.exe' : 'rclone');
const RCLONE_MEGA_REMOTE = process.env.RCLONE_MEGA_REMOTE || 'mymega';

/** Active uploads: fileId -> { process, nextExpectedIndex, outOfOrderMap, meta, totalChunks?, bytesWritten, lastSeen } */
const activeUploads = new Map();

async function updateStatus(fileId, data) {
    try {
        await redis.set(UPLOAD_STATUS_PREFIX + fileId, JSON.stringify(data), 'EX', UPLOAD_STATUS_TTL);
    } catch (e) {
        console.error('[Upload] updateStatus error:', e.message);
    }
}

async function setUploadError(fileId, message) {
    await updateStatus(fileId, { status: 'error', error: message });
}

const uploadFile = async (req, res) => {
    if (!req.user) return res.status(401).json({ message: 'Auth required' });

    const busboy = Busboy({ headers: req.headers });
    const fields = {};
    let chunkBuffer = null;

    busboy.on('field', (name, value) => {
        if (name === 'metadata') {
            try {
                fields[name] = JSON.parse(value);
            } catch (e) {
                fields[name] = value;
            }
        } else {
            fields[name] = value;
        }
    });

    busboy.on('file', (fieldname, fileStream) => {
        const chunks = [];
        fileStream.on('data', (d) => chunks.push(d));
        fileStream.on('end', () => { chunkBuffer = Buffer.concat(chunks); });
        fileStream.on('error', () => { chunkBuffer = Buffer.alloc(0); });
    });

    busboy.on('finish', async () => {
        const { fileId, chunkId, isLastChunk, totalSize, sectionType, metadata, masterIV, wrappedKey } = fields;
        const index = parseInt(chunkId, 10);
        if (isNaN(index) || index < 0) {
            return res.status(400).json({ message: 'Invalid chunkId' });
        }
        if (!chunkBuffer || chunkBuffer.length === 0) {
            return res.status(400).json({ message: 'Chunk data missing' });
        }

        try {
            let state = activeUploads.get(fileId);

            if (!state) {
                if (!sectionType || !totalSize) {
                    // Out-of-order: store chunk until a request with metadata arrives
                    if (!pendingChunks.has(fileId)) pendingChunks.set(fileId, new Map());
                    pendingChunks.get(fileId).set(index, Buffer.from(chunkBuffer));
                    if (isLastChunk === 'true' || isLastChunk === true) pendingChunks.get(fileId).set('lastIndex', index);
                    console.log(`[Upload] Chunk ${index} staged for ${fileId} (waiting for metadata).`);
                    return res.status(200).json({ message: 'Chunk accepted' });
                }

                // JWT sub is email in this app; id is MongoDB _id (see loginController/jwtService)
                const userId = req.user.id || req.user.sub;
                const user = await (userId && /^[a-fA-F0-9]{24}$/.test(String(userId))
                    ? User.findById(userId).select('_id megaStorage')
                    : User.findOne({ email: String(req.user.sub || req.user.email || '').toLowerCase().trim() }).select('_id megaStorage'));
                if (!user || !user.megaStorage?.uuid) {
                    await setUploadError(fileId, 'Account not ready for upload');
                    return res.status(400).json({ message: 'Account not ready for upload' });
                }

                const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
                if (RCLONE_EXE.includes(path.sep) && !fs.existsSync(rclonePath)) {
                    await setUploadError(fileId, `Rclone not found at ${rclonePath}. Set RCLONE_PATH in .env`);
                    return res.status(500).json({ message: 'Rclone not found' });
                }

                await updateStatus(fileId, { status: 'uploading', progress: 5, message: 'Starting...' });

                const section = (String(sectionType)).trim().replace(/^\/+|\/+$/g, '') || 'Private';
                const userFolderName = `u_${user.megaStorage.uuid}`;
                const rawName = (metadata && metadata.name) ? String(metadata.name) : 'upload.enc';
                const safeName = path.basename(rawName.replace(/\\/g, '/')).replace(/[<>:"/\\|?*\[\]]/g, '_').trim() || 'upload.enc';
                const remotePath = path.posix.join('/', userFolderName, section, safeName).replace(/\/+/g, '/');
                const rcloneDest = `${RCLONE_MEGA_REMOTE}:${remotePath}`;
                console.log(`[Upload] Stream started for ${fileId} -> ${rcloneDest}`);

                const rclone = spawn(rclonePath, [
                    'rcat', rcloneDest,
                    '--size', String(totalSize),
                    '--buffer-size', '64M'
                ], { windowsHide: true });

                state = {
                    process: rclone,
                    nextExpectedIndex: 0,
                    outOfOrderMap: new Map(),
                    meta: {
                        sectionType: section,
                        metadata: metadata || {},
                        totalSize: Number(totalSize) || 0,
                        masterIV,
                        wrappedKey,
                        remotePath,
                        user
                    },
                    bytesWritten: 0,
                    lastSeen: Date.now(),
                    isFinalizing: false
                };
                activeUploads.set(fileId, state);

                // Merge chunks that arrived before we had metadata
                const pending = pendingChunks.get(fileId);
                if (pending) {
                    const lastIdx = pending.get('lastIndex');
                    if (lastIdx != null) state.totalChunks = lastIdx + 1;
                    for (const [k, v] of pending) {
                        if (k !== 'lastIndex' && Buffer.isBuffer(v)) state.outOfOrderMap.set(k, v);
                    }
                    pendingChunks.delete(fileId);
                }

                rclone.stderr.on('data', (d) => {
                    const s = d.toString();
                    if (s.trim()) console.log(`[Stream ${fileId}]`, s.trim());
                });
                rclone.stdin.on('error', (e) => console.error(`[Stream ${fileId}] Stdin error:`, e.message));
                rclone.on('close', (code) => {
                    console.log(`[Stream] Rclone closed for ${fileId} with code ${code}`);
                });
                rclone.on('error', (err) => {
                    console.error('[Stream] Rclone error:', err.message);
                    setUploadError(fileId, err.message);
                    activeUploads.delete(fileId);
                });
            }

            state.lastSeen = Date.now();
            state.outOfOrderMap.set(index, chunkBuffer);
            console.log(`[Upload] Chunk ${index} received for ${fileId} (isLastChunk=${isLastChunk === 'true' || isLastChunk === true})`);

            const totalSizeNum = Number(state.meta.totalSize) || 0;

            // Strict serial pipe: only write to stdin inside this loop to ensure order
            while (state.outOfOrderMap.has(state.nextExpectedIndex)) {
                const data = state.outOfOrderMap.get(state.nextExpectedIndex);
                state.process.stdin.write(data);
                state.outOfOrderMap.delete(state.nextExpectedIndex);
                state.nextExpectedIndex++;
                state.bytesWritten += data.length;

                const pct = totalSizeNum > 0
                    ? Math.min(88, Math.round((state.bytesWritten / totalSizeNum) * 100))
                    : Math.min(88, state.nextExpectedIndex * 5);
                await updateStatus(fileId, { status: 'uploading', progress: pct, message: `Uploading... ${pct}%` });
            }
            if (state.nextExpectedIndex > 0) {
                console.log(`[Upload] Chunks 0-${state.nextExpectedIndex - 1} piped to rclone for ${fileId} (bytesWritten=${state.bytesWritten})`);
            }

            if (isLastChunk === 'true' || isLastChunk === true) {
                state.totalChunks = index + 1;
            }

            // Only close stdin when we have actually drained the full sequence (sync termination)
            if (state.totalChunks != null && state.nextExpectedIndex >= state.totalChunks && !state.isFinalizing) {
                state.isFinalizing = true;
                state.process.stdin.end();
                console.log(`[Upload] All ${state.totalChunks} chunks sent for ${fileId}; waiting for rclone to finish.`);

                state.process.once('close', async (code) => {
                    if (code === 0) {
                        console.log(`[Upload] Rclone upload finished successfully for ${fileId} (exitCode=0). Starting link generation.`);
                        await finishUpload(fileId, state);
                    } else {
                        console.error(`[Upload] Rclone upload FAILED for ${fileId} (exitCode=${code}). Not a link-generation issue.`);
                        await setUploadError(fileId, `Upload to MEGA failed (rclone exit ${code})`);
                        activeUploads.delete(fileId);
                    }
                });
            }

            return res.status(200).json({ message: 'Chunk processed' });
        } catch (err) {
            console.error('[Upload Error]', err);
            const state = activeUploads.get(fileId);
            if (state && state.process) try { state.process.kill(); } catch (_) {}
            activeUploads.delete(fileId);
            await setUploadError(fileId, err.message).catch(() => {});
            return res.status(500).json({ message: err.message });
        }
    });

    busboy.on('error', (err) => {
        console.error('[Upload] Busboy error:', err.message);
        res.status(500).json({ message: 'Upload parse error', error: err.message });
    });

    req.pipe(busboy);
};

/** Called when rclone rcat has closed with code 0; runs link generation and DB save */
async function finishUpload(fileId, state) {
    try {
        await updateStatus(fileId, { status: 'processing', progress: 90, message: 'MEGA is indexing...' });
        await new Promise((r) => setTimeout(r, 5000));

        const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
        const megaLink = await generateMegaLink(rclonePath, state.meta.remotePath);

        if (megaLink) {
            await updateStatus(fileId, { status: 'processing', progress: 98, message: 'Saving to database...' });
            const savedFile = await finalizeFileRecord(state.meta, megaLink);
            const fileObj = savedFile.toObject ? savedFile.toObject() : savedFile;
            await updateStatus(fileId, { status: 'completed', file: fileObj });
            console.log(`[Upload] File saved and status completed for ${fileId}.`);
        } else {
            console.error(`[Finalize Error] Link generation failed for ${fileId} after all retries.`);
            await setUploadError(fileId, 'MEGA link generation timed out. Please check your storage.');
        }
    } catch (err) {
        console.error('[Upload] finishUpload error:', err);
        await setUploadError(fileId, 'Upload finalization failed: ' + err.message);
    } finally {
        activeUploads.delete(fileId);
    }
}

/** Refined link generation: path normalization, #! regex, more retries, longer delay. */
async function generateMegaLink(rclonePath, remotePath) {
    const normalizedRemote = remotePath.replace(/\\/g, '/');
    const dest = `${RCLONE_MEGA_REMOTE}:${normalizedRemote}`;
    const maxRetries = 4;
    const retryDelayMs = 5000;
    const timeoutMs = Number(process.env.MEGA_LINK_TIMEOUT_MS) || 25000;
    // File links use #!nodeId!key; allow ! in the fragment so we capture the full URL
    const linkRegex = /https:\/\/mega\.(nz|co\.nz)\/#![^\s'"<>|]+/;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        const result = await new Promise((resolve) => {
            const linker = spawn(rclonePath, ['link', dest], { windowsHide: true });
            const timer = setTimeout(() => {
                linker.kill();
                resolve({ link: null, exitCode: null, output: 'Timed out' });
            }, timeoutMs);
            let out = '';
            let err = '';
            linker.stdout.on('data', (d) => { out += d.toString(); });
            linker.stderr.on('data', (d) => { err += d.toString(); });
            linker.on('close', (code) => {
                clearTimeout(timer);
                const combined = (out + '\n' + err).trim();
                const match = combined.match(linkRegex);
                resolve({
                    link: match ? match[0].trim() : null,
                    exitCode: code,
                    output: combined
                });
            });
        });

        if (result.link) {
            console.log(`[Link Success] Found on attempt ${attempt}: ${result.link}`);
            return result.link;
        }

        console.warn(`[Link Attempt ${attempt}] Failed for: ${dest}. Rclone output: ${(result.output || '').slice(0, 150)}`);
        if (attempt < maxRetries) {
            await new Promise((r) => setTimeout(r, retryDelayMs));
        }
    }
    return null;
}

async function finalizeFileRecord(meta, url) {
    const { user, metadata, totalSize, sectionType, wrappedKey, masterIV, remotePath } = meta;
    const fileType = SECTION_TO_FILE_TYPE[sectionType] || 'private';
    const wrappedKeyArr = wrappedKey ? Array.from(Buffer.from(wrappedKey, 'base64')) : [];
    const masterIVArr = masterIV ? Array.from(Buffer.from(masterIV, 'base64')) : [];

    const newFile = await File.create({
        user: user._id,
        name: metadata.name,
        originalName: metadata.name,
        size: metadata.size ?? totalSize,
        mimeType: metadata.type || 'application/octet-stream',
        fileType,
        url,
        remotePath,
        security: {
            wrappedKey: wrappedKeyArr,
            masterIV: masterIVArr.length ? masterIVArr : undefined
        }
    });

    const userIdString = user._id.toString();
    await cacheMethods.del(userIdString);
    try {
        await redisService.addFileToRecent(userIdString, newFile.toObject(), sectionType || 'Private');
    } catch (err) {
        console.error('[RecentFiles] Error:', err.message);
    }
    notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: sectionType });
    try {
        const storageData = await redisService.getStorageOverviewFromDb(userIdString);
        await redisService.setStorageOverviewInRedis(userIdString, storageData);
        notifyClients({ type: 'storage_update', userId: userIdString, storageData });
    } catch (storageErr) {
        console.error('[Upload4] Storage overview update error:', storageErr.message);
    }

    return newFile;
}

setInterval(() => {
    const now = Date.now();
    for (const [fileId, state] of activeUploads.entries()) {
        if (now - state.lastSeen > STALE_UPLOAD_MS) {
            try {
                state.process.kill();
            } catch (_) {}
            activeUploads.delete(fileId);
            console.log(`[Cleanup] Killed stale upload: ${fileId}`);
        }
    }
}, CLEANUP_INTERVAL_MS);

const { getUploadStatus } = require('./fileController3');

module.exports = { uploadFile, getUploadStatus };
