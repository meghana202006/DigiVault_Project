# End-to-End Workflow: Rclone RCD → Backend Stream → Decryption → Video Player

This document describes how encrypted video is **streamed via rclone rcd**, **decrypted in the browser**, and **displayed by the video player (Plyr)**.

---

## High-Level Flow

```
[User opens file] → [Get decrypt keys] → [Send context to Service Worker]
    → [Video requests URL] → [SW intercepts] → [SW fetches encrypted from API]
    → [Backend streams encrypted from MEGA via rclone RCD or spawn]
    → [SW: Prefetcher + Decrypt Worker] → [SW feeds decrypted ReadableStream to <video>]
    → [Plyr plays]
```

---

## Phase 0: Rclone RCD (Daemon)

**Where:** `backend/scripts/launcher.vbs` (or started manually)

- **rclone rcd** (remote control daemon) must be running so the backend can request byte ranges without spawning a process per request.
- Example start (Windows, hidden window):
  ```text
  rclone rcd --rc-allow-origin * --rc-addr localhost:5572 --rc-no-auth --config "<rclone.conf>" -vv
  ```
- **Config:** `backend/src/config/rcloneConfig.js` — `RCLONE_RC_URL` (default `http://localhost:5572`), `REMOTE_NAME` (MEGA remote), optional `RC_USER` / `RC_PASS` if rcd uses auth.

When **USE_RCLONE_STREAM_RANGE=true**, the backend uses this daemon for streaming (Phase 2A). Otherwise it uses **spawn rclone cat** (Phase 2B).

---

## Phase 1: Page Load & Decrypt Context (Frontend)

**Where:** `frontend/src/components/shared/StreamVideoPlayerPlyr.jsx` + `frontend/src/utils/megaHelpers/fileDecryption.js`

1. **Service Worker registration**  
   On mount, the player registers:  
   `navigator.serviceWorker.register('/video-decrypt-sw.js', { scope: '/' })`.  
   When `reg.active` is set, the UI treats the "engine" as ready.

2. **Decryption keys (before any stream)**  
   When `file` and `engineReady` are set, the player calls `prepareDecryption(file._id)`:
   - **getFileSecurityInfo(fileId):** `GET /api/files/metadata/:id` → backend returns `security.wrappedKey`, `security.masterIV`, `size`.
   - **getMasterKey():** Reads the user's master key from IndexedDB (DigiVault_Security). It never leaves the browser.
   - **unwrapKey:** Web Crypto unwraps the file-specific key:  
     `crypto.subtle.unwrapKey(..., wrappedKeyBuffer, masterKey, { AES-GCM, iv: masterIV }, ...)`  
     → yields `fileKey` (CryptoKey, decrypt only).

3. **Sending context to the Service Worker**  
   The page sends the SW what it needs to decrypt later (no raw key over the network):
   - Exports `fileKey` to JWK; gets `accessToken` from storage.
   - Optionally sets `streamApiOrigin` (e.g. `VITE_API_URL` or `http://127.0.0.1:5000` in dev) so the SW fetches the stream from the backend origin and avoids proxy issues.
   - `reg.active.postMessage({ type: 'SET_DECRYPT_CONTEXT', fileId, keyJwk, masterIV, size, accessToken, streamApiOrigin })`.
   - Waits for SW reply `DECRYPT_CONTEXT_STORED` (or error) with a timeout (e.g. 8s).
   - On success, sets `streamReady = true` and shows the Plyr UI.

The SW stores this in an in-memory `Map` keyed by `fileId` and uses it when handling the stream URL.

---

## Phase 2: Backend — Encrypted Stream from MEGA

**Route:** `GET /api/files/stream-encrypted-range/:id`  
**Auth:** `requireAuth` (Bearer token).  
**Handler:** Chosen in `backend/src/routes/fileRoutes.js`:

- If **USE_RCLONE_STREAM_RANGE=true** → `streamEncryptedRangeController2.js` (RCD, Phase 2A).
- Else → `streamEncryptedRangeController.js` (spawn rclone cat, Phase 2B).

Common steps for both:

