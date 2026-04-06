/**
 * streamEncryptedRangeController.js – 100% Accurate Range Support
 * Prevents "write after destroyed" errors and frontend flickering.
 *
 * GET /api/files/stream-encrypted-range/:id
 * Optional header: Range: bytes=start-end (encrypted-byte space)
 */

const path = require('path');
const { spawn } = require('child_process');
const File = require('../../models/file');

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;
const LOG_INTERVAL_BYTES = 1 * MB;
/** First flush: send after 4KB so client gets first bytes in one round-trip; then 4MB, 6MB */
const FIRST_FLUSH_MIN_BYTES = 4 * 1024;    // 4KB – minimal for instant TTFB
const FIRST_SEND_BUFFER_SIZE = 4 * MB;    // after first flush, next flush at 4MB
const SEND_BUFFER_SIZE = 6 * MB;
const isWin = process.platform === 'win32';
const RCLONE_EXE = process.env.RCLONE_PATH || process.env.RCLONE_EXE || (isWin ? 'D:/rclone/rclone.exe' : 'rclone');
const RCLONE_MEGA_REMOTE = process.env.RCLONE_MEGA_REMOTE || 'mymega';

/** SYNC: Must match frontend getChunkSizeForFileSize exactly */
function getChunkSizeForFileSize(originalSize) {
  const size = Number(originalSize) || 0;
  if (size >= SIZE_600_MB) return 20 * MB;
  if (size > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

const streamEncryptedChunksRcloneRange = async (req, res) => {
  let rclone = null;
  let isCleanupRun = false;
  let cleanupReason = '';
  const totalSentRef = { current: 0 };
  let lastLogged = 0;

  const cleanup = (reason) => {
    if (isCleanupRun) return;
    isCleanupRun = true;
    if (reason) cleanupReason = reason;
    const clientClosed = (cleanupReason || '').toLowerCase().includes('res.');
    const msg = clientClosed
      ? `[StreamRange] ${req.params.id} client closed stream (seek or new range) totalSent=${(totalSentRef.current / MB).toFixed(2)} MB`
      : `[StreamRange] ${req.params.id} cleanup reason=${cleanupReason || 'unknown'} totalSent=${(totalSentRef.current / MB).toFixed(2)} MB`;
    console.log(msg);
    if (rclone) {
      if (rclone.stdout) rclone.stdout.destroy();
      if (!rclone.killed) {
        try { rclone.kill('SIGKILL'); } catch (e) { /* silent */ }
      }
    }
  };

  try {
    const fileId = req.params.id;
    const userId = req.user?.id || req.user?._id;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });

    const fileDoc = await File.findOne({ _id: fileId, user: userId });
    if (!fileDoc || !fileDoc.remotePath) return res.status(404).json({ message: 'File not found' });

    // --- SYNC LOGIC: Exact Byte Mapping ---
    const originalSize = Number(fileDoc.size) || 0;
    if (originalSize <= 0) return res.status(400).json({ message: 'Invalid file size' });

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

    // --- HEADERS ---
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${actualEncryptedSize}`);
    res.setHeader('Content-Length', String(chunkLen));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-cache');
    // Flush headers immediately so client gets response + body stream right away (removes long gap before "body received")
    res.flushHeaders();

    const rcloneSource = `${RCLONE_MEGA_REMOTE}:${fileDoc.remotePath.replace(/\\/g, '/')}`;
    const rclonePath = path.normalize(RCLONE_EXE.replace(/\//g, path.sep));

    rclone = spawn(rclonePath, [
      'cat', rcloneSource,
      '--offset', String(start),
      '--count', String(chunkLen),
      '--buffer-size', '32M'  // Larger buffer for faster TTFB and fewer stalls (optimization)
    ], { windowsHide: true });

    console.log(`[StreamRange] ${fileId} START range=${start}-${end} chunkLen=${(chunkLen / MB).toFixed(2)} MB`);

    // --- SECURE PIPING ---
    // Fires when client closes the connection (e.g. video seeks → SW aborts previous fetch → only partial bytes sent)
    res.on('close', () => cleanup('res.close'));
    res.on('error', () => cleanup('res.error'));
    req.on('close', () => cleanup('req.close'));

    // Manual pump: first flush at 4MB (fast start), then flush at 6MB for rest
    const sendBuffer = [];
    let sendBufferBytes = 0;
    let firstFlushDone = false;

    const flushBuffer = () => {
      if (sendBufferBytes === 0) return;
      if (isCleanupRun || res.destroyed || !res.writable) return;
      const combined = Buffer.concat(sendBuffer);
      sendBuffer.length = 0;
      sendBufferBytes = 0;
      firstFlushDone = true;
      try {
        const ok = res.write(combined);
        if (combined.length >= MB) {
          console.log(`[StreamRange] ${fileId} flush ${(combined.length / MB).toFixed(2)} MB to client`);
        }
        if (!ok) {
          rclone.stdout.pause();
          res.once('drain', () => {
            if (!isCleanupRun && res.writable) rclone.stdout.resume();
          });
        }
      } catch (writeErr) {
        console.error('[StreamRange] write error:', writeErr.message);
        cleanup('writeError');
      }
    };

    rclone.stdout.on('data', (chunk) => {
      if (isCleanupRun || res.destroyed || !res.writable) return cleanup('guard');
      try {
        totalSentRef.current += chunk.length;
        if (totalSentRef.current - lastLogged >= LOG_INTERVAL_BYTES) {
          console.log(`[StreamRange] ${fileId} progress sent=${(totalSentRef.current / MB).toFixed(2)} / ${(chunkLen / MB).toFixed(2)} MB`);
          lastLogged = totalSentRef.current;
        }
        sendBuffer.push(chunk);
        sendBufferBytes += chunk.length;
        if (!firstFlushDone && sendBufferBytes >= FIRST_FLUSH_MIN_BYTES) flushBuffer();
        else if (firstFlushDone && sendBufferBytes >= SEND_BUFFER_SIZE) flushBuffer();
      } catch (writeErr) {
        console.error('[StreamRange] write error:', writeErr.message);
        cleanup('writeError');
      }
    });
    rclone.stdout.on('end', () => {
      flushBuffer();
      console.log(`[StreamRange] ${fileId} END totalSent=${(totalSentRef.current / MB).toFixed(2)} MB`);
      if (!res.destroyed && res.writable) res.end();
    });
    rclone.stdout.on('error', (err) => {
      if (!isCleanupRun) console.error('[StreamRange] Stdout error:', err.message);
      cleanup('stdout.error');
    });

    rclone.stderr.on('data', (data) => {
      const errStr = data.toString();
      if (errStr.includes('error')) console.error('[Rclone Stderr]:', errStr);
    });

    rclone.on('error', (err) => {
      console.error('[StreamRange] Spawn Error:', err);
      cleanup('spawn.error');
    });

    rclone.on('close', (code) => {
      if (!res.writableEnded) res.end();
      cleanup('rclone.close');
    });

  } catch (error) {
    console.error('[StreamRange] Fatal Exception:', error);
    cleanup('catch');
    if (!res.headersSent) res.status(500).send('Streaming failed');
  }
};

module.exports = { streamEncryptedChunksRcloneRange };
