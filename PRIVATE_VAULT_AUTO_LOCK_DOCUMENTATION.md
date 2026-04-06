# DigiVault Private Auto-Lock System (Summary)

This document summarizes the **current implementation** of DigiVault's private vault lock/unlock and auto-lock behavior.

---

## 1) What this system does

- Protects Private Section content behind a **second password** (`privatePassword`).
- Keeps unlock state in frontend via `VaultContext`.
- Supports:
  - private vault setup,
  - unlock,
  - manual lock,
  - route-based auto-lock,
  - brute-force protection on unlock attempts.

---

## 2) Main files involved

### Frontend
- `frontend/src/context/VaultContext.jsx`
- `frontend/src/components/VaultLayout.jsx`
- `frontend/src/components/privateVault/PrivateSectionManager.jsx`
- `frontend/src/components/privateVault/steps/UnlockPrivateStep.jsx`
- `frontend/src/utils/vaultApi.js`

### Backend
- `backend/src/routes/vaultRoutes.js`
- `backend/src/controllers/vault/vaultStatusController.js`
- `backend/src/controllers/vault/vaultSetupController.js`
- `backend/src/controllers/vault/vaultVerifyController.js`
- `backend/src/controllers/vault/vaultLockController.js`
- `backend/src/utils/vaultUnlockBackoff.js`

---

## 3) Route/API overview

- `GET /api/vault/status`
  - Returns `{ hasPrivateVault }`.
- `POST /api/vault/setup`
  - Creates private vault password hash for user.
- `POST /api/vault/verify`
  - Verifies private password; unlocks on success.
- `POST /api/vault/lock`
  - Locks vault and clears backend vault cookie.

All routes require JWT auth (`requireAuth`).

---

## 4) Unlock flow (end-to-end)

1. Private section manager checks `GET /vault/status`.
2. If vault exists, user is shown unlock modal (`#unlock-private`).
3. User submits private password via `UnlockPrivateStep`.
4. Backend verifies bcrypt hash in `vaultVerifyController`.
5. On success:
   - backend sets `vaultUnlocked` HttpOnly cookie,
   - frontend sets `isUnlocked = true` via `unlockVault()`,
   - private section content is shown.

---

## 5) Manual lock flow

- User clicks **Lock Private Section** in private area.
- Frontend calls `lockVault()`:
  - `POST /api/vault/lock`
  - sets `isUnlocked = false`
  - clears active lock timer ref.
- Backend clears `vaultUnlocked` cookie.

---

## 6) Auto-lock behavior (current)

Implemented in `VaultLayout.jsx`:

- If path starts with `/vault/private`: clear existing timer.
- If user is unlocked and navigates away from `/vault/private`:
  - start timer for **5000 ms (5 seconds)**.
- After 5 seconds:
  - call `lockVault()`,
  - private section relocks.

Important: this is **route-exit based** auto-lock, not keyboard/mouse inactivity detection.

---

## 7) Unlock brute-force protection (backoff)

Implemented in `vaultUnlockBackoff.js` + `vaultVerifyController.js`:

- Wrong password attempts tracked per authenticated user in Redis.
- Escalation:
  - attempts 1-4: `401 Invalid private password`
  - 5th wrong: lock ~5 minutes (`429`)
  - 6th wrong: lock ~15 minutes (`429`)
  - 7th+ wrong: lock ~1 hour (`429`)
- Successful unlock clears failure streak + lockout keys.

429 responses include:
- `blockedBy: "rateLimit"`
- `code: "RATE_LIMIT_VAULT_UNLOCK"`
- `reason: "vaultPrivatePassword"`
- `alertTitle`
- `retryAfterSeconds`
- user-friendly `message`.

---

## 8) Frontend UX behavior

- Unlock errors are shown in `UnlockPrivateStep`.
- Rate-limit/waf alerts can trigger global security banner via interceptor logic.
- Unlock-specific 429 messages are explicit about cause (wrong private password attempts).

---

## 9) Current limitations / notes

- Auto-lock is not true inactivity-based; it is path-change based.
- Auto-lock timeout is hardcoded to 5 seconds in current layout logic.
- Frontend `isUnlocked` is in-memory state; browser refresh resets it.
- Backend sets/clears `vaultUnlocked` cookie, while practical gating in observed flow is primarily frontend unlock state + route UX.

---

## 10) Quick behavior summary

- Private area requires explicit unlock.
- Leaving private route while unlocked starts a 5-second relock timer.
- Manual lock is always available.
- Wrong private password attempts are protected with escalating temporary lockouts.
- Lockouts affect only private unlock, not general browsing/upload flows.

