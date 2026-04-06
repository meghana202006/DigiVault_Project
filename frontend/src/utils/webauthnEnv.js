/**
 * WebAuthn / passkeys: @simplewebauthn/browser only treats "localhost" and real domains as valid —
 * numeric IPs like 127.0.0.1 throw SecurityError → "… is an invalid domain".
 */
export function isPasskeyHostnameBlocked() {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  if (h === '127.0.0.1') return true;
  if (h === '[::1]' || h === '::1') return true;
  return false;
}

export function passkeyBlockedMessage() {
  const port = window.location.port || '5173';
  return `Passkeys do not work on http://127.0.0.1 — open the app at http://localhost:${port} instead (same machine, valid for WebAuthn).`;
}
