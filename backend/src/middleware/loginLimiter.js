/**
 * Stricter limiter for POST /login — re-export from central config.
 */
const { loginRouteLimiter } = require('../config/rateLimiters');

module.exports = loginRouteLimiter;
