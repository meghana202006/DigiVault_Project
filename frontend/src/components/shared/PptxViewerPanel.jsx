import React, { useEffect, useRef, useState, useCallback } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { PPTXViewer } from 'pptxviewjs';

/**
 * Renders a PowerPoint (.pptx) presentation using pptxviewjs.
 * Accepts ArrayBuffer from decrypted blob; provides prev/next and slide counter.
 */
function PptxViewerPanel({ arrayBuffer, onError }) {
  const canvasRef = useRef(null);
  const viewerRef = useRef(null);
  const [slideIndex, setSlideIndex] = useState(0);
  const [totalSlides, setTotalSlides] = useState(0);
  const [navDisabled, setNavDisabled] = useState(false);

  const goPrev = useCallback(async () => {
    const v = viewerRef.current;
    const canvas = canvasRef.current;
    if (!v || navDisabled) return;
    setNavDisabled(true);
    try {
      await v.previousSlide(canvas);
      setSlideIndex(v.getCurrentSlideIndex());
    } finally {
      setNavDisabled(false);
    }
  }, [navDisabled]);

  const goNext = useCallback(async () => {
    const v = viewerRef.current;
    const canvas = canvasRef.current;
    if (!v || navDisabled) return;
    setNavDisabled(true);
    try {
      await v.nextSlide(canvas);
      setSlideIndex(v.getCurrentSlideIndex());
    } finally {
      setNavDisabled(false);
    }
  }, [navDisabled]);

  useEffect(() => {
    if (!arrayBuffer) return;

    let cancelled = false;
    let viewer = null;

    const init = async () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        if (!cancelled) onError?.('Viewer canvas not ready.');
        return;
      }

      try {
        viewer = new PPTXViewer({ canvas });
        viewerRef.current = viewer;

        viewer.on('loadStart', () => {
          if (!cancelled) setTotalSlides(0);
        });
        viewer.on('loadComplete', (data) => {
          if (cancelled) return;
          const count = data?.slideCount ?? 0;
          setTotalSlides(count);
          setSlideIndex(0);
        });
        viewer.on('loadError', (err) => {
          if (!cancelled) onError?.(err?.message || 'Failed to load presentation');
        });
        viewer.on('slideChanged', (index) => {
          if (!cancelled) setSlideIndex(index);
        });

        await viewer.loadFile(arrayBuffer);
        if (cancelled) return;

        const count = viewer.getSlideCount();
        if (count === 0) {
          onError?.('Presentation has no slides.');
          return;
        }
        await viewer.render(canvas);
      } catch (err) {
        if (!cancelled) {
          console.error('[PptxViewer]', err);
          onError?.(err?.message || 'Failed to load presentation');
        }
      }
    };

    // Defer two frames so canvas ref is set and layout is ready (avoids null 'presentation' in pptxviewjs)
    const raf1 = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!cancelled) init();
      });
    });

    return () => {
      cancelled = true;
      viewerRef.current = null;
      cancelAnimationFrame(raf1);
      if (viewer && typeof viewer.destroy === 'function') {
        try {
          viewer.destroy();
        } catch (_) {}
      }
    };
  }, [arrayBuffer, onError]);

  return (
    <div className="w-full h-full flex flex-col bg-slate-900 rounded-lg overflow-hidden">
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 bg-slate-800/50">
        <canvas
          ref={canvasRef}
          className="max-w-full max-h-full shadow-2xl rounded-lg bg-white"
          style={{ maxHeight: 'calc(100vh - 120px)' }}
        />
      </div>
      {totalSlides > 0 && (
        <div className="flex-shrink-0 flex items-center justify-center gap-4 py-3 px-4 bg-slate-900/90 border-t border-slate-700/50">
          <button
            type="button"
            onClick={goPrev}
            disabled={navDisabled || slideIndex <= 0}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-700/50 disabled:opacity-40 disabled:pointer-events-none transition-colors"
            aria-label="Previous slide"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <span className="text-slate-300 text-sm font-medium tabular-nums">
            Slide {slideIndex + 1} of {totalSlides}
          </span>
          <button
            type="button"
            onClick={goNext}
            disabled={navDisabled || slideIndex >= totalSlides - 1}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-700/50 disabled:opacity-40 disabled:pointer-events-none transition-colors"
            aria-label="Next slide"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        </div>
      )}
    </div>
  );
}

export default PptxViewerPanel;
