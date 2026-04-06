const express = require('express');
const router = express.Router();

const upload = require('../config/multer');

const requireAuth = require('../middleware/requireAuth');

// Upload controller: USE_FILECONTROLLER_07 (rcd) → 7 → 6 → 5 → 4 → 3 (no MEGAcmd)
const useController07 = process.env.USE_FILECONTROLLER_07 === 'true' || process.env.USE_FILECONTROLLER_07 === '1';
const useController7 = !useController07 && (process.env.USE_FILECONTROLLER_7 === 'true' || process.env.USE_FILECONTROLLER_7 === '1');
const useController6 = !useController07 && !useController7 && (process.env.USE_FILECONTROLLER_6 === 'true' || process.env.USE_FILECONTROLLER_6 === '1');
const useController5 = !useController07 && !useController7 && !useController6 && (process.env.USE_FILECONTROLLER_5 === 'true' || process.env.USE_FILECONTROLLER_5 === '1');
const useStreaming = !useController07 && !useController7 && !useController6 && !useController5 && (process.env.USE_STREAMING_UPLOAD === 'true' || process.env.USE_STREAMING_UPLOAD === '1');
const useRclone = !useController07 && !useController7 && !useController6 && !useController5 && !useStreaming && (process.env.USE_RCLONE_UPLOAD === 'true' || process.env.USE_RCLONE_UPLOAD === '1');
const { uploadFile, getUploadStatus } = useController07
    ? require('../controllers/files/fileController07')
    : useController7
        ? require('../controllers/files/fileController7')
        : useController6
            ? require('../controllers/files/fileController6')
            : useController5
                ? require('../controllers/files/fileController5')
                : useStreaming
                    ? require('../controllers/files/fileController4')
                    : require('../controllers/files/fileController3');
const { getAllFiles, getTrashedFiles } = require('../controllers/files/dashboardController');
const { streamFile } = require('../controllers/files/streamController');
const { streamEncryptedChunks } = require('../controllers/files/streamEncryptedFromMegaController');
const { streamEncryptedChunksRCD } = require('../controllers/files/streamEncryptedFromMega2Controller');
const { streamEncryptedChunksRcloneRange } = require('../controllers/files/streamEncryptedRangeController');
const { streamEncryptedChunksRcloneRange: streamEncryptedChunksRcloneRange2 } = require('../controllers/files/streamEncryptedRangeController2');
const { streamEncryptedChunksRcloneRangeTicketed } = require('../controllers/files/streamEncryptedRangeController3');
const { authorizeStream } = require('../controllers/files/authorizeStreamController');
const { downloadFile } = require('../controllers/files/downloadController');
const { getFileMetadata } = require('../controllers/files/fileMetadataController');
const { deleteFile: deleteFileMega } = require('../controllers/files/deleteController');
const { deleteFile: deleteFileRclone, restoreFile } = require('../controllers/files/deleteController2');
const { updateFileName } = require('../controllers/files/updateFileNameController');
const { renameFile } = require('../controllers/files/renameFileController');
const deleteFile = (process.env.USE_RCLONE_DELETE === 'true' || process.env.USE_RCLONE_DELETE === '1')
  ? deleteFileRclone
  : deleteFileMega;
const useRcloneStreamRange = process.env.USE_RCLONE_STREAM_RANGE === 'true' || process.env.USE_RCLONE_STREAM_RANGE === '1';
const streamEncryptedChunksRcloneRangeHandler = useRcloneStreamRange ? streamEncryptedChunksRcloneRange2 : streamEncryptedChunksRcloneRange;
const { createFolder } = require('../controllers/files/folderControllers/createFolderController');
const { getFolders, getTrashedFolders } = require('../controllers/files/folderControllers/getFoldersController');
const { checkFolderExists } = require('../controllers/files/folderControllers/checkFolderExistsController');
const { deleteFolder, restoreFolder } = require('../controllers/files/folderControllers/deleteFolderController');
const { renameFolder } = require('../controllers/files/folderControllers/renameFolderController');
const { getRecentFiles, getGlobalRecentFiles } = require('../controllers/files/recentFilesController');
const { getStorageGlobal } = require('../controllers/files/storageGlobalController');
const { getStorageOverview } = require('../controllers/files/storageOverviewController');
const { getStorageStats } = require('../controllers/files/storageStatsController');

// upload route (chunked: fileController7 | 6 | 5 | 4 | 3 per env)
// http://localhost:5000/api/files/upload
router.post('/upload', requireAuth, uploadFile);

// dashboard route to see user list of data
// you can acess this api by going to "http://localhost:5000/api/files/dashboard"
router.get('/dashboard', requireAuth, getAllFiles);
router.get('/trash', requireAuth, getTrashedFiles);

