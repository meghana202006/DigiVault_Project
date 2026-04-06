const User = require('../../models/userModel');

const vaultStatus = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const user = await User.findById(userId)
      .select('hasPrivateVault privateVaultKey privateVaultHash')
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const hasHashStored = Boolean(user.privateVaultKey || user.privateVaultHash);
    const hasPrivateVault = Boolean(user.hasPrivateVault && hasHashStored);

    return res.json({ hasPrivateVault });
  } catch (err) {
    console.error('[vaultStatus]', err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { vaultStatus };
