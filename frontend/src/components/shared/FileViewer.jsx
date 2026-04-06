import React, { useState, useEffect, useRef } from 'react';
import { X, Loader2, AlertCircle, Maximize2, Download, Play } from 'lucide-react';
import { useViewFile } from '../../context/ViewFileContext';
import { getDecryptedBlob } from '../../utils/megaHelpers/streamDecryptionOptimal2';
import { getDecryptedBlobParallel } from '../../utils/megaHelpers/streamDecryptionParallel';
import DocumentViewer from './DocumentViewer';
import StreamVideoPlayerPlyr from './StreamVideoPlayerPlyr';
import AudioPlayerViewer from './AudioPlayerViewer';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const DOC_MIME = 'application/msword';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const PPT_MIME = 'application/vnd.ms-powerpoint';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XLS_MIME = 'application/vnd.ms-excel';

/** For files > 5MB (any type): use streamEncryptedRangeController2 + parallel decryption. For ≤5MB: streamEncryptedFromMegaController. */
const LARGE_FILE_THRESHOLD_BYTES = 5 * 1024 * 1024;
function shouldUseRangeForLargeFile(size) {
  const s = Number(size);
  return Number.isFinite(s) && s > LARGE_FILE_THRESHOLD_BYTES;
}

/** Map audio file extension to correct MIME so browser treats blob as audio, not video */
const AUDIO_EXT_TO_MIME = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  wma: 'audio/x-ms-wma',
  opus: 'audio/opus',
  amr: 'audio/amr',
  '3ga': 'audio/3gpp',
};

