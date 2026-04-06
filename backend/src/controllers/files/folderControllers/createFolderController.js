/**
 * createFolderController.js – Create folder on MEGA via rclone rcd (faster than MEGA SDK).
 * Uses the running rclone daemon (rcd) at RCLONE_RC_URL (default localhost:5572).
 *
 * Flow: operations/mkdir → operations/list (parent, dirsOnly) to get new folder ID → save to DB.
 * Env: RCLONE_RC_URL, RCLONE_MEGA_REMOTE (or REMOTE_NAME in rcloneConfig), RCLONE_RC_USER / RCLONE_RC_PASS if rcd uses auth.
 */

const path = require('path');
const Folder = require('../../../models/folderModel');
const User = require('../../../models/userModel');
const { rclonePost } = require('../../../utils/rcloneClient');
const { REMOTE_NAME } = require('../../../config/rcloneConfig');
const { normalizeSectionType } = require('../../../utils/sectionTypeHelper');

const createFolder = async (req, res) => {
  try {
    const { name, sectionType, parentId } = req.body;

    if (!name || !sectionType) {
      return res.status(400).json({ message: 'Name and section type are required' });
    }

    let normalizedSectionType;
    try {
      normalizedSectionType = normalizeSectionType(sectionType);
    } catch (normalizeError) {
      return res.status(400).json({
        message: normalizeError.message || 'Invalid section type provided'
      });
    }

    const userEmail = req.user?.sub;
    if (!userEmail) {
      return res.status(401).json({ message: 'Invalid token – user email not found' });
    }

    const user = await User.findOne({ email: userEmail.toLowerCase().trim() }).select('_id megaStorage');
    if (!user || !user.megaStorage?.uuid) {
      return res.status(401).json({ message: 'User not linked or MEGA storage not set up' });
    }

    const userId = user._id;
    const trimmedName = name.trim();
    const userFolderName = `u_${user.megaStorage.uuid}`;

    const duplicate = await Folder.findOne({
      user: userId,
      sectionType: normalizedSectionType,
      $expr: { $eq: [{ $toLower: '$name' }, trimmedName.toLowerCase()] }
    }).select('_id');
    if (duplicate) {
      return res.status(409).json({
        message: `A folder with the name "${trimmedName}" already exists in this section`,
        error: 'Duplicate folder name'
      });
    }

    let finalRemotePath;

    if (parentId) {
      const parentFolder = await Folder.findById(parentId).select('user sectionType remotePath');
      if (!parentFolder || !parentFolder.remotePath) {
        return res.status(404).json({ message: 'Parent folder not found or missing path' });
      }
      if (parentFolder.user.toString() !== userId.toString()) {
        return res.status(403).json({ message: 'Parent folder does not belong to this user' });
      }
      if (String(parentFolder.sectionType) !== String(normalizedSectionType)) {
        return res.status(400).json({ message: 'Parent folder section does not match requested section type' });
      }
      const parentRemotePath = `/${String(parentFolder.remotePath).replace(/^\/+/, '')}`;
      finalRemotePath = path.posix.join(parentRemotePath, trimmedName);
    } else {
      finalRemotePath = path.posix.join('/', userFolderName, normalizedSectionType, trimmedName);
    }
    finalRemotePath = `/${String(finalRemotePath).replace(/^\/+/, '')}`;

    // rclone "remote" is path without leading slash (match provisionUserSpace)
    const remotePathForRc = finalRemotePath.replace(/^\//, '');

    // 1. Create folder via rclone rcd (fast)
    await rclonePost('operations/mkdir', {
      fs: `${REMOTE_NAME}:`,
      remote: remotePathForRc
    });

    // Refresh parent directory in rclone VFS so the new nested folder appears immediately.
    const parentRemote = path.posix.dirname(remotePathForRc) || '.';
    try {
      await rclonePost('vfs/refresh', {
        fs: `${REMOTE_NAME}:`,
        dir: parentRemote,
        recursive: 'false'
      });
    } catch (refreshErr) {
      console.warn('[CreateFolder] vfs/refresh warning:', refreshErr.message);
    }

    // 2. Get new folder metadata (ID) via operations/list on parent
    const listResponse = await rclonePost('operations/list', {
      fs: `${REMOTE_NAME}:`,
      remote: parentRemote,
      opt: { dirsOnly: true }
    });

    const list = listResponse?.list || [];
    const newFolderEntry = list.find(item => item.Name === trimmedName);
    const nodeId = newFolderEntry?.ID || newFolderEntry?.Id || 'pending';

    // 3. Save to DB (parentNodeId = parent Folder's _id when nested)
    const folder = await Folder.create({
      user: userId,
      name: trimmedName,
      sectionType: normalizedSectionType,
      megaNodeId: nodeId,
      parentNodeId: parentId || null,
      remotePath: finalRemotePath
    });

    console.log(`[CreateFolder] Created via rcd: ${folder.name} at ${folder.remotePath}`);

    res.status(201).json({
      message: 'Folder created via Daemon',
      folder: {
        _id: folder._id,
        name: folder.name,
        remotePath: folder.remotePath,
        sectionType: folder.sectionType,
        createdAt: folder.createdAt
      }
    });
  } catch (err) {
    console.error('[CreateFolder] RCD error:', err.response?.data || err.message);

    if (err.isRcloneError && err.status === 401) {
      return res.status(503).json({
        message: 'Rclone daemon auth required or not running',
        error: err.message
      });
    }
    if (err.code === 'ECONNREFUSED') {
      return res.status(503).json({
        message: 'Rclone daemon not reachable. Start it with: rclone rcd --rc-no-auth',
        error: err.message
      });
    }

    // MongoDB duplicate key (same user + name + section)
    if (err.code === 11000) {
      return res.status(409).json({
        message: `A folder with the name "${req.body?.name || ''}" already exists in this section`,
        error: 'Duplicate folder name'
      });
    }

    res.status(500).json({
      message: 'Daemon error',
      error: err.message || 'Failed to create folder'
    });
  }
};

module.exports = { createFolder };
