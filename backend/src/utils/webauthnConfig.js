/**
 * RP ID / origins for WebAuthn (must match how users open the app).
 * Set WEBAUTHN_ORIGINS=http://127.0.0.1:5173,http://localhost:5173 for local dev.
 */
function parseOriginsList() {
  const raw = process.env.WEBAUTHN_ORIGINS || '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function getWebauthnConfig(req) {
  const fromEnv = parseOriginsList();
  const originHeader = req.get('origin');
  const fallback =
    process.env.WEBAUTHN_ORIGIN || 'http://localhost:5173';
  const primary = originHeader || fromEnv[0] || fallback;

  let rpID;
  try {
    rpID = new URL(primary).hostname;
  } catch {
    rpID = process.env.WEBAUTHN_RP_ID || 'localhost';
  }

  const expectedOrigins = [...new Set([...fromEnv, originHeader, fallback].filter(Boolean))];
  const rpName = process.env.WEBAUTHN_RP_NAME || 'DigiVault Security';

  return { origin: primary, rpID, rpName, expectedOrigins };
}

module.exports = { getWebauthnConfig, parseOriginsList };
