const User = require("../../models/userModel");
const { recoveryFileMatchesUserSecurity } = require("../../utils/securityVaultCompare");

const resetPassword = async (req, res) => {
    const { email, otp, password, security, recoveryFileSecurity } = req.body;

    try {
        const lowerEmail = email.toLowerCase().trim();
        const user = await User.findOne({ email: lowerEmail }).select("+password");

        if (!user) {
            return res.status(400).json({ message: "User not found" });
        }

        if (user.otpExpires < Date.now()) {
            return res.status(400).json({ message: "OTP expired" });
        }

        if (user.otp !== otp) {
            return res.status(400).json({ message: "Invalid OTP" });
        }

        // Verify recovery key file matches this account (salt, vaultIv, recoveryVault must match DB)
        if (!recoveryFileSecurity || !user.security) {
            return res.status(400).json({
                message: "Recovery key file could not be verified. Please use your current recovery key certificate.",
            });
        }

        if (!recoveryFileMatchesUserSecurity(recoveryFileSecurity, user.security)) {
            return res.status(400).json({
                message: "The recovery key file does not match your account. Please use your current recovery key certificate.",
            });
        }

        // Push current password hash to history before changing (cap at 5)
        const MAX_PASSWORD_HISTORY = 5;
        if (user.password) {
            user.passwordHistory = user.passwordHistory || [];
            user.passwordHistory.push({ hash: user.password, changedAt: new Date() });
            if (user.passwordHistory.length > MAX_PASSWORD_HISTORY) {
                user.passwordHistory = user.passwordHistory.slice(-MAX_PASSWORD_HISTORY);
            }
        }

        user.password = password;
        user.otp = undefined;
        user.otpExpires = undefined;

        if (security && Array.isArray(security.salt) && Array.isArray(security.recoveryVault) && Array.isArray(security.vaultIv)) {
            user.security = {
                salt: security.salt,
                recoveryVault: security.recoveryVault,
                vaultIv: security.vaultIv
            };
            user.markModified('security');
        }

        await user.save();

        res.status(200).json({ message: "Password reset successful" });
    } catch (err) {
        console.error("Reset password error:", err);
        res.status(500).json({ message: "Server error" });
    }
};

module.exports = { resetPassword };
