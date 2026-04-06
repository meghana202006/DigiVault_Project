/**
 * GET /api/files/metadata/:fileId
 * Returns file metadata and security fields needed for frontend decryption.
 * Only the file owner can access. Does not expose the MEGA URL.
 * Requires valid JWT in Authorization: Bearer <token>.
 *
 * Tries Redis (dashboard cache) first for ownership + metadata; falls back to DB if cache miss or file not in cache.
 */

const mongoose = require('mongoose');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods } = require('../../utils/redisCache');

/**
 * Resolve current user's DB _id from JWT: try id first, then email (sub).
 * Returns array of candidate user ids (as strings) so we can match file.user in any format.
 */
async function resolveUserIdsFromToken(req) {
    const tokenId = req.user?.id || req.user?._id;
    const tokenSub = req.user?.sub || req.user?.email;
    const ids = new Set();

    if (tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId))) {
        const u = await User.findById(tokenId).select('_id').lean();
        if (u) ids.add(String(u._id));
    }
    const userEmail = (tokenSub || '').toString().toLowerCase().trim();
    if (userEmail) {
        const u = await User.findOne({ email: userEmail }).select('_id').lean();
        if (u) ids.add(String(u._id));
    }
    return Array.from(ids);
}

const getFileMetadata = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: 'Invalid or expired token. Please log in again.' });
        }

        const fileId = (req.params.fileId || '').trim();
        if (!fileId) {
            return res.status(400).json({ message: 'File ID is required.' });
        }
        if (!mongoose.Types.ObjectId.isValid(fileId) || String(fileId).length !== 24) {
            return res.status(400).json({ message: 'Invalid file ID format.' });
        }

        const allowedUserIds = await resolveUserIdsFromToken(req);
        if (allowedUserIds.length === 0) {
            return res.status(401).json({ message: 'User not identified. Please log in again.' });
        }

        // Try Redis (dashboard cache) first: key is files:user:{userId}, value is array of file docs with user, security, etc.
        const cacheKey = allowedUserIds[0];
        const cachedFiles = await cacheMethods.get(cacheKey);
        if (Array.isArray(cachedFiles)) {
            const file = cachedFiles.find((f) => f && String(f._id) === fileId);
            if (file) {
                const fileOwnerStr = file.user != null ? String(file.user) : '';
                if (fileOwnerStr && allowedUserIds.includes(fileOwnerStr)) {
                    return res.json({
                        _id: file._id,
                        name: file.name,
                        originalName: file.originalName,
                        size: file.size,
                        mimeType: file.mimeType,
                        fileType: file.fileType,
                        createdAt: file.createdAt,
                        updatedAt: file.updatedAt ?? null,
                        security: {
                            wrappedKey: file.security?.wrappedKey ?? [],
                            masterIV: file.security?.masterIV ?? []
                        }
                    });
                }
            }
        }

        // Cache miss or file not in cache: resolve from DB
        const objectId = new mongoose.Types.ObjectId(fileId);
        const file = await File.findOne(
            { _id: objectId },
            { url: 0, remotePath: 0 }
        ).lean();

        if (!file) {
            if (process.env.NODE_ENV !== 'production') {
                console.warn(`[FileMetadata] 404: no file with _id=${fileId}`);
            }
            return res.status(404).json({ message: 'File not found' });
        }

        const fileOwnerStr = file.user != null ? String(file.user) : '';
        if (!fileOwnerStr || !allowedUserIds.includes(fileOwnerStr)) {
            if (process.env.NODE_ENV !== 'production') {
                console.warn(`[FileMetadata] 404: file ${fileId} owner=${fileOwnerStr || 'null'} not in allowed=[${allowedUserIds.join(',')}]`);
            }
            return res.status(404).json({ message: 'File not found' });
        }

        const metadata = {
            _id: file._id,
            name: file.name,
            originalName: file.originalName,
            size: file.size,
            mimeType: file.mimeType,
            fileType: file.fileType,
            createdAt: file.createdAt,
            updatedAt: file.updatedAt ?? null,
            security: {
                wrappedKey: file.security?.wrappedKey ?? [],
                masterIV: file.security?.masterIV ?? []
            }
        };

        return res.json(metadata);
    } catch (error) {
        console.error('[FileMetadata] Error:', error.message);
        return res.status(500).json({ message: 'Failed to get file metadata', error: error.message });
    }
};

module.exports = {
    getFileMetadata
};