- Load file: `File.findOne({ _id: fileId, user: userObjectId })` → `remotePath`, `size`.
- **Chunk size** (must match frontend): `getChunkSizeForFileSize(size)` → 5 MB (<100 MB), 10 MB (100–600 MB), 20 MB (≥600 MB).
- **Encrypted size:** `originalSize + totalChunks * 16` (each chunk has a 16-byte GCM tag).
- Parse `Range: bytes=start-end` in **encrypted** byte space; compute `chunkLen = end - start + 1`.

### Phase 2A: Streaming via Rclone RCD (streamEncryptedRangeController2.js)

- **When:** `USE_RCLONE_STREAM_RANGE=true` in env.
- **How:**
  1. Build path: `REMOTE_NAME` + sanitized `remotePath` (e.g. `mymega:user123/documents/file.mp4`).
  2. POST to rclone RCD:
     - **URL:** `RCLONE_RC_URL` (e.g. `http://localhost:5572`) + `core/command`.
     - **Body:**  
       `{ command: 'cat', arg: [fullRemotePath], opt: { offset: start, count: chunkLen }, returnType: 'STREAM' }`
     - **Axios:** `responseType: 'stream'` so the response body is a Node.js stream.
  3. Rclone returns raw bytes (no JSON). Backend sets:
     - Status 206, `Content-Range`, `Content-Length`, `Accept-Ranges`, `Content-Type: video/mp4`, `Cache-Control: no-cache`.
  4. **Pipe:** `rcloneStream.pipe(res)` — encrypted bytes stream directly to the HTTP response. No extra buffering.
  5. **Cleanup:** On `res.on('close')` and `rcloneStream.on('error')`, destroy the stream and log.

**Summary:** One HTTP request to rcd → one stream of encrypted bytes to the client. No spawn, no 4 MB buffer.

### Phase 2B: Streaming via Spawn rclone cat (streamEncryptedRangeController.js)

- **When:** `USE_RCLONE_STREAM_RANGE` is not set or false.
- **How:**
  1. Spawn: `rclone cat <remote>:<remotePath> --offset <start> --count <chunkLen> --buffer-size 16M`.
  2. rclone reads that byte range from MEGA and writes to stdout.
  3. **Buffering:** Chunks from rclone stdout are pushed into `sendBuffer`. When `sendBufferBytes >= SEND_BUFFER_SIZE` (e.g. 4–6 MB), backend calls `flushBuffer()` and `res.write(combined)`.
  4. **Backpressure:** If `res.write()` returns false, pause stdout until `res` emits `'drain'`, then resume.
  5. **Cleanup:** On `res.close`, `res.error`, `req.close`, or rclone errors, destroy stdout, kill rclone, log.

**Summary:** One spawned rclone process per range request; encrypted bytes are sent to the client in buffered writes with backpressure. No decryption on the server.

---

## Phase 3: Video Requests the Stream URL (Frontend)

**Where:** `StreamVideoPlayerPlyr.jsx`

When `streamReady` is true, Plyr is rendered with:

```js
sources: [{
  src: `/decrypt-video-stream/${file._id}?name=...`,
  type: 'video/mp4'
}]
```

The **video element** (via Plyr) requests this URL from the same origin. The Service Worker is registered with `scope: '/'`, so it intercepts this fetch.

---

## Phase 4: Service Worker Intercepts and Serves Decrypted Stream

**Where:** `frontend/public/video-decrypt-sw.js`

### 4.1 Fetch listener

- Handles only URLs that include `/decrypt-video-stream/`.
- Extracts `fileId` from the path; looks up `decryptContexts.get(fileId)`.
- If missing or expired (e.g. 5 min TTL), returns 403. Otherwise uses stored `fileKey`, `masterIV`, `size`, `accessToken`, and optional `streamApiOrigin`.

### 4.2 Fetching encrypted data from the API

- Builds: `GET ${streamApiOrigin || origin}/api/files/stream-encrypted-range/${fileId}` with:
  - `Range: bytes=<actualEncryptedStart>-<actualEncryptedEnd>` (chunk-boundary aligned),
  - `Authorization: Bearer <accessToken>`.
- Uses `fetch()`. The **Service Worker** talks to the backend; the video tag only talks to the SW.
- Gets `response.body` (ReadableStream of encrypted bytes).

### 4.3 Pre-load (first chunk of encrypted data)

