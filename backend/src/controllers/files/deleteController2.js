/**
 * deleteController2.js – Trash/restore file via rclone RCD.
 * Trash = move file into user's /.trash/ tree and mark DB as trashed.
 * Restore = move file back to originalPath and clear trash flags.
 */

const File = require('../../models/file');
const User = require('../../models/userModel');
const { cacheMethods } = require('../../utils/redisCache');
const redisService = require('../../utils/redisService');
const { notifyClients } = require('../../utils/socket');
const { rclonePost } = require('../../utils/rcloneClient');
const { REMOTE_NAME } = require('../../config/rcloneConfig');

const fsRemote = `${REMOTE_NAME}:`;

function normalizeRemote(remotePath) {
  return String(remotePath || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

function sanitizeName(name) {
  return String(name || 'file')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

function getUserRoot(remotePath) {
  const first = normalizeRemote(remotePath).split('/').filter(Boolean)[0];
  if (!first) throw new Error('Invalid remote path (missing user root)');
  return first;
}

async function refreshDir(remoteDir) {
  if (!remoteDir || remoteDir === '.') return;
  try {
    await rclonePost('vfs/refresh', {
      fs: fsRemote,
      dir: remoteDir,
      recursive: 'false'
    });
  } catch (e) {
    console.warn('[Delete2] vfs/refresh warning:', e.message);
  }
}

function buildTrashPathForFile(file) {
  const sourceNoLead = normalizeRemote(file.remotePath);
  const userRoot = getUserRoot(sourceNoLead);
  const uniqueName = `${Date.now()}_${String(file._id)}_${sanitizeName(file.name || file.originalName || 'file')}`;
  const trashNoLead = `${userRoot}/.trash/files/${uniqueName}`.replace(/\/+/g, '/');
  return { sourceNoLead, trashNoLead };
}

const trashFile = async (req, res) => {
  try {
    const fileId = req.params.id;
    const tokenId = req.user?.id;
    const tokenSub = req.user?.sub;
    const isTokenIdObjectId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

    let userIdString;
    let userObjectId;

    if (isTokenIdObjectId) {
      userIdString = String(tokenId);
      userObjectId = tokenId;
      const userExists = await User.findById(tokenId).select('_id').lean();
      if (!userExists || !userExists._id) {
        console.warn('[Delete2] Token id not found in DB', { fileId, tokenId });
        return res.status(401).json({ message: 'User not found' });
      }
      userObjectId = userExists._id;
      userIdString = String(userExists._id);
    } else {
      const email = String(tokenSub || req.user?.email || '').toLowerCase().trim();
      if (!email) return res.status(401).json({ message: 'User not found' });
      const user = await User.findOne({ email }).select('_id').lean();
      if (!user) return res.status(401).json({ message: 'User not found' });
      userObjectId = user._id;
      userIdString = String(user._id);
    }

    const file = await File.findOne({ _id: fileId, user: userObjectId });

    if (!file) return res.status(404).json({ message: 'File not found or unauthorized' });
    if (file.isTrashed) {
      return res.status(400).json({ message: 'File is already in trash' });
    }
    if (!file.remotePath) {
      return res.status(400).json({ message: 'File remotePath missing' });
    }

    const { sourceNoLead, trashNoLead } = buildTrashPathForFile(file);
    const trashParent = normalizeRemote(require('path').posix.dirname(trashNoLead));

    await rclonePost('operations/mkdir', { fs: fsRemote, remote: trashParent });
    await rclonePost('operations/movefile', {
      srcFs: fsRemote,
      srcRemote: sourceNoLead,
      dstFs: fsRemote,
      dstRemote: trashNoLead
    });
    await refreshDir(trashParent);

    file.originalPath = file.remotePath;
    file.remotePath = `/${trashNoLead}`;
    file.isTrashed = true;
    file.deletedAt = new Date();
    await file.save();

    try {
      await cacheMethods.del(userIdString);
      await cacheMethods.del(`${userIdString}:recent10`);
      await redisService.removeFileFromRecent(userIdString, file._id.toString(), file.fileType);
    } catch (cacheErr) {
      console.error('[Delete2] Cache cleanup error:', cacheErr.message);
    }
    notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: file.fileType });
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
      console.error('[Delete2] Storage overview update error:', storageErr.message);
    }

    return res.status(200).json({ message: 'File moved to trash', fileId: file._id.toString() });
  } catch (err) {
    console.error('[Delete2] Trash failed:', err);
    return res.status(500).json({ message: 'Internal Server Error', error: err.message });
  }
};

const restoreFile = async (req, res) => {
  try {
    const fileId = req.params.id;
    const tokenId = req.user?.id;
    const tokenSub = req.user?.sub;
    const isTokenIdObjectId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

    let userObjectId;
    if (isTokenIdObjectId) {
      const userExists = await User.findById(tokenId).select('_id').lean();
      if (!userExists || !userExists._id) return res.status(401).json({ message: 'User not found' });
      userObjectId = userExists._id;
    } else {
      const email = String(tokenSub || req.user?.email || '').toLowerCase().trim();
      if (!email) return res.status(401).json({ message: 'User not found' });
      const user = await User.findOne({ email }).select('_id').lean();
      if (!user) return res.status(401).json({ message: 'User not found' });
      userObjectId = user._id;
    }
    const userIdString = String(userObjectId);

    const file = await File.findOne({ _id: fileId, user: userObjectId });
    if (!file) return res.status(404).json({ message: 'File not found or unauthorized' });
    if (!file.isTrashed) return res.status(400).json({ message: 'File is not in trash' });
    if (!file.originalPath) return res.status(400).json({ message: 'originalPath missing for restore' });

    const srcNoLead = normalizeRemote(file.remotePath);
    const dstNoLead = normalizeRemote(file.originalPath);
    const dstParent = normalizeRemote(require('path').posix.dirname(dstNoLead));

    if (dstParent && dstParent !== '.') {
      await rclonePost('operations/mkdir', { fs: fsRemote, remote: dstParent });
    }
    await rclonePost('operations/movefile', {
      srcFs: fsRemote,
      srcRemote: srcNoLead,
      dstFs: fsRemote,
      dstRemote: dstNoLead
    });
    await refreshDir(dstParent);

    file.remotePath = `/${dstNoLead}`;
    file.isTrashed = false;
    file.deletedAt = undefined;
    file.originalPath = undefined;
    await file.save();

    try {
      await cacheMethods.del(userIdString);
      await cacheMethods.del(`${userIdString}:recent10`);
    } catch (cacheErr) {
      console.error('[Delete2] Cache cleanup error:', cacheErr.message);
    }
    notifyClients({ type: 'REFRESH_FILES', userId: userIdString, section: file.fileType });

    return res.status(200).json({ message: 'File restored successfully', fileId: file._id.toString() });
  } catch (err) {
    console.error('[Delete2] Restore failed:', err);
    return res.status(500).json({ message: 'Internal Server Error', error: err.message });
  }
};

module.exports = { deleteFile: trashFile, restoreFile };