function FileViewer() {
  const { viewingFile, closeViewer } = useViewFile();
  const [blobUrl, setBlobUrl] = useState(null);
  const [officeBlob, setOfficeBlob] = useState(null);
  const [officeFileName, setOfficeFileName] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [forceVideoBlob, setForceVideoBlob] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const revokedRef = useRef(false);
  const containerRef = useRef(null);

  const isVideo = viewingFile && ((viewingFile.fileType === 'video') || (viewingFile.mimeType?.startsWith('video/')));

  /** Close viewer and clear video pipeline so next open gets a clean connection */
  const handleCloseViewer = () => {
    if (isVideo && viewingFile?._id && typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_DECRYPT_CONTEXT', fileId: viewingFile._id });
    }
    closeViewer();
  };

  useEffect(() => {
    if (!viewingFile || !isVideo) setForceVideoBlob(false);
  }, [viewingFile?._id, isVideo]);

  const handleLoadFullVideo = () => {
    setError(null);
    setForceVideoBlob(true);
  };

  const handleDownloadVideo = async () => {
    if (!viewingFile?._id || downloading) return;
    setDownloading(true);
    setError(null);
    try {
      let blob;
      if (shouldUseRangeForLargeFile(viewingFile?.size)) {
        try {
          blob = await getDecryptedBlobParallel(viewingFile._id);
        } catch {
          blob = await getDecryptedBlob(viewingFile._id);
        }
      } else {
        blob = await getDecryptedBlob(viewingFile._id);
      }
      const mime = viewingFile.mimeType || 'video/mp4';
      const url = URL.createObjectURL(new Blob([blob], { type: mime }));
      const a = document.createElement('a');
      a.href = url;
      a.download = viewingFile.name || viewingFile.originalName || 'video.mp4';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err?.message || 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  const toggleFullScreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch((err) => {
        console.error('Error enabling fullscreen:', err.message);
      });
    } else {
      document.exitFullscreen();
    }
  };

  useEffect(() => {
    if (!viewingFile) {
      setBlobUrl(null);
      setOfficeBlob(null);
      setOfficeFileName(null);
      setError(null);
      setForceVideoBlob(false);
      return;
    }

    if (isVideo) return;

    let objectUrl = null;
    revokedRef.current = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      setOfficeBlob(null);
      setOfficeFileName(null);
      try {
        let blob;
        if (shouldUseRangeForLargeFile(viewingFile?.size)) {
          try {
            blob = await getDecryptedBlobParallel(viewingFile._id);
          } catch {
            blob = await getDecryptedBlob(viewingFile._id);
          }
        } else {
          blob = await getDecryptedBlob(viewingFile._id);
        }
        if (revokedRef.current) return;
        let mimeType = viewingFile.mimeType || 'application/octet-stream';
        const name = viewingFile.name || viewingFile.originalName || '';
        if ((viewingFile.fileType === 'video' || name.toLowerCase().endsWith('.mp4')) && mimeType === 'application/octet-stream') {
          mimeType = 'video/mp4';
        }
        if ((viewingFile.fileType === 'audio' || viewingFile.mimeType?.startsWith('audio/')) && (!mimeType || mimeType === 'application/octet-stream')) {
          const ext = name.split('.').pop()?.toLowerCase();
          mimeType = (ext && AUDIO_EXT_TO_MIME[ext]) || viewingFile.mimeType || 'audio/mpeg';
        }
        const displayBlob = blob.type && blob.type !== 'application/octet-stream' ? blob : new Blob([blob], { type: mimeType });
        const isWord = mimeType === DOCX_MIME || mimeType === DOC_MIME || /\.(docx?|doc)$/i.test(name);
        const isPptx = mimeType === PPTX_MIME || mimeType === PPT_MIME || /\.(pptx?|ppt)$/i.test(name);
        const isExcel = mimeType === XLSX_MIME || mimeType === XLS_MIME || /\.(xlsx?|xls)$/i.test(name);

        if (isWord || isPptx || isExcel) {
          if (revokedRef.current) return;
          setBlobUrl(null);
          setOfficeBlob(displayBlob);
          setOfficeFileName(name || 'document');
        } else {
          objectUrl = URL.createObjectURL(displayBlob);
          setBlobUrl(objectUrl);
        }
      } catch (err) {
        if (!revokedRef.current) {
          setError(err?.message || 'Failed to load file');
        }
      } finally {
        if (!revokedRef.current) setLoading(false);
      }
    };

    load();
    return () => {
      revokedRef.current = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [viewingFile?._id, isVideo]);

  if (!viewingFile) return null;

  const isImage = (viewingFile.fileType === 'image') || (viewingFile.mimeType?.startsWith('image/'));
  const isAudio = (viewingFile.fileType === 'audio') || (viewingFile.mimeType?.startsWith('audio/'));
  const isPdf = viewingFile.mimeType === 'application/pdf' || viewingFile.name?.toLowerCase().endsWith('.pdf');
  const isWord = viewingFile.mimeType === DOCX_MIME || viewingFile.mimeType === DOC_MIME ||
    /\.(docx?|doc)$/i.test(viewingFile.name || viewingFile.originalName || '');
  const isPptx = viewingFile.mimeType === PPTX_MIME || viewingFile.mimeType === PPT_MIME ||
    /\.(pptx?|ppt)$/i.test(viewingFile.name || viewingFile.originalName || '');
  const isExcel = viewingFile.mimeType === XLSX_MIME || viewingFile.mimeType === XLS_MIME ||
    /\.(xlsx?|xls)$/i.test(viewingFile.name || viewingFile.originalName || '');
  const isOfficeDoc = (isWord || isPptx || isExcel) && officeBlob != null;

  /* Full-screen music player for audio (covers entire screen with controls) */
  if (isAudio && blobUrl && !error) {
    return (
      <AudioPlayerViewer
        src={blobUrl}
        fileName={viewingFile.name || viewingFile.originalName || 'Audio'}
        onClose={handleCloseViewer}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[9999] flex flex-col bg-slate-950"
    >
      {/* Top bar: title + fullscreen (video only) + close */}
      <div className="flex-shrink-0 flex items-center justify-between px-4 py-3 bg-slate-900/90 border-b border-slate-700/50">
        <span className="text-white font-medium truncate max-w-[70%]" title={viewingFile.name || viewingFile.originalName}>
          {viewingFile.name || viewingFile.originalName || 'File'}
        </span>
        <div className="flex items-center gap-2">
          {isVideo && (
            <button
              type="button"
              onClick={toggleFullScreen}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 transition-colors"
              title="Fullscreen"
              aria-label="Toggle fullscreen"
            >
              <Maximize2 className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleCloseViewer}
            className="flex items-center justify-center w-10 h-10 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 transition-colors"
            aria-label="Close viewer"
          >
            <X className="w-6 h-6" />
          </button>
        </div>
      </div>

      {/* Content area */}
      <div className="flex-1 relative flex items-center justify-center min-h-0 overflow-hidden">
        {loading && (
          <div className="flex flex-col items-center gap-4 text-cyan-400">
            <Loader2 className="w-12 h-12 animate-spin" />
            <span>Decrypting and loading…</span>
          </div>
        )}

        {error && !loading && (
          <div className="flex flex-col items-center gap-4 text-red-400 max-w-md text-center">
            <AlertCircle className="w-12 h-12" />
            <span>{error}</span>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {isVideo && (
                <>
                  <button
                    type="button"
                    onClick={handleLoadFullVideo}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium"
                  >
                    <Play className="w-4 h-4" />
                    Load full video
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadVideo}
                    disabled={downloading}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-600 hover:bg-slate-500 text-white font-medium disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    {downloading ? 'Preparing…' : 'Download video'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleCloseViewer}
                className="px-4 py-2 rounded-lg bg-slate-700 text-white hover:bg-slate-600"
              >
                Close
              </button>
            </div>
          </div>
        )}

        {((blobUrl || officeBlob || (isVideo && viewingFile)) && !error) && (
          <div className="w-full h-full flex items-center justify-center min-h-0 overflow-auto p-4">
            {isImage && (
              <img
                src={blobUrl}
                alt={viewingFile.name || viewingFile.originalName || ''}
                className="max-w-full max-h-full object-contain rounded-lg"
              />
            )}
            {isVideo && (
              <div className="w-full h-full flex flex-col items-center justify-center bg-black overflow-hidden gap-3">
                <StreamVideoPlayerPlyr
                  key={viewingFile._id}
                  file={viewingFile}
                  onLoading={(val) => setLoading(val)}
                  onError={(val) => setError(val)}
                  className="rounded-lg shadow-xl"
                />
                <a
                  href="#"
                  onClick={(e) => {
                    e.preventDefault();
                    handleDownloadVideo();
                  }}
                  className="text-sm text-slate-400 hover:text-cyan-400 transition-colors"
                >
                  Download video
                </a>
              </div>
            )}
            {/* Word, PowerPoint & Excel: Apryse WebViewer */}
            {isOfficeDoc && (
              <div className="w-full h-full min-h-0 flex flex-col" key={viewingFile._id}>
                <DocumentViewer
                  decryptedData={officeBlob}
                  fileName={officeFileName}
                  onError={(msg) => setError(msg)}
                />
              </div>
            )}
            {/* PDF and other documents: iframe (skip Word, PPTX, Excel) */}
            {(isPdf || (viewingFile.fileType === 'document' || viewingFile.fileType === 'private') && !isWord && !isPptx && !isExcel) && !isImage && !isVideo && !isAudio && !isOfficeDoc && (
              <iframe
                src={blobUrl}
                title={viewingFile.name || viewingFile.originalName || 'Document'}
                className="w-full h-full min-h-[70vh] rounded-lg border-0 bg-white flex-1"
              />
            )}
            {/* Fallback: offer download */}
            {!isImage && !isVideo && !isAudio && !isOfficeDoc && viewingFile.fileType !== 'document' && viewingFile.fileType !== 'private' && !isPdf && (
              <div className="flex flex-col items-center gap-4 text-slate-300">
                <p className="text-sm">Preview not available for this file type.</p>
                <a
                  href={blobUrl}
                  download={viewingFile.name || viewingFile.originalName || 'download'}
                  className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium"
                >
                  Download file
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default FileViewer;
