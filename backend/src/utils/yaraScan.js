const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const axios = require('axios');
const FormData = require('form-data');

/**
 * Trim .env quotes and normalize path. On Windows, try adding .exe if missing.
 */
function resolveYaraExecutable() {
  let bin = (process.env.YARA_BIN || 'yara').trim().replace(/^["']|["']$/g, '');
  bin = path.normalize(bin);

  const isBareName = !path.isAbsolute(bin) && !/[\\/]/.test(bin);

  if (process.platform === 'win32' && !isBareName) {
    const ext = path.extname(bin).toLowerCase();
    if (ext !== '.exe' && fs.existsSync(`${bin}.exe`)) {
      bin = `${bin}.exe`;
    }
  }

  if (!isBareName && !fs.existsSync(bin)) {
    return {
      bin,
      exists: false,
      bare: false,
      hint:
        'That path is not a file on disk. Official builds are often a zip: extract and point YARA_BIN at yara.exe or yara64.exe inside (there is usually no installer under "Program Files\\YARA").'
    };
  }

  return { bin, exists: true, bare: isBareName };
}

function execFilePromise(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout: stdout ? stdout.toString() : '', stderr: stderr ? stderr.toString() : '' });
      }
    });
  });
}

/**
 * Multiple rule files: comma or semicolon separated in YARA_RULES_PATH.
 * YARA accepts: yara -s rules1.yar rules2.yarac file_to_scan
 */
function resolveYaraRulesFilesFromEnv() {
  const raw = (process.env.YARA_RULES_PATH || '').trim();
  if (!raw) {
    return { files: [], segments: 0, missing: [] };
  }
  const parts = raw
    .split(/[,;]/)
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);

  const files = [];
  const missing = [];
  for (const p of parts) {
    const abs = path.resolve(p);
    if (fs.existsSync(abs)) {
      files.push(abs);
    } else {
      missing.push(abs);
      console.warn(`[YARA] rules file not found (skipped): ${abs}`);
    }
  }
  return { files, segments: parts.length, missing };
}

/**
 * Remote YARA over HTTP. The uploaded buffer is always the real file (e.g. DigiVault user upload).
 * - Node sidecar (port 8088): POST /scan, raw octet-stream body.
 * - Python engine (D:\\scanner-lab, host port 6000): POST /scan, multipart field "file".
 *
 * Env: YARA_API_URL, YARA_API_SCAN_PATH (default /scan), YARA_API_STYLE = raw | multipart
 * (if unset: port 6000 => multipart, 8088 => raw, or path contains test-scan => multipart).
 */
function inferYaraApiStyle(baseUrl, scanPath, explicit) {
  const e = explicit.trim().toLowerCase();
  if (e === 'raw' || e === 'multipart') return e;
  if (/test-scan/i.test(scanPath)) return 'multipart';
  try {
    const s = baseUrl.includes('://') ? baseUrl : `http://${baseUrl}`;
    const u = new URL(s);
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    if (port === '6000') return 'multipart';
    if (port === '8088') return 'raw';
  } catch (_) {
    /* keep default below */
  }
  return 'raw';
}

async function runYaraViaSidecar(buffer, apiUrl) {
  const base = apiUrl.replace(/\/$/, '');
  let scanPath = (process.env.YARA_API_SCAN_PATH || '/scan').trim() || '/scan';
  if (!scanPath.startsWith('/')) scanPath = `/${scanPath}`;

  const style = inferYaraApiStyle(base, scanPath, process.env.YARA_API_STYLE || '');

  const scanUrl = `${base}${scanPath}`;
  const token = (process.env.YARA_SIDECAR_TOKEN || '').trim();

  try {
    let res;
    if (style === 'multipart') {
      const form = new FormData();
      form.append('file', buffer, {
        filename: 'upload.bin',
        contentType: 'application/octet-stream'
      });
      const headers = {
        ...form.getHeaders(),
        ...(token ? { 'X-Yara-Sidecar-Token': token } : {})
      };
      res = await axios.post(scanUrl, form, {
        headers,
        timeout: 300000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        validateStatus: () => true
      });
    } else {
      const headers = {
        'Content-Type': 'application/octet-stream',
        ...(token ? { 'X-Yara-Sidecar-Token': token } : {})
      };
      res = await axios.post(scanUrl, buffer, {
        headers,
        timeout: 300000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        validateStatus: () => true
      });
    }

    const data = res.data && typeof res.data === 'object' ? res.data : {};

    if (res.status === 401) {
      return {
        clean: false,
        threat: 'YARA_SIDECAR_AUTH',
        message: 'YARA API rejected token (set matching YARA_SIDECAR_TOKEN if your service uses it)'
      };
    }

    if (res.status >= 400) {
      return {
        clean: false,
        threat: data.threat || 'YARA_FAILED',
        message: data.message || data.error || `YARA API HTTP ${res.status}`,
        stderr: data.stderr
      };
    }

    // Python yara_service.py: { status, infected, detections }
    if (data.infected === true) {
      const d = Array.isArray(data.detections) ? data.detections : [];
      return { clean: false, threat: d[0] || 'YARA_MATCH' };
    }
    if (data.status === 'success' && data.infected === false) {
      return { clean: true };
    }

    // Node yara-sidecar: { clean, threat }
    if (data.clean === false) {
      return { clean: false, threat: data.threat || 'YARA_MATCH' };
    }

    return { clean: true };
  } catch (e) {
    const refused = e.code === 'ECONNREFUSED' || /ECONNREFUSED/i.test(e.message || '');
    const hint = refused
      ? `Nothing at ${scanUrl}. D:\\scanner-lab: yara-scanner, YARA_API_URL=http://127.0.0.1:6000, path /scan (multipart). NBA-PROJECT-2\\scanner-lab: yara_service :8088, path /scan (raw).`
      : e.message || String(e);
    return {
      clean: false,
      threat: 'YARA_SPAWN_FAILED',
      message: hint
    };
  }
}

