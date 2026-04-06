/**
 * streamEncryptedRangeController2.js – Refactored for core/command (STREAM)
 * Replaces the non-existent operations/download with rclone cat via RC bridge.
 * GET /api/files/stream-encrypted-range/:id with header Range: bytes=start-end
 *
 * Env: RCLONE_RC_URL, REMOTE_NAME (RCLONE_MEGA_REMOTE). USE_RCLONE_STREAM_RANGE to enable.
 */

const axios = require('axios');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { RCLONE_RC_URL, REMOTE_NAME, RC_USER, RC_PASS } = require('../../config/rcloneConfig');

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;

/** SYNC: Exact byte mapping for DigiVault encryption */
function getChunkSizeForFileSize(originalSize) {
  const size = Number(originalSize) || 0;
  if (size >= SIZE_600_MB) return 20 * MB;
  if (size > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

/** Axios instance for RCD; responseType 'stream' is critical for video playback */
const rcdStreamClient = axios.create({
  baseURL: RCLONE_RC_URL,
  timeout: 0, // Never timeout during a video stream
  headers: {
    'Content-Type': 'application/json',
    ...(RC_USER && RC_PASS && {
      Authorization: 'Basic ' + Buffer.from(`${RC_USER}:${RC_PASS}`).toString('base64')
    })
  }
});

const streamEncryptedChunksRcloneRange = async (req, res) => {
  let rcloneStream = null;
  const fileId = req.params.id;

  try {
    // --- User Authorization (Simplified for readability) ---
    const tokenId = req.user?.id;
    const tokenSub = req.user?.sub;
    const hasValidId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

    let userObjectId;
    if (hasValidId) {
      userObjectId = tokenId; // use JWT id directly; no User DB query per range request
    } else {
      const email = String(tokenSub || req.user?.email || '').toLowerCase().trim();
      if (!email) return res.status(401).json({ message: 'Unauthorized' });
      const user = await User.findOne({ email }).select('_id').lean();
      if (!user) return res.status(401).json({ message: 'Unauthorized' });
      userObjectId = user._id;
    }

    const fileDoc = await File.findOne({ _id: fileId, user: userObjectId });
    // 404 when file not found or has no remotePath (frontend then falls back to stream-encrypted)
    if (!fileDoc || !fileDoc.remotePath) return res.status(404).json({ message: 'File not found' });

    // --- Range Calculations (from DB: fileDoc.size only; chunk formula matches frontend DigiVault) ---
    const originalSize = Number(fileDoc.size) || 0;
    const chunkSize = getChunkSizeForFileSize(originalSize);
    const totalChunks = Math.ceil(originalSize / chunkSize);
    const actualEncryptedSize = originalSize + totalChunks * 16;

    let start = 0;
    let end = actualEncryptedSize - 1;
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/^bytes=/, '').split('-');
      start = parseInt(parts[0], 10) || 0;
      end = parts[1] ? parseInt(parts[1], 10) : actualEncryptedSize - 1;
    }

    start = Math.max(0, start);
    end = Math.min(end, actualEncryptedSize - 1);
    const chunkLen = end - start + 1;

    // --- PATH SANITIZATION ---
    // Ensure path uses forward slashes and starts correctly for the 'cat' command
    const sanitizedPath = fileDoc.remotePath.replace(/\\/g, '/');
    const fullRemotePath = `${REMOTE_NAME}:${sanitizedPath}`;

    console.log(`[StreamRCD] Executing core/command (cat) for: ${fullRemotePath}`);
    console.log(`[StreamRCD] Range: ${start}-${end} (Length: ${chunkLen})`);

    // --- THE NEW CORE/COMMAND REQUEST ---
    const response = await rcdStreamClient.post(
      'core/command',
      {
        command: 'cat',
        arg: [fullRemotePath],
        opt: {
          offset: start.toString(),
          count: chunkLen.toString()
        },
        returnType: 'STREAM' // This tells rclone to send raw bytes instead of JSON
      },
      { responseType: 'stream' }
    );

    rcloneStream = response.data;

    // --- HEADERS ---
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${actualEncryptedSize}`);
    res.setHeader('Content-Length', String(chunkLen));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'video/mp4'); // Adjust if DigiVault stores other types
    res.setHeader('Cache-Control', 'no-cache');
    res.flushHeaders();

    // Pipe directly to the response
    rcloneStream.pipe(res);

    // --- CLEANUP ---
    res.on('close', () => {
      if (rcloneStream) {
        console.log(`[StreamRCD] ${fileId} connection closed by client.`);
        rcloneStream.destroy();
      }
    });

    rcloneStream.on('error', (err) => {
      console.error('[StreamRCD] Stream Error:', err.message);
      if (!res.headersSent) res.status(500).send('Streaming error');
      rcloneStream.destroy();
    });
  } catch (error) {
    // Log the actual Rclone error message if available
    const rcloneError = error.response?.data?.error || error.message;
    console.error('[StreamRCD] Fatal Error:', rcloneError);

    if (!res.headersSent) {
      res.status(500).json({
        message: 'Streaming failed',
        details: rcloneError
      });
    }
  }
};

module.exports = { streamEncryptedChunksRcloneRange };
