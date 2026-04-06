/**
 * storageOverviewController.js – Returns per-section storage overview for the Storage Overview section cards.
 * Source: Redis (storage_overview:userId), or DB then cached in Redis. Same data pushed via WebSocket on upload/delete.
 * GET /api/files/storage-overview
 */

const User = require('../../models/userModel');
const redisService = require('../../utils/redisService');

const getStorageOverview = async (req, res) => {
  try {
    const tokenId = req.user?.id;
    const tokenSub = req.user?.sub;
    const isObjectId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

    let userIdString;
    if (isObjectId) {
      const user = await User.findById(tokenId).select('_id').lean();
      if (!user) return res.status(401).json({ message: 'Unauthorized' });
      userIdString = String(user._id);
    } else {
      const email = String(tokenSub || req.user?.email || '').toLowerCase().trim();
      const user = await User.findOne({ email }).select('_id').lean();
      if (!user) return res.status(401).json({ message: 'Unauthorized' });
      userIdString = String(user._id);
    }

    let overview = await redisService.getStorageOverviewFromRedis(userIdString);
    if (!overview) {
      overview = await redisService.getStorageOverviewFromDb(userIdString);
      await redisService.setStorageOverviewInRedis(userIdString, overview);
    }

    const totalUsedGB = Object.keys(overview || {}).reduce(
      (sum, section) => sum + (Number(overview[section]?.storage) || 0),
      0
    );

    return res.status(200).json({
      overview: overview || {},
      totalUsedGB: Math.round(totalUsedGB * 100) / 100,
      updatedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error('[StorageOverview] Error:', err.message);
    return res.status(500).json({ message: 'Failed to get storage overview', error: err.message });
  }
};

module.exports = { getStorageOverview };
