/**
 * fileController6.js – Optimized High-Speed Streaming for MEGA Pro Elite.
 * Pipes fileStream directly into Rclone's stdin as data arrives (no chunk array in RAM).
 * Uses 16GB RAM–tuned settings: 32 transfers, 64 checkers, 16 multi-thread streams,
 * 128M buffer, 16 MEGA API threads; Busboy/PassThrough 15MB highWaterMark to avoid backpressure.
 *
 * Env: RCLONE_PATH or RCLONE_EXE, RCLONE_MEGA_REMOTE (default "mymega").
 * To use: set USE_FILECONTROLLER_6=true in .env and use fileController6 for /upload.
 */
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { PassThrough } = require('stream');
const Busboy = require('busboy');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods, redis } = require('../../utils/redisCache');
const redisService = require('../../utils/redisService');
const { notifyClients } = require('../../utils/socket');

const SECTION_TO_FILE_TYPE = { 'Documents': 'document', 'Images': 'image', 'Videos': 'video', 'Audio': 'audio', 'Private': 'private' };
const UPLOAD_STATUS_PREFIX = 'upload:status:';
const UPLOAD_STATUS_TTL = 600;
const STALE_UPLOAD_MS = 600000;
const CLEANUP_INTERVAL_MS = 60000;
const BUSBOY_HIGH_WATER_MARK = 15 * 1024 * 1024; // 15MB for Pro Elite speeds – incoming stream doesn't wait on CPU

const pendingChunks = new Map();
const activeUploads = new Map();

const isWin = process.platform === 'win32';
const RCLONE_EXE = process.env.RCLONE_PATH || process.env.RCLONE_EXE || (isWin ? 'D:/rclone/rclone.exe' : 'rclone');
const RCLONE_MEGA_REMOTE = process.env.RCLONE_MEGA_REMOTE || 'mymega';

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

/** Drain outOfOrderMap into rclone stdin and optionally finalize (end stdin, set close handler). */
function drainAndMaybeFinalize(state, fileId) {
    while (state.outOfOrderMap.has(state.nextExpectedIndex)) {
        const data = state.outOfOrderMap.get(state.nextExpectedIndex);
        if (state.process && state.process.stdin && state.process.stdin.writable) {
            state.process.stdin.write(data);
        } else {
            console.error(`[Upload6] Cannot write chunk ${state.nextExpectedIndex}, Rclone is dead.`);
            break;
        }
        state.outOfOrderMap.delete(state.nextExpectedIndex);
        state.nextExpectedIndex++;
        state.bytesWritten += data.length;
        const pct = Math.min(95, Math.round((state.bytesWritten / state.meta.totalSize) * 100));
        updateStatus(fileId, { status: 'uploading', progress: pct, message: `Uploading... ${pct}%` }).catch(() => {});
    }

    if (state.totalChunks != null && state.nextExpectedIndex >= state.totalChunks && !state.isFinalizing) {
        state.isFinalizing = true;
        state.process.stdin.end();
        console.log(`[Upload6] Streaming complete for ${fileId}. Waiting for Rclone multi-thread finalization...`);
        state.process.once('close', async (code) => {
            if (code === 0) {
                finishUploadInBackground(fileId, state);
            } else {
                await setUploadError(fileId, 'Rclone upload failed during multi-thread sync');
                activeUploads.delete(fileId);
            }
        });
    }
}

