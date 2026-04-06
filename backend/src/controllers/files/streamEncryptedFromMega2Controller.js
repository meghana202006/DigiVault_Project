/**
 * Stream encrypted file from MEGA to frontend using rclone RCD (Remote Control Daemon).
 * Optimized for performance using persistent RCD connections.
 *
 * GET /api/files/stream-encrypted-rclone/:id
 * Requires auth; file must belong to req.user. File must have remotePath (e.g. from fileController07 upload).
 */

const axios = require('axios');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { RCLONE_RC_URL, REMOTE_NAME, RC_USER, RC_PASS } = require('../../config/rcloneConfig');

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

/** Exact byte mapping for your DigiVault encryption */
function getOriginalChunkSize(fileSize) {
    if (fileSize >= SIZE_600_MB) return 20 * MB;
    if (fileSize > SIZE_100_MB) return 10 * MB;
    return 5 * MB;
}

const streamEncryptedChunksRCD = async (req, res) => {
    try {
        const fileId = req.params.id;
        const tokenId = req.user?.id || req.user?._id;
        const tokenSub = req.user?.sub || req.user?.email;
        const isTokenIdObjectId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

        let userObjectId;
        if (isTokenIdObjectId) {
            const userExists = await User.findById(tokenId).select('_id').lean();
            if (!userExists) return res.status(401).json({ message: 'Unauthorized' });
            userObjectId = userExists._id;
        } else {
            const email = String(tokenSub || '').toLowerCase().trim();
            if (!email) return res.status(401).json({ message: 'Unauthorized' });
            const user = await User.findOne({ email }).select('_id').lean();
            if (!user) return res.status(401).json({ message: 'Unauthorized' });
            userObjectId = user._id;
        }

        const fileDoc = await File.findOne({ _id: fileId, user: userObjectId });
        if (!fileDoc) return res.status(404).json({ message: 'File not found' });

        const remotePath = fileDoc.remotePath;
        if (!remotePath) return res.status(400).json({ message: 'File has no remote path' });

        const normalizedRemote = remotePath.replace(/\\/g, '/');
        // Example: mymega:/user_123/docx/file.docx
        const rcloneSource = `${REMOTE_NAME}:${normalizedRemote}`;

        const fileSize = Number(fileDoc.size) || 0;
        const originalChunkSize = getOriginalChunkSize(fileSize);
        const totalChunks = Math.ceil(fileSize / originalChunkSize);
        const totalEncryptedSize = fileSize + totalChunks * 16;

        // --- SET HEADERS ---
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', totalEncryptedSize);
        res.setHeader('Accept-Ranges', 'none');

        // --- RCD REQUEST ---
        // Note: Using core/command with returnType 'STREAM' is the RCD equivalent of 'rclone cat'
        const rcloneResponse = await axios({
            method: 'post',
            url: `${RCLONE_RC_URL}/core/command`,
            auth: (RC_USER && RC_PASS) ? { username: RC_USER, password: RC_PASS } : undefined,
            data: {
                command: 'cat',
                arg: [rcloneSource],
                // Key Optimizations for MEGA and Large Files:
                opt: {
                    'buffer-size': '32M',
                    'multi-thread-streams': '4',
                    'multi-thread-cutoff': '10M',
                    'vfs-read-ahead': '64M'
                },
                returnType: 'STREAM'
            },
            responseType: 'stream',
            timeout: 0 // Crucial for long transfers
        });

        const rcloneStream = rcloneResponse.data;

        // Pipe the RCD stream directly to the frontend
        rcloneStream.pipe(res);

        // --- ERROR HANDLING & CLEANUP ---
        rcloneStream.on('error', (err) => {
            console.error(`[RCD Stream Error] File ${fileId}:`, err.message);
            if (!res.headersSent) res.status(500).send('Streaming failed');
            else if (!res.writableEnded) res.end();
            rcloneStream.destroy();
        });

        // When client closes (viewer closed, navigate away, or fetch aborted) – cleanup once only
        let closed = false;
        req.on('close', () => {
            if (closed) return;
            closed = true;
            if (rcloneStream && !rcloneStream.destroyed) {
                rcloneStream.destroy();
            }
        });

    } catch (error) {
        const errMsg = error.response?.data?.error || error.message;
        console.error('[Stream RCD] Fatal Error:', errMsg);
        if (!res.headersSent) {
            res.status(500).json({ message: 'Streaming failed', error: errMsg });
        }
    }
};

module.exports = {
    streamEncryptedChunksRCD,
    getOriginalChunkSize
};
