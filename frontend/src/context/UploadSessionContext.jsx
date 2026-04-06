import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Toast from '../components/shared/Toast';
import { getMasterKey } from '../utils/megaHelpers/deriveMasterKey';
import { encryptFile } from '../utils/megaHelpers/fileEncryption';
import { normalizeSectionType } from '../utils/sectionTypeHelper';
import { isUploadScanEnabled, scanFileBeforeUpload } from '../utils/scanApi';

export const UploadSessionContext = createContext(null);

export const UPLOAD_ONE_AT_A_TIME_MESSAGE =
  'Upload only one file at a time. Please wait for the current upload to finish before starting another.';

/** Plain object for console — avoids DevTools/installHook truncating "AxiosError" to "AxiosEr…". */
function summarizeAxiosError(err) {
  if (!err || typeof err !== 'object') return { raw: String(err) };
  const data = err.response?.data;
  let serverText = null;
  if (typeof data === 'string') serverText = data.slice(0, 500);
  else if (data && typeof data === 'object') {
    serverText = data.message || data.error || data.code || JSON.stringify(data).slice(0, 500);
  }
  return {
    name: err.name,
    message: err.message,
    code: err.code,
    status: err.response?.status,
    statusText: err.response?.statusText,
    serverMessage: serverText,
    url: err.config?.url,
    method: err.config?.method
  };
}

