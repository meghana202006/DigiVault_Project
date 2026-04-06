const User = require('../../models/userModel');
const RefreshToken = require('../../models/refreshTokenModel');
const sendEmail = require('../../utils/sendEmail');
const generateOTP = require('../../utils/otpGenerator');
const jwtService = require('../../utils/jwtService');
const { persistRefreshTokenForUser } = require('../../utils/persistRefreshToken');

const MAX_FAILED_BEFORE_LOCK = 5;
const LOCK_DURATION_MS = 60 * 60 * 1000; // 1 hour

// login controller
const login = async (req, res) => {
  const { email, password } = req.body;
  try {
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ message: 'Invalid input' });
    }
    const lowerEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: lowerEmail }).select('+password');
    console.log(user ? `login attempt: ${lowerEmail}` : 'login: user not found');

    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    if (user.loginLockedUntil && user.loginLockedUntil > new Date()) {
      return res.status(423).json({
        blockedBy: 'accountLock',
        message:
          'Security alert: this account is temporarily locked after multiple failed sign-in attempts. Please wait up to one hour before trying again, or use password recovery.',
        lockedUntil: user.loginLockedUntil.toISOString(),
      });
    }

    const passwordOk = await user.matchPassword(password);

    if (!passwordOk) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      const update = { failedLoginAttempts: attempts };
      if (attempts >= MAX_FAILED_BEFORE_LOCK) {
        update.loginLockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await User.updateOne({ _id: user._id }, { $set: update });

      if (attempts >= MAX_FAILED_BEFORE_LOCK) {
        return res.status(423).json({
          blockedBy: 'accountLock',
          message:
            'Security alert: too many failed password attempts. This account is locked for about one hour to prevent brute-force attacks.',
          lockedUntil: update.loginLockedUntil.toISOString(),
        });
      }
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    await User.updateOne(
      { _id: user._id },
      { $set: { failedLoginAttempts: 0, loginLockedUntil: null } }
    );

    const refreshCookie = req.cookies?.refreshToken;

    /**
     * Skip OTP only when: valid refresh JWT, email matches this login, and token is the active
     * session in DB (same rules as POST /users/refreshToken). Otherwise first login, expired JWT,
     * revoked session, or wrong user → OTP.
     */
    if (refreshCookie) {
      const decoded = jwtService.verifyToken(refreshCookie, process.env.REFRESH_TOKEN_SECRET);
      const tokenEmail = decoded?.sub?.toLowerCase()?.trim();

      if (decoded && tokenEmail === lowerEmail) {
        const stored = await RefreshToken.findOne({ token: refreshCookie });
        const sameUser =
          stored && String(stored.userId) === String(user._id);

        if (sameUser) {
          const pwdStamp = user.password.slice(-10);
          const normalizedEmail = user.email.toLowerCase().trim();
          const accessToken = jwtService.generateToken(
            normalizedEmail,
            pwdStamp,
            user._id.toString()
          );

          const newRefreshToken = jwtService.generateRefreshToken(normalizedEmail);

          res.cookie('refreshToken', newRefreshToken.token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'Strict',
            maxAge: 7 * 24 * 60 * 60 * 1000,
            path: '/',
          });

          await persistRefreshTokenForUser(user._id, newRefreshToken.token);

          return res.json({
            _id: user._id,
            name: user.name,
            email: user.email,
            token: accessToken,
            message: 'Login successful',
            requireOTP: false,
            security: user.security
              ? {
                  salt: user.security.salt,
                  recoveryVault: user.security.recoveryVault,
                  vaultIv: user.security.vaultIv,
                }
              : null,
          });
        }
      }
    }

    const { otp, otpExpires } = generateOTP();

    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          otp,
          otpExpires,
          failedLoginAttempts: 0,
          loginLockedUntil: null,
        },
      }
    );

    await sendEmail(user.email, otp);
    res.json({
      message: 'OTP sent to your email (Expires in 1 min)',
      email: user.email,
      requireOTP: true,
      security: user.security
        ? {
            salt: user.security.salt,
            recoveryVault: user.security.recoveryVault,
            vaultIv: user.security.vaultIv,
          }
        : null,
    });
  } catch (err) {
    console.log(err.message);
    res.status(500).json({ message: err.message });
  }
};

module.exports = { login };
