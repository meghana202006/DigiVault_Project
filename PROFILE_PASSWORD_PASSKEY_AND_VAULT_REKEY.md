# Profile password change: passkeys, master key, recovery re-wrap & fallback

This document describes **end-to-end** how DigiVault handles **changing the account password** from **Profile Settings**, including **WebAuthn passkeys**, **PBKDF2 master key re-derivation**, **recovery key (vault key) re-encryption**, the **IndexedDB session** path vs **recovery file** fallback, and what the **server** validates or stores.

---

## 1. Cryptographic objects (vocabulary)

| Term | What it is |
|------|------------|
| **Account password** | User’s login password. Used with a **salt** to derive the **master key** (never sent to the server as plaintext after registration; on password change the **new** password is sent once over TLS inside an authenticated request). |
| **Master key** | AES-256-GCM key derived via **PBKDF2** (SHA-256, **100,000** iterations) from `password + salt`. Used only to **wrap** / **unwrap** the recovery key. See `frontend/src/utils/megaHelpers/genMasterKey.js`. |
| **Recovery key** (vault / file key) | Separate AES-256-GCM key. **Same raw bytes** are used to encrypt user files in the vault. It does **not** change when you change your password—only the **wrapping** (how it is encrypted under the master key) changes. |
| **`user.security` (DB)** | Stored on the server: `{ salt, recoveryVault, vaultIv }`. `recoveryVault` is the recovery key **wrapped** with the master key; `vaultIv` is the IV for that wrap operation. |
| **Recovery certificate (.txt)** | Human-readable + JSON block containing `rawKey` (the recovery key material) and the same **metadata** (`salt`, `recoveryVault`, `vaultIv`) as on the server at the time the file was issued. |

---

## 2. Why password change must re-wrap the recovery key

- Files in the vault are encrypted with the **recovery key**, not the account password.
- The server stores **only** wrapped recovery material (`recoveryVault`) plus `salt` and `vaultIv`.
- When the password changes, the **master key** changes (new PBKDF2 output). The old `recoveryVault` would no longer unwrap with the new master key.
- So the client must: **unwrap** recovery key with **old** master key (or load raw key from certificate), then **wrap** it again with a **new** master key from the **new** password + **new** random salt, and send the new `{ salt, recoveryVault, vaultIv }` as `security` in the profile update.

Implementation: `frontend/src/utils/rekeyVaultPassword.js` (`rekeyVaultWithRecoveryCryptoKey`, `rekeyVaultFromRawRecoveryBytes`).

---

## 3. Passkeys (WebAuthn) — role in profile save

Passkeys are **not** used to derive encryption keys. They are used to prove **strong possession** of a registered authenticator before sensitive account updates.

### 3.1 Registration (Security tab)

1. `POST /api/users/passkey/register-options` — server builds options, stores challenge in Redis (`webauthn:reg:<userId>`).
2. Browser: `startRegistration` from `@simplewebauthn/browser`.
3. `POST /api/users/passkey/register-verify` — server verifies attestation, appends credential to `user.passkeys`, clears challenge.

### 3.2 Authentication (every “Save Changes” on profile)

1. `POST /api/users/passkey/authentication-options` — allowCredentials from user’s passkeys, challenge stored in Redis (`webauthn:auth:<userId>`), TTL ~300s.
2. Browser: `startAuthentication` → user completes **user verification** (PIN / biometrics / device screen lock per platform).
3. `PATCH /api/users/profile` with body including `webauthn` assertion.

### 3.3 Server: `updateProfile` (`backend/src/controllers/auth/passkeyController.js`)

Order of checks (simplified):

