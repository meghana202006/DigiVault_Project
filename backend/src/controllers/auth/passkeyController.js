const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const { isoBase64URL } = require('@simplewebauthn/server/helpers');
const { redis } = require('../../utils/redisCache');
const { getWebauthnConfig } = require('../../utils/webauthnConfig');
const User = require('../../models/userModel');
const { recoveryFileMatchesUserSecurity } = require('../../utils/securityVaultCompare');

const CHALLENGE_TTL_SEC = 300;

/** Require PIN / fingerprint / face when the authenticator supports it (browser + server enforce UV). */
const USER_VERIFICATION = 'required';

function regKey(userId) {
  return `webauthn:reg:${userId}`;
}
function authKey(userId) {
  return `webauthn:auth:${userId}`;
}

async function loadUserByReq(req) {
  const tokenId = req.user?.id || req.user?._id;
  if (tokenId && /^[a-fA-F0-9]{24}$/.test(String(tokenId))) {
    return User.findById(tokenId);
  }
  const email = (req.user?.sub || req.user?.email || '').toString().toLowerCase().trim();
  if (!email) return null;
  return User.findOne({ email });
}

function credentialIdToBuffer(cid) {
  if (!cid) return Buffer.alloc(0);
  if (Buffer.isBuffer(cid)) return cid;
  if (cid.buffer && cid.byteLength != null) {
    return Buffer.from(cid.buffer, cid.byteOffset, cid.byteLength);
  }
  return Buffer.from(cid);
}

function passkeyToAllowCredential(pk) {
  const idBuf = credentialIdToBuffer(pk.credentialID);
  return {
    id: isoBase64URL.fromBuffer(idBuf),
    type: 'public-key',
    transports: Array.isArray(pk.transports) ? pk.transports : [],
  };
}

function isValidSecurityPayload(sec) {
  if (!sec || !Array.isArray(sec.salt) || !Array.isArray(sec.recoveryVault) || !Array.isArray(sec.vaultIv)) {
    return false;
  }
  if (sec.salt.length < 8 || sec.vaultIv.length !== 12 || sec.recoveryVault.length < 16) {
    return false;
  }
  return true;
}

function findPasskeyByCredentialId(user, credentialIdBase64Url) {
  if (!user?.passkeys?.length) return null;
  for (const pk of user.passkeys) {
    const idBuf = credentialIdToBuffer(pk.credentialID);
    if (isoBase64URL.fromBuffer(idBuf) === credentialIdBase64Url) {
      return pk;
    }
  }
  return null;
}

/**
 * POST /api/users/passkey/register-options
 */
async function registerOptions(req, res) {
  try {
    const user = await loadUserByReq(req);
    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }

    const { rpID, rpName, expectedOrigins } = getWebauthnConfig(req);
    const userName = user.email || user.username || 'user';

    const excludeCredentials = (user.passkeys || []).map(passkeyToAllowCredential);

    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userName,
      userID: Buffer.from(user._id.toString(), 'utf8'),
      userDisplayName: user.username || userName,
      attestationType: 'none',
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: USER_VERIFICATION,
      },
      excludeCredentials,
    });

    await redis.setex(regKey(user._id.toString()), CHALLENGE_TTL_SEC, options.challenge);

    return res.json(options);
  } catch (err) {
    console.error('[passkey register-options]', err);
    return res.status(500).json({ message: 'Could not start passkey registration' });
  }
}

/**
 * POST /api/users/passkey/register-verify
 */
async function registerVerify(req, res) {
  try {
    const user = await loadUserByReq(req);
    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }

    const expectedChallenge = await redis.get(regKey(user._id.toString()));
    if (!expectedChallenge) {
      return res.status(400).json({ message: 'Registration challenge expired. Try again.' });
    }

    const { rpID, expectedOrigins } = getWebauthnConfig(req);

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: req.body,
        expectedChallenge,
        expectedOrigin: expectedOrigins,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch (e) {
      console.error('[passkey register-verify]', e);
      return res.status(400).json({ message: e.message || 'Passkey registration failed' });
    }

    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json({ message: 'Passkey registration not verified' });
    }

    const { credential } = verification.registrationInfo;
    const credentialID = Buffer.from(isoBase64URL.toBuffer(credential.id));
    const credentialPublicKey = Buffer.from(credential.publicKey);

    user.passkeys = user.passkeys || [];
    user.passkeys.push({
      credentialID,
      credentialPublicKey,
      counter: credential.counter,
      transports: credential.transports || [],
    });
    await user.save();
    await redis.del(regKey(user._id.toString()));

    return res.json({
      success: true,
      message: 'Passkey registered',
      passkeyCount: user.passkeys.length,
    });
  } catch (err) {
    console.error('[passkey register-verify]', err);
    return res.status(500).json({ message: 'Server error' });
  }
}

/**
 * POST /api/users/passkey/authentication-options
 */
async function authenticationOptions(req, res) {
  try {
    const user = await loadUserByReq(req);
    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }
    if (!user.passkeys?.length) {
      return res.status(400).json({
        code: 'NO_PASSKEY',
        message: 'Register a passkey first (Security tab).',
      });
    }

    const { rpID } = getWebauthnConfig(req);
    const allowCredentials = user.passkeys.map(passkeyToAllowCredential);

    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials,
      userVerification: USER_VERIFICATION,
    });

    await redis.setex(authKey(user._id.toString()), CHALLENGE_TTL_SEC, options.challenge);

    return res.json(options);
  } catch (err) {
    console.error('[passkey authentication-options]', err);
    return res.status(500).json({ message: 'Could not start passkey sign-in' });
  }
}

