/**
 * storageStatsController.js – Returns total and section-wise storage (from Redis or MongoDB).
 * GET /api/files/storage-stats
 * Response: { totalUsedBytes, totalUsedGB, sections: [ { name, usage, fileCount } ] }
 */

const User = require('../../models/userModel');
const redisService = require('../../utils/redisService');

async function resolveUserId(req) {
  const tokenId = req.user?.id || req.user?._id;
  const tokenSub = req.user?.sub || req.user?.email;
  const isObjectId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

  if (isObjectId) {
    const user = await User.findById(tokenId).select('_id').lean();
    if (user) return String(user._id);
  }
  const email = String(tokenSub || '').toLowerCase().trim();
  if (!email) return null;
  const user = await User.findOne({ email }).select('_id').lean();
  return user ? String(user._id) : null;
}

const getStorageStats = async (req, res) => {
  try {
    const userIdString = await resolveUserId(req);
    if (!userIdString) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const stats = await redisService.getStorageStats(userIdString);
    return res.status(200).json(stats);
  } catch (err) {
    console.error('[StorageStats] Error:', err.message);
    return res.status(500).json({
      message: 'Failed to get storage stats',
      error: err.message
    });
  }
};

module.exports = { getStorageStats };
