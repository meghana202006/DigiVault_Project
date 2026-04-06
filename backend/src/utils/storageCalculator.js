/**
 * storageCalculator.js – MongoDB-only storage calculation (total + section-wise).
 * No Redis dependency. Use with redisService for caching.
 * File model uses "user" (ObjectId) and "fileType"; section name is derived from fileType.
 */

const mongoose = require('mongoose');
const File = require('../models/file');

const FILE_TYPE_TO_SECTION = {
  document: 'Documents',
  image: 'Images',
  audio: 'Audio',
  video: 'Videos',
  private: 'Private'
};

const SECTION_ORDER = ['Documents', 'Images', 'Audio', 'Videos', 'Private'];

/**
 * Compute total and section-wise storage from MongoDB (aggregation).
 * @param {string} userId - User ObjectId string
 * @returns {Promise<{ totalUsedBytes: number, totalUsedGB: number, sections: Array<{ name: string, usage: number, fileCount: number }> }>}
 */
async function getStorageStatsFromMongo(userId) {
  const id = mongoose.Types.ObjectId.isValid(userId) ? new mongoose.Types.ObjectId(userId) : null;
  if (!id) {
    return {
      totalUsedBytes: 0,
      totalUsedGB: 0,
      sections: SECTION_ORDER.map(name => ({ name, usage: 0, fileCount: 0 }))
    };
  }

  const stats = await File.aggregate([
    { $match: { user: id } },
    {
      $group: {
        _id: '$fileType',
        sectionUsage: { $sum: '$size' },
        fileCount: { $sum: 1 }
      }
    }
  ]);

  const sectionMap = new Map();
  SECTION_ORDER.forEach(name => {
    sectionMap.set(name, { name, usage: 0, fileCount: 0 });
  });

  let totalUsedBytes = 0;
  for (const s of stats) {
    const sectionName = FILE_TYPE_TO_SECTION[s._id] || 'Private';
    const usage = Number(s.sectionUsage) || 0;
    const count = Number(s.fileCount) || 0;
    if (sectionMap.has(sectionName)) {
      sectionMap.get(sectionName).usage = usage;
      sectionMap.get(sectionName).fileCount = count;
    }
    totalUsedBytes += usage;
  }

  const sections = SECTION_ORDER.map(name => sectionMap.get(name));
  const gb = 1024 * 1024 * 1024;
  const totalUsedGB = Math.round((totalUsedBytes / gb) * 100) / 100;

  return {
    totalUsedBytes,
    totalUsedGB,
    sections
  };
}

module.exports = {
  getStorageStatsFromMongo,
  FILE_TYPE_TO_SECTION,
  SECTION_ORDER
};
