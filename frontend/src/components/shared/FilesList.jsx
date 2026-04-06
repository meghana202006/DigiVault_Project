import React, { useMemo } from 'react';
import FileListItem from './FileListItem';

function matchesFileSearch(file, query) {
  if (!query || !query.trim()) return true;
  const q = query.trim().toLowerCase();
  const name = (file.name || file.originalName || '').toLowerCase();
  return name.includes(q);
}

const FilesList = ({ files, uploadingFiles = [], onFileDelete, onFileEdit, onDownloadSuccess, searchQuery = '' }) => {
  const allFiles = useMemo(() => [
    ...uploadingFiles.map(upload => ({
      _id: `upload-${upload.id}`,
      name: upload.name,
      size: upload.size,
      fileType: upload.sectionType?.toLowerCase() || 'document',
      isUploading: true,
      uploadProgress: upload.progress,
      uploadStage: upload.stage,
      uploadStatus: upload.status
    })),
    ...(files || [])
  ], [files, uploadingFiles]);

  if (allFiles.length === 0) {
    return null;
  }

  return (
    // <div className="bg-slate-800/30 rounded-xl border border-white/[0.06] overflow-hidden backdrop-blur-sm">
    <div className="bg-slate-800/30 rounded-xl border border-white/[0.06] backdrop-blur-sm overflow-x-auto">
    {/* This inner div ensures that on very small screens (like mobile), 
        the table doesn't "squish" below 800px; it will scroll horizontally instead.
    */}
    <div className="min-w-[800px]">
      {/* Column headers — matched perfectly to the FileListItem grid */}
      <div className="grid grid-cols-[auto_100px_180px_160px] gap-4 gap-x-33 items-center py-4 px-10 border-b border-white/[0.05] text-[16px] font-semibold uppercase tracking-wider text-slate-400">
  <span className="text-left">Name</span>
  <span className="text-right">Size</span>
  <span className="text-right">Modified</span>
  <span className="text-right pr-10">Actions</span>
</div>
      
      <div className="divide-y divide-white/[0.06]">
        {allFiles.map((file, index) => {
          const matches = matchesFileSearch(file, searchQuery);
          return (
            <div
              key={file._id}
              className={`search-filter-item overflow-hidden transition-all duration-300 ease-out ${
                matches
                  ? 'opacity-100 max-h-[280px]'
                  : 'opacity-0 max-h-0 min-h-0 py-0 pointer-events-none'
              }`}
            >
              <FileListItem
                file={file}
                index={index}
                isUploading={file.isUploading}
                uploadProgress={file.uploadProgress}
                uploadStage={file.uploadStage}
                uploadStatus={file.uploadStatus}
                onDelete={onFileDelete}
                onEdit={onFileEdit}
                onDownloadSuccess={onDownloadSuccess}
              />
            </div>
          );
        })}
      </div>
    </div>
    </div>
  );
};

export default FilesList;
