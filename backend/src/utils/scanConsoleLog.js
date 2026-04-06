/**
 * Scan pipeline diagnostics. Set SCAN_CONSOLE_LOG=false to silence.
 */
const enabled = process.env.SCAN_CONSOLE_LOG !== 'false';

function scanLog(...args) {
  if (enabled) console.log('[DigiVault/Scan]', ...args);
}

function scanWarn(...args) {
  if (enabled) console.warn('[DigiVault/Scan]', ...args);
}

function verifyLog(...args) {
  if (enabled) console.log('[DigiVault/ScanVerify]', ...args);
}

function verifyWarn(...args) {
  if (enabled) console.warn('[DigiVault/ScanVerify]', ...args);
}

module.exports = { scanLog, scanWarn, verifyLog, verifyWarn };
