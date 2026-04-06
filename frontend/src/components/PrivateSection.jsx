import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import SectionHeader from './shared/SectionHeader';
import { Lock, X, CheckCircle2 } from 'lucide-react';
import { useSearch } from '../context/SearchContext';
import { createPortal } from 'react-dom';
import UploadFileModal from './shared/UploadFileModal';
import CreateFolderModel from './shared/CreateFolderModel';
import FoldersList from './shared/FoldersList';
import FilesList from './shared/FilesList';
import EmptyFolderState from './shared/EmptyFolderState';
import EmptyFileState from './shared/EmptyFileState';
import FolderListSkeleton from './shared/FolderListSkeleton';
import FolderNavBar from './shared/FolderNavBar';
import { getFolders, deleteFolder } from '../utils/folderApi';
import { getFiles, deleteFile } from '../utils/fileApi';
import DeleteToast from './shared/DeleteToast';
import EditFileNameModal from './shared/EditFileNameModal';
import { useUploadSession, UPLOAD_ONE_AT_A_TIME_MESSAGE } from '../context/UploadSessionContext';
import { normalizeSectionType } from '../utils/sectionTypeHelper';

function PrivateSection() {
  const { searchQuery } = useSearch();
  const [isCreateFolderModelActive, setIsCreateFolderModelActive] = useState(false);
  const [isUploadFileModalActive, setIsUploadFileModalActive] = useState(false);
  const [folders, setFolders] = useState([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(true);
  const [files, setFiles] = useState([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(true);
  const [deletingFolderId, setDeletingFolderId] = useState(null);
  const [successToast, setSuccessToast] = useState(null);
  const [deleteToast, setDeleteToast] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [editingFile, setEditingFile] = useState(null);
  const [editingFolder, setEditingFolder] = useState(null);
  const [folderPath, setFolderPath] = useState([]);
  const sectionRef = useRef(null);
  const { getUploadRowForSection, isGlobalUploading, showUploadToast } = useUploadSession();
  const displayUploadingFiles = useMemo(() => {
    const row = getUploadRowForSection('Private');
    return row ? [row] : [];
  }, [getUploadRowForSection]);

  const openUploadModal = useCallback(() => {
    if (isGlobalUploading) {
      showUploadToast(UPLOAD_ONE_AT_A_TIME_MESSAGE, 'error');
      return;
    }
    setIsUploadFileModalActive(true);
  }, [isGlobalUploading, showUploadToast]);

  const fetchFolders = useCallback(async (parentId = null) => {
    setIsLoadingFolders(true);
    try {
      const response = await getFolders('private', parentId ?? undefined);
      if (response && response.folders) {
        setFolders(response.folders);
      } else {
        setFolders([]);
      }
    } catch (error) {
      console.error('Error fetching private folders:', error);
      setFolders([]);
    } finally {
      setIsLoadingFolders(false);
    }
  }, []);

  const fetchFiles = useCallback(async () => {
    setIsLoadingFiles(true);
    try {
      const response = await getFiles('private');
      if (response && response.files) {
        setFiles(response.files);
      } else {
        setFiles([]);
      }
    } catch (error) {
      console.error('Error fetching private files:', error);
      if (error.code !== 'ERR_NETWORK' && error.code !== 'ECONNABORTED') {
        setFiles([]);
      }
    } finally {
      setIsLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    setIsLoadingFiles(true);
    fetchFiles();
  }, [fetchFiles]);

  useEffect(() => {
    const parentId = folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null;
    fetchFolders(parentId);
  }, [folderPath, fetchFolders]);

  const FILE_LIST_POLL_INTERVAL_MS = 30000;
  useEffect(() => {
    const intervalId = setInterval(() => fetchFiles(), FILE_LIST_POLL_INTERVAL_MS);
    return () => clearInterval(intervalId);
  }, [fetchFiles]);

  useEffect(() => {
    const onCacheUpdated = () => fetchFiles();
    window.addEventListener('files:cache-updated', onCacheUpdated);
    return () => window.removeEventListener('files:cache-updated', onCacheUpdated);
  }, [fetchFiles]);

  useEffect(() => {
    const onFinished = (e) => {
      if (normalizeSectionType(e.detail?.sectionType) !== 'Private') return;
      setSuccessToast({
        fileName: e.detail?.name || 'File',
        message: 'Upload complete',
      });
      setTimeout(() => setSuccessToast(null), 5000);
      fetchFiles();
    };
    window.addEventListener('vault-upload-finished', onFinished);
    return () => window.removeEventListener('vault-upload-finished', onFinished);
  }, [fetchFiles]);

  const handleFolderCreated = useCallback((newFolder) => {
    setFolders((prev) => [newFolder, ...prev]);
    setIsCreateFolderModelActive(false);
    const parentId = folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null;
    setTimeout(() => fetchFolders(parentId), 500);
  }, [fetchFolders, folderPath]);

  const displayedFiles = useMemo(() => {
    if (folderPath.length === 0) {
      const segments = (remotePath) => (remotePath || '').split('/').filter(Boolean);
      return files.filter((f) => segments(f.remotePath).length === 3);
    }
    const currentFolder = folderPath[folderPath.length - 1];
    const folderPrefix = (currentFolder.remotePath || '').replace(/\/+$/, '') + '/';
    return files.filter((f) => {
      const rp = f.remotePath || '';
      if (!rp.startsWith(folderPrefix)) return false;
      const after = rp.slice(folderPrefix.length);
      return after !== '' && !after.includes('/');
    });
  }, [files, folderPath]);

  const getUploadParentPath = useCallback(() => {
    if (!folderPath.length) return '';
    const currentFolder = folderPath[folderPath.length - 1];
    const remotePath = String(currentFolder?.remotePath || '').replace(/\\/g, '/');
    const parts = remotePath.split('/').filter(Boolean);
    if (parts.length <= 2) return '';
    return parts.slice(2).join('/');
  }, [folderPath]);

  const handleFolderClick = useCallback((folder) => {
    setFolderPath((prev) => [...prev, folder]);
  }, []);
  const handleFolderNavigate = useCallback((newPath) => {
    setFolderPath(Array.isArray(newPath) ? newPath : []);
  }, []);

  const handleFolderEdit = useCallback((folder) => {
    setEditingFolder(folder);
  }, []);

  const handleRenameModalClose = useCallback(() => {
    setEditingFile(null);
    setEditingFolder(null);
  }, []);

  const handleRenameSuccess = useCallback(
    (updated) => {
      setEditingFile(null);
      setEditingFolder(null);
      if (updated && updated.sectionType && updated._id) {
        setFolderPath((prev) =>
          prev.map((p) =>
            p._id === updated._id ? { ...p, name: updated.name, remotePath: updated.remotePath } : p
          )
        );
      }
      const pid = folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null;
      fetchFolders(pid ?? undefined);
      fetchFiles();
    },
    [folderPath, fetchFolders, fetchFiles]
  );

  const handleFolderDelete = useCallback(async (folder) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete the private folder "${folder.name}"?\n\n` +
      'This will permanently delete the folder and its contents. This action cannot be undone.'
    );
    if (!confirmed) return;

    setDeletingFolderId(folder._id);
    try {
      await deleteFolder(folder._id);
      const pid = folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null;
      await fetchFolders(pid ?? undefined);
      await fetchFiles();
    } catch (error) {
      console.error('Error deleting private folder:', error);
      alert(error.response?.data?.message || error.message || 'Failed to delete folder.');
    } finally {
      setDeletingFolderId(null);
    }
  }, [fetchFolders, fetchFiles, folderPath]);

  const handleUploadSuccess = useCallback(() => {
    fetchFiles();
    setTimeout(() => fetchFiles(), 800);
    setTimeout(() => fetchFiles(), 2000);
  }, [fetchFiles]);

  const handleFileDelete = useCallback((file) => {
    const fileName = file.name || file.originalName || 'File';
    setDeleteToast({ fileName, fileId: file._id });
    setPendingDelete(file);
  }, []);

  const confirmFileDelete = useCallback(async () => {
    if (!pendingDelete) return;
    const fileToDelete = pendingDelete;
    setPendingDelete(null);
    try {
      await deleteFile(fileToDelete._id);
      await fetchFiles();
    } catch (error) {
      console.error('Error deleting private file:', error);
      alert(error.response?.data?.message || error.message || 'Failed to delete file.');
    }
  }, [pendingDelete, fetchFiles]);

  const undoFileDelete = useCallback(() => {
    setPendingDelete(null);
    setDeleteToast(null);
  }, []);

  return (
    <div ref={sectionRef} className="relative w-full">
      <SectionHeader
        icon={Lock}
        title="Private"
        fileCount={displayedFiles.length}
        folderCount={folders.length}
        gradient="linear-gradient(135deg, #B45309, #FBBF24)"
        glow="rgba(251,191,36,0.4)"
        onNewFolderClick={() => setIsCreateFolderModelActive(true)}
        onUploadFileClick={openUploadModal}
      />
      <div className="mb-6">
        <FolderNavBar
          sectionName="Private"
          path={folderPath}
          siblings={folders}
          onNavigate={handleFolderNavigate}
        />
      </div>

      <div className="flex flex-col">
        <h2 className="text-white text-[28px] font-medium mt-2">Private folders</h2>
        {isLoadingFolders ? (
          <FolderListSkeleton count={3} />
        ) : folders.length > 0 ? (
          <div className="bg-slate-800/30 rounded-lg border border-slate-700/50 mt-6">
            <FoldersList
              folders={folders}
              onFolderClick={handleFolderClick}
              onFolderEdit={handleFolderEdit}
              onFolderDelete={handleFolderDelete}
              deletingFolderId={deletingFolderId}
              searchQuery={searchQuery}
            />
          </div>
        ) : (
          <EmptyFolderState onCreateFolder={() => setIsCreateFolderModelActive(true)} />
        )}

        <h2 className="text-white text-[28px] font-medium mt-10">Private files</h2>
        {isLoadingFiles ? (
          <FolderListSkeleton count={3} />
        ) : displayedFiles.length > 0 || displayUploadingFiles.length > 0 ? (
          <div className="bg-slate-800/30 rounded-lg border border-slate-700/50 mt-6">
            <FilesList
              files={displayedFiles}
              uploadingFiles={displayUploadingFiles}
              onFileDelete={handleFileDelete}
              onFileEdit={(file) => setEditingFile(file)}
              onDownloadSuccess={(fileName) => {
                setSuccessToast({ fileName, message: 'Downloaded successfully!' });
                setTimeout(() => setSuccessToast(null), 4000);
              }}
              searchQuery={searchQuery}
            />
          </div>
        ) : (
          <EmptyFileState onUploadClick={openUploadModal} />
        )}
      </div>

      <EditFileNameModal
        file={editingFile}
        folder={editingFolder}
        isOpen={Boolean(editingFile || editingFolder)}
        onClose={handleRenameModalClose}
        onSuccess={handleRenameSuccess}
      />

      <CreateFolderModel
        isActive={isCreateFolderModelActive}
        onClose={() => setIsCreateFolderModelActive(false)}
        containerRef={sectionRef}
        sectionType="private"
        parentId={folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null}
        onFolderCreated={handleFolderCreated}
      />

      <UploadFileModal
        isOpen={isUploadFileModalActive}
        onClose={() => setIsUploadFileModalActive(false)}
        onUploadSuccess={handleUploadSuccess}
        sectionType="private"
        parentPath={getUploadParentPath()}
      />

      {successToast &&
        createPortal(
          <div className="fixed top-6 left-1/2 transform -translate-x-1/2 z-[10001] animate-upload-slideIn">
            <div className="bg-[#1a2332] border-2 border-[#48bb78] rounded-xl p-4 shadow-2xl min-w-[320px] max-w-[420px] relative overflow-hidden">
              <div className="flex items-center gap-3">
                <p className="text-white font-medium text-base flex-1 text-center">
                  <span className="truncate block" title={successToast.fileName}>
                    {successToast.fileName}
                  </span>
                  <span className="text-sm text-[#94a3b8]">
                    {' '}
                    {successToast.message || 'uploaded successfully!'}
                  </span>
                </p>
                <CheckCircle2 className="w-6 h-6 text-[#48bb78] flex-shrink-0" strokeWidth={2.5} />
                <button
                  onClick={() => setSuccessToast(null)}
                  className="text-[#94a3b8] hover:text-white transition-colors flex-shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {deleteToast && (
        <DeleteToast
          fileName={deleteToast.fileName}
          onConfirm={confirmFileDelete}
          onUndo={undoFileDelete}
          onClose={() => setDeleteToast(null)}
          duration={5000}
        />
      )}
    </div>
  );
}

export default PrivateSection;

