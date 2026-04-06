const User = require("../../models/userModel");
const bcrypt = require("bcryptjs");

/**
 * Check if the given new password was previously used (current or in history).
 * Used when user is setting a new password (e.g. reset password) to show an alert.
 */
exports.checkPasswordHistory = async (req, res) => {
  try {
    const { email, newPassword } = req.body;

    if (!email || typeof newPassword !== "string") {
      return res.status(400).json({ message: "Email and newPassword are required" });
    }

    const lowerEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: lowerEmail }).select("password passwordHistory");

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // 1. Check current password
    const isMatchCurrent = await bcrypt.compare(newPassword, user.password);
    if (isMatchCurrent) {
      return res.json({
        isPreviouslyUsed: true,
        message: "This is your current password.",
      });
    }

    // 2. Check history array (may be empty or undefined)
    const history = user.passwordHistory || [];
    if (history.length === 0) {
      return res.json({ isPreviouslyUsed: false });
    }

    const historyChecks = await Promise.all(
      history.map((entry) => bcrypt.compare(newPassword, entry.hash))
    );

    if (historyChecks.some(Boolean)) {
      return res.json({
        isPreviouslyUsed: true,
        message: "You have used this password recently.",
      });
    }

    return res.json({ isPreviouslyUsed: false });
  } catch (err) {
    console.error("Check password history error:", err);
    res.status(500).json({ message: "Server error during check" });
  }
};
