const vaultLock = async (req, res) => {
  try {
    res.clearCookie('vaultUnlocked', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });

    return res.json({ success: true, message: 'Vault locked' });
  } catch (err) {
    console.error('[vaultLock]', err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { vaultLock };
