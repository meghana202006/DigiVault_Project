import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plyr } from 'plyr-react';
import 'plyr-react/plyr.css';
import { Video } from 'lucide-react';
import { prepareDecryption } from '../../utils/megaHelpers/fileDecryption';

/** Full-screen style loading banner: video icon with spinner ring, gradient background */
function VideoLoadingBanner({ message, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center justify-center min-h-[320px] w-full bg-gradient-to-b from-slate-950 via-cyan-950/30 to-slate-950 rounded-xl border border-white/5 ${className}`.trim()}
      aria-live="polite"
      aria-busy="true"
    >
      <div className="relative flex items-center justify-center mb-6">
        {/* Spinner ring around the icon */}
        <div
          className="absolute inset-0 w-24 h-24 -m-6 rounded-full border-2 border-cyan-500/20 border-t-cyan-400 animate-spin"
          aria-hidden
        />
        <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-cyan-600/30 to-teal-600/20 flex items-center justify-center ring-1 ring-white/10 shadow-xl shadow-cyan-900/20">
          <Video className="w-10 h-10 text-cyan-400/90" aria-hidden />
        </div>
      </div>
      <span className="text-white/90 font-medium text-sm">{message}</span>
      <span className="text-cyan-400/60 text-xs mt-1">Secure streaming</span>
    </div>
  );
}

/** Bump version to force SW update (dedupe + idempotent context). Increment after SW changes. */
const SW_SCRIPT = '/video-decrypt-sw.js?v=18';
const STREAM_PATH = '/decrypt-video-stream';
const CONTEXT_ACK_TIMEOUT_MS = 8000;
/** Max wait for pipeline clear when switching videos; SW replies immediately so this is fallback only */
const CLEAR_CONTEXT_WAIT_MS = 400;
/** In dev, fetch stream from backend directly to avoid Vite proxy "Data after Connection: close" on streaming */
const STREAM_API_ORIGIN = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:5000' : '');

function StreamVideoPlayerPlyr({ file, onLoading, onError, className = '' }) {
  const [engineReady, setEngineReady] = useState(false);
  const [streamReady, setStreamReady] = useState(false);
  const [videoLoading, setVideoLoading] = useState(true);
  const plyrRef = useRef(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) {
      setEngineReady(false);
      onError?.('Your browser does not support Background Streaming.');
      return;
    }

    navigator.serviceWorker
      .register(SW_SCRIPT, { scope: '/' })
      .then((reg) => {
        if (reg.active) setEngineReady(true);
        reg.update();
        const trySkipWaiting = (worker) => {
          if (!worker) return;
          worker.postMessage({ type: 'SKIP_WAITING' });
          navigator.serviceWorker.addEventListener('controllerchange', () => {
            window.location.reload();
          }, { once: true });
        };
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (newWorker) {
            newWorker.onstatechange = () => {
              if (newWorker.state === 'activated') setEngineReady(true);
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                trySkipWaiting(newWorker);
              }
            };
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              trySkipWaiting(newWorker);
            }
          };
        });
        if (reg.waiting) trySkipWaiting(reg.waiting);
      })
      .catch((err) => {
        console.error('SW Registration failed:', err);
        setEngineReady(true);
      });
  }, [onError]);

  // Destroy Plyr before unmount or before we hide it (avoids removeChild errors)
  const destroyPlyrSafe = () => {
    try {
      if (plyrRef.current?.plyr) {
        plyrRef.current.plyr.destroy();
      }
    } catch (_) {
      // ignore removeChild / DOM errors when React has already unmounted
    }
  };

  const onLoadingRef = useRef(onLoading);
  const onErrorRef = useRef(onError);
  const lastContextFileIdRef = useRef(null);
  /** Idempotent: avoid re-sending context for same file (fixes duplicate stream starts from Strict Mode / re-runs) */
  const contextSentForFileIdRef = useRef(null);
  onLoadingRef.current = onLoading;
  onErrorRef.current = onError;

  /** Stable source object so Plyr does not re-load; must be before any conditional return (hooks rule). */
  const videoSource = useMemo(
    () =>
      file?._id
        ? {
            type: 'video',
            sources: [
              {
                src: `${STREAM_PATH}/${file._id}?name=${encodeURIComponent(file.name || 'video.mp4')}`,
                type: 'video/mp4'
              }
            ]
          }
        : { type: 'video', sources: [] },
    [file?._id, file?.name]
  );

  // Send decrypt context to the Service Worker so it can decrypt the stream (avoids 403)
  // Only re-run when file or engine actually changes – NOT when parent re-renders (onLoading/onError would cause abort loop)
  // Idempotent: if we already sent context for this file, skip (prevents duplicate SW stream fetches and video not displaying)
  useEffect(() => {
    if (!file?._id || !engineReady) {
      setStreamReady(false);
      if (!file?._id) {
        lastContextFileIdRef.current = null;
        contextSentForFileIdRef.current = null;
      }
      return;
    }

    if (contextSentForFileIdRef.current === file._id) {
      return () => {};
    }

    destroyPlyrSafe();
    let cancelled = false;
    setStreamReady(false);
    onLoadingRef.current?.(true);
    onErrorRef.current?.(null);

    const previousFileId = lastContextFileIdRef.current;
    if (previousFileId && previousFileId !== file._id) contextSentForFileIdRef.current = null;
    if (previousFileId && previousFileId !== file._id) lastContextFileIdRef.current = null;

    const sendContext = async () => {
      // Clear previous file's pipeline so the new video gets a clean connection (SW aborts fetch + replies immediately)
      const clearPromise = previousFileId && navigator.serviceWorker?.controller
        ? new Promise((resolve) => {
            const timeout = setTimeout(() => resolve(), CLEAR_CONTEXT_WAIT_MS);
            const handler = (e) => {
              const d = e.data || {};
              if (d.type === 'CLEAR_DECRYPT_CONTEXT_DONE' && d.fileId === previousFileId) {
                clearTimeout(timeout);
                navigator.serviceWorker.removeEventListener('message', handler);
                resolve();
              }
            };
            navigator.serviceWorker.addEventListener('message', handler);
            navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_DECRYPT_CONTEXT', fileId: previousFileId });
          })
        : Promise.resolve();

      // Prepare decryption for the new file in parallel so we don't add latency after clear
      const preparePromise = prepareDecryption(file._id);

      await clearPromise;
      if (cancelled) return;

      try {
        const { fileKey, masterIV, size } = await preparePromise;
        if (cancelled) return;
        const keyJwk = await crypto.subtle.exportKey('jwk', fileKey);
        const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;
        if (!token) throw new Error('Not authenticated');

        const reg = await navigator.serviceWorker.ready;
        if (!reg.active) throw new Error('Service worker not active');

        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            navigator.serviceWorker.removeEventListener('message', handler);
            reject(new Error('Context ack timeout'));
          }, CONTEXT_ACK_TIMEOUT_MS);

          const handler = (e) => {
            const d = e.data || {};
            if (d.fileId !== file._id) return;
            if (d.type === 'DECRYPT_CONTEXT_STORED') {
              clearTimeout(timeout);
              navigator.serviceWorker.removeEventListener('message', handler);
              resolve();
            } else if (d.type === 'DECRYPT_CONTEXT_ERROR') {
              clearTimeout(timeout);
              navigator.serviceWorker.removeEventListener('message', handler);
              reject(new Error(d.message || 'Context error'));
            }
          };

          navigator.serviceWorker.addEventListener('message', handler);
          reg.active.postMessage({
            type: 'SET_DECRYPT_CONTEXT',
            fileId: file._id,
            keyJwk,
            masterIV: Array.from(masterIV),
            size: file.size ?? size,
            accessToken: token,
            streamApiOrigin: STREAM_API_ORIGIN || undefined
          });
        });

        if (!cancelled) {
          contextSentForFileIdRef.current = file._id;
          setStreamReady(true);
          lastContextFileIdRef.current = file._id;
          onLoadingRef.current?.(false);
        }
      } catch (err) {
        if (!cancelled) {
          onErrorRef.current?.(err?.message || 'Failed to prepare stream');
          onLoadingRef.current?.(false);
        }
      }
    };

    sendContext();
    return () => {
      cancelled = true;
      destroyPlyrSafe();
      // Do not CLEAR on unmount: avoids killing the stream when Strict Mode re-runs effect.
      // CLEAR is only sent when switching to a different file (in sendContext via clearPromise).
      lastContextFileIdRef.current = null;
    };
  }, [file?._id, file?.size, engineReady]);

  useEffect(() => {
    return () => destroyPlyrSafe();
  }, []);

  // Hide spinner as soon as video has something to show: loadedmetadata (earliest), then loadeddata/first frame, canplay, playing
  useEffect(() => {
    if (!streamReady) return;
    setVideoLoading(true);
    let media = null;
    let intervalId = null;
    const cleanupFns = [];

    const hideSpinner = () => setVideoLoading(false);
    const showSpinner = () => setVideoLoading(true);

    const attach = () => {
      media = plyrRef.current?.plyr?.media;
      if (!media) return;
      clearInterval(intervalId);
      // Hide as early as possible: loadedmetadata (dimensions/duration), then first frame (loadeddata), canplay, playing
      media.addEventListener('loadedmetadata', hideSpinner);
      media.addEventListener('loadeddata', hideSpinner);
      media.addEventListener('canplay', hideSpinner);
      media.addEventListener('playing', hideSpinner);
      media.addEventListener('waiting', showSpinner);
      cleanupFns.push(() => {
        media.removeEventListener('loadedmetadata', hideSpinner);
        media.removeEventListener('loadeddata', hideSpinner);
        media.removeEventListener('canplay', hideSpinner);
        media.removeEventListener('playing', hideSpinner);
        media.removeEventListener('waiting', showSpinner);
      });
      // If we attached after data already loaded (e.g. fast RCD stream), hide spinner now
      if (media.readyState >= 1) hideSpinner();
    };

    intervalId = setInterval(attach, 50);
    return () => {
      clearInterval(intervalId);
      cleanupFns.forEach((fn) => fn());
    };
  }, [streamReady, file?._id]);

  if (!file) return null;

  if (!engineReady) {
    return (
      <div className={`w-full max-w-5xl ${className}`.trim()}>
        <VideoLoadingBanner message="Initializing Secure Engine…" />
      </div>
    );
  }

  if (!streamReady) {
    return (
      <div className={`w-full max-w-5xl ${className}`.trim()}>
        <VideoLoadingBanner message="Preparing stream…" />
      </div>
    );
  }

  return (
    <div key={`plyr-${file._id}`} className={`stream-video-player-plyr w-full max-w-5xl min-h-[360px] bg-black rounded-lg overflow-hidden relative ${className}`.trim()}>
      <style>{`
        /* Fullscreen: video container takes complete screen size */
        .plyr--fullscreen,
        .plyr--fullscreen.plyr,
        .plyr.plyr--fullscreen,
        .plyr:fullscreen {
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          max-width: none !important;
          max-height: none !important;
          z-index: 9999 !important;
        }
        .plyr--fullscreen .plyr__video-wrapper,
        .plyr--fullscreen .plyr__video-wrapper video,
        .plyr--fullscreen video,
        .plyr:fullscreen .plyr__video-wrapper,
        .plyr:fullscreen video {
          position: absolute !important;
          top: 0 !important;
          left: 0 !important;
          width: 100% !important;
          height: 100% !important;
          object-fit: contain !important;
        }
      `}</style>
      {videoLoading && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-gradient-to-b from-slate-950/95 via-cyan-950/40 to-slate-950/95 backdrop-blur-sm rounded-lg">
          <div className="relative flex items-center justify-center mb-4">
            <div className="absolute inset-0 w-20 h-20 -m-5 rounded-full border-2 border-cyan-500/25 border-t-cyan-400 animate-spin" aria-hidden />
            <div className="w-16 h-16 rounded-xl bg-cyan-600/20 flex items-center justify-center ring-1 ring-white/10">
              <Video className="w-8 h-8 text-cyan-400" aria-hidden />
            </div>
          </div>
          <span className="text-white/90 font-medium text-sm">Loading video…</span>
          <span className="text-cyan-400/50 text-xs mt-1">Almost ready</span>
        </div>
      )}
      <Plyr
        ref={plyrRef}
        source={videoSource}
        options={{
          autoplay: true,
          preload: 'auto',  // High priority load for instant display; SW keeps ~12MB decrypted ahead to reduce stuck/resume
          controls: ['play-large', 'play', 'progress', 'current-time', 'mute', 'volume', 'settings', 'fullscreen'],
          storage: { enabled: false }
        }}
      />
    </div>
  );
}

export default StreamVideoPlayerPlyr;
