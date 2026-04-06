const User = require('../../models/userModel');
const bcrypt = require('bcryptjs');
const {
  recordFailedVaultUnlock,
  clearVaultUnlockBackoff,
  lockoutMessage,
} = require('../../utils/vaultUnlockBackoff');

const vaultVerify = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const { privatePassword } = req.body || {};
    if (!privatePassword || typeof privatePassword !== 'string') {
      return res.status(400).json({ message: 'Private password is required' });
    }

    const user = await User.findById(userId)
      .select('hasPrivateVault privateVaultKey privateVaultHash privateVaultHint')
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (!user.hasPrivateVault) {
      return res.status(400).json({ message: 'Private vault is not set up' });
    }

    const storedHash = user.privateVaultKey || user.privateVaultHash;
    if (!storedHash) {
      return res.status(400).json({ message: 'Private vault is not set up' });
    }

    const match = await bcrypt.compare(privatePassword, storedHash);
    if (!match) {
      try {
        const { failureCount, blockSeconds } = await recordFailedVaultUnlock(userId);
        if (blockSeconds > 0) {
          res.set('Retry-After', String(blockSeconds));
          const hint =
            failureCount >= 3 && user.privateVaultHint && String(user.privateVaultHint).trim()
              ? String(user.privateVaultHint).trim()
              : undefined;
          return res.status(429).json({
            blockedBy: 'rateLimit',
            code: 'RATE_LIMIT_VAULT_UNLOCK',
            reason: 'vaultPrivatePassword',
            alertTitle: 'Private vault — unlock paused',
            retryAfterSeconds: blockSeconds,
            message: lockoutMessage(failureCount, blockSeconds),
            wrongAttempts: failureCount,
            ...(hint ? { securityHint: hint } : {}),
          });
        }
        const hintAfterThree =
          failureCount >= 3 && user.privateVaultHint && String(user.privateVaultHint).trim()
            ? String(user.privateVaultHint).trim()
            : undefined;
        return res.status(401).json({
          message: 'Invalid private password',
          wrongAttempts: failureCount,
          ...(hintAfterThree ? { securityHint: hintAfterThree, showSecurityHint: true } : {}),
        });
      } catch (e) {
        console.error('[vaultVerify] backoff record failed', e);
      }
      return res.status(401).json({ message: 'Invalid private password' });
    }

    try {
      await clearVaultUnlockBackoff(userId);
    } catch (e) {
      console.error('[vaultVerify] backoff clear failed', e);
    }

    res.cookie('vaultUnlocked', '1', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });

    return res.json({
      success: true,
      message: 'Private vault unlocked',
    });
  } catch (err) {
    console.error('[vaultVerify]', err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { vaultVerify };
