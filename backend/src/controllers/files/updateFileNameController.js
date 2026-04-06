/**
 * updateFileNameController.js – Update file display name (name + originalName) in MongoDB.
 * Does not rename the file on MEGA; only the database record is updated.
 * PATCH /api/files/:id  body: { name: "New filename.pdf" }
 */

const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods } = require('../../utils/redisCache');
const redisService = require('../../utils/redisService');

function sanitizeFileName(name) {
  if (typeof name !== 'string') return '';
  return name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'file';
}

const updateFileName = async (req, res) => {
  try {
    const fileId = req.params.id;
    const { name: newName } = req.body || {};

    if (!newName || typeof newName !== 'string') {
      return res.status(400).json({ message: 'Name is required and must be a non-empty string' });
    }

    const userId = req.user?.id || req.user?.sub;
    const user = await (userId && /^[a-fA-F0-9]{24}$/.test(String(userId)))
      ? User.findById(userId).select('_id')
      : User.findOne({ email: String(req.user?.sub || req.user?.email || '').toLowerCase().trim() }).select('_id');

    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }

    const file = await File.findOne({ _id: fileId, user: user._id });
    if (!file) {
      return res.status(404).json({ message: 'File not found or unauthorized' });
    }

    const sanitized = sanitizeFileName(newName);
    if (!sanitized) {
      return res.status(400).json({ message: 'Invalid file name' });
    }

    file.name = sanitized;
    file.originalName = sanitized;
    file.updatedAt = new Date();
    await file.save();

    const userIdString = user._id.toString();
    const FILE_TYPE_TO_SECTION = { document: 'Documents', image: 'Images', audio: 'Audio', video: 'Videos', private: 'Private' };
    const sectionType = FILE_TYPE_TO_SECTION[file.fileType] || 'Private';

    try {
      await cacheMethods.del(userIdString);
      await cacheMethods.del(`${userIdString}:recent10`);
      await redisService.removeFileFromRecent(userIdString, fileId, sectionType);
      const fileObj = file.toObject ? file.toObject() : file;
      const { url, security, ...safeFile } = fileObj;
      await redisService.addFileToRecent(userIdString, safeFile, sectionType);
    } catch (cacheErr) {
      console.error('[UpdateFileName] Cache invalidate error:', cacheErr.message);
    }

    const updated = file.toObject ? file.toObject() : file;
    return res.status(200).json({ message: 'File name updated', file: updated });
  } catch (err) {
    console.error('[UpdateFileName] Error:', err.message);
    return res.status(500).json({ message: err.message || 'Failed to update file name' });
  }
};

module.exports = { updateFileName };
