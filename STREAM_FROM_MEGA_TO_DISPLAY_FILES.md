# All Files: Stream from MEGA → Frontend Decryption → Display

This document lists **every file** involved in the pipeline: stream encrypted bytes from MEGA (backend) → decrypt in the browser (Service Worker + Worker) → display in the video player.

---

## 1. Backend – Stream from MEGA & metadata

| File | Role |
|------|------|
| `backend/src/controllers/files/streamEncryptedRangeController.js` | Streams encrypted file from MEGA via **rclone cat** with Range support. Used by the Service Worker. `GET /api/files/stream-encrypted-range/:id` with header `Range: bytes=start-end`. |
| `backend/src/controllers/files/fileMetadataController.js` | Returns file metadata and **security** (wrappedKey, masterIV) for frontend decryption. No MEGA path exposed. `GET /api/files/metadata/:fileId`. |
| `backend/src/routes/fileRoutes.js` | Registers routes: `stream-encrypted-range/:id`, `metadata/:fileId`; wires `requireAuth`. |
| `backend/src/models/file.js` | File document (includes `remotePath`, `size`, `security.wrappedKey`, `security.masterIV`) used by stream and metadata controllers. |
| `backend/src/middleware/requireAuth.js` | Auth middleware; used on stream and metadata routes. |

**External / config:**  
- **rclone** (binary path from `RCLONE_PATH` / `RCLONE_EXE` or default `D:/rclone/rclone.exe` on Windows).  
- MEGA remote name from `RCLONE_MEGA_REMOTE` (e.g. `mymega`).

---

## 2. Frontend – Decryption (keys + Service Worker + Worker)

| File | Role |
|------|------|
| `frontend/src/utils/megaHelpers/fileDecryption.js` | **prepareDecryption(fileId)**: calls `getFileSecurityInfo` (metadata API), `getMasterKey`, then unwraps file key with Web Crypto. Used by the player before setting video `src`. |
| `frontend/src/utils/megaHelpers/dbStorage.js` | **getMasterKey()**: reads master key from IndexedDB (`DigiVault_Security`). Used by `fileDecryption.js`. |
| `frontend/src/utils/megaHelpers/genMasterKey.js` | Used by `dbStorage.js` for `deriveMasterKey` (key derivation; not used during playback, only when storing key). |
| `frontend/public/video-decrypt-sw.js` | **Service Worker.** Intercepts `/decrypt-video-stream/:id`. Fetches encrypted bytes from `stream-encrypted-range/:id` (with Range), runs prefetcher + decrypt worker, feeds decrypted ReadableStream to `<video>`. Handles chunk-boundary fetch, pre-buffer, MOOV cache. |
| `frontend/public/decrypt-stream.worker.js` | **Web Worker.** Used by the Service Worker. Receives `init` (key, IV) and `decrypt` (encrypted chunk, chunkIndex); runs AES-GCM decrypt and posts back decrypted buffer. |

**Frontend API client:**  
- `frontend/src/utils/axiosInstance.js` (or equivalent) – used by `fileDecryption.js` for `GET /api/files/metadata/:fileId`.

---

## 3. Frontend – Display (video player)

| File | Role |
|------|------|
| `frontend/src/components/shared/StreamVideoPlayerPlyr.jsx` | Registers `video-decrypt-sw.js`, calls **prepareDecryption(file._id)**, sends decrypt context to SW (`SET_DECRYPT_CONTEXT`), then sets Plyr source to `/decrypt-video-stream/:fileId`. Renders Plyr with the decrypted stream. |

**Dependencies:**  
- `plyr-react` / `plyr` (and CSS) for the player UI.

---

## 4. Documentation

| File | Role |
|------|------|
| `STREAMING_WORKFLOW.md` | End-to-end description: backend stream → SW → decrypt → video. |
| `STREAM_FROM_MEGA_TO_DISPLAY_FILES.md` | This file – list of all associated files. |

---

## 5. Alternate / related (not on the main “play in player” path)

These are used for **other** flows (e.g. download, or different stream/decrypt implementations), but are related to “stream from MEGA” or “frontend decryption” in general:

| File | Role |
|------|------|
| `backend/src/controllers/files/streamEncryptedFromMegaController.js` | Stream encrypted (no Range). Route: `GET /api/files/stream-encrypted/:id`. |
| `backend/src/controllers/files/streamEncryptedFromMega2Controller.js` | Stream encrypted via rclone (alternative). Route: `GET /api/files/stream-encrypted-rclone/:id` (commented in routes). |
| `backend/src/controllers/files/downloadController.js` | Download flow (stream encrypted from MEGA; frontend decrypts and saves). |
| `frontend/src/utils/megaHelpers/streamDecryptionParallel.js` | Parallel range fetch + decrypt (e.g. for download or non–Service Worker streaming). |
| `frontend/src/utils/megaHelpers/streamDecryption.js` | Other stream decryption helper. |
| `frontend/src/utils/megaHelpers/streamDecryptionOptimal.js` | Alternate decryption strategy. |
| `frontend/src/utils/megaHelpers/streamDecryptionOptimal2.js` | Alternate decryption strategy. |
| `frontend/src/utils/megaHelpers/streamDecryptionOptimal02.js` | Alternate decryption strategy. |
| `frontend/src/utils/megaHelpers/downloadStream.js` | Download flow: fetch encrypted, decrypt, trigger save. |
| `backend/src/utils/rcloneClient.js` | Rclone helper (if used elsewhere). |
| `backend/src/config/launcher.js` | Config/launcher (if used by stream setup). |
| `backend/src/config/megaConnectCheck.js` | MEGA connection check (if used). |

---

## Quick path (main “stream → decrypt → display” only)

```
Backend:
  streamEncryptedRangeController.js  →  fileRoutes.js (stream-encrypted-range, metadata)
  fileMetadataController.js         →  File model

Frontend:
  StreamVideoPlayerPlyr.jsx  →  fileDecryption.js  →  dbStorage.js
                              →  video-decrypt-sw.js  →  decrypt-stream.worker.js
                              →  Plyr (video src = /decrypt-video-stream/:id)
```

**API endpoints used:**

- `GET /api/files/metadata/:fileId` – metadata + security (wrappedKey, masterIV).  
- `GET /api/files/stream-encrypted-range/:id` with `Range: bytes=start-end` and `Authorization: Bearer <token>` – encrypted stream from MEGA.

**Frontend URLs:**

- `/decrypt-video-stream/:fileId` – handled by the Service Worker; returns decrypted `video/mp4` stream.

---

*Generated as the single reference list of all files associated with stream-from-MEGA → frontend decryption → display.*
