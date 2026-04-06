import axiosInstance from './axiosInstance';

/**
 * Send raw file bytes to /api/scan (no encryption). Returns { scanToken, expiresIn, plaintextSha256 } on success.
 */
export async function scanFileBeforeUpload(file, clientName, onUploadProgress) {
  const dev = import.meta.env.DEV;
  const display = clientName != null && String(clientName).trim() !== ''
    ? String(clientName).replace(/^.*[/\\]/, '').trim()
    : file?.name;
  if (dev) {
    console.log('[DigiVault/Scan][client] POST /api/scan starting', {
      name: display,
      bytes: file?.size,
      clientNameSent: Boolean(clientName != null && String(clientName).trim() !== '')
    });
  }

  const formData = new FormData();
  formData.append('file', file, file.name);
  if (clientName != null && String(clientName).trim() !== '') {
    formData.append('clientName', String(clientName).replace(/^.*[/\\]/, '').trim());
  }

  try {
    const response = await axiosInstance.post('/scan', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 600000,
      onUploadProgress: onUploadProgress
        ? (ev) => {
            if (ev.total) {
              onUploadProgress(Math.round((ev.loaded / ev.total) * 100));
            }
          }
        : undefined
    });
    const d = response.data;
    console.info('[DigiVault/Scan][client] scan OK — both engines (when enabled) finished in parallel on server', {
      summary: d?.summary,
      engines: d?.engines,
      tokenPrefix: d?.scanToken ? `${String(d.scanToken).slice(0, 8)}…` : null
    });
    if (dev) {
      console.log('[DigiVault/Scan][client] scan OK (detail)', {
        expiresIn: d?.expiresIn,
        shaPrefix: d?.plaintextSha256 ? `${String(d.plaintextSha256).slice(0, 12)}…` : null
      });
    }
    return d;
  } catch (err) {
    const st = err.response?.status;
    const body = err.response?.data;
    console.warn('[DigiVault/Scan][client] scan failed', {
      status: st,
      code: body?.code,
      threat: body?.threat,
      summary: body?.summary,
      engines: body?.engines,
      message: body?.message || err.message
    });
    throw err;
  }
}

export function isUploadScanEnabled() {
  const v = import.meta.env.VITE_ENABLE_UPLOAD_SCAN;
  const on = v === 'true' || v === '1';
  if (typeof import.meta.env.DEV !== 'undefined' && import.meta.env.DEV) {
    console.log('[DigiVault/Scan][client] VITE_ENABLE_UPLOAD_SCAN =', JSON.stringify(v), '→', on ? 'scan ON' : 'scan OFF');
  }
  return on;
}
