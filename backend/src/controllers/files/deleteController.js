const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods } = require('../../utils/redisCache');
const redisService = require('../../utils/redisService');
const { notifyClients } = require('../../utils/socket');
const { decryptPasskey, decryptFileLink } = require('../../utils/crypto');
const { File: MegaFile } = require('megajs');

const deleteFile = async (req, res) => {
    try {
        const fileId = req.params.id;
        const userEmail = req.user.sub; // From JWT

        // 1. Authenticate User
        const user = await User.findOne({ email: userEmail.toLowerCase().trim() }).select('_id passkey');
        if (!user) return res.status(401).json({ message: "User not found" });

        const userIdString = user._id.toString();

        // 2. Fetch File from MongoDB
        const file = await File.findOne({ _id: fileId, user: user._id });
        if (!file) return res.status(404).json({ message: "File not found or unauthorized" });

        // 3. Delete from MEGA (using MEGA SDK – no MEGAcmd)
        if (file.url) {
            try {
                let megaLink = file.url;
                if (user.passkey) {
                    const rawUserPasskey = decryptPasskey(user.passkey);
                    megaLink = decryptFileLink(file.url, rawUserPasskey);
                }
                if (megaLink && typeof megaLink === 'string') {
                    const megaFile = MegaFile.fromURL(megaLink);
                    await megaFile.delete();
                    console.log('✅ File deleted from MEGA cloud storage');
                }
            } catch (megaError) {
                console.warn('⚠️ MEGA delete failed:', megaError.message);
            }
        } else {
            console.warn('⚠️ No file URL found. Cleaning DB only.');
        }

        // 4. DATABASE DELETION
        const deletedFileType = file.fileType;
        const deletedFileId = file._id.toString();

        await File.deleteOne({ _id: fileId });
        console.log('✅ Metadata removed from MongoDB');

        // 5. REDIS CACHE & RECENT LISTS CLEANUP
        try {
            await cacheMethods.del(userIdString);
            await cacheMethods.del(`${userIdString}:recent10`);
            await redisService.removeFileFromRecent(userIdString, deletedFileId, deletedFileType);
            console.log('[Cache/Redis] Cleanup complete for user:', userIdString);
        } catch (cacheErr) {
            console.error('[Cache] Cleanup error:', cacheErr.message);
        }

        // 5b. STORAGE OVERVIEW: recalc and push so Dashboard updates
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
        } catch (storageErr) {
            console.error('[Delete] Storage overview update error:', storageErr.message);
        }

        return res.status(200).json({
            message: "File deleted successfully",
            fileId: deletedFileId
        });
    } catch (err) {
        console.error("Delete operation failed:", err);
        res.status(500).json({
            message: "Internal Server Error",
            error: err.message
        });
    }
};

module.exports = { deleteFile };