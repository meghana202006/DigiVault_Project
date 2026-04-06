/**
 * Download route: stream encrypted file from MEGA via rclone cat.
 * Response has Content-Disposition: attachment so the frontend can fetch, decrypt, and trigger "Save As".
 * GET /api/files/download/:id — requires auth; file must belong to req.user.
 */

const path = require('path');
const { spawn } = require('child_process');
const File = require('../../models/file');

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

const isWin = process.platform === 'win32';
const RCLONE_EXE = process.env.RCLONE_PATH || process.env.RCLONE_EXE || (isWin ? 'D:/rclone/rclone.exe' : 'rclone');
const RCLONE_MEGA_REMOTE = process.env.RCLONE_MEGA_REMOTE || 'mymega';

function getOriginalChunkSize(fileSize) {
    if (fileSize >= SIZE_600_MB) return 20 * MB;
    if (fileSize > SIZE_100_MB) return 10 * MB;
    return 5 * MB;
}

const downloadFile = async (req, res) => {
    try {
        const fileId = req.params.id;
        const userId = req.user?.id || req.user?._id;

        if (!userId) {
            return res.status(401).json({ message: 'Unauthorized' });
        }

        const file = await File.findOne({ _id: fileId, user: userId });
        if (!file) {
            return res.status(404).json({ message: 'File not found' });
        }

        const remotePath = file.remotePath;
        if (!remotePath) {
            return res.status(400).json({ message: 'File has no remote path' });
        }

        const normalizedRemote = remotePath.replace(/\\/g, '/');
        const rcloneSource = `${RCLONE_MEGA_REMOTE}:${normalizedRemote}`;

        const fileSize = Number(file.size) || 0;
        if (fileSize <= 0) {
            return res.status(400).json({ message: 'Invalid file size' });
        }

        const originalChunkSize = getOriginalChunkSize(fileSize);
        const totalChunks = Math.ceil(fileSize / originalChunkSize);
        const totalEncryptedSize = fileSize + totalChunks * 16;

        const originalName = file.originalName || file.name || 'file.dat';
        const safeName = encodeURIComponent(originalName);

        // Stream is encrypted; frontend decrypts then triggers save. Use octet-stream for raw bytes.
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"; filename*=UTF-8''${safeName}`);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', totalEncryptedSize);

        const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));
        const rclone = spawn(rclonePath, [
            'cat',
            rcloneSource,
            '--multi-thread-streams', '8',
            '--buffer-size', '32M'
        ], { windowsHide: true });

        let rcloneStderr = '';
        rclone.stderr.on('data', (data) => {
            const s = data.toString();
            rcloneStderr += s;
        });

        rclone.stdout.pipe(res);

        rclone.on('close', (code) => {
            if (code !== 0) {
                console.error(`[Download] Rclone exited with code ${code} for ${fileId}. Stderr:`, rcloneStderr.trim() || '(none)');
            }
            if (!res.writableEnded) res.end();
        });

        rclone.on('error', (err) => {
            console.error(`[Download] ${fileId}:`, err.message);
            if (!res.headersSent) res.status(500).json({ message: 'Download failed' });
            else if (!res.writableEnded) res.end();
        });

        let clientClosed = false;
        req.on('close', () => {
            if (clientClosed) return;
            clientClosed = true;
            if (!res.writableEnded && !rclone.killed) {
                rclone.kill();
            }
        });
    } catch (err) {
        console.error('[Download] Controller error:', err);
        if (!res.headersSent) res.status(500).json({ message: 'Download failed' });
    }
};

module.exports = { downloadFile };
