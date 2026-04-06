/**
 * PATCH /api/files/folder/:id/rename  body: { name: "New folder name" }
 * Moves folder on remote via rclone sync/move (RCD-compatible; operations/moveto missing on some builds),
 * then bulk-updates Folder + File remotePath in MongoDB.
 */

const path = require('path');
const Folder = require('../../../models/folderModel');
const File = require('../../../models/file');
const User = require('../../../models/userModel');
const { cacheMethods } = require('../../../utils/redisCache');
const { rclonePost } = require('../../../utils/rcloneClient');
const { REMOTE_NAME } = require('../../../config/rcloneConfig');

function sanitizeFolderName(name) {
  const s = String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return s || '';
}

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

function rebaseRemotePath(fullPath, oldBase, newBase) {
  const fp = String(fullPath || '').replace(/\\/g, '/');
  const ob = String(oldBase || '').replace(/\\/g, '/');
  const nb = String(newBase || '').replace(/\\/g, '/');
  if (fp === ob) return nb;
  if (fp.startsWith(ob + '/')) return nb + fp.slice(ob.length);
  return fp;
}

const renameFolder = async (req, res) => {
  try {
    const folderId = req.params.id;
    const { name: rawName } = req.body || {};

    if (!folderId || rawName === undefined || rawName === null) {
      return res.status(400).json({ message: 'ID and name are required' });
    }
    if (typeof rawName !== 'string') {
      return res.status(400).json({ message: 'Name must be a string' });
    }

    const userObjectId = await resolveUser(req);
    if (!userObjectId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const folder = await Folder.findOne({ _id: folderId, user: userObjectId });
    if (!folder || folder.isTrashed) {
      return res.status(404).json({ message: 'Folder not found or in trash' });
    }

    const sanitized = sanitizeFolderName(rawName);
    if (!sanitized) {
      return res.status(400).json({ message: 'Invalid folder name' });
    }

    const oldDbPath = String(folder.remotePath || '').replace(/\\/g, '/');
    if (!oldDbPath) {
      return res.status(400).json({ message: 'Folder has no remote path' });
    }

    const oldNoLead = oldDbPath.replace(/^\/+/, '');
    const parentDir = path.posix.dirname(oldNoLead);
    const newNoLead = parentDir === '.' ? sanitized : path.posix.join(parentDir, sanitized);
    const newDbPath = `/${newNoLead}`;

    if (newDbPath === oldDbPath) {
      const unchanged = folder.toObject ? folder.toObject() : folder;
      return res.status(200).json({
        success: true,
        message: 'No change',
        newPath: newDbPath,
        folder: unchanged,
      });
    }

    const dup = await Folder.findOne({
      user: userObjectId,
      sectionType: folder.sectionType,
      _id: { $ne: folder._id },
      $expr: { $eq: [{ $toLower: '$name' }, sanitized.toLowerCase()] },
    }).select('_id');
    if (dup) {
      return res.status(409).json({
        message: `A folder named "${sanitized}" already exists in this section`,
        error: 'Duplicate folder name',
      });
    }

    /**
     * RCD: operations/moveto is not registered on all rclone builds.
     * sync/move moves a directory tree (same semantics as `rclone move`); srcFs/dstFs are `remote:path` strings.
     * @see https://rclone.org/rc/#sync-move-move-a-directory-from-source-remote-to-destination-remote
     */
    try {
      await rclonePost('sync/move', {
        srcFs: `${REMOTE_NAME}:${oldNoLead}`,
        dstFs: `${REMOTE_NAME}:${newNoLead}`,
        deleteEmptySrcDirs: true,
      });
    } catch (rcloneErr) {
      const msg = rcloneErr.rcloneResponse?.error ?? rcloneErr.rcloneResponse?.message ?? rcloneErr.message;
      console.error('[RenameFolder] RCD sync/move error:', msg);
      return res.status(502).json({
        message: 'Cloud storage rename failed',
        details: msg,
      });
    }

    const oldEsc = oldDbPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const underOld = new RegExp(`^${oldEsc}(/|$)`);

    const [subFolders, affectedFiles] = await Promise.all([
      Folder.find({ user: userObjectId, remotePath: { $regex: underOld } }).lean(),
      File.find({ user: userObjectId, remotePath: { $regex: underOld } }).lean(),
    ]);

    const folderIdStr = String(folderId);
    const folderOps = subFolders.map((fo) => ({
      updateOne: {
        filter: { _id: fo._id },
        update: {
          $set: {
            remotePath: rebaseRemotePath(fo.remotePath, oldDbPath, newDbPath),
            ...(String(fo._id) === folderIdStr ? { name: sanitized } : {}),
          },
        },
      },
    }));

    const now = new Date();
    const fileOps = affectedFiles.map((f) => ({
      updateOne: {
        filter: { _id: f._id },
        update: {
          $set: {
            remotePath: rebaseRemotePath(f.remotePath, oldDbPath, newDbPath),
            updatedAt: now,
          },
        },
      },
    }));

    if (folderOps.length > 0) await Folder.bulkWrite(folderOps);
    if (fileOps.length > 0) await File.bulkWrite(fileOps);

    const updated = await Folder.findById(folderId).lean();

    try {
      const uid = userObjectId.toString();
      const refreshDir = parentDir === '.' ? '' : parentDir;
      await Promise.all([
        cacheMethods.del(uid),
        cacheMethods.del(`${uid}:recent10`),
        rclonePost('vfs/refresh', {
          fs: `${REMOTE_NAME}:`,
          dir: refreshDir,
          recursive: 'false',
        }),
      ]);
    } catch (e) {
      console.warn('[RenameFolder] Post-rename cleanup warning:', e?.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Folder renamed successfully',
      newPath: newDbPath,
      folder: updated,
    });
  } catch (err) {
    console.error('[RenameFolder] Global Error:', err);
    return res.status(500).json({ message: 'Internal error', error: err.message });
  }
};

module.exports = { renameFolder };
