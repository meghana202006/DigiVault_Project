/**
 * storageGlobalController.js – Returns global storage (totalUsedGB) from Redis for the main Storage Overview card.
 * Updated on every upload (fileController07) and delete (deleteController2).
 * GET /api/files/storage-global
 */

const User = require('../../models/userModel');
const redisService = require('../../utils/redisService');

const getStorageGlobal = async (req, res) => {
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

    let global = await redisService.getGlobalStorageFromRedis(userIdString);
    if (!global) {
      const storageData = await redisService.getStorageOverviewFromDb(userIdString);
      await redisService.setStorageOverviewInRedis(userIdString, storageData);
      const totalUsedGB = Object.keys(storageData || {}).reduce(
        (sum, section) => sum + (Number(storageData[section]?.storage) || 0),
        0
      );
      global = {
        totalUsedGB: Math.round(totalUsedGB * 100) / 100,
        updatedAt: new Date().toISOString()
      };
    }

    return res.status(200).json(global);
  } catch (err) {
    console.error('[StorageGlobal] Error:', err.message);
    return res.status(500).json({ message: 'Failed to get storage', error: err.message });
  }
};

module.exports = { getStorageGlobal };
