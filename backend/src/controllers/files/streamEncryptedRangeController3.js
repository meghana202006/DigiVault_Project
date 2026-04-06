/**
 * streamEncryptedRangeController3.js – Ticket-based streaming (no DB/JWT per request).
 * Same behaviour as streamEncryptedRangeController2 but uses a Redis ticket from the authorize endpoint.
 * GET /api/files/stream-encrypted-range?ticket=xxx with header Range: bytes=start-end
 * No requireAuth on this route; the ticket is the authorization (short-lived, unguessable).
 */

const axios = require('axios');
const { redis } = require('../../utils/redisCache');
const { RCLONE_RC_URL, REMOTE_NAME, RC_USER, RC_PASS } = require('../../config/rcloneConfig');

const MB = 1024 * 1024;
const SIZE_100_MB = 100 * MB;
const SIZE_600_MB = 600 * MB;
const STREAM_TICKET_PREFIX = 'stream_ticket:';

function getChunkSizeForFileSize(originalSize) {
  const size = Number(originalSize) || 0;
  if (size >= SIZE_600_MB) return 20 * MB;
  if (size > SIZE_100_MB) return 10 * MB;
  return 5 * MB;
}

const rcdStreamClient = axios.create({
  baseURL: RCLONE_RC_URL,
  timeout: 0,
  headers: {
    'Content-Type': 'application/json',
    ...(RC_USER && RC_PASS && {
      Authorization: 'Basic ' + Buffer.from(`${RC_USER}:${RC_PASS}`).toString('base64')
    })
  }
});

const streamEncryptedChunksRcloneRangeTicketed = async (req, res) => {
  let rcloneStream = null;
  const ticket = req.query.ticket;

  try {
    if (!ticket || typeof ticket !== 'string' || !ticket.trim()) {
      return res.status(400).json({ message: 'Missing ticket' });
    }

    const cachedData = await redis.get(STREAM_TICKET_PREFIX + ticket.trim());
    if (!cachedData) {
      return res.status(403).json({ message: 'Ticket expired or invalid' });
    }

    let streamMetadata;
    try {
      streamMetadata = JSON.parse(cachedData);
    } catch (_) {
      return res.status(403).json({ message: 'Ticket invalid' });
    }

    const { remotePath, size: originalSize } = streamMetadata;
    if (!remotePath || originalSize == null) {
      return res.status(403).json({ message: 'Ticket data invalid' });
    }

    const sizeNum = Number(originalSize) || 0;
    const chunkSize = getChunkSizeForFileSize(sizeNum);
    const totalChunks = Math.ceil(sizeNum / chunkSize);
    const actualEncryptedSize = sizeNum + totalChunks * 16;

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

    const sanitizedPath = String(remotePath).replace(/\\/g, '/');
    const fullRemotePath = `${REMOTE_NAME}:${sanitizedPath}`;

    const response = await rcdStreamClient.post(
      'core/command',
      {
        command: 'cat',
        arg: [fullRemotePath],
        opt: {
          offset: start.toString(),
          count: chunkLen.toString()
        },
        returnType: 'STREAM'
      },
      { responseType: 'stream' }
    );

    rcloneStream = response.data;

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${actualEncryptedSize}`);
    res.setHeader('Content-Length', String(chunkLen));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-cache');
    res.flushHeaders();

    rcloneStream.pipe(res);

    let closed = false;
    res.on('close', () => {
      if (closed) return;
      closed = true;
      if (rcloneStream && !rcloneStream.destroyed) rcloneStream.destroy();
    });

    rcloneStream.on('error', (err) => {
      console.error('[StreamRCD-Ticket] Stream Error:', err.message);
      if (!res.headersSent) res.status(500).send('Streaming error');
      if (rcloneStream) rcloneStream.destroy();
    });
  } catch (error) {
    const rcloneError = error.response?.data?.error || error.message;
    console.error('[StreamRCD-Ticket] Fatal Error:', rcloneError);
    if (!res.headersSent) {
      res.status(500).json({ message: 'Streaming failed', details: rcloneError });
    }
  }
};

module.exports = { streamEncryptedChunksRcloneRangeTicketed };
