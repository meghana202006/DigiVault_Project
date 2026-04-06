const User = require('../../models/userModel');
const bcrypt = require('bcryptjs');

const vaultSetup = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const { privatePassword, securityHint } = req.body || {};
    if (!privatePassword || typeof privatePassword !== 'string') {
      return res.status(400).json({ message: 'Private password is required' });
    }

    const hintTrimmed = typeof securityHint === 'string' ? securityHint.trim() : '';
    if (hintTrimmed.length < 3) {
      return res.status(400).json({
        message: 'Security hint is required — at least 3 characters (e.g. a word only you would recognize).',
      });
    }

    const trimmed = privatePassword.trim();
    if (trimmed.toLowerCase() === hintTrimmed.toLowerCase()) {
      return res.status(400).json({
        code: 'VAULT_HINT_MATCHES_PASSWORD',
        message:
          'Security hint cannot be the same as your private password. Choose a different hint that only reminds you of the password.',
      });
    }
    if (trimmed.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (user.hasPrivateVault) {
      return res.status(400).json({ message: 'Private vault is already set up' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedKey = await bcrypt.hash(trimmed, salt);

    user.hasPrivateVault = true;
    user.privateVaultKey = hashedKey;
    user.privateVaultHash = hashedKey;
    user.privateVaultHint = hintTrimmed.slice(0, 200);
    await user.save();

    return res.json({
      success: true,
      message: 'Private vault password set successfully',
    });
  } catch (err) {
    console.error('[vaultSetup]', err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { vaultSetup };
