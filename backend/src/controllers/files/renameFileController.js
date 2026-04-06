/**
 * renameFileController.js – Rename file on MEGA (rclone movefile), MongoDB, and Redis.
 * PATCH /api/files/rename/:id  body: { name: "New filename.pdf" }
 * - Moves file on cloud via operations/movefile (same remote, new path = same dir + new name).
 * - Updates File: name, originalName, remotePath.
 * - Invalidates dashboard cache and updates recent-files in Redis.
 */

const path = require('path');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods } = require('../../utils/redisCache');
const redisService = require('../../utils/redisService');
const { notifyClients } = require('../../utils/socket');
const { rclonePost } = require('../../utils/rcloneClient');
const { REMOTE_NAME } = require('../../config/rcloneConfig');

const FILE_TYPE_TO_SECTION = {
  document: 'Documents',
  image: 'Images',
  audio: 'Audio',
  video: 'Videos',
  private: 'Private'
};

function sanitizeFileName(name) {
  if (typeof name !== 'string') return '';
  return name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'file';
}

/**
 * Resolve user from JWT (id or email/sub).
 */
async function resolveUser(req) {
  const tokenId = req.user?.id || req.user?._id;
  const tokenSub = req.user?.sub || req.user?.email;
  const hasValidId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

  if (hasValidId) {
    const user = await User.findById(tokenId).select('_id').lean();
    return user ? user._id : null;
  }
  const email = String(tokenSub || '').toLowerCase().trim();
  if (!email) return null;
  const user = await User.findOne({ email }).select('_id').lean();
  return user ? user._id : null;
}

const renameFile = async (req, res) => {
  try {
    const fileId = req.params.id;
    const { name: newName } = req.body || {};

    if (!fileId) {
      return res.status(400).json({ message: 'File ID is required' });
    }
    if (!newName || typeof newName !== 'string') {
      return res.status(400).json({ message: 'Name is required and must be a non-empty string' });
    }

    const userObjectId = await resolveUser(req);
    if (!userObjectId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const file = await File.findOne({ _id: fileId, user: userObjectId });
    if (!file) {
      return res.status(404).json({ message: 'File not found or unauthorized' });
    }

    const sanitized = sanitizeFileName(newName);
    if (!sanitized) {
      return res.status(400).json({ message: 'Invalid file name' });
    }

    const oldRemotePath = file.remotePath;
    if (!oldRemotePath) {
      return res.status(400).json({ message: 'File has no remote path; cannot rename on cloud' });
    }

    const oldNormalized = oldRemotePath.replace(/\\/g, '/').replace(/^\//, '');
    const dir = path.posix.dirname(oldNormalized);
    const newRemotePath = dir === '.' ? sanitized : path.posix.join(dir, sanitized);

    const srcFs = `${REMOTE_NAME}:`;
    const dstFs = `${REMOTE_NAME}:`;

    try {
      await rclonePost('operations/movefile', {
        srcFs,
        srcRemote: oldNormalized,
        dstFs,
        dstRemote: newRemotePath
      });
    } catch (rcloneErr) {
      const msg = rcloneErr.rcloneResponse?.error ?? rcloneErr.rcloneResponse?.message ?? rcloneErr.message;
      console.error('[RenameFile] Rclone movefile failed:', msg);
      return res.status(502).json({
        message: 'Failed to rename file on cloud',
        details: msg
      });
    }

    file.name = sanitized;
    file.originalName = sanitized;
    file.remotePath = newRemotePath;
    file.updatedAt = new Date();
    await file.save();

    const userIdString = userObjectId.toString();
    const sectionType = FILE_TYPE_TO_SECTION[file.fileType] || 'Private';

    try {
      await cacheMethods.del(userIdString);
      await cacheMethods.del(`${userIdString}:recent10`);
      await redisService.removeFileFromRecent(userIdString, fileId, sectionType);
      const fileObj = file.toObject ? file.toObject() : file;
      const { url, security, ...safeFile } = fileObj;
      await redisService.addFileToRecent(userIdString, safeFile, sectionType);
    } catch (cacheErr) {
      console.error('[RenameFile] Redis update error:', cacheErr.message);
    }

    try {
      const storageData = await redisService.getStorageOverviewFromDb(userIdString);
      await redisService.setStorageOverviewInRedis(userIdString, storageData);
    } catch (storageErr) {
      console.error('[RenameFile] Storage overview update error:', storageErr.message);
    }

    notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: sectionType });

    const updated = file.toObject ? file.toObject() : file;
    return res.status(200).json({
      success: true,
      message: 'File renamed on cloud, database, and cache',
      file: updated
    });
  } catch (err) {
    console.error('[RenameFile] Error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Rename failed',
      error: err.message
    });
  }
};

module.exports = { renameFile };
