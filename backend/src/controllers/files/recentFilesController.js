const User = require('../../models/userModel');
const redisService = require('../../utils/redisService');

/**
 * Get recent files for the authenticated user.
 * Resolves user by id or email (sub) same as dashboard/metadata so token shape doesn't cause 401.
 */
const getRecentFiles = async (req, res) => {
    try {
        const tokenId = req.user?.id || req.user?._id;
        const tokenSub = req.user?.sub || req.user?.email;
        const isTokenIdObjectId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

        let user;
        if (isTokenIdObjectId) {
            user = await User.findById(tokenId).select('_id').lean();
        } else {
            const userEmail = (tokenSub || '').toString().toLowerCase().trim();
            if (!userEmail) return res.status(401).json({ message: 'Invalid token - user email not found' });
            user = await User.findOne({ email: userEmail }).select('_id').lean();
        }

        if (!user) return res.status(401).json({ message: 'User not found' });

        const userId = user._id.toString();
        const { section, limit: limitParam } = req.query;
        const limit = Math.min(parseInt(limitParam) || 10, 20);

        await redisService.sendRecentFilesFromDB(user._id);

        const recentFiles = await redisService.getRecentFiles({
            sectionId: section || null,
            userId,
            limit
        });

        return res.status(200).json({
            message: 'Recent files fetched successfully',
            count: recentFiles.length,
            files: recentFiles
        });
    } catch (error) {
        console.error('[RecentFiles] Error fetching recent files:', error);
        return res.status(500).json({
            message: 'Failed to fetch recent files',
            error: error.message
        });
    }
};

/**
 * Get global recent files (across all users) - for admin/public dashboard.
 * Query params:
 *   - section: Filter by section type
 *   - limit: Number of files to return (default 10)
 */
const getGlobalRecentFiles = async (req, res) => {
    try {
        const { section, limit: limitParam } = req.query;
        const limit = Math.min(parseInt(limitParam) || 10, 20);

        const recentFiles = await redisService.getRecentFiles({
            sectionId: section || null,
            userId: null,
            limit: limit
        });

        return res.status(200).json({
            message: 'Global recent files fetched successfully',
            count: recentFiles.length,
            files: recentFiles
        });
    } catch (error) {
        console.error('[RecentFiles] Error fetching global recent files:', error);
        return res.status(500).json({
            message: 'Failed to fetch global recent files',
            error: error.message
        });
    }
};

module.exports = { getRecentFiles, getGlobalRecentFiles };