- Reads from `body.getReader()` until it has **one encrypted chunk** (initial) or **two chunks** (seek), so the pipeline starts quickly.
- Stores those chunks, then builds a **sourceStream** that enqueues pre-loaded data and then pulls more from the body. A single **sourceReader** is used by the Prefetcher.

### 4.4 Decryption Worker

- SW exports `fileKey` to JWK and creates a Web Worker: `decrypt-stream.worker.js`.
- Sends `{ type: 'init', keyJwk, masterIV }`; worker stores and replies `{ type: 'inited' }`.
- On `decrypt`, worker receives `encrypted` (ArrayBuffer) and `chunkIndex`; computes IV with `getChunkIV(masterIV, chunkIndex)`; runs `crypto.subtle.decrypt(AES-GCM, ...)` and posts back `{ type: 'decrypted', chunkIndex, decrypted }`. Decryption runs off the main SW thread.

### 4.5 Pipeline (Prefetcher → Decrypt → ReadableStream)

- **Prefetcher:** Reads from `sourceReader`, accumulates bytes until a full encrypted chunk (chunkSize + 16). Sends each full chunk to the worker with `postMessage({ type: 'decrypt', encrypted, chunkIndex }, [encrypted])`. Repeats until body ends.
- **Decryption queue:** Worker decrypts and posts back; SW pushes into `decryptedChunks` and updates `decryptedTotalBytes`. Resolves `readyPromise` when enough decrypted data is available (e.g. first chunk or pre-buffer target) so playback can start.
- **ReadableStream (what the &lt;video&gt; tag reads):** SW returns a **new Response** whose body is a **ReadableStream**. On `pull(controller)`:
  - If there is data in `decryptedChunks`, enqueue up to **ENQUEUE_CHUNK_SIZE** (e.g. 4 MB), or a smaller **FIRST_ENQUEUE_BYTES** (e.g. 128 KB) for the first enqueue so the video parses and shows the first frame quickly.
  - If the buffer drops below **MIN_BUFFER_AFTER_GIVE**, wait (with timeout) for more decrypted data before giving more to the video.
  - When body is done and no decrypts are pending, close the controller.

So the **&lt;video&gt; tag** receives a stream of decrypted MP4 bytes. From its point of view it's just `video/mp4` from a URL; the SW turns encrypted bytes from the API into that stream.

### 4.6 Response back to the video

- Status 206, headers: `Content-Type: video/mp4`, `Accept-Ranges`, `Content-Range`, `Content-Length` (decrypted size).
- Body: the ReadableStream above.

---

## Phase 5: Video Rendering (Browser + Plyr)

- The browser's media pipeline pulls from the Response body (ReadableStream).
- Each pull triggers the SW's `pull(controller)`; the SW serves from `decryptedChunks` and, when needed, waits for the Prefetcher and worker to refill the buffer.
- **Plyr** wraps the native `<video>` element (play, progress, volume, fullscreen). Playback is driven by the browser using the decrypted stream.

---

## Summary Table

| Step | Where | What happens |
|------|--------|----------------|
| 0 | Server / launcher | rclone rcd running at RCLONE_RC_URL (e.g. localhost:5572). |
| 1 | Page | Register SW; get file key (metadata + unwrap); send decrypt context to SW (keyJwk, masterIV, size, accessToken, streamApiOrigin). |
| 2 | SW | Store context (fileId → key, IV, size, token, streamApiOrigin). |
| 3 | Page | Set video `src` to `/decrypt-video-stream/:id`. |
| 4 | SW | Intercept fetch; fetch encrypted from `GET /api/files/stream-encrypted-range/:id` with Range + Auth. |
| 5a | Backend (RCD) | If USE_RCLONE_STREAM_RANGE: Auth; load file; POST core/command (cat, offset, count, returnType STREAM); pipe rclone stream → res. |
| 5b | Backend (spawn) | Else: Auth; load file; spawn rclone cat with offset/count; buffer ~4–6 MB; write to res with backpressure. |
| 6 | SW | Pre-load 1 (or 2 on seek) encrypted chunk(s); start Prefetcher (read → full chunk → post to worker); worker decrypts → pushDecrypted. |
| 7 | SW | When decrypted buffer sufficient, return Response(ReadableStream). |
| 8 | Video | Pull from stream; SW enqueues 500 KB first (instant frame), then 4 MB per pull; refill when below 12 MB. |
| 9 | Browser/Plyr | Decode MP4, render frames, play. |

