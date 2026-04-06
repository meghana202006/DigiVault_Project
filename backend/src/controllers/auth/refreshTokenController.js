const jwtService = require('../../utils/jwtService');
const User = require('../../models/userModel');
const RefreshToken = require('../../models/refreshTokenModel');

const refreshToken = async (req, res) => {
  try {
    const oldTokenString = req.cookies?.refreshToken;

    if (!oldTokenString) {
      return res.status(401).json({
        message: 'Refresh token not found',
        requiresOTP: true,
      });
    }

    // 1. Verify JWT signature
    const decoded = jwtService.verifyToken(
      oldTokenString,
      process.env.REFRESH_TOKEN_SECRET
    );

    if (!decoded) {
      res.clearCookie('refreshToken', {
        httpOnly: true,
        sameSite: 'Strict',
        path: '/',
      });
      return res.status(401).json({
        message: 'Refresh token expired or invalid',
        requiresOTP: true,
      });
    }

    // 2. DATABASE CHECK: Is this token in our "Active Sessions" list?
    const storedToken = await RefreshToken.findOne({ token: oldTokenString });

    if (!storedToken) {
      // This happens if the user logged out (deleting the DB record)
      res.clearCookie('refreshToken', {
        httpOnly: true,
        sameSite: 'Strict',
        path: '/',
      });
      return res.status(401).json({
        message: 'Session revoked or logged out. Please login again.',
        requiresOTP: true,
      });
    }

    // 3. Find user
    const user = await User.findOne({ email: decoded.sub }).select('+password');

    if (!user) {
      return res.status(404).json({
        message: 'User not found',
        requiresOTP: true,
      });
    }

    // 4. Generate new tokens
    const pwdStamp = user.password.slice(-10);
    const accessToken = jwtService.generateToken(
      user.email,
      pwdStamp,
      user._id.toString()
    );
    const newRefreshToken = jwtService.generateRefreshToken(user.email);

    // 5. UPDATE DATABASE: Replace the old token with the new one (Rotation)
    storedToken.token = newRefreshToken.token;
    await storedToken.save();

    // 6. Set new cookie
    res.cookie('refreshToken', newRefreshToken.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });

    return res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      token: accessToken,
      message: 'Token refreshed successfully',
      requiresOTP: false,
    });
  } catch (err) {
    console.error('Refresh token error:', err);
    res.clearCookie('refreshToken', {
      httpOnly: true,
      sameSite: 'Strict',
      path: '/',
    });
    return res.status(500).json({
      message: 'Server error',
      requiresOTP: true,
    });
  }
};

module.exports = { refreshToken };

