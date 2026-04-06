/**
 * Stream encrypted file from MEGA to frontend in a single connection.
 * One MEGA download stream is piped directly to the response for efficient streaming
 * without per-chunk round-trips or wait-between-chunks lag.
 * GET /api/files/stream-encrypted/:id
 */

const File = require('../../models/file');
const User = require('../../models/userModel');
const { File: MegaFile } = require('megajs');
const { decryptPasskey, decryptFileLink } = require('../../utils/crypto');

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;
const LOG_INTERVAL_BYTES = 1 * MB;

/**
 * Get the original chunk size used by the frontend for a given file size.
 * Must match frontend (fileEncryption.js): 5MB (≤100MB), 10MB (100–600MB), 20MB (≥600MB).
 */
function getOriginalChunkSize(fileSize) {
    if (fileSize >= SIZE_600_MB) return 20 * MB;
    if (fileSize > SIZE_100_MB) return 10 * MB;
    return 5 * MB;
}

/**
 * Stream encrypted file from MEGA: single request, direct pipe to response.
 * GET /api/files/stream-encrypted/:id — requires auth; file must belong to req.user.
 * Resolves user the same way as metadata/dashboard (by id or email) to avoid 404.
 */
const streamEncryptedChunks = async (req, res) => {
    try {
        const fileId = req.params.id;

        // Resolve user same as metadata/dashboard (handles both JWT id and sub)
        const tokenId = req.user?.id || req.user?._id;
        const tokenSub = req.user?.sub || req.user?.email;
        const isTokenIdObjectId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

        let user;
        if (isTokenIdObjectId) {
            user = await User.findById(tokenId).select('_id passkey').lean();
        } else {
            const userEmail = (tokenSub || '').toString().toLowerCase().trim();
            if (!userEmail) return res.status(401).json({ message: 'Unauthorized' });
            user = await User.findOne({ email: userEmail }).select('_id passkey').lean();
        }
        if (!user) return res.status(401).json({ message: 'User not found.' });

        const userId = user._id;

        const fileDoc = await File.findOne({ _id: fileId, user: userId });
        if (!fileDoc) {
            return res.status(404).json({ message: 'File not found' });
        }

        let megaLink;
        if (user.passkey) {
            const rawUserPasskey = decryptPasskey(user.passkey);
            megaLink = decryptFileLink(fileDoc.url, rawUserPasskey);
        } else {
            megaLink = fileDoc.url;
        }
        if (!megaLink || typeof megaLink !== 'string') {
            return res.status(500).json({ message: 'File link unavailable.' });
        }

        const fileSize = Number(fileDoc.size) || 0;
        if (fileSize <= 0) {
            return res.status(400).json({ message: 'Invalid file size' });
        }

        const originalChunkSize = getOriginalChunkSize(fileSize);
        const totalChunks = Math.ceil(fileSize / originalChunkSize);
        const totalEncryptedSize = fileSize + totalChunks * 16;

        const megaFile = MegaFile.fromURL(megaLink);
        await megaFile.loadAttributes();

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', totalEncryptedSize);
        res.setHeader('Accept-Ranges', 'none');

        const megaStream = megaFile.download();
        let isCleanupRun = false;
        let cleanupReason = '';
        const totalSentRef = { current: 0 };
        let lastLogged = 0;

        const cleanup = (reason) => {
            if (isCleanupRun) return;
            isCleanupRun = true;
            if (reason) cleanupReason = reason;
            console.log(`[StreamEncrypted] ${fileId} cleanup reason=${cleanupReason || 'unknown'} totalSent=${(totalSentRef.current / MB).toFixed(2)} MB`);
            try {
                if (megaStream && typeof megaStream.unpipe === 'function') megaStream.unpipe();
                if (megaStream && typeof megaStream.destroy === 'function') megaStream.destroy();
            } catch (_) { /* ignore */ }
        };

        res.on('close', () => cleanup('res.close'));
        res.on('error', () => cleanup('res.error'));
        req.on('close', () => cleanup('req.close'));

        megaStream.on('error', (err) => {
            if (!isCleanupRun) console.error('[StreamEncrypted] MEGA stream error:', err.message);
            cleanup('mega.error');
            if (!res.writableEnded) res.end();
        });

        // Manual pump with write guard: never call res.write when res is destroyed (stops "write after destroyed")
        megaStream.on('data', (chunk) => {
            if (isCleanupRun || res.destroyed || !res.writable) return cleanup('guard');
            try {
                totalSentRef.current += chunk.length;
                if (totalSentRef.current - lastLogged >= LOG_INTERVAL_BYTES) {
                    console.log(`[StreamEncrypted] ${fileId} progress sent=${(totalSentRef.current / MB).toFixed(2)} / ${(totalEncryptedSize / MB).toFixed(2)} MB`);
                    lastLogged = totalSentRef.current;
                }
                const ok = res.write(chunk);
                if (!ok) {
                    megaStream.pause();
                    res.once('drain', () => {
                        if (!isCleanupRun && res.writable) megaStream.resume();
                    });
                }
            } catch (writeErr) {
                console.error('[StreamEncrypted] write error:', writeErr.message);
                cleanup('writeError');
            }
        });
        megaStream.on('end', () => {
            console.log(`[StreamEncrypted] ${fileId} END totalSent=${(totalSentRef.current / MB).toFixed(2)} MB`);
            if (!res.destroyed && res.writable) res.end();
        });
    } catch (error) {
        console.error('[StreamEncrypted] Error:', error.message);
        if (!res.headersSent) {
            res.status(500).json({ message: 'Streaming failed', error: error.message });
        } else {
            res.end();
        }
    }
};

module.exports = {
    streamEncryptedChunks,
    getOriginalChunkSize
};