// global storage for main Storage Overview card (totalUsedGB from Redis, updated on upload/delete)
// GET http://localhost:5000/api/files/storage-global
router.get('/storage-global', requireAuth, getStorageGlobal);

// per-section storage overview for Storage Overview section cards (from Redis, updated on upload/delete)
// GET http://localhost:5000/api/files/storage-overview
router.get('/storage-overview', requireAuth, getStorageOverview);

// total + section-wise storage (Redis cache 5 min, else MongoDB aggregation)
// GET http://localhost:5000/api/files/storage-stats
router.get('/storage-stats', requireAuth, getStorageStats);

// stream route to see user data
// http://localhost:5000/api/files/stream/:id
router.get('/stream/:id', requireAuth, streamFile);

// stream encrypted file from MEGA (single connection) – GET /api/files/stream-encrypted/:id
router.get('/stream-encrypted/:id', requireAuth, streamEncryptedChunks);

// stream-encrypted-rclone (streamEncryptedFromMega2Controller) – used for viewing large doc/image (>5MB)
router.get('/stream-encrypted-rclone/:id', requireAuth, streamEncryptedChunksRCD);

// stream encrypted with Range support (for parallel/multi-connection fetch + parallel decryption)
// Use streamEncryptedRangeController2 when USE_RCLONE_STREAM_RANGE=true (RCD operations/download)
// http://localhost:5000/api/files/stream-encrypted-range/:id  Header: Range: bytes=start-end
// Ticketed route (streamEncryptedRangeController3): no auth per request; frontend uses when VITE_USE_TICKETED_STREAM_RANGE=true
router.get('/stream-encrypted-range', streamEncryptedChunksRcloneRangeTicketed);
router.get('/stream-authorize/:id', requireAuth, authorizeStream);
router.get('/stream-encrypted-range/:id', requireAuth, streamEncryptedChunksRcloneRangeHandler);

// download: stream encrypted file from MEGA (frontend fetches, decrypts, then triggers Save As)
// http://localhost:5000/api/files/download/:id
router.get('/download/:id', requireAuth, downloadFile);

// file metadata (name, size, security) for frontend decryption – owner only
// http://localhost:5000/api/files/metadata/:fileId
router.get('/metadata/:fileId', requireAuth, getFileMetadata);

// upload status (polling) - must be before /:id
// GET http://localhost:5000/api/files/status/:fileId
router.get('/status/:fileId', requireAuth, getUploadStatus);

// rename file on cloud (rclone movefile) + DB + Redis – must be before /:id
// PATCH http://localhost:5000/api/files/rename/:id  body: { name: "New filename.pdf" }
router.patch('/rename/:id', requireAuth, renameFile);

// update file name (display name only, DB; does not rename on MEGA)
// PATCH http://localhost:5000/api/files/:id  body: { name: "New name.pdf" }
router.patch('/:id', requireAuth, updateFileName);

// delete route to delete user data
// you can acess this api by going to "http://localhost:5000/api/files/:id"
router.delete('/:id', requireAuth, deleteFile);
router.post('/restore/:id', requireAuth, restoreFile);

// create folder route to create a new folder
// you can acess this api by going to "http://localhost:5000/api/files/create-folder"
router.post('/create-folder', requireAuth, createFolder);

// get folders route to get folders for a section
// you can acess this api by going to "http://localhost:5000/api/files/folders?sectionType=document"
router.get('/folders', requireAuth, getFolders);
router.get('/folders-trash', requireAuth, getTrashedFolders);

// check folder exists route to check if folder name already exists
// you can acess this api by going to "http://localhost:5000/api/files/check-folder?name=foldername&sectionType=document"
router.get('/check-folder', requireAuth, checkFolderExists);

// rename folder (rclone move + DB paths) — before delete so /folder/:id stays unambiguous per method
// PATCH http://localhost:5000/api/files/folder/:id/rename  body: { name: "New name" }
router.patch('/folder/:id/rename', requireAuth, renameFolder);

// delete folder route to delete a folder
// you can access this api by going to "http://localhost:5000/api/files/folder/:id"
router.delete('/folder/:id', requireAuth, deleteFolder);
router.post('/folder/restore/:id', requireAuth, restoreFolder);

// recent files route - fetches from Redis sorted sets (user-specific, 10 most recent)
// GET http://localhost:5000/api/files/recent?section=document&limit=10
router.get('/recent', requireAuth, getRecentFiles);

// global recent files route (across all users, for admin/public)
// GET http://localhost:5000/api/files/recent-global?section=document&limit=10
router.get('/recent-global', getGlobalRecentFiles);

module.exports = router;
