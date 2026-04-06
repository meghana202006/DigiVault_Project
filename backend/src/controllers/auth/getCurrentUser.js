const User = require('../../models/userModel');

/**
 * Resolve user from req.user (set by requireAuth). Uses id or sub (email) so any token shape works.
 */
async function resolveUserFromReq(req) {
    const tokenId = req.user?.id || req.user?._id;
    const tokenSub = req.user?.sub || req.user?.email;
    if (tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId))) {
        const user = await User.findById(tokenId)
          .select('username email _id passkeys profilePreferences')
          .lean();
        if (user) return user;
    }
    const email = (tokenSub || '').toString().toLowerCase().trim();
    if (!email) return null;
    return await User.findOne({ email })
      .select('username email _id passkeys profilePreferences')
      .lean();
}

const getCurrentUser = async (req, res) => {
    try {
        const user = await resolveUserFromReq(req);
        if (!user) {
            return res.status(401).json({ message: 'User not found' });
        }
        return res.json({
            name: user.username,
            email: user.email,
            _id: user._id,
            id: user._id?.toString?.(),
            hasPasskeys: Array.isArray(user.passkeys) && user.passkeys.length > 0,
            passkeyCount: Array.isArray(user.passkeys) ? user.passkeys.length : 0,
            profilePreferences: user.profilePreferences || {
              emailNotifications: false,
              autoBackup: false,
            },
        });
    } catch (err) {
        console.error('[getCurrentUser]', err);
        return res.status(500).json({ message: 'Server error' });
    }
};

module.exports = {getCurrentUser};