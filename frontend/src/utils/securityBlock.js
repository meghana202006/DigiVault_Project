/**
 * Strict detection of Easy WAF / DigiVault block responses only.
 * Normal validation errors (400, 401, JSON messages) must NOT match.
 */

export const SECURITY_BLOCK_USER_MESSAGE =
  'Your request was blocked by our security firewall. Remove suspicious patterns from your input and try again.';

/** Banner heading for 429 when the API does not send alertTitle */
function rateLimitBannerTitle(code, reason) {
  if (code === 'RATE_LIMIT_VAULT_UNLOCK' || reason === 'vaultPrivatePassword') {
    return 'Private vault — unlock paused';
  }
  if (code === 'RATE_LIMIT_LOGIN') {
    return 'Sign-in temporarily limited';
  }
  if (typeof code === 'string' && code.startsWith('RATE_LIMIT')) {
    return 'DigiVault — rate limit';
  }
  return 'DigiVault — security alert';
}

/** Fired when the user dismisses the top security banner (e.g. Login clears sensitive fields). */
export const DIGIVAULT_SECURITY_ALERT_DISMISSED = 'digivault:security-alert-dismissed';

/** Injected in backend customBlockedPage — definitive WAF response marker */
export const WAF_SENTINEL = 'DIGIVAULT_WAF_RESPONSE';

/** easy-waf default HTML page (when customBlockedPage is not used) — require all */
const EASY_WAF_DEFAULT_PHRASES = [
  'This website uses a firewall to protect itself from online attacks',
  'You have sent a suspicious request',
  'Request blocked',
];

/** User-facing labels for WAF module keys (from easy-waf / data-waf-module) */
const WAF_MODULE_MESSAGES = {
  noSqlInjection:
    'Security alert: your input matched patterns that are not allowed (possible database injection). Use normal text only and try again.',
  nosqlInjection:
    'Security alert: your input matched patterns that are not allowed (possible database injection). Use normal text only and try again.',
  xss: 'Security alert: script-like or markup patterns were detected in your input. Remove them and try again.',
  directoryTraversal:
    'Security alert: path / directory traversal blocked. Your input used patterns (such as ../ ) that are often used to reach sensitive server files like .env, configuration, or internal system paths. The firewall stopped this before it reached the app — use a normal password only.',
  badBots: 'Security alert: this request was blocked by automated traffic protection.',
  sqlInjection:
    'Security alert: your input matched patterns associated with unsafe database commands. Simplify your input and try again.',
  crlfInjection: 'Security alert: your input contained disallowed line-break or header patterns.',
  httpParameterPollution: 'Security alert: duplicate or conflicting parameters were blocked.',
  openRedirect:
    'Security alert: an unsafe redirect or external link was detected in the request (open-redirect / phishing protection). Only approved destinations are allowed — you were not sent to a third-party site.',
  prototypePollution: 'Security alert: disallowed object patterns were detected.',
  xmlInjection: 'Security alert: disallowed XML patterns were detected.',
  uriMalformed: 'Security alert: the request URL was malformed or encoded in a disallowed way.',
  HTTPMethod: 'Security alert: this HTTP method is not allowed.',
  IPBlacklist: 'Security alert: access from this network was blocked.',
  fakeCrawlers: 'Security alert: this client was blocked.',
  blockTorExitNodes: 'Security alert: access from this network was blocked.',
};

/**
 * @param {string} body
 * @returns {string | null}
 */
export function parseWafModuleFromBody(body) {
  if (typeof body !== 'string') return null;
  const m = body.match(/data-waf-module="([^"]*)"/);
  return m && m[1] ? m[1] : null;
}

/** Detect traversal / sensitive-file probes in the outgoing request (e.g. login password field). */
function requestLooksLikePathOrSensitiveFileProbe(payload) {
  if (!payload || typeof payload !== 'string') return false;
  return /(\.\.[\\/]|%2e%2e|%252e%252e)/i.test(payload) && /\.env|\/etc\/|boot\.ini|\.htaccess|system32|passwd\b/i.test(payload);
}

function getRequestPayloadString(config) {
  if (!config?.data) return '';
  if (typeof config.data === 'string') return config.data;
  try {
    return JSON.stringify(config.data);
  } catch {
    return '';
  }
}

/**
 * @param {string} body - response HTML or empty
 * @param {object | null} json
 * @param {string} [requestPayload] - serialized request body (for clearer traversal/.env copy)
 */
export function buildWafBlockMessage(body, json, requestPayload = '') {
  if (json && typeof json === 'object' && json.blockedBy === 'waf') {
    if (typeof json.message === 'string' && json.message.trim()) return json.message;
    const mod = json.module;
    if (mod && WAF_MODULE_MESSAGES[mod]) return WAF_MODULE_MESSAGES[mod];
    if (mod) return `${SECURITY_BLOCK_USER_MESSAGE} (Reference: ${String(mod)})`;
    return SECURITY_BLOCK_USER_MESSAGE;
  }
  const mod = parseWafModuleFromBody(body);
  if (mod && WAF_MODULE_MESSAGES[mod]) {
    if (mod === 'directoryTraversal' && requestLooksLikePathOrSensitiveFileProbe(requestPayload)) {
      return (
        'Security alert: blocked path traversal targeting sensitive files. ' +
        'Your input resembled an attempt to step outside allowed paths (for example toward .env or other internal files). ' +
        'The WAF blocked this request — enter a normal password with no .. or system path patterns.'
      );
    }
    return WAF_MODULE_MESSAGES[mod];
  }
  if (mod) {
    const readable = mod.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase()).trim();
    return `${SECURITY_BLOCK_USER_MESSAGE} (Category: ${readable})`;
  }
  return SECURITY_BLOCK_USER_MESSAGE;
}

