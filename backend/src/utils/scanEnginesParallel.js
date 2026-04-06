const { clamdInstreamScanBuffer } = require('./clamdInstream');
const { runYaraScanBuffer } = require('./yaraScan');

function yaraEnabled() {
  if (process.env.YARA_ENABLED === 'false' || process.env.YARA_ENABLED === '0') return false;
  const hasRules = Boolean((process.env.YARA_RULES_PATH || '').trim());
  const hasDockerApi = Boolean((process.env.YARA_API_URL || '').trim());
  return hasRules || hasDockerApi;
}

function clamEnabled() {
  if (process.env.CLAMAV_ENABLED === 'false' || process.env.CLAMAV_ENABLED === '0') return false;
  return true;
}

/** Internal result before shaping for JSON */
async function executeYara(buf) {
  if (!yaraEnabled()) {
    return { name: 'yara', state: 'skipped', reason: 'disabled' };
  }
  try {
    const r = await runYaraScanBuffer(buf);
    if (!r.clean) {
      const infra = ['YARA_SPAWN_FAILED', 'YARA_RULES_ERROR', 'YARA_FAILED'].includes(r.threat);
      const stderrText = (r.stderr && String(r.stderr).trim()) || '';
      const hint =
        stderrText.slice(0, 400) ||
        r.message ||
        r.threat ||
        'YARA reported a failure (check YARA_BIN, rules path, and rule syntax)';
      return {
        name: 'yara',
        state: infra ? 'error' : 'threat',
        threat: r.threat,
        message: infra ? hint : undefined,
        infra: Boolean(infra)
      };
    }
    return {
      name: 'yara',
      state: 'clean',
      detail: r.skipped ? 'rules_unavailable' : 'no_match'
    };
  } catch (e) {
    return { name: 'yara', state: 'error', infra: true, message: e.message || String(e) };
  }
}

async function executeClam(buf) {
  if (!clamEnabled()) {
    return { name: 'clamav', state: 'skipped', reason: 'disabled' };
  }
  try {
    const c = await clamdInstreamScanBuffer(buf);
    if (!c.clean) {
      return { name: 'clamav', state: 'threat', threat: c.threat || 'Malware' };
    }
    return { name: 'clamav', state: 'clean', detail: 'OK' };
  } catch (e) {
    const msg = e.message || String(e);
    return {
      name: 'clamav',
      state: 'error',
      infra: true,
      refused: /ECONNREFUSED|ENOTFOUND/i.test(msg),
      message: msg
    };
  }
}

function toPublicEngine(internal) {
  if (internal.state === 'skipped') {
    return { status: 'skipped', reason: internal.reason || 'disabled' };
  }
  if (internal.state === 'clean') {
    return { status: 'clean', detail: internal.detail || 'OK' };
  }
  if (internal.state === 'threat') {
    return { status: 'threat', threat: internal.threat };
  }
  return {
    status: 'error',
    message: internal.message || internal.threat || 'YARA or scanner error (no details)',
    threat: internal.threat,
    infra: Boolean(internal.infra)
  };
}

function buildEnginesPayload(yInternal, cInternal) {
  return {
    yara: toPublicEngine(yInternal),
    clamav: toPublicEngine(cInternal)
  };
}

function summaryClean(engines) {
  const parts = [];
  if (engines.yara.status !== 'skipped') {
    if (engines.yara.status === 'clean') {
      parts.push(
        engines.yara.detail === 'rules_unavailable' ? 'YARA: clean (no rules file)' : 'YARA: clean'
      );
    } else if (engines.yara.status === 'threat') {
      parts.push(`YARA: THREAT — ${engines.yara.threat}`);
    } else {
      parts.push(`YARA: ${engines.yara.status}`);
    }
  }
  if (engines.clamav.status !== 'skipped') {
    if (engines.clamav.status === 'clean') {
      parts.push('ClamAV: clean');
    } else if (engines.clamav.status === 'threat') {
      parts.push(`ClamAV: THREAT — ${engines.clamav.threat}`);
    } else {
      parts.push(`ClamAV: ${engines.clamav.status}`);
    }
  }
  return parts.join(' · ') || 'No engines ran';
}

function summaryThreat(engines) {
  const parts = [];
  if (engines.yara.status === 'threat') parts.push(`YARA: ${engines.yara.threat}`);
  if (engines.clamav.status === 'threat') parts.push(`ClamAV: ${engines.clamav.threat}`);
  return parts.join(' | ') || 'Threat detected';
}

function firstThreatName(engines) {
  if (engines.yara.status === 'threat') return engines.yara.threat;
  if (engines.clamav.status === 'threat') return engines.clamav.threat;
  return 'Threat detected';
}

function summaryErrors(engines) {
  const parts = [];
  if (engines.yara.status === 'error') {
    parts.push(`YARA: ${engines.yara.message || engines.yara.threat || 'scanner error'}`);
  }
  if (engines.clamav.status === 'error') {
    parts.push(`ClamAV: ${engines.clamav.message || 'scanner error'}`);
  }
  return parts.join(' | ') || 'Scanner unavailable';
}

/**
 * Run YARA and ClamAV concurrently whenever each is enabled (Promise.all).
 */
async function runParallelScans(buf) {
  const yOn = yaraEnabled();
  const cOn = clamEnabled();

  const [yInternal, cInternal] = await Promise.all([
    yOn ? executeYara(buf) : Promise.resolve({ name: 'yara', state: 'skipped', reason: 'disabled' }),
    cOn ? executeClam(buf) : Promise.resolve({ name: 'clamav', state: 'skipped', reason: 'disabled' })
  ]);

  const engines = buildEnginesPayload(yInternal, cInternal);

  const yErr = yOn && yInternal.state === 'error';
  const cErr = cOn && cInternal.state === 'error';
  const yThreat = yOn && yInternal.state === 'threat';
  const cThreat = cOn && cInternal.state === 'threat';

  return {
    engines,
    yInternal,
    cInternal,
    hasInfraFailure: yErr || cErr,
    hasThreat: yThreat || cThreat,
    summaryClean: summaryClean(engines),
    summaryThreat: summaryThreat(engines),
    firstThreat: firstThreatName(engines)
  };
}

module.exports = {
  runParallelScans,
  buildEnginesPayload,
  yaraEnabled,
  clamEnabled,
  summaryClean,
  summaryThreat,
  summaryErrors
};