1. User must exist and have **at least one** passkey.
2. `webauthn` object required.
3. Load expected challenge from Redis; reject if missing/expired.
4. Find credential by `webauthn.id`; verify with `@simplewebauthn/server` `verifyAuthenticationResponse` with **`requireUserVerification: true`**.
5. Update passkey **counter** (replay protection).
6. Apply profile fields (`username`, `profilePreferences`).
7. If `passwordChange.newPassword` is non-empty:
   - Require `currentPassword`; verify with `user.matchPassword`.
   - Require existing `user.security` on the account.
   - Require valid **`security`** payload in the body (new salt / recoveryVault / vaultIv).
   - Branch on **`rekeySource`** (see §5).
   - Push old password hash into **`passwordHistory`** (capped, e.g. last 5).
   - Set `user.password` (pre-save hook hashes with bcrypt) and `user.security` from client `security`.
8. `passwordChanged: true` in JSON **only** if a password + vault update actually ran.

---

## 4. Master key “regeneration” on password change

Steps on the **client** (inside `rekeyVaultWithRecoveryCryptoKey`):

1. **`newSalt`** — new random salt (same generator as registration; see `generateRandomSalt`).
2. **`newMasterKey`** — `deriveMasterKey(newPassword.trim(), newSalt)` → PBKDF2 → AES-256-GCM key with usages `encrypt, decrypt, wrapKey, unwrapKey`.
3. **`newVaultIv`** — 12 random bytes (AES-GCM IV for the **wrap** operation).
4. **`wrapKey('raw', recoveryKey, newMasterKey, { name: 'AES-GCM', iv: newVaultIv })`** → new `recoveryVault` bytes.
5. Return **`security`**: `{ salt, recoveryVault, vaultIv }` as number arrays for JSON.

The **old** salt / recoveryVault / vaultIv are **not** sent for decryption on the server—the server never unwraps the vault key. The client already holds either the unwrapped key (session) or the raw key (file).

---

## 5. Two client paths: session vs recovery file

### Path A — Session (`rekeySource: 'session'`)

**When it works:** After login on **this** browser, the app stores the **unwrapped** recovery `CryptoKey` in **IndexedDB** (`DigiVault_Internal` / `session_keys` / `active_recovery_key`). See `frontend/src/utils/megaHelpers/dbStorage.js` (`storeRecoveryKey`, `getRecoveryKey`).

**Login unwrap:** During login/OTP verify, the client derives master key from **entered password** + **`security.salt` from server**, then `unwrapKey` on `recoveryVault` with `vaultIv`. For profile re-key, the recovery key must be **`extractable: true`** so the client can `exportKey('raw', recoveryKey)` to build an updated `.txt` after success (`Login.jsx`, `VerifyOtpStep.jsx`).

**Profile save flow:**

1. `getRecoveryKey()` succeeds.
2. `rekeyVaultWithRecoveryCryptoKey(recoveryKey, newPassword)` → new `security` + `rawKeyArray` for certificate.
3. `PATCH /profile` includes: `passwordChange`, `security`, `rekeySource: 'session'`.
4. Server: `fromSession === true` → **does not** require `recoveryFileSecurity` (trusts that the client had the key locally; passkey + current password still required).

### Path B — Fallback (`rekeySource: 'recovery_file'`)

**When it’s needed:** `getRecoveryKey()` throws (e.g. other device, cleared storage, never finished vault unlock on this profile).

**Profile UI:** Security tab shows optional recovery **.txt** upload when the user types a new password (`ProfileSettingsModal.jsx` → `SecurityTab.jsx`).

**Flow:**

1. User selects the **current** DigiVault recovery certificate for **this** account.
2. `extractKeyAndSecurityFromCertificate` (`recoveryKeyExtraction.js`) parses the JSON block; returns `rawKeyBytes` + `fileSecurity` `{ salt, recoveryVault, vaultIv }`.
3. `rekeyVaultFromRawRecoveryBytes(rawKeyBytes, newPassword)` imports raw key as `CryptoKey`, then same wrap pipeline as Path A.
4. `PATCH /profile` includes: `passwordChange`, `security` (new wrap), `rekeySource: 'recovery_file'`, **`recoveryFileSecurity`** = metadata from the **file** (old wrap).

