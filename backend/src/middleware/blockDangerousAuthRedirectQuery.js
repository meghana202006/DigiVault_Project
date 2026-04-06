/**
 * Blocks open-redirect / SSRF-style probes via query params on auth routes.
 * Examples: ?redirect=http://127.0.0.1:5000/api/users/getCurrentUser
 *
 * The login handler does not fetch these URLs, but attackers use them for phishing
 * or to make victims hit internal URLs. We reject any redirect-like param that
 * targets our API surface or the backend port on loopback.
 */

const REDIRECT_LIKE_KEYS = [
  'redirect',
  'returnUrl',
  'return_url',
  'next',
  'goto',
  'url',
  'callback',
  'continue',
  'dest',
  'destination',
];

const API_IN_PATH = /\/api(\/|$)/i;
const SENSITIVE_USER_PATH = /getcurrentuser|refreshtoken|\/users\/get|\/files\//i;

function forbidden(res) {
  return res.status(403).json({
    blockedBy: 'waf',
    code: 'DANGEROUS_REDIRECT_TARGET',
    module: 'openRedirect',
    message:
      'Security alert: this redirect or return URL is not allowed. Targets cannot point to the API, internal routes, or the application server — this blocks open-redirect and internal URL abuse.',
  });
}

function inspectValue(val) {
  if (val == null) return true;
  const values = Array.isArray(val) ? val : [val];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    let s = raw.trim();
    if (!s) continue;
    try {
      s = decodeURIComponent(s);
    } catch {
      /* use raw */
    }

    if (s.startsWith('//')) {
      if (API_IN_PATH.test(s) || SENSITIVE_USER_PATH.test(s)) return false;
    }

    if (/^https?:\/\//i.test(s)) {
      try {
        const u = new URL(s);
        const path = (u.pathname || '').toLowerCase();
        const host = (u.hostname || '').toLowerCase();
        const port = u.port || (u.protocol === 'https:' ? '443' : '80');
        const apiPort = String(process.env.PORT || 5000);

        if (API_IN_PATH.test(path) || SENSITIVE_USER_PATH.test(path)) return false;

        if (
          (host === 'localhost' || host === '127.0.0.1' || host === '::1') &&
          port === apiPort
        ) {
          return false;
        }
      } catch {
        if (API_IN_PATH.test(s) || /127\.0\.0\.1:\s*5000|localhost:\s*5000/i.test(s)) {
          return false;
        }
      }
    } else if (s.startsWith('/')) {
      if (API_IN_PATH.test(s) || SENSITIVE_USER_PATH.test(s)) return false;
    }
  }
  return true;
}

/**
 * Express middleware — mount on /login, /register, etc.
 */
function blockDangerousAuthRedirectQuery(req, res, next) {
  const q = req.query;
  if (!q || typeof q !== 'object') return next();

  for (const key of REDIRECT_LIKE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(q, key)) continue;
    if (!inspectValue(q[key])) {
      return forbidden(res);
    }
  }
  next();
}

module.exports = blockDangerousAuthRedirectQuery;
