# DigiVault — Rate limiting & Easy-WAF (working summary)

This document describes how **rate limiting** and **easy-waf** are wired in this project, what gets blocked, what responses look like, and how the **frontend** turns some errors into the red **“DigiVault — security alert”** banner.

---

## 1. Where it runs (request pipeline)

In `backend/server.js`, order matters for incoming API traffic:

1. `express.json()`, `cookie-parser`, `cors`
2. **`easyWaf(...)`** — WAF middleware (payload / URL pattern checks)
3. Route mounts: `/api/users`, `/api/files`, `/api/vault`, etc.

**There is no global API rate limiter** — it was removed so normal SPA usage, streaming, and vault browsing are not throttled. **Rate limits apply only to:**

- `POST /api/users/login` (failed attempts)
- `POST /api/vault/verify` (failed private-password attempts)

**Note:** `express.json()` appears twice in `server.js`; WAF runs before route handlers.

---

## 2. Login route rate limiter

**File:** `backend/src/config/rateLimiters.js`  
**Applied in:** `backend/src/routes/userRoutes.js` on `POST /api/users/login` as `loginLimiter`.

| Setting | Value |
|--------|--------|
| Window | **1 hour** |
| Limit | **`RATE_LIMIT_LOGIN_MAX`** env, default **30** |
| Counting | **Only failed responses** (`skipSuccessfulRequests: true`) |
| HTTP status | **429** |
| JSON code | `RATE_LIMIT_LOGIN` |

This is **brute-force throttling** for failed logins (per IP).

---

## 3. Private vault unlock (exponential-style backoff)

**File:** `backend/src/utils/vaultUnlockBackoff.js`  
**Applied in:** `backend/src/routes/vaultRoutes.js` on `POST /api/vault/verify` — `vaultUnlockBackoffGuard` after `requireAuth`, plus logic in `vaultVerifyController.js` after a wrong password.

Wrong private passwords increment a **per-user streak** in Redis (not express-rate-limit). Successful unlock clears the streak.

| Streak | Effect |
|--------|--------|
| 1–4 wrong | **401** `Invalid private password` (no lockout yet) |
| 5th wrong | **429** + lockout **5 minutes** |
| 6th wrong | **429** + lockout **15 minutes** |
| 7th+ wrong | **429** + lockout **1 hour** (repeated while streak continues) |

While locked out, the guard returns **429** before the password is checked. Responses include `code: RATE_LIMIT_VAULT_UNLOCK`, `reason: vaultPrivatePassword`, `alertTitle`, `retryAfterSeconds`, and a plain-language `message`. Optional env: **`VAULT_UNLOCK_FAIL_STREAK_TTL_SEC`** (default 48h) — idle streak expiry for the failure counter.

`/vault/status`, `/vault/setup`, `/vault/lock` are **not** affected.

---

## 4. Easy-WAF (Web Application Firewall)

**File:** `backend/server.js`  
**Library:** `easy-waf`

### Configuration highlights

- **`dryMode: false`** — active blocking (not log-only).
- **`allowedHTTPMethods`:** `GET`, `POST`, `PUT`, `DELETE`, `PATCH`
- **Enabled modules:**
  - `directoryTraversal`
  - `xss`
  - `badBots`
  - `noSqlInjection`
  - `openRedirect`

### Custom block page + frontend sentinel

`customBlockedPage` includes an HTML comment marker:

- `<!--DIGIVAULT_WAF_RESPONSE-->`

The frontend (`frontend/src/utils/securityBlock.js`) treats this as a **definitive WAF block** when the response body is HTML.

### Query URL whitelist (open redirect module)

`WAF_QUERY_URL_WHITELIST` in `server.js` allows specific hostnames (e.g. `localhost`, `127.0.0.1`, `localhost:5173`, …) plus optional `WAF_QUERY_URL_WHITELIST` env (comma-separated).  
**API port 5000 is intentionally not whitelisted** so `?redirect=http://127.0.0.1:5000/...` does not bypass checks.

### Typical WAF outcomes

- **403** with HTML body (easy-waf page), or
- **403** JSON from app middleware (see below)

---

## 5. Extra “WAF-style” protection on auth routes

**File:** `backend/src/middleware/blockDangerousAuthRedirectQuery.js`  
**Mounted on:** `/api/users/login` and `/api/users/register` in `userRoutes.js`.

If dangerous `redirect` / `returnUrl` / similar query params target internal/API URLs, the API responds:

```json
{
  "blockedBy": "waf",
  "code": "DANGEROUS_REDIRECT_TARGET",
  "module": "openRedirect",
  "message": "..."
}
```

The frontend classifies JSON with `blockedBy === "waf"` as a security alert.

---

## 6. How the frontend shows “DigiVault — security alert”

### Axios interceptor

**File:** `frontend/src/utils/axiosInstance.js`

On error responses, if `isDigiVaultSecurityAlert(error)` is true, it:

1. `enrichSecurityBlockError(error)` — sets `userMessage` and optional `bannerTitle`
2. `notifySecurityBlockOnce(error)` — dispatches `digivault:security-blocked`

### What counts as a “security alert”

**File:** `frontend/src/utils/securityBlock.js`

Roughly:

- **403** + WAF HTML (sentinel / known phrases / custom page), or JSON `{ blockedBy: "waf" }`
- **429** + JSON `{ blockedBy: "rateLimit" }` or `code` starting with `RATE_LIMIT`
- **423** + account lock JSON (`blockedBy: "accountLock"`)

### Top banner

**File:** `frontend/src/App.jsx` — `SecurityBlockBanner` listens for `digivault:security-blocked`.

So **rate limit (429)** and **WAF (403)** both use the **same red banner UI**. For **429**, the banner **title** comes from JSON `alertTitle` when present, or from `code` / `reason` (e.g. private vault vs sign-in). The **body** uses the API `message` so users see the specific cause.

---

## 7. Trust proxy

**File:** `backend/server.js` — `app.set('trust proxy', 1)`

Used for correct client IP when behind a reverse proxy. Login limiter is IP-based; vault unlock limiter is **user-id-based** after JWT auth.

---

## 8. Quick tuning knobs (ops)

| Env var | Effect |
|---------|--------|
| `RATE_LIMIT_LOGIN_MAX` | Failed-login cap per IP per hour (default 30) |
| `VAULT_UNLOCK_FAIL_STREAK_TTL_SEC` | Optional: Redis TTL for the wrong-password streak counter when idle (default 48h) |
| `WAF_QUERY_URL_WHITELIST` | Comma-separated extra hostnames for open-redirect allowlist |

---

## 9. File map (reference)

| Concern | Location |
|---------|----------|
| Mount order (WAF, no global limiter) | `backend/server.js` |
| Login limiter | `backend/src/config/rateLimiters.js` |
| Login limiter on route | `backend/src/routes/userRoutes.js` |
| Vault unlock backoff (Redis) | `backend/src/utils/vaultUnlockBackoff.js` + `vaultVerifyController.js` |
| Vault verify route | `backend/src/routes/vaultRoutes.js` |
| Dangerous redirect query guard | `backend/src/middleware/blockDangerousAuthRedirectQuery.js` |
| Axios → security banner | `frontend/src/utils/axiosInstance.js`, `frontend/src/utils/securityBlock.js` |
| Banner UI | `frontend/src/App.jsx` |

---

*Last aligned with repo layout as of this document’s creation.*
