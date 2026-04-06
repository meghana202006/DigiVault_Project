const express = require('express');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = parseInt(process.env.PORT || '8088', 10);
const RULE_DIR = process.env.RULE_DIR || '/rules';
const RULE_FILES = (process.env.YARA_RULE_FILES || 'digivault.yar')
  .split(/[,;]/)
  .map((s) => s.trim())
  .filter(Boolean);
const TOKEN = (process.env.YARA_SIDECAR_TOKEN || '').trim();

function rulesListSummary() {
  return RULE_FILES.map((f) => path.join(RULE_DIR, f)).join(' ');
}

function execFileAsync(file, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(file, args, opts, (err, stdout, stderr) => {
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

const app = express();

app.get('/health', (_req, res) => {
  const rules = RULE_FILES.map((f) => path.join(RULE_DIR, f)).filter((p) => fs.existsSync(p));
  res.json({
    ok: true,
    yara: 'yara',
    ruleDir: RULE_DIR,
    ruleFilesConfigured: RULE_FILES,
    ruleFilesResolved: rules
  });
});

app.post('/scan', express.raw({ type: '*/*', limit: '1024mb' }), async (req, res) => {
  if (TOKEN && req.get('X-Yara-Sidecar-Token') !== TOKEN) {
    return res.status(401).json({ ok: false, error: 'unauthorized' });
  }

  const buf = req.body;
  if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
    return res.status(400).json({ ok: false, error: 'empty_body', message: 'Send raw file bytes as body' });
  }

  const rules = RULE_FILES.map((f) => path.join(RULE_DIR, f)).filter((p) => fs.existsSync(p));
  if (!rules.length) {
    return res.status(503).json({
      ok: false,
      error: 'no_rules',
      message: `No rule files found under ${RULE_DIR} for: ${RULE_FILES.join(', ')}`
    });
  }

  const tmp = path.join(os.tmpdir(), `yara-sidecar-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`);
  await fs.promises.writeFile(tmp, buf);

  try {
    await execFileAsync('yara', ['-s', ...rules, tmp], {
      maxBuffer: 10 * 1024 * 1024
    });
    return res.json({ ok: true, clean: true, engines: { yara: { status: 'clean' } } });
  } catch (err) {
    if (err.code === 1) {
      const stdout = (err.stdout && err.stdout.toString()) || '';
      const first = stdout.split('\n').map((l) => l.trim()).find(Boolean);
      const ruleName = first ? first.split(/\s+/)[0] : 'YARA_MATCH';
      return res.json({
        ok: true,
        clean: false,
        threat: ruleName,
        engines: { yara: { status: 'threat', threat: ruleName } }
      });
    }
    const stderr = (err.stderr && err.stderr.toString()) || '';
    return res.status(503).json({
      ok: false,
      clean: false,
      threat: 'YARA_FAILED',
      message: err.message || String(err),
      stderr: stderr.slice(0, 2000)
    });
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch (_) {}
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[yara-sidecar] listening on :${PORT}, rules=${rulesListSummary()}`);
});
