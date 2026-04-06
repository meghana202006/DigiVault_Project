import React, { memo, useMemo, useState } from 'react';
import UploadFileModal from './UploadFileModal';
import {
  useUploadSession,
  UPLOAD_ONE_AT_A_TIME_MESSAGE,
} from '../../context/UploadSessionContext';

const EmptyRecentFiles = memo(({ onUploadSuccess }) => {
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uploadState, setUploadState] = useState(null);
  const { activeUpload, isGlobalUploading, showUploadToast } = useUploadSession();

  const globalProgress = useMemo(() => {
    if (!activeUpload || activeUpload.status !== 'uploading') return null;
    return {
      status: 'uploading',
      progress: activeUpload.progress,
      stage: activeUpload.stage,
      name: activeUpload.name,
    };
  }, [activeUpload]);

  const displayState = uploadState || globalProgress;

  const handleOpenModal = () => {
    if (isGlobalUploading) {
      showUploadToast(UPLOAD_ONE_AT_A_TIME_MESSAGE, 'error');
      return;
    }
    setIsUploadModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsUploadModalOpen(false);
  };

  const handleUploadSuccess = (data) => {
    setUploadState({
      status: 'success',
      progress: 100,
      stage: 'Upload complete',
      name: data?.name || data?.originalName || uploadState?.name || 'File',
    });
    setTimeout(() => setUploadState(null), 1800);
    if (onUploadSuccess) onUploadSuccess(data);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setDragOver(true);
  };

  const handleDragLeave = () => {
    setDragOver(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (isGlobalUploading) {
      showUploadToast(UPLOAD_ONE_AT_A_TIME_MESSAGE, 'error');
      return;
    }
    handleOpenModal();
  };

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={handleOpenModal}
        onKeyDown={(e) => e.key === 'Enter' && handleOpenModal()}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`
          relative overflow-hidden rounded-2xl border-2 border-dashed text-center
          cursor-pointer transition-all duration-250 ease-out
          py-24 px-12 min-h-[320px] flex flex-col items-center justify-center
          bg-[radial-gradient(ellipse_80%_80%_at_50%_50%,rgba(34,211,238,0.12)_0%,rgba(34,211,238,0.04)_50%,transparent_70%)]
          before:absolute before:inset-0 before:content-[''] before:bg-[radial-gradient(ellipse_100%_100%_at_50%_50%,rgba(34,211,238,0.08)_0%,transparent_65%)] before:pointer-events-none
          shadow-[0_0_28px_rgba(34,211,238,0.12)]
          ${dragOver
            ? 'border-cyan-400 bg-cyan-400/15 shadow-[0_0_28px_rgba(34,211,238,0.18),inset_0_0_40px_rgba(34,211,238,0.08)]'
            : 'border-cyan-400/60 hover:border-cyan-400 hover:shadow-[0_0_32px_rgba(34,211,238,0.18)]'
          }
        `}
      >
        {/* Icon circle with pulse ring + cloud with float animation */}
        <div className="relative w-[100px] h-[100px] mx-auto mb-8 flex items-center justify-center rounded-full bg-cyan-400/15 border-2 border-cyan-400/40 shadow-[0_0_20px_rgba(34,211,238,0.2)] animate-pulse-ring">
          <svg
            className="w-14 h-14 text-cyan-300 animate-float-cloud shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
          </svg>
        </div>

        <h3 className="text-2xl font-medium text-white mb-3 font-[Syne] scale-y-125 inline-block">
          No files uploaded yet
        </h3>
        <p className="text-xl text-white/40 max-w-[380px] mx-auto mb-8 leading-relaxed">
          Once you upload files, they will appear here for quick access.
        </p>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenModal();
          }}
          className="inline-flex items-center gap-3 py-4 px-8 rounded-xl bg-gradient-to-r from-blue-500 to-cyan-400 text-white text-xl  tracking-wide shadow-lg shadow-blue-500/30 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-blue-500/40 transition-all duration-200"
        >
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          Upload your first file
        </button>

        <p className="mt-6 text-lg text-white/20 font-normal">
          or <span className="text-cyan-400/90">drag & drop</span> files here
        </p>

        {displayState && (
          <div className="mt-8 w-full max-w-[520px] text-left">
            <div className="flex items-center justify-between text-sm text-slate-200 mb-2">
              <span className="truncate pr-3">{displayState.name}</span>
              <span>{Math.max(0, Math.min(100, Math.round(displayState.progress || 0)))}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-700/70 overflow-hidden border border-cyan-500/20">
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out ${
                  displayState.status === 'error'
                    ? 'bg-red-500'
                    : displayState.status === 'success'
                      ? 'bg-emerald-500'
                      : 'bg-gradient-to-r from-blue-500 via-cyan-400 to-blue-500'
                }`}
                style={{ width: `${Math.max(2, Math.min(100, displayState.progress || 0))}%` }}
              />
            </div>
            <p className="text-xs text-slate-400 mt-2">{displayState.stage}</p>
          </div>
        )}
      </div>

      <UploadFileModal
        isOpen={isUploadModalOpen}
        onClose={handleCloseModal}
        onUploadSuccess={handleUploadSuccess}
      />
    </>
  );
});

export default EmptyRecentFiles;
