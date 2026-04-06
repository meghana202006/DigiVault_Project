import React, { memo, useMemo, useState, useEffect, useRef } from 'react';
import {
  formatFileSize,
  formatFileDate,
  getFileIcon,
  getFileTypeLabel,
  getFileTypeColor,
  getFileExtension,
  getFileTypeGlowBarClass,
  getFileTypeBadgeClass,
} from '../../utils/fileHelpers';
import { Eye, Trash2, Edit2, Download, Loader2, Check, X } from 'lucide-react';
import { useViewFile } from '../../context/ViewFileContext';
import { downloadDecryptedToFileStream } from '../../utils/megaHelpers/downloadStream';
import { downloadDecryptedFile } from '../../utils/megaHelpers/streamDecryption';

const UPLOAD_BAR_TRANSITION = 'width 0.55s cubic-bezier(0.22, 1, 0.36, 1)';

const FileListItem = memo(function FileListItem({
  file,
  isUploading,
  uploadProgress,
  uploadStage,
  uploadStatus,
  onDelete,
  onEdit,
  onDownloadSuccess,
  index = 0,
}) {
  const { openViewer } = useViewFile();
  const [downloading, setDownloading] = useState(false);
  const [activeBtn, setActiveBtn] = useState(null);
  const [clickedAction, setClickedAction] = useState(null);
  const [actionsVisible, setActionsVisible] = useState(false);
  const rowRef = useRef(null);

  useEffect(() => {
    if (!actionsVisible) return;
    const handleClickOutside = (e) => {
      if (rowRef.current && !rowRef.current.contains(e.target)) {
        setActionsVisible(false);
        setClickedAction(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [actionsVisible]);

  const handleDownload = async () => {
    if (!file?._id || downloading) return;
    setDownloading(true);
    const filename = file.name || file.originalName || 'download';
    try {
      await downloadDecryptedToFileStream(file._id, filename, file.mimeType);
      onDownloadSuccess?.(filename);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (err?.message?.includes('showSaveFilePicker') || err?.message?.includes('Stream-to-disk')) {
        try {
          await downloadDecryptedFile(file._id, filename, file.mimeType);
          onDownloadSuccess?.(filename);
        } catch (fallbackErr) {
          console.error('[FileListItem] Download failed:', fallbackErr);
        }
      } else {
        console.error('[FileListItem] Download failed:', err);
      }
    } finally {
      setDownloading(false);
    }
  };

  const fileData = useMemo(() => {
    if (!file) return null;
    if (isUploading) {
      return {
        IconComponent: getFileIcon(file?.fileType || 'document'),
        category: 'Uploading...',
        fileSize: formatFileSize(file?.size || 0),
        fileDate: uploadStage || 'Preparing...',
        fileName: file?.name || 'Unknown file',
        fileIconColor: 'from-cyan-500/80 to-blue-500/80',
        ext: getFileExtension(file?.name || file?.originalName),
        glowBarClass: 'bg-cyan-500 shadow-[0_0_8px_rgba(6,182,212,0.6)]',
        badgeClass: 'bg-cyan-500',
      };
    }
    const fileType = file?.fileType?.toLowerCase() || 'document';
    return {
      IconComponent: getFileIcon(fileType),
      category: getFileTypeLabel(file?.fileType),
      fileSize: formatFileSize(file?.size),
      fileDate: formatFileDate(file?.createdAt),
      fileName: file?.name || file?.originalName || 'Unknown file',
      fileIconColor: getFileTypeColor(file?.fileType),
      ext: getFileExtension(file?.name || file?.originalName),
      glowBarClass: getFileTypeGlowBarClass(file?.fileType),
      badgeClass: getFileTypeBadgeClass(file?.fileType),
    };
  }, [file?.fileType, file?.size, file?.createdAt, file?.name, file?.originalName, isUploading, uploadStage]);

  if (!fileData) return null;
  const { IconComponent, category, fileSize, fileDate, fileName, fileIconColor, ext, glowBarClass, badgeClass } = fileData;

  return (
    <div
      ref={rowRef}
      onClick={() => !isUploading && setActionsVisible(true)}
      className={`group grid grid-cols-[auto_100px_180px_160px] gap-4 gap-x-25 items-center py-6 px-6 pr-18 border-b border-white/[0.04] bg-transparent hover:bg-white/[0.035] transition-colors duration-200 cursor-default relative overflow-hidden ${!isUploading ? 'cursor-pointer' : ''} ${isUploading ? 'pb-12' : ''}`}
      style={{ animationDelay: `${index * 0.07}s` }}
    >
      {/* Left glow line on hover or when actions visible */}
      <div
        className={`absolute left-0 top-[20%] bottom-[20%] w-0.5 rounded-sm transition-opacity duration-250 ${glowBarClass} ${actionsVisible ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
        aria-hidden
      />

      {/* Name: icon + name + subtitle */}
      <div className="flex items-center gap-4 min-w-0">
        <div className={`relative flex-shrink-0 w-[52px] h-[52px] rounded-xl flex items-center justify-center bg-gradient-to-r ${fileIconColor} ${isUploading ? 'animate-pulse' : ''}`}>
          {isUploading && uploadStatus === 'uploading' ? (
            <Loader2 className="w-7 h-7 text-white animate-spin" />
          ) : isUploading && uploadStatus === 'success' ? (
            <Check className="w-7 h-7 text-white" />
          ) : isUploading && uploadStatus === 'error' ? (
            <X className="w-7 h-7 text-white" />
          ) : (
            <IconComponent className="w-7 h-7 text-white" />
          )}
          {ext && (
            <span className={`absolute -bottom-1 -right-1 text-[8px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded text-white ${badgeClass}`}>
              {ext}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[19px] font-semibold text-slate-200 group-hover:text-white overflow-hidden text-ellipsis whitespace-nowrap transition-colors">
            {fileName}
          </div>
          <div className="text-[12px] text-white/25 mt-0.5">
            {ext ? `${ext.toUpperCase()} file` : category}
          </div>
        </div>
      </div>

      {/* Size — narrow column, right-aligned */}
      <div className="text-[16px] text-slate-300 font-normal text-right pr-1 truncate" title={fileSize}>{fileSize}</div>

      {/* Modified — narrow column, right-aligned */}
      <div className="text-[16px] text-slate-300 font-normal text-right pr-1 truncate" title={fileDate}>{fileDate}</div>

      {/* Action buttons — visible on hover or when row is clicked */}
      {isUploading && (
        <div className="absolute bottom-3 left-6 right-6 z-[1]">
          <div className="h-[5px] w-full rounded-full bg-slate-800/90 overflow-hidden ring-1 ring-cyan-500/10">
            <div
              className={`h-full rounded-full will-change-[width] ${
                uploadStatus === 'error'
                  ? 'bg-red-500'
                  : uploadStatus === 'success'
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                    : 'bg-gradient-to-r from-blue-500 via-cyan-400 to-blue-500'
              }`}
              style={{
                width: `${Math.max(uploadStatus === 'success' ? 100 : 3, Math.min(100, Math.round(uploadProgress || 0)))}%`,
                transition: UPLOAD_BAR_TRANSITION,
              }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="truncate min-w-0">
              {uploadStatus === 'success'
                ? 'Complete'
                : uploadStatus === 'error'
                  ? 'Failed'
                  : uploadStage || 'Preparing...'}
            </span>
            <span className="tabular-nums shrink-0 text-slate-500">
              {formatFileSize(file?.size || 0)}
              {uploadStatus === 'success'
                ? ' · uploaded'
                : uploadStatus === 'error'
                  ? ' · failed'
                  : ` · ${Math.max(0, Math.min(100, Math.round(uploadProgress || 0)))}%`}
            </span>
          </div>
        </div>
      )}

      {!isUploading && (
        <div
          className={`flex items-center gap-2 transition-all duration-300 ease-out flex-shrink-0 ${
            actionsVisible ? 'translate-x-0 opacity-100 pointer-events-auto' : 'translate-x-[60px] opacity-0 pointer-events-none group-hover:translate-x-0 group-hover:opacity-100 group-hover:pointer-events-auto'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => { setClickedAction('view'); openViewer(file); }}
            onMouseEnter={() => setActiveBtn('view')}
            onMouseLeave={() => setActiveBtn(null)}
            className={`w-12 h-12 cursor-pointer rounded-lg flex items-center justify-center border-2 transition-all duration-150 flex-shrink-0 ${
              activeBtn === 'view' || clickedAction === 'view'
                ? 'border-cyan-400 bg-cyan-400/15 text-cyan-400 -translate-y-0.5 scale-105 shadow-[0_4px_14px_rgba(34,211,238,0.25)]'
                : 'border-white/[0.07] bg-white/[0.04] text-white/45 hover:border-cyan-400/40 hover:bg-cyan-400/10 hover:text-cyan-400'
            }`}
            aria-label="View"
            title="View"
          >
            <Eye className="w-5.5 h-5.5" />
          </button>
          <button
            type="button"
            onClick={() => { setClickedAction('edit'); onEdit?.(file); }}
            onMouseEnter={() => setActiveBtn('edit')}
            onMouseLeave={() => setActiveBtn(null)}
            className={`w-12 h-12 cursor-pointer rounded-lg flex items-center justify-center border-2 transition-all duration-150 flex-shrink-0 ${
              activeBtn === 'edit' || clickedAction === 'edit'
                ? 'border-yellow-400 bg-yellow-400/15 text-yellow-400 -translate-y-0.5 scale-105 shadow-[0_4px_14px_rgba(250,204,21,0.25)]'
                : 'border-white/[0.07] bg-white/[0.04] text-white/45 hover:border-yellow-400/40 hover:bg-yellow-400/10 hover:text-yellow-400'
            }`}
            aria-label="Edit"
            title="Edit"
          >
            <Edit2 className="w-5.5 h-5.5" />
          </button>
          <button
            type="button"
            onClick={() => { setClickedAction('download'); handleDownload(); }}
            disabled={downloading}
            onMouseEnter={() => setActiveBtn('download')}
            onMouseLeave={() => setActiveBtn(null)}
            className={`w-12 h-12 cursor-pointer rounded-lg flex items-center justify-center border-2 transition-all duration-150 flex-shrink-0 disabled:opacity-60 disabled:cursor-not-allowed ${
              activeBtn === 'download' || clickedAction === 'download'
                ? 'border-green-400 bg-green-400/15 text-green-400 -translate-y-0.5 scale-105 shadow-[0_4px_14px_rgba(74,222,128,0.25)]'
                : 'border-white/[0.07] bg-white/[0.04] text-white/45 hover:border-green-400/40 hover:bg-green-400/10 hover:text-green-400'
            }`}
            aria-label="Download"
            title="Download"
          >
            {downloading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5.5 h-5.5" />}
          </button>
          <button
            type="button"
            onClick={() => { setClickedAction('delete'); onDelete?.(file); }}
            onMouseEnter={() => setActiveBtn('delete')}
            onMouseLeave={() => setActiveBtn(null)}
            className={`w-12 h-12 cursor-pointer rounded-lg flex items-center justify-center border-2 transition-all duration-150 flex-shrink-0 ${
              activeBtn === 'delete' || clickedAction === 'delete'
                ? 'border-red-400 bg-red-400/15 text-red-400 -translate-y-0.5 scale-105 shadow-[0_4px_14px_rgba(248,113,113,0.25)]'
                : 'border-white/[0.07] bg-white/[0.04] text-white/45 hover:border-red-400/40 hover:bg-red-400/10 hover:text-red-400'
            }`}
            aria-label="Delete"
            title="Delete"
          >
            <Trash2 className="w-5.5 h-5.5" />
          </button>
        </div>
      )}
    </div>
  );
});

export default FileListItem;