export function UploadSessionProvider({ children }) {
  const busyRef = useRef(false);
  const [activeUpload, setActiveUpload] = useState(null);
  const [uploadToast, setUploadToast] = useState(null);

  const showUploadToast = useCallback((message, type = 'error', duration = 5500) => {
    setUploadToast({ message, type, duration, key: Date.now() });
  }, []);

  const clearIfMatch = useCallback((uploadId) => {
    setActiveUpload((prev) => (prev && prev.id === uploadId ? null : prev));
  }, []);

  const beginUpload = useCallback(
    ({ file, displayName, sectionType, parentPath = '', onSuccess }) => {
      if (busyRef.current) {
        showUploadToast(UPLOAD_ONE_AT_A_TIME_MESSAGE, 'error');
        return false;
      }
      if (!file) return false;

      busyRef.current = true;
      const uploadId = Date.now();
      const section = normalizeSectionType(sectionType);
      const name =
        displayName ||
        (file.name && String(file.name).replace(/^.*[/\\]/, '').trim()) ||
        'file';

      setActiveUpload({
        id: uploadId,
        name,
        size: file.size,
        sectionType: section,
        progress: 0,
        stage: 'Preparing...',
        status: 'uploading',
      });

      (async () => {
        try {
          const masterKey = await getMasterKey();
          if (!masterKey) {
            showUploadToast('Master key missing. Please refresh or log in again.', 'error');
            clearIfMatch(uploadId);
            return;
          }

          let scanToken = null;
          const scanOn = isUploadScanEnabled();
          if (import.meta.env.DEV) {
            console.log('[DigiVault/Scan][client] upload flow', scanOn ? '→ security scan then encrypt' : '→ encrypt only (scan disabled)');
          }

          if (scanOn) {
            setActiveUpload((prev) =>
              prev && prev.id === uploadId
                ? { ...prev, progress: 2, stage: 'Security scanning...' }
                : prev
            );
            try {
              const scanRes = await scanFileBeforeUpload(file, name, (pct) => {
                const scaled = Math.min(28, Math.round(pct * 0.28));
                setActiveUpload((prev) =>
                  prev && prev.id === uploadId
                    ? { ...prev, progress: Math.max(2, scaled), stage: 'Security scanning...' }
                    : prev
                );
              });
              if (!scanRes?.ok || !scanRes.scanToken) {
                throw new Error(scanRes?.message || 'Security scan did not return a token.');
              }
              scanToken = scanRes.scanToken;
              if (scanRes.summary) {
                showUploadToast(`Scan: ${scanRes.summary}`, 'info', 4000);
              }
            } catch (scanErr) {
              const status = scanErr.response?.status;
              const data = scanErr.response?.data;
              const threat = data?.threat;
              const summary = data?.summary;
              const msg =
                status === 403 && summary
                  ? `Upload blocked — ${summary}`
                  : status === 403 && threat
                    ? `Upload blocked: ${threat}`
                    : status === 503 && summary
                      ? summary
                      : status === 503
                        ? data?.message ||
                          'Security scanner unavailable. Start ClamAV (see scanner-lab) or try again later.'
                        : data?.message || scanErr.message;
              showUploadToast(msg, 'error');
              setActiveUpload((prev) =>
                prev && prev.id === uploadId
                  ? { ...prev, status: 'error', stage: 'Scan failed', progress: 0 }
                  : prev
              );
              setTimeout(() => clearIfMatch(uploadId), 4000);
              return;
            }
            setActiveUpload((prev) =>
              prev && prev.id === uploadId
                ? { ...prev, progress: 32, stage: 'Encrypting & uploading...' }
                : prev
            );
          }

          const result = await encryptFile(
            file,
            masterKey,
            section,
            (percent) => {
              const stage =
                percent >= 100
                  ? 'Finishing...'
                  : percent < 50
                    ? 'Sending encrypted data...'
                    : 'Uploading to MEGA...';
              const base = scanOn ? 32 : 0;
              const span = scanOn ? 68 : 100;
              const overall = scanOn ? base + Math.round((percent / 100) * span) : percent;
              setActiveUpload((prev) =>
                prev && prev.id === uploadId
                  ? { ...prev, progress: overall, stage: scanOn ? 'Encrypting & uploading...' : stage }
                  : prev
              );
            },
            name,
            { parentPath, scanToken }
          );

          if (result.success) {
            const doneName =
              result.file?.name ||
              result.file?.originalName ||
              name;
            setActiveUpload((prev) =>
              prev && prev.id === uploadId
                ? { ...prev, progress: 100, status: 'success', stage: 'Done' }
                : prev
            );
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('files:cache-updated'));
              window.dispatchEvent(
                new CustomEvent('vault-upload-finished', {
                  detail: { name: doneName, sectionType: section, file: result.file },
                })
              );
            }
            onSuccess?.(result.file);
            setTimeout(() => clearIfMatch(uploadId), 2200);
          }
        } catch (error) {
          const summary = summarizeAxiosError(error);
          console.error('Global upload failed:', summary);
          if (import.meta.env.DEV) {
            console.error('Global upload failed (full error object — expand in console):', error);
          }
          const msg =
            summary.serverMessage ||
            error.response?.data?.message ||
            error.message;
          const isNetworkError =
            error.message === 'Network Error' || error?.code === 'ERR_NETWORK';
          const statusHint =
            summary.status && !isNetworkError ? ` (HTTP ${summary.status})` : '';
          showUploadToast(
            isNetworkError
              ? 'Upload failed: connection lost. Check that the server is running and try again.'
              : `Upload failed${statusHint}: ${msg || 'Unknown error'}`,
            'error'
          );
          setActiveUpload((prev) =>
            prev && prev.id === uploadId
              ? { ...prev, status: 'error', stage: 'Failed', progress: 0 }
              : prev
          );
          setTimeout(() => clearIfMatch(uploadId), 4000);
        } finally {
          busyRef.current = false;
        }
      })();

      return true;
    },
    [clearIfMatch, showUploadToast]
  );

  const getUploadRowForSection = useCallback(
    (backendSectionName) => {
      if (!activeUpload) return null;
      if (activeUpload.status !== 'uploading' && activeUpload.status !== 'success') return null;
      if (normalizeSectionType(backendSectionName) !== activeUpload.sectionType) {
        return null;
      }
      return {
        id: activeUpload.id,
        name: activeUpload.name,
        size: activeUpload.size,
        sectionType: activeUpload.sectionType,
        progress: activeUpload.progress,
        stage: activeUpload.stage,
        status: activeUpload.status,
      };
    },
    [activeUpload]
  );

  const isGlobalUploading = Boolean(
    activeUpload && (activeUpload.status === 'uploading' || activeUpload.status === 'success')
  );

  const value = useMemo(
    () => ({
      beginUpload,
      isUploadBusy: () => busyRef.current,
      activeUpload,
      getUploadRowForSection,
      isGlobalUploading,
      showUploadToast,
    }),
    [beginUpload, activeUpload, getUploadRowForSection, isGlobalUploading, showUploadToast]
  );

  return (
    <UploadSessionContext.Provider value={value}>
      {children}
      {uploadToast &&
        createPortal(
          <Toast
            key={uploadToast.key}
            message={uploadToast.message}
            type={uploadToast.type}
            duration={uploadToast.duration}
            onClose={() => setUploadToast(null)}
          />,
          document.body
        )}
    </UploadSessionContext.Provider>
  );
}

export function useUploadSession() {
  const ctx = useContext(UploadSessionContext);
  if (!ctx) {
    throw new Error('useUploadSession must be used within UploadSessionProvider');
  }
  return ctx;
}

/** For callers that may render outside the vault (safe no-op merge helpers). */
export function useUploadSessionOptional() {
  return useContext(UploadSessionContext);
}