/**
 * PATCH /api/users/profile — requires prior POST passkey/authentication-options + body.webauthn
 */
async function updateProfile(req, res) {
  try {
    const user = await loadUserByReq(req);
    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }
    if (!user.passkeys?.length) {
      return res.status(400).json({
        code: 'NO_PASSKEY',
        message: 'Register a passkey before saving profile changes.',
      });
    }

    const { webauthn, username, profilePreferences, passwordChange } = req.body || {};
    let passwordChanged = false;
    if (!webauthn || typeof webauthn !== 'object') {
      return res.status(400).json({ message: 'Passkey verification is required to save.' });
    }

    const expectedChallenge = await redis.get(authKey(user._id.toString()));
    if (!expectedChallenge) {
      return res.status(400).json({
        message: 'Passkey challenge expired. Click Save again to retry.',
      });
    }

    const credId = webauthn.id;
    if (!credId) {
      return res.status(400).json({ message: 'Invalid passkey response' });
    }

    const stored = findPasskeyByCredentialId(user, credId);
    if (!stored) {
      return res.status(400).json({ message: 'This passkey is not registered on your account.' });
    }

    const { rpID, expectedOrigins } = getWebauthnConfig(req);

    const pkBuf = credentialIdToBuffer(stored.credentialPublicKey);
    const publicKey = new Uint8Array(pkBuf);

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: webauthn,
        expectedChallenge,
        expectedOrigin: expectedOrigins,
        expectedRPID: rpID,
        credential: {
          id: credId,
          publicKey,
          counter: stored.counter ?? 0,
        },
        requireUserVerification: true,
      });
    } catch (e) {
      console.error('[passkey updateProfile verify]', e);
      return res.status(400).json({ message: e.message || 'Passkey verification failed' });
    }

    if (!verification.verified) {
      return res.status(400).json({ message: 'Passkey verification failed' });
    }

    await redis.del(authKey(user._id.toString()));

    const idx = user.passkeys.findIndex((pk) => {
      const idBuf = credentialIdToBuffer(pk.credentialID);
      return isoBase64URL.fromBuffer(idBuf) === credId;
    });
    if (idx >= 0) {
      user.passkeys[idx].counter = verification.authenticationInfo.newCounter;
    }

    if (typeof username === 'string') {
      const t = username.trim();
      if (t.length > 0 && t.length <= 120) {
        user.username = t;
      }
    }

    if (profilePreferences && typeof profilePreferences === 'object') {
      user.profilePreferences = user.profilePreferences || {};
      if (typeof profilePreferences.emailNotifications === 'boolean') {
        user.profilePreferences.emailNotifications = profilePreferences.emailNotifications;
      }
      if (typeof profilePreferences.autoBackup === 'boolean') {
        user.profilePreferences.autoBackup = profilePreferences.autoBackup;
      }
    }

    if (passwordChange && typeof passwordChange === 'object') {
      const { currentPassword, newPassword } = passwordChange;
      if (newPassword && String(newPassword).length > 0) {
        if (!currentPassword) {
          return res.status(400).json({ message: 'Current password is required to set a new password.' });
        }
        const ok = await user.matchPassword(currentPassword);
        if (!ok) {
          return res.status(400).json({ message: 'Current password is incorrect.' });
        }
        if (String(newPassword).length < 8) {
          return res.status(400).json({ message: 'New password must be at least 8 characters.' });
        }
        if (!user.security?.salt || !user.security?.recoveryVault || !user.security?.vaultIv) {
          return res.status(400).json({ message: 'Account is missing vault security; cannot change password this way.' });
        }
        const { security: newSecurity, recoveryFileSecurity, rekeySource } = req.body;
        if (!isValidSecurityPayload(newSecurity)) {
          return res.status(400).json({
            message:
              'Password change requires re-encrypted vault metadata. Unlock the vault on this device or upload your recovery certificate, then try again.',
          });
        }
        const fromSession = rekeySource === 'session';
        if (fromSession) {
          // Passkey + current password + client-side re-wrap with session recovery key
        } else {
          if (!recoveryFileSecurity) {
            return res.status(400).json({
              message:
                'Provide recovery certificate metadata (recoveryFileSecurity) or use session re-key (open vault on this browser).',
            });
          }
          if (!recoveryFileMatchesUserSecurity(recoveryFileSecurity, user.security)) {
            return res.status(400).json({
              message: 'Recovery certificate does not match this account. Use your current .txt backup.',
            });
          }
        }
        const MAX_PASSWORD_HISTORY = 5;
        if (user.password) {
          user.passwordHistory = user.passwordHistory || [];
          user.passwordHistory.push({ hash: user.password, changedAt: new Date() });
          if (user.passwordHistory.length > MAX_PASSWORD_HISTORY) {
            user.passwordHistory = user.passwordHistory.slice(-MAX_PASSWORD_HISTORY);
          }
        }
        user.password = newPassword;
        user.security = {
          salt: newSecurity.salt.map((n) => Number(n)),
          recoveryVault: newSecurity.recoveryVault.map((n) => Number(n)),
          vaultIv: newSecurity.vaultIv.map((n) => Number(n)),
        };
        user.markModified('security');
        passwordChanged = true;
      }
    }

    await user.save();

    return res.json({
      success: true,
      message: 'Profile updated',
      name: user.username,
      email: user.email,
      profilePreferences: user.profilePreferences || {},
      passwordChanged,
    });
  } catch (err) {
    console.error('[updateProfile]', err);
    return res.status(500).json({ message: 'Server error' });
  }
}

module.exports = {
  registerOptions,
  registerVerify,
  authenticationOptions,
  updateProfile,
};
