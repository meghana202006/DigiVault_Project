import React, { useRef, useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import SectionHeader from './shared/SectionHeader';
import FolderNavBar from './shared/FolderNavBar';
import EmptyTrashFolderState from './shared/EmptyTrashFolderState';
import EmptyTrashFileState from './shared/EmptyTrashFileState';
import { getTrashedFiles, restoreFile } from '../utils/fileApi';
import { getTrashedFolders, restoreFolder } from '../utils/folderApi';

/**
 * Trash — same section layout as Documents/Images (folders + files blocks).
 * Empty states use red / rose glow and trash icon. Backend wiring can be added later.
 */
function TrashSection() {
  const sectionRef = useRef(null);
  const folderPath = [];
  const [folders, setFolders] = useState([]);
  const [displayedFiles, setDisplayedFiles] = useState([]);
  const [loadingFolders, setLoadingFolders] = useState(true);
  const [loadingFiles, setLoadingFiles] = useState(true);

  const handleFolderNavigate = useCallback(() => {}, []);

  const fetchTrash = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const response = await getTrashedFiles();
      setDisplayedFiles(response?.files || []);
    } catch (e) {
      console.error('Trash fetch error:', e);
      setDisplayedFiles([]);
    } finally {
      setLoadingFiles(false);
    }
  }, []);
  const fetchTrashFolders = useCallback(async () => {
    setLoadingFolders(true);
    try {
      const response = await getTrashedFolders();
      setFolders(response?.folders || []);
    } catch (e) {
      console.error('Trash folders fetch error:', e);
      setFolders([]);
    } finally {
      setLoadingFolders(false);
    }
  }, []);

  useEffect(() => {
    fetchTrash();
    fetchTrashFolders();
  }, [fetchTrash, fetchTrashFolders]);

  useEffect(() => {
    const onCacheUpdated = () => {
      fetchTrash();
      fetchTrashFolders();
    };
    window.addEventListener('files:cache-updated', onCacheUpdated);
    return () => window.removeEventListener('files:cache-updated', onCacheUpdated);
  }, [fetchTrash, fetchTrashFolders]);

  const handleRestore = useCallback(async (file) => {
    try {
      await restoreFile(file._id);
      await fetchTrash();
    } catch (e) {
      alert(e.response?.data?.message || e.message || 'Restore failed');
    }
  }, [fetchTrash]);
  const handleRestoreFolder = useCallback(async (folder) => {
    try {
      await restoreFolder(folder._id);
      await fetchTrashFolders();
    } catch (e) {
      alert(e.response?.data?.message || e.message || 'Restore failed');
    }
  }, [fetchTrashFolders]);

  return (
    <div ref={sectionRef} className="relative w-full">
      <SectionHeader
        icon={Trash2}
        title="Trash"
        fileCount={displayedFiles.length}
        folderCount={folders.length}
        gradient="linear-gradient(135deg, #991B1B 0%, #DC2626 40%, #F87171 85%, #FECACA 100%)"
        glow="rgba(220, 38, 38, 0.35)"
        showActions={false}
        onNewFolderClick={() => {}}
        onUploadFileClick={() => {}}
      />

      <div className="mb-6">
        <FolderNavBar
          sectionName="Trash"
          path={folderPath}
          siblings={folders}
          onNavigate={handleFolderNavigate}
        />
      </div>

      <div className="flex flex-col">
        <h2 className="text-white text-[28px] font-medium mt-2">Folders Section</h2>
        {loadingFolders ? (
          <div className="mt-6 text-slate-400">Loading trashed folders...</div>
        ) : folders.length === 0 ? (
          <EmptyTrashFolderState />
        ) : (
          <div className="bg-slate-800/30 rounded-xl border border-white/[0.06] backdrop-blur-sm overflow-x-auto mt-6">
            <div className="min-w-[760px]">
              <div className="grid grid-cols-[1fr_220px_160px] items-center py-4 px-8 border-b border-white/[0.05] text-[16px] font-semibold uppercase tracking-wider text-slate-400">
                <span>Name</span>
                <span className="text-right">Deleted</span>
                <span className="text-right pr-2">Actions</span>
              </div>
              <div className="divide-y divide-white/[0.06]">
                {folders.map((folder) => (
                  <div key={folder._id} className="grid grid-cols-[1fr_220px_160px] items-center py-4 px-8">
                    <span className="text-white truncate">{folder.name}</span>
                    <span className="text-slate-400 text-sm text-right">
                      {folder.deletedAt ? new Date(folder.deletedAt).toLocaleString() : '-'}
                    </span>
                    <div className="text-right">
                      <button
                        type="button"
                        onClick={() => handleRestoreFolder(folder)}
                        className="px-4 py-2 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-sm font-semibold"
                      >
                        Restore
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <h2 className="text-white text-[28px] font-medium mt-10">Files Section</h2>
        {loadingFiles ? (
          <div className="mt-6 text-slate-400">Loading recently deleted files...</div>
        ) : displayedFiles.length === 0 ? (
          <EmptyTrashFileState />
        ) : (
          <div className="bg-slate-800/30 rounded-xl border border-white/[0.06] backdrop-blur-sm overflow-x-auto mt-6">
            <div className="min-w-[860px]">
              <div className="grid grid-cols-[1fr_120px_220px_160px] items-center py-4 px-8 border-b border-white/[0.05] text-[16px] font-semibold uppercase tracking-wider text-slate-400">
                <span>Name</span>
                <span className="text-right">Type</span>
                <span className="text-right">Deleted</span>
                <span className="text-right pr-2">Actions</span>
              </div>
              <div className="divide-y divide-white/[0.06]">
                {displayedFiles.map((file) => (
                  <div key={file._id} className="grid grid-cols-[1fr_120px_220px_160px] items-center py-4 px-8">
                    <span className="text-white truncate">{file.name || file.originalName}</span>
                    <span className="text-slate-400 text-sm text-right">{file.fileType || '-'}</span>
                    <span className="text-slate-400 text-sm text-right">
                      {file.deletedAt ? new Date(file.deletedAt).toLocaleString() : '-'}
                    </span>
                    <div className="text-right">
                      <button
                        type="button"
                        onClick={() => handleRestore(file)}
                        className="px-4 py-2 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-sm font-semibold whitespace-nowrap"
                      >
                        Restore
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default TrashSection;
