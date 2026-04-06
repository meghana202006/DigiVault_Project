# DigiVault scanner lab (ClamAV + YARA)

Reference stack for **scan-before-cipher** uploads. ClamAV runs in Docker; YARA can run **in Docker** (recommended on Windows) or on the host.

## Quick start

```bash
cd scanner-lab
docker compose up -d
```

- **ClamAV**: `localhost:3310` (INSTREAM)
- **YARA sidecar**: `http://127.0.0.1:8088` — Linux `yara` binary inside the container; rules mounted from `./rules`

### Backend `.env` when using Docker YARA (no Windows `yara.exe`)

```env
YARA_API_URL=http://127.0.0.1:8088
# Optional shared secret (must match compose env YARA_SIDECAR_TOKEN)
# YARA_SIDECAR_TOKEN=your-long-random-string
```

You can **remove** `YARA_BIN` and **`YARA_RULES_PATH`** when `YARA_API_URL` is set — rule files are the ones mounted into the sidecar (`./rules` → `/rules`).

### Rule files inside the container

Default compose uses `YARA_RULE_FILES=digivault.yar` (file must exist under `scanner-lab/rules/`).

To use a bundle + supplement, add **`scanner-lab/.env`** (Compose reads it automatically):

```env
YARA_RULE_FILES=digivault_bundle.yarac,local_supplement.yar
```

Put those files in **`scanner-lab/rules/`**, then:

```bash
docker compose up -d --build yara_service
```

Health check: `GET http://127.0.0.1:8088/health` — lists resolved rule paths inside the container.

### Backend `.env` when using host YARA (optional)

Install YARA on the OS, then:

```env
YARA_BIN=D:\path\to\yara64.exe
YARA_RULES_PATH=D:\...\rules\a.yar,D:\...\rules\b.yar
```

Do **not** set `YARA_API_URL` if you want host execution.

## Environment (backend)

| Variable | Description |
|----------|-------------|
| `ENABLE_UPLOAD_SCAN` | `true` to require a valid scan token before encrypted upload |
| `CLAMAV_HOST` | Default `127.0.0.1` |
| `CLAMAV_PORT` | Default `3310` |
| `CLAMAV_ENABLED` | `false` to skip ClamAV (dev only) |
| `YARA_ENABLED` | `false` to skip YARA |
| **`YARA_API_URL`** | e.g. `http://127.0.0.1:8088` — POST raw bytes to `/scan` (Docker sidecar) |
| **`YARA_SIDECAR_TOKEN`** | Optional; must match sidecar `YARA_SIDECAR_TOKEN` |
| `YARA_BIN` | Host `yara` / `yara64.exe` (only if **not** using `YARA_API_URL`) |
| `YARA_RULES_PATH` | Comma-separated rule files on the host (only if **not** using `YARA_API_URL`) |

YARA and ClamAV run **in parallel** when both are enabled.

---

### If you use a separate `D:\scanner-lab` (Python `yara_service`)

That stack is **not** the same as `NBA-PROJECT-2\scanner-lab`. There is **no** `yara_service` Compose key there; the service is **`yara-scanner`** and Flask exposes **`POST /test-scan`** with multipart field **`file`**, on container port **5000**.

1. Fix ports in `D:\scanner-lab\docker-compose.yml`: **`6000:5000`** (not `6001`).
2. In **`backend/.env`**:

```env
YARA_API_URL=http://127.0.0.1:6000
YARA_API_SCAN_PATH=/scan
```

The Python engine exposes **`POST /scan`** (and legacy **`/test-scan`**). It scans **whatever file** you upload in the `file` field — including real DigiVault user files. With port **6000**, the backend defaults to **multipart** automatically; set **`YARA_API_STYLE=multipart`** if you use another port.

3. `docker compose up -d --build` from **`D:\scanner-lab`** (starts `yara-scanner`, not `yara_service`).
