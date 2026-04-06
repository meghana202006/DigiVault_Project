/**
 * Rate limiting (express-rate-limit v8): targeted brute-force protection only.
 *
 * Env (optional):
 *   RATE_LIMIT_LOGIN_MAX — failed login responses per hour per IP (default 30)
 *
 * Private vault unlock uses Redis-backed backoff in src/utils/vaultUnlockBackoff.js (not here).
 *
 * No global API limiter: it throttled normal SPA + streaming usage.
 */
const rateLimit = require('express-rate-limit');

function requestPath(req) {
  return (req.originalUrl || req.url || req.path || '').split('?')[0];
}

const rateLimitJsonHandler = (code, message, alertTitle) => (req, res, _next, options) => {
  const status = options.statusCode ?? 429;
  const body = {
    blockedBy: 'rateLimit',
    code,
    message,
  };
  if (alertTitle) body.alertTitle = alertTitle;
  res.status(status).json(body);
};

/**
 * Login: only failed responses count (4xx/5xx). Successful 200 logins are not penalized.
 */
const loginRouteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_LOGIN_MAX || 30),
  standardHeaders: 'draft-6',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: rateLimitJsonHandler(
    'RATE_LIMIT_LOGIN',
    'Too many failed sign-in attempts from this network. This is not about files or downloads — only logging in is temporarily limited for brute-force protection. Try again later or use password recovery.',
    'Sign-in temporarily limited'
  ),
});

module.exports = {
  loginRouteLimiter,
  requestPath,
};
