/**
 * Stream encrypted file from MEGA to frontend in exact chunk ranges.
 * Matches frontend chunk sizes (5MB / 10MB / 20MB) so the client can decrypt chunk-by-chunk.
 * Uses megajs MegaFile.download({ start, end }) for range requests.
 */

const File = require('../../models/file');
const User = require('../../models/userModel');
const { File: MegaFile } = require('megajs');
const { decryptPasskey, decryptFileLink } = require('../../utils/crypto');

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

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
 * Stream encrypted file from MEGA in sequential chunk ranges; pipe each range to the response.
 * GET /api/files/stream-encrypted/:id
 * Requires auth; file must belong to req.user.
 */
const streamEncryptedChunks = async (req, res) => {
    try {
        const fileId = req.params.id;
        const userId = req.user?.id || req.user?._id;

        if (!userId) {
            return res.status(401).json({ message: 'Unauthorized' });
        }

        const fileDoc = await File.findOne({ _id: fileId, user: userId });
        if (!fileDoc) {
            return res.status(404).json({ message: 'File not found' });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(401).json({ message: 'User not found.' });
        }

        // Use passkey to decrypt URL if stored encrypted; otherwise use URL as-is (plain MEGA link).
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
        const encryptedChunkSize = originalChunkSize + 16;
        // Last chunk may be smaller (plaintext lastChunkSize + 16); rest are full encryptedChunkSize.
        const lastPlainSize = fileSize - (totalChunks - 1) * originalChunkSize;
        const lastEncryptedSize = lastPlainSize + 16;
        const totalEncryptedSize = (totalChunks - 1) * encryptedChunkSize + lastEncryptedSize;

        const megaFile = MegaFile.fromURL(megaLink);
        await megaFile.loadAttributes();

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', totalEncryptedSize);

        for (let i = 0; i < totalChunks; i++) {
            const isLast = i === totalChunks - 1;
            const start = i * encryptedChunkSize;
            const end = isLast
                ? totalEncryptedSize - 1
                : (i + 1) * encryptedChunkSize - 1;

            const chunkStream = megaFile.download({ start, end });

            await new Promise((resolve, reject) => {
                chunkStream.pipe(res, { end: false });
                chunkStream.on('end', resolve);
                chunkStream.on('error', reject);
            });
        }

        res.end();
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