**Server verification** (`backend/src/utils/securityVaultCompare.js`):

- `recoveryFileMatchesUserSecurity(recoveryFileSecurity, user.security)` compares **salt**, **recoveryVault**, **vaultIv** (byte-by-byte as number arrays).
- Ensures the uploaded file matches **current** DB state before accepting the new `security`—stops someone from using another account’s certificate.

---

## 6. Password history check (profile)

Before passkey + PATCH, the client may call:

`POST /api/users/checkPasswordHistory` with `{ email, newPassword }`.

Same idea as reset password: reject if the new password equals the current hash or any entry in `passwordHistory`.

---

## 7. After successful password change — new recovery certificate

When the server responds with **`passwordChanged: true`**, the client:

1. Builds file content with **`generateRecoveryKeyFile`** (`recoveryKeyDownload.js`) using:
   - `rawKey` = `rawKeyArray` from re-key
   - `salt`, `recoveryVault`, `vaultIv` = **new** `security`
2. Prompts save via **`downloadFileWithSaveDialog`** (File System Access API or `<a download>` fallback).

**Important:** The **raw recovery key bytes** are unchanged; only **metadata** in the certificate (salt / recoveryVault / vaultIv) must match the new password. Old `.txt` files are **outdated** for metadata and should be replaced after a password change.

---

## 8. Request/response shape (profile password change)

**`PATCH /api/users/profile`** (authenticated JWT + body), conceptual body:

```json
{
  "webauthn": { "...": "assertion from startAuthentication" },
  "username": "optional display name",
  "profilePreferences": { "emailNotifications": true, "autoBackup": false },
  "passwordChange": {
    "currentPassword": "...",
    "newPassword": "..."
  },
  "security": {
    "salt": [ ... ],
    "recoveryVault": [ ... ],
    "vaultIv": [ ... ]
  },
  "rekeySource": "session",
  "recoveryFileSecurity": {
    "salt": [ ... ],
    "recoveryVault": [ ... ],
    "vaultIv": [ ... ]
  }
}
```

- **`recoveryFileSecurity`**: omit for `rekeySource: 'session'`; **required** for non-session so the server can match the file to `user.security`.

**Success fields:** `passwordChanged`, `success`, `message`, updated `name`, `email`, `profilePreferences`.

---

## 9. File map (quick reference)

| Area | File |
|------|------|
| Passkey register/auth + profile | `backend/src/controllers/auth/passkeyController.js` |
| Compare recovery file vs DB | `backend/src/utils/securityVaultCompare.js` |
| Client re-wrap helpers | `frontend/src/utils/rekeyVaultPassword.js` |
| IndexedDB session key | `frontend/src/utils/megaHelpers/dbStorage.js` |
| Master key derivation | `frontend/src/utils/megaHelpers/genMasterKey.js` |
| Parse recovery .txt | `frontend/src/utils/recoveryKeyExtraction.js` |
| Generate/download .txt | `frontend/src/utils/recoveryKeyDownload.js` |
| Profile UI + orchestration | `frontend/src/components/shared/ProfileSettingsModal.jsx` |
| Optional upload UI | `frontend/src/components/shared/ProfileComponents.jsx/SecurityTab.jsx` |
| Unwrap recovery key at login | `frontend/src/components/authentication/Login.jsx`, `.../VerifyOtpStep.jsx` |

---

## 10. Security notes (short)

- **Passkey** reduces risk of password-only takeover for profile changes; it does not replace vault cryptography.
- **Session path** assumes the device’s IndexedDB hasn’t been tampered with; physical access remains a threat model item.
- **Extractable recovery key** in memory is a tradeoff: enables exporting a fresh certificate after password change; mitigate with OS/browser security and clearing data on shared machines.
- **TLS** is required for all API traffic; never log `newPassword` or raw keys on the server.

---

*Document version: aligned with implementation in repo (Profile Settings password change + passkey `updateProfile`).*