function isEasyWafDefaultPage(body) {
  return EASY_WAF_DEFAULT_PHRASES.every((p) => body.includes(p));
}

function isDigiVaultCustomWafPage(body) {
  return (
    body.includes('DigiVault Security Shield') &&
    body.includes('Malicious payload detected') &&
    body.includes('WAF Block')
  );
}

/**
 * @param {import('axios').AxiosError} error
 */
export function isWafOrSecurity403(error) {
  const status = error.response?.status;
  if (status !== 403) return false;

  const data = error.response?.data;

  // Strict JSON: only our explicit contract (future / proxy use)
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data.blockedBy === 'waf';
  }

  if (typeof data !== 'string') return false;

  const body = data;
  if (body.includes(WAF_SENTINEL)) return true;
  if (isDigiVaultCustomWafPage(body)) return true;
  if (isEasyWafDefaultPage(body)) return true;

  return false;
}

/**
 * WAF 403, rate limit 429 (DoS / brute-force), or account lock 423 — show red security banner.
 * @param {import('axios').AxiosError} error
 */
export function isDigiVaultSecurityAlert(error) {
  if (!error?.response) return false;
  if (isWafOrSecurity403(error)) return true;
  const status = error.response.status;
  const data = error.response.data;
  if (status === 429 && data && typeof data === 'object') {
    if (data.blockedBy === 'rateLimit') return true;
    if (typeof data.code === 'string' && String(data.code).startsWith('RATE_LIMIT')) return true;
  }
  if (status === 423 && data && typeof data === 'object' && data.blockedBy === 'accountLock') {
    return true;
  }
  return false;
}

let lastSecurityNotifyAt = 0;
const DEBOUNCE_MS = 2500;

/**
 * @param {import('axios').AxiosError} error
 */
export function enrichSecurityBlockError(error) {
  const e = error;
  const data = e.response?.data;
  const status = e.response?.status;

  if (
    status === 429 &&
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    (data.blockedBy === 'rateLimit' ||
      (typeof data.code === 'string' && data.code.startsWith('RATE_LIMIT')))
  ) {
    e.isSecurityBlock = true;
    e.userMessage =
      data.message ||
      'Security alert: too many requests. Please wait before trying again.';
    e.bannerTitle =
      (typeof data.alertTitle === 'string' && data.alertTitle.trim()) ||
      rateLimitBannerTitle(data.code, data.reason);
    return e;
  }

  if (
    status === 423 &&
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    data.blockedBy === 'accountLock'
  ) {
    e.isSecurityBlock = true;
    e.userMessage =
      data.message ||
      'Security alert: this account is temporarily locked after failed sign-in attempts.';
    return e;
  }

  const body = typeof data === 'string' ? data : '';
  const json = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  const requestPayload = getRequestPayloadString(e.config);
  e.isSecurityBlock = true;
  e.userMessage = buildWafBlockMessage(body, json, requestPayload);
  return e;
}

/**
 * Fire a single app-level notification (debounced) so parallel 403s don’t spam.
 * @param {import('axios').AxiosError} error
 */
export function notifySecurityBlockOnce(error) {
  if (typeof window === 'undefined') return;
  if (error.__digivaultSecurityNotified) return;
  error.__digivaultSecurityNotified = true;

  const now = Date.now();
  if (now - lastSecurityNotifyAt < DEBOUNCE_MS) return;
  lastSecurityNotifyAt = now;

  const message = error.userMessage || SECURITY_BLOCK_USER_MESSAGE;
  const d = error.response?.data;
  const mod =
    parseWafModuleFromBody(typeof error.response?.data === 'string' ? error.response.data : '') ||
    (typeof d === 'object' && d?.module) ||
    null;
  const kind =
    typeof d === 'object' &&
    (d?.blockedBy === 'rateLimit' ||
      (typeof d?.code === 'string' && d.code.startsWith('RATE_LIMIT')))
      ? 'rateLimit'
      : typeof d === 'object' && d?.blockedBy === 'accountLock'
        ? 'accountLock'
        : 'waf';

  const code = typeof d === 'object' ? d?.code : null;
  const reason = typeof d === 'object' ? d?.reason : null;
  const title =
    (typeof error.bannerTitle === 'string' && error.bannerTitle.trim()) ||
    (typeof d === 'object' && typeof d?.alertTitle === 'string' && d.alertTitle.trim()) ||
    (kind === 'rateLimit' ? rateLimitBannerTitle(code, reason) : null) ||
    'DigiVault — security alert';

  window.dispatchEvent(
    new CustomEvent('digivault:security-blocked', {
      detail: {
        title,
        message,
        status: error.response?.status,
        module: mod,
        kind,
        code,
      },
    })
  );
}

/**
 * Use in catch blocks: WAF / rate limit / account lock when plain axios is used (no interceptor).
 * @param {unknown} error
 * @returns {boolean} true if a security alert was shown (caller should skip generic toast)
 */
export function handleWaf403IfAny(error) {
  if (!error || typeof error !== 'object' || !error.response) return false;
  if (!isDigiVaultSecurityAlert(error)) return false;
  enrichSecurityBlockError(error);
  notifySecurityBlockOnce(error);
  return true;
}

/** @deprecated use handleWaf403IfAny — same behavior, broader than WAF-only */
export const handleDigiVaultSecurityAlertIfAny = handleWaf403IfAny;

/**
 * After axiosInstance interceptor, or with handleWaf403IfAny — skip generic messages.
 * @param {unknown} error
 */
export function isSecurityBlockError(error) {
  return Boolean(error && typeof error === 'object' && error.isSecurityBlock);
}
