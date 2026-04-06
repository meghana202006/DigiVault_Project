import { useEffect, useRef } from 'react';
import WebViewer from '@pdftron/webviewer';

/**
 * DocumentViewer – Apryse WebViewer for Word, PPT, and PDF.
 * Creates a fresh DOM element for each WebViewer instance to avoid
 * "Two instances on the same HTML element" (e.g. under React StrictMode).
 *
 * Load is synced: we wait for the instance to be ready, then delay once
 * so WebViewer's internal workers/UI can finish booting before loadDocument
 * (fixes blank spinner on first open). Updates to decryptedData/fileName
 * load via the second effect.
 */
const DocumentViewer = ({ decryptedData, fileName, onError }) => {
  const containerRef = useRef(null);
  const instanceRef = useRef(null);
  const viewerElementRef = useRef(null);
  const loadedForRef = useRef(null); // { dataLen, name } to avoid duplicate load

  const loadDoc = (instance, data, name) => {
    if (!data || !name) return;
    const blob = data instanceof Blob
      ? data
      : new Blob([data], { type: 'application/octet-stream' });
    instance.UI.loadDocument(blob, { filename: name });
  };

  const loadWhenReady = (instance, data, name) => {
    if (!data || !name) return;
    const key = `${(data instanceof Blob ? data.size : data.byteLength)}-${name}`;
    if (loadedForRef.current === key) return;
    loadedForRef.current = key;
    // Delay so WebViewer's internal doc viewer and workers are ready (fixes blank page on first open)
    const t = setTimeout(() => {
      loadDoc(instance, data, name);
    }, 350);
    return () => clearTimeout(t);
  };

  useEffect(() => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    const viewerEl = document.createElement('div');
    viewerEl.className = 'webviewer flex-1 min-h-0';
    viewerEl.style.height = '100%';
    viewerEl.style.width = '100%';
    container.appendChild(viewerEl);
    viewerElementRef.current = viewerEl;

    const cleanupFns = [];

    WebViewer(
      {
        path: '/lib/webviewer',
        licenseKey: '', // Free trial; set in env if needed
      },
      viewerEl
    )
      .then((instance) => {
        instanceRef.current = instance;
        if (decryptedData && fileName) {
          const cancel = loadWhenReady(instance, decryptedData, fileName);
          if (cancel) cleanupFns.push(cancel);
        }
      })
      .catch((err) => {
        console.error('[DocumentViewer]', err);
        onError?.(err?.message || 'Failed to load WebViewer');
      });

    return () => {
      cleanupFns.forEach((fn) => { try { fn(); } catch (_) {} });
      if (instanceRef.current) {
        try {
          if (typeof instanceRef.current.UI?.dispose === 'function') {
            instanceRef.current.UI.dispose();
          } else if (typeof instanceRef.current.dispose === 'function') {
            instanceRef.current.dispose();
          }
        } catch (_) {}
      }
      instanceRef.current = null;
      loadedForRef.current = null;
      if (viewerElementRef.current && viewerElementRef.current.parentNode === container) {
        container.removeChild(viewerElementRef.current);
      }
      viewerElementRef.current = null;
    };
  }, []); // Run only once on mount

  // Handle data updates after initial mount (instance already ready)
  useEffect(() => {
    if (!instanceRef.current || !decryptedData || !fileName) return;
    const key = `${(decryptedData instanceof Blob ? decryptedData.size : decryptedData.byteLength)}-${fileName}`;
    if (loadedForRef.current === key) return;
    loadedForRef.current = key;
    const t = setTimeout(() => {
      loadDoc(instanceRef.current, decryptedData, fileName);
    }, 100);
    return () => clearTimeout(t);
  }, [decryptedData, fileName]);

  return (
    <div className="w-full h-full min-h-0 flex flex-col" ref={containerRef} />
  );
};

export default DocumentViewer;
