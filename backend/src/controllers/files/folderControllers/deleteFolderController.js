/**
 * deleteFolderController.js – Permanent folder delete via rclone purge + DB cleanup; restore for legacy trashed rows.
 */

const Folder = require('../../../models/folderModel');
const File = require('../../../models/file');
const User = require('../../../models/userModel');
const path = require('path');
const { cacheMethods } = require('../../../utils/redisCache');
const { rclonePost } = require('../../../utils/rcloneClient');
const { REMOTE_NAME } = require('../../../config/rcloneConfig');

function normalizeRemote(remotePath) {
  return String(remotePath || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

async function refreshDir(remoteDir) {
  if (!remoteDir || remoteDir === '.') return;
  try {
    await rclonePost('vfs/refresh', {
      fs: `${REMOTE_NAME}:`,
      dir: remoteDir,
      recursive: 'false'
    });
  } catch (e) {
    console.warn('[DeleteFolder] vfs/refresh warning:', e.message);
  }
}

const deleteFolder = async (req, res) => {
  try {
    const folderId = req.params.id;

    // 1. AUTHENTICATION & OWNERSHIP
    let userId = req.user?.id || req.user?._id;
    if (!userId) {
      const userEmail = req.user?.sub;
      if (!userEmail) return res.status(401).json({ message: 'Invalid token' });

      const user = await User.findOne({ email: userEmail.toLowerCase().trim() }).select('_id');
      if (!user) return res.status(401).json({ message: 'User not found' });
      userId = user._id;
    }

    // 2. FETCH FOLDER DATA
    const folder = await Folder.findOne({ _id: folderId, user: userId });
    if (!folder) return res.status(404).json({ message: 'Folder not found' });

    if (!folder.remotePath) {
      return res.status(400).json({ message: 'Folder missing remote path metadata' });
    }

    // rclone "remote" is path without leading slash (match createFolderController / provisionUserSpace)
    const remotePathForRc = folder.remotePath.replace(/^\//, '');

    const dbPath = String(folder.remotePath || '').replace(/\\/g, '/');
    const pathForRegex = dbPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const underFolderRegex = new RegExp(`^${pathForRegex}(/|$)`);

    console.log(`[DeleteFolder] RCD operations/purge (permanent): ${REMOTE_NAME}:${remotePathForRc}`);

    try {
      await rclonePost('operations/purge', {
        fs: `${REMOTE_NAME}:`,
        remote: remotePathForRc
      });
    } catch (purgeErr) {
      console.error('[DeleteFolder] purge failed:', purgeErr.response?.data || purgeErr.message);
      return res.status(502).json({
        message: 'Could not delete folder from storage. Try again or check rclone/MEGA.',
        error: purgeErr.message || 'purge failed'
      });
    }

    const parentRemote = normalizeRemote(path.posix.dirname(remotePathForRc));
    await refreshDir(parentRemote);

    const folderResult = await Folder.deleteMany({ user: userId, remotePath: { $regex: underFolderRegex } });
    const fileResult = await File.deleteMany({ user: userId, remotePath: { $regex: underFolderRegex } });
    console.log(
      `[DeleteFolder] DB removed folders=${folderResult.deletedCount} files=${fileResult.deletedCount}`
    );

    // 5. CACHE INVALIDATION
    try {
      const uidString = userId.toString();
      await cacheMethods.del(uidString);
      await cacheMethods.del(`${uidString}:recent10`);
    } catch (cacheErr) {
      console.warn('[DeleteFolder] Cache clear failed:', cacheErr?.message);
    }

    return res.status(200).json({
      message: 'Folder deleted permanently',
      folderId
    });
  } catch (err) {
    console.error('[DeleteFolder] Internal error:', err);
    if (!res.headersSent) {
      res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
  }
};

const restoreFolder = async (req, res) => {
  try {
    const folderId = req.params.id;
    let userId = req.user?.id || req.user?._id;
    if (!userId) {
      const userEmail = req.user?.sub;
      if (!userEmail) return res.status(401).json({ message: 'Invalid token' });
      const user = await User.findOne({ email: userEmail.toLowerCase().trim() }).select('_id');
      if (!user) return res.status(401).json({ message: 'User not found' });
      userId = user._id;
    }

    const folder = await Folder.findOne({ _id: folderId, user: userId });
    if (!folder) return res.status(404).json({ message: 'Folder not found' });
    if (!folder.isTrashed) return res.status(400).json({ message: 'Folder is not in trash' });
    if (!folder.originalPath) return res.status(400).json({ message: 'originalPath missing for restore' });

    const srcNoLead = normalizeRemote(folder.remotePath);
    const dstNoLead = normalizeRemote(folder.originalPath);
    const dstParent = normalizeRemote(path.posix.dirname(dstNoLead));

    if (dstParent && dstParent !== '.') {
      await rclonePost('operations/mkdir', { fs: `${REMOTE_NAME}:`, remote: dstParent });
    }
    await rclonePost('sync/move', {
      srcFs: `${REMOTE_NAME}:${srcNoLead}`,
      dstFs: `${REMOTE_NAME}:${dstNoLead}`,
      deleteEmptySrcDirs: true,
    });
    await refreshDir(dstParent);

    const oldPrefixNoLead = srcNoLead.endsWith('/') ? srcNoLead : `${srcNoLead}/`;
    const newPrefixNoLead = dstNoLead.endsWith('/') ? dstNoLead : `${dstNoLead}/`;
    const descendants = await Folder.find({
      user: userId,
      remotePath: { $regex: `^/${oldPrefixNoLead.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` }
    });

    folder.remotePath = `/${dstNoLead}`;
    folder.isTrashed = false;
    folder.deletedAt = undefined;
    folder.originalPath = undefined;
    await folder.save();

    for (const child of descendants) {
      child.remotePath = `/${newPrefixNoLead}${normalizeRemote(child.remotePath).slice(oldPrefixNoLead.length)}`;
      child.isTrashed = false;
      child.deletedAt = undefined;
      child.originalPath = undefined;
      await child.save();
    }

    try {
      const uidString = userId.toString();
      await cacheMethods.del(uidString);
      await cacheMethods.del(`${uidString}:recent10`);
    } catch (cacheErr) {
      console.warn('[RestoreFolder] Cache clear failed:', cacheErr?.message);
    }

    return res.status(200).json({ message: 'Folder restored successfully', folderId });
  } catch (err) {
    console.error('[RestoreFolder] Internal error:', err);
    if (!res.headersSent) {
      res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
  }
};

module.exports = { deleteFolder, restoreFolder };