/**
 * Rule paths from YARA_RULES_PATH (host yara.exe), or YARA_API_URL (Docker sidecar — rules live in container /rules).
 * Returns { clean, threat? }.
 */
async function runYaraScanBuffer(buffer) {
  const apiUrl = (process.env.YARA_API_URL || '').trim();
  if (apiUrl) {
    return runYaraViaSidecar(buffer, apiUrl);
  }

  const { files: rulesAbsList, segments, missing } = resolveYaraRulesFilesFromEnv();

  if (segments === 0) {
    return { clean: true, skipped: true };
  }
  if (rulesAbsList.length === 0) {
    return {
      clean: false,
      threat: 'YARA_RULES_ERROR',
      message: `No valid rules files found. Missing: ${missing.join('; ')}`,
      stderr: missing.join('\n')
    };
  }

  const tmp = path.join(
    os.tmpdir(),
    `dv-yara-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.bin`
  );

  await fs.promises.writeFile(tmp, buffer);

  const resolved = resolveYaraExecutable();
  const yaraBin = resolved.bin;
  const tmpAbs = path.resolve(tmp);

  if (!resolved.exists) {
    return {
      clean: false,
      threat: 'YARA_SPAWN_FAILED',
      message: `YARA_BIN not found: ${yaraBin}. ${resolved.hint} — or use Docker: set YARA_API_URL=http://127.0.0.1:8088 and run: cd scanner-lab && docker compose up -d --build yara_service`
    };
  }

  const opts = {
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024
  };

  try {
    const args = ['-s', ...rulesAbsList, tmpAbs];
    await execFilePromise(yaraBin, args, opts);
    return { clean: true };
  } catch (err) {
    const stderr = (err.stderr && err.stderr.toString()) || '';
    const stdout = (err.stdout && err.stdout.toString()) || '';

    if (err.code === 'ENOENT') {
      const hint = resolved.bare
        ? 'Install YARA, add it to PATH, or set YARA_BIN to the full path of yara.exe (see YARA Windows zip on GitHub releases).'
        : 'ENOENT usually means the .exe path is wrong. Windows builds are typically yara64.exe inside an extracted folder, not C:\\Program Files\\YARA\\yara.exe unless you put it there yourself.';
      return {
        clean: false,
        threat: 'YARA_SPAWN_FAILED',
        stderr,
        message: `Cannot run "${yaraBin}" (${hint}) Or use YARA_API_URL + Docker sidecar (see scanner-lab/docker-compose.yml).`
      };
    }

    if (err.code === 1) {
      const first = stdout.split('\n').map((l) => l.trim()).find(Boolean);
      const ruleName = first ? first.split(/\s+/)[0] : 'YARA_MATCH';
      return { clean: false, threat: ruleName || 'YARA_MATCH' };
    }

    if (stderr && /not found|cannot open/i.test(stderr)) {
      return {
        clean: false,
        threat: 'YARA_RULES_ERROR',
        stderr,
        message: stderr.trim().slice(0, 500)
      };
    }

    const tail = (stderr || stdout || '').trim().slice(0, 500);
    return {
      clean: false,
      threat: 'YARA_FAILED',
      stderr: tail || `yara exited with code ${err.code}`,
      message: tail || `yara exited with code ${err.code}`
    };
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch (_) {}
  }
}

module.exports = { runYaraScanBuffer, resolveYaraExecutable, resolveYaraRulesFilesFromEnv };
