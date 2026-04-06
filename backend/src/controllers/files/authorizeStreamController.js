/**
 * Authorize Controller (The Gatekeeper).
 * Frontend calls this once (with JWT) to get a short-lived ticketed stream URL.
 * One DB query to verify ownership and get metadata; ticket stored in Redis (4h TTL).
 * GET /api/files/stream-authorize/:id → { streamUrl: "/api/files/stream-encrypted-range?ticket=..." }
 */

const crypto = require('crypto');
const File = require('../../models/file');
const User = require('../../models/userModel');
const { redis } = require('../../utils/redisCache');

const STREAM_TICKET_PREFIX = 'stream_ticket:';
// Optional: STREAM_TICKET_TTL_SEC in .env (default 4 hours)
const STREAM_TICKET_TTL_SEC = parseInt(process.env.STREAM_TICKET_TTL_SEC, 10) || 4 * 60 * 60;

const authorizeStream = async (req, res) => {
  try {
    const fileId = req.params.id;
    if (!fileId) return res.status(400).json({ message: 'File ID is required' });

    const tokenId = req.user?.id || req.user?._id;
    const tokenSub = req.user?.sub || req.user?.email;
    const hasValidId = tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId));

    let userObjectId;
    if (hasValidId) {
      userObjectId = tokenId;
    } else {
      const email = String(tokenSub || '').toLowerCase().trim();
      if (!email) return res.status(401).json({ message: 'Unauthorized' });
      const user = await User.findOne({ email }).select('_id').lean();
      if (!user) return res.status(401).json({ message: 'Unauthorized' });
      userObjectId = user._id;
    }

    const fileDoc = await File.findOne({ _id: fileId, user: userObjectId }).select('remotePath size').lean();
    if (!fileDoc || !fileDoc.remotePath) {
      return res.status(404).json({ message: 'File not found or access denied' });
    }

    const ticketId = crypto.randomBytes(16).toString('hex');
    const streamMetadata = {
      remotePath: fileDoc.remotePath,
      size: fileDoc.size,
      userId: String(userObjectId)
    };

    await redis.setex(
      STREAM_TICKET_PREFIX + ticketId,
      STREAM_TICKET_TTL_SEC,
      JSON.stringify(streamMetadata)
    );

    res.json({
      streamUrl: `/api/files/stream-encrypted-range?ticket=${ticketId}`
    });
  } catch (err) {
    console.error('[AuthorizeStream] Error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ message: 'Authorization failed', error: err.message });
    }
  }
};

module.exports = { authorizeStream };
