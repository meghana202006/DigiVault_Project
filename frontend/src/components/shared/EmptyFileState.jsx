import React, { useState } from 'react';

import emptyFile from '../../assets/no-file2.gif';

export default function EmptyFileState({ onUploadClick }) {
  const [dragOver, setDragOver] = useState(false);

  const handleOpenUpload = () => {
    onUploadClick?.();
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
    handleOpenUpload();
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleOpenUpload}
      onKeyDown={(e) => e.key === 'Enter' && handleOpenUpload()}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`
        relative overflow-hidden rounded-2xl border-2 border-dashed text-center
        cursor-pointer transition-all duration-250 ease-out
        py-16 px-8 min-h-[260px] flex flex-col items-center justify-center mt-6
        bg-[radial-gradient(ellipse_80%_80%_at_50%_50%,rgba(34,211,238,0.12)_0%,rgba(34,211,238,0.04)_50%,transparent_70%)]
        before:absolute before:inset-0 before:content-[''] before:bg-[radial-gradient(ellipse_100%_100%_at_50%_50%,rgba(34,211,238,0.08)_0%,transparent_65%)] before:pointer-events-none
        shadow-[0_0_28px_rgba(34,211,238,0.12)]
        ${dragOver
          ? 'border-cyan-400 bg-cyan-400/15 shadow-[0_0_28px_rgba(34,211,238,0.18),inset_0_0_40px_rgba(34,211,238,0.08)]'
          : 'border-cyan-400/60 hover:border-cyan-400 hover:shadow-[0_0_32px_rgba(34,211,238,0.18)]'
        }
      `}
    >
      {/* NoFile icon - circle glow, slightly larger image */}
      <div className="relative mx-auto mb-6 flex items-center justify-center rounded-full bg-cyan-400/10 border-2 border-cyan-400/40 p-5 shadow-[0_0_24px_rgba(34,211,238,0.25)]">
        <img src={emptyFile} alt="No files" className="w-44 h-44 object-contain sm:w-56 sm:h-56" />
      </div>

      <h3 className="text-2xl font-medium text-white mb-3 font-[Syne] scale-y-125 inline-block">
        No files uploaded yet
      </h3>
      <p className="text-xl text-white/40 max-w-[380px] mx-auto mb-6 leading-relaxed">
        Once you upload files, they will appear here for quick access.
      </p>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleOpenUpload();
        }}
        className="inline-flex items-center gap-3 py-4 px-8 rounded-xl bg-gradient-to-r from-blue-500 to-cyan-400 text-white text-xl tracking-wide shadow-lg shadow-blue-500/30 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-blue-500/40 transition-all duration-200"
      >
        <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
        Upload your first file
      </button>

      <p className="mt-4 text-lg text-white/20 font-normal">
        or <span className="text-cyan-400/90">drag & drop</span> files here
      </p>
    </div>
  );
}