---

## Instant Display & Stuck/Resume Optimizations

These settings aim for **instant video display** and fewer **stuck/resume** issues:

| Component | Change | Effect |
|-----------|--------|--------|
| **Backend** | Prefer RCD mode (`USE_RCLONE_STREAM_RANGE=true`); spawn path uses `--buffer-size 32M` | Lower time-to-first-byte from MEGA; fewer stalls. |
| **Service Worker** | Fetch only **500 KB encrypted** first, then stream rest; first enqueue **500 KB** to video | First frame appears as soon as 500 KB is decrypted. |
| **Service Worker** | **ReadableStream + Prefetcher**; min buffer **12 MB** before giving more to view | Reduces stuck/resume during small network dips (~30 s equivalent). |
| **Decryption** | **2 Web Workers** (crypto.subtle) in round-robin; fallback to in-SW decrypt | Offloads CPU so main thread stays responsive. |
| **Player** | Plyr **preload: 'auto'**; SW keeps ~12 MB decrypted ahead | High-priority load; buffer absorbs fluctuations. |
| **HTTP/2** (optional) | Run backend over HTTP/2 | Multiple range requests over one connection, less head-of-line blocking. To enable: use Node `http2` module and pass the Express app to an HTTP/2 server (see Node docs). |

---

## Important Details

- **Chunk sizes** must match: backend and frontend both use `getChunkSizeForFileSize(size)` (5 / 10 / 20 MB).
- **IV per chunk:** SW and worker use the same IV derivation: `getChunkIV(masterIV, chunkIndex)` (counter in bytes 8–12).
- **Keys never go to the server:** Backend only sees encrypted bytes; decryption key and master key stay in the browser (and in the SW's in-memory context).
- **Single stream URL:** The video only sees `/decrypt-video-stream/:id`; the SW turns that into a decrypted stream by calling the API and running the Prefetcher + Decrypt Worker + ReadableStream pipeline.
- **RCD vs spawn:** Set `USE_RCLONE_STREAM_RANGE=true` and run rclone rcd to use the RCD path (core/command, direct pipe). Otherwise the backend spawns `rclone cat` with `--buffer-size 32M` and buffers output. RCD is preferred for streaming.
- **HTTP/2:** For multiple concurrent range requests (e.g. initial + seek) over one connection, run the backend with HTTP/2 (Node `http2` module) to avoid head-of-line blocking.

---

## File Reference

| File | Role |
|------|------|
| `backend/scripts/launcher.vbs` | Starts rclone rcd (e.g. hidden on Windows). |
| `backend/src/config/rcloneConfig.js` | RCLONE_RC_URL, REMOTE_NAME, RC_USER, RC_PASS. |
| `backend/src/routes/fileRoutes.js` | Picks stream handler: streamEncryptedChunksRcloneRange2 (RCD) vs streamEncryptedChunksRcloneRange (spawn). |
| `backend/src/controllers/files/streamEncryptedRangeController2.js` | RCD: core/command cat + returnType STREAM, pipe to res. |
| `backend/src/controllers/files/streamEncryptedRangeController.js` | Spawn: rclone cat, buffer, backpressure, write to res. |
| `frontend/src/components/shared/StreamVideoPlayerPlyr.jsx` | Registers SW, prepareDecryption, sets video src to `/decrypt-video-stream/:id`. |
| `frontend/src/utils/megaHelpers/fileDecryption.js` | getFileSecurityInfo, getMasterKey, unwrapKey, prepareDecryption. |
| `frontend/public/video-decrypt-sw.js` | Intercepts /decrypt-video-stream/, fetches stream-encrypted-range, preload, Prefetcher, decrypt worker, ReadableStream to video. |
| `frontend/public/decrypt-stream.worker.js` | Decrypts one chunk at a time (AES-GCM), posts decrypted buffer back to SW. |

This is the full path from **rclone rcd (or spawn)** → **backend stream** → **decryption in SW + worker** → **video player (Plyr)**.
