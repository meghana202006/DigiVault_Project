const RefreshToken = require('../models/refreshTokenModel');

/**
 * Store refresh JWT in DB so POST /users/refreshToken can rotate it.
 * Login (OTP verify) and cookie-based quick login set the cookie but must also persist here.
 */
async function persistRefreshTokenForUser(userId, tokenString) {
  await RefreshToken.deleteMany({ userId });
  await RefreshToken.create({ userId, token: tokenString });
}

module.exports = { persistRefreshTokenForUser };