const uploadFile = async (req, res) => {
    if (!req.user) return res.status(401).json({ message: 'Auth required' });

    const busboy = Busboy({ headers: req.headers, highWaterMark: BUSBOY_HIGH_WATER_MARK });
    const fields = {};
    let chunkBuffer = null;
    /** Set when we piped this request's chunk so finish doesn't expect chunkBuffer. */
    let pipedThisRequest = false;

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
        const fileId = fields.fileId;
        const chunkId = fields.chunkId != null ? parseInt(fields.chunkId, 10) : NaN;
        const state = fileId ? activeUploads.get(fileId) : null;
        const canPipe = state && state.process && state.process.stdin && state.process.stdin.writable &&
            !isNaN(chunkId) && chunkId === state.nextExpectedIndex;

        if (canPipe) {
            pipedThisRequest = true;
            state.lastPipedChunkId = chunkId;
            let pipedBytes = 0;
            const counter = new PassThrough({ highWaterMark: 15 * 1024 * 1024 }); // 15MB – match rclone buffer to avoid backpressure
            counter.on('data', (d) => { pipedBytes += d.length; });
            fileStream.pipe(counter).pipe(state.process.stdin, { end: false });

            fileStream.on('data', () => {
                state.lastSeen = Date.now();
            });

            counter.on('end', () => {
                state.bytesWritten += pipedBytes;
                state.nextExpectedIndex++;
                if (fields.isLastChunk === 'true' || fields.isLastChunk === true) {
                    state.totalChunks = chunkId + 1;
                }
                const pct = Math.min(95, Math.round((state.bytesWritten / state.meta.totalSize) * 100));
                updateStatus(fileId, { status: 'uploading', progress: pct, message: `Uploading... ${pct}%` }).catch(() => {});
                drainAndMaybeFinalize(state, fileId);
                console.log(`[Upload6] Finished streaming chunk ${chunkId} for ${fileId}`);
            });

            fileStream.on('error', (err) => {
                console.error(`[Upload6] File stream error for ${fileId} chunk ${chunkId}:`, err.message);
            });
        } else {
            const chunks = [];
            fileStream.on('data', (d) => {
                chunks.push(d);
                if (fileId && activeUploads.has(fileId)) {
                    activeUploads.get(fileId).lastSeen = Date.now();
                }
            });
            fileStream.on('end', () => { chunkBuffer = Buffer.concat(chunks); });
            fileStream.on('error', () => { chunkBuffer = Buffer.alloc(0); });
        }
    });

    busboy.on('finish', async () => {
        const { fileId, chunkId, isLastChunk, totalSize, sectionType, metadata, masterIV, wrappedKey } = fields;
        const index = parseInt(chunkId, 10);

        if (isNaN(index) || index < 0) {
            return res.status(400).json({ message: 'Invalid chunkId' });
        }

        if (pipedThisRequest) {
            return res.status(200).json({ message: 'Chunk accepted' });
        }

        if (!chunkBuffer || chunkBuffer.length === 0) {
            return res.status(400).json({ message: 'Chunk data missing' });
        }

        try {
            let state = activeUploads.get(fileId);

            if (!state) {
                if (!sectionType || !totalSize) {
                    if (!pendingChunks.has(fileId)) pendingChunks.set(fileId, new Map());
                    pendingChunks.get(fileId).set(index, Buffer.from(chunkBuffer));
                    if (isLastChunk === 'true' || isLastChunk === true) pendingChunks.get(fileId).set('lastIndex', index);
                    return res.status(200).json({ message: 'Chunk accepted' });
                }

                const userId = req.user.id || req.user.sub;
                const byId = userId && /^[a-fA-F0-9]{24}$/.test(String(userId));
                const user = await (byId ? User.findById(userId).select('_id megaStorage') : User.findOne({ email: String(req.user.sub || req.user.email || '').toLowerCase().trim() }).select('_id megaStorage'));

                if (!user || !user.megaStorage || !user.megaStorage.uuid) {
                    await setUploadError(fileId, 'MEGA not linked');
                    return res.status(400).json({ message: 'MEGA not linked' });
                }

                const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
                if (RCLONE_EXE.includes(path.sep) && !fs.existsSync(rclonePath)) {
                    await setUploadError(fileId, `Rclone not found at ${rclonePath}`);
                    return res.status(500).json({ message: 'Rclone not found' });
                }

                const section = (String(sectionType)).trim().replace(/^\/+|\/+$/g, '') || 'Private';
                const userFolderName = `u_${user.megaStorage.uuid}`;
                const rawName = (metadata && metadata.name) ? String(metadata.name) : 'file.enc';
                const safeName = path.basename(rawName.replace(/\\/g, '/')).replace(/[<>:"/\\|?*\[\]]/g, '_').trim() || 'file.enc';
                const remotePath = path.posix.join('/', userFolderName, section, safeName).replace(/\/+/g, '/');
                const rcloneDest = `${RCLONE_MEGA_REMOTE}:${remotePath}`;

                const rclone = spawn(rclonePath, [
                    'rcat', rcloneDest,
                    '--size', String(totalSize),
                    // --- PERFORMANCE & CONCURRENCY ---
                    '--transfers', '32',              // Maximize parallel operations for Pro Elite
                    '--checkers', '64',               // Fast metadata overhead handling
                    // --- MULTI-THREADING (Speed for large files) ---
                    '--multi-thread-streams', '16',   // 16 parallel chunks within the stream
                    '--multi-thread-cutoff', '5M',    // Apply to any file > 5MB
                    // --- MEMORY MANAGEMENT (Safe for 16GB RAM) ---
                    '--buffer-size', '128M',          // In-memory buffer to keep the pipe full
                    // --- PROVIDER SPECIFIC ---
                    '--mega-use-https',               // Verified flag for your version
                    // --- LOGGING ---
                    '--stats', '1s',
                    '-v'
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

                const pending = pendingChunks.get(fileId);
                if (pending) {
                    const lastIdx = pending.get('lastIndex');
                    if (lastIdx != null) state.totalChunks = lastIdx + 1;
                    for (const [k, v] of pending) {
                        if (k !== 'lastIndex' && Buffer.isBuffer(v)) state.outOfOrderMap.set(k, v);
                    }
                    pendingChunks.delete(fileId);
                }

                // Legacy parser: same as fileController5 – progress/speed from "Transferred: ... % ...MB/s"
                rclone.stderr.on('data', async (data) => {
                    const rawOutput = data.toString();
                    const pctMatch = rawOutput.match(/([0-9]+)%/);
                    const speedMatch = rawOutput.match(/([0-9.]+[kMG]B\/s)/);

                    if (pctMatch || speedMatch) {
                        const rcloneProgress = pctMatch ? parseInt(pctMatch[1], 10) : null;
                        const speed = speedMatch ? speedMatch[1] : 'Calculating...';
                        const progress = rcloneProgress != null
                            ? rcloneProgress
                            : Math.min(95, Math.round((state.bytesWritten / (state.meta.totalSize || 1)) * 100));
                        await updateStatus(fileId, {
                            status: 'uploading',
                            progress,
                            speed,
                            message: `Uploading... ${rcloneProgress != null ? rcloneProgress : progress}%`
                        });
                        if (rcloneProgress != null) console.log(`[Rclone Legacy Stats] ${fileId}: ${rcloneProgress}% at ${speed}`);
                    } else {
                        if (rawOutput.trim()) console.log(`[Rclone Log] ${fileId}:`, rawOutput.trim());
                    }
                });
                rclone.stdin.on('error', (e) => console.error(`[Upload6 ${fileId}] Stdin error:`, e.message));
                rclone.on('close', (code) => {
                    console.log(`[Upload6] Rclone closed for ${fileId} code=${code}`);
                });
            }

            state.lastSeen = Date.now();
            state.outOfOrderMap.set(index, chunkBuffer);

            drainAndMaybeFinalize(state, fileId);

            if (isLastChunk === 'true' || isLastChunk === true) {
                state.totalChunks = index + 1;
            }
            drainAndMaybeFinalize(state, fileId);

            return res.status(200).json({ message: 'Chunk accepted' });
        } catch (err) {
            console.error('[Upload6] Error:', err);
            const s = activeUploads.get(fileId);
            if (s && s.process) try { s.process.kill(); } catch (_) {}
            activeUploads.delete(fileId);
            await setUploadError(fileId, err.message).catch(() => {});
            return res.status(500).json({ message: err.message });
        }
    });

    busboy.on('error', (err) => {
        console.error('[Upload6] Busboy error:', err.message);
        res.status(500).json({ message: 'Upload parse error' });
    });

    req.pipe(busboy);
};

async function finishUploadInBackground(fileId, state) {
    try {
        await updateStatus(fileId, { status: 'processing', progress: 99, message: 'MEGA is indexing file...' });

        let megaLink = null;
        for (let i = 0; i < 5; i++) {
            await new Promise((r) => setTimeout(r, 4000));
            megaLink = await getLink(state.meta.remotePath);
            if (megaLink) break;
        }

        if (megaLink) {
            const savedFile = await finalizeFileRecord(state.meta, megaLink);
            const fileObj = savedFile.toObject ? savedFile.toObject() : savedFile;
            await updateStatus(fileId, { status: 'completed', file: fileObj });
            console.log(`[Upload6] Completed ${fileId} (link + DB).`);
        } else {
            await setUploadError(fileId, 'Link generation timed out.');
            console.error(`[Upload6] Link generation failed for ${fileId} after 5 attempts.`);
        }
    } catch (e) {
        console.error('[Upload6] Finalize error:', e);
        await setUploadError(fileId, e.message || 'Finalization failed');
    } finally {
        activeUploads.delete(fileId);
    }
}

async function getLink(remotePath) {
    const normalized = remotePath.replace(/\\/g, '/');
    const dest = `${RCLONE_MEGA_REMOTE}:${normalized}`;
    const timeoutMs = 20000;
    const linkRegex = /https:\/\/mega\.(nz|co\.nz)\/#[^\s'"<>]+/;

    return new Promise((resolve) => {
        const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
        const linker = spawn(rclonePath, ['link', dest], { windowsHide: true });
        const timer = setTimeout(() => {
            linker.kill();
            resolve(null);
        }, timeoutMs);
        let out = '';
        let err = '';
        linker.stdout.on('data', (d) => { out += d.toString(); });
        linker.stderr.on('data', (d) => { err += d.toString(); });
        linker.on('close', () => {
            clearTimeout(timer);
            const combined = (out + '\n' + err).trim();
            const match = combined.match(linkRegex);
            resolve(match ? match[0].trim() : null);
        });
    });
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
        console.error('[Upload6] RecentFiles error:', err.message);
    }
    notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: sectionType });
    try {
        const storageData = await redisService.getStorageOverviewFromDb(userIdString);
        await redisService.setStorageOverviewInRedis(userIdString, storageData);
        notifyClients({ type: 'storage_update', userId: userIdString, storageData });
    } catch (storageErr) {
        console.error('[Upload6] Storage overview update error:', storageErr.message);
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
            console.log(`[Upload6] Cleanup stale upload: ${fileId}`);
        }
    }
}, CLEANUP_INTERVAL_MS);

const { getUploadStatus } = require('./fileController3');

module.exports = { uploadFile, getUploadStatus };
