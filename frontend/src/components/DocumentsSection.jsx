import React from 'react'
import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import SectionHeader from './shared/SectionHeader'
import { FileText, X, CheckCircle2 } from 'lucide-react'
import { useSearch } from '../context/SearchContext'
import { createPortal } from 'react-dom'
import UploadFileModal from './shared/UploadFileModal'
import CreateFolderModel from './shared/CreateFolderModel'
import FoldersList from './shared/FoldersList'
import FilesList from './shared/FilesList'
import EmptyFolderState from './shared/EmptyFolderState'
import EmptyFileState from './shared/EmptyFileState'
import FolderListSkeleton from './shared/FolderListSkeleton'
import FolderNavBar from './shared/FolderNavBar'
import { getFolders, deleteFolder } from '../utils/folderApi'
import { getFiles, deleteFile } from '../utils/fileApi'
import DeleteToast from './shared/DeleteToast'
import EditFileNameModal from './shared/EditFileNameModal'
import { useUploadSession, UPLOAD_ONE_AT_A_TIME_MESSAGE } from '../context/UploadSessionContext'
import { normalizeSectionType } from '../utils/sectionTypeHelper'

function DocumentsSection() {
  const { searchQuery } = useSearch()
  const [isCreateFolderModelActive, setIsCreateFolderModelActive] = useState(false)
  const [isUploadFileModalActive, setIsUploadFileModalActive] = useState(false)
  const [folders, setFolders] = useState([])
  const [isLoadingFolders, setIsLoadingFolders] = useState(true) // Start with true for instant display
  const [files, setFiles] = useState([])
  const [isLoadingFiles, setIsLoadingFiles] = useState(true) // Start with true for instant display
  const [deletingFolderId, setDeletingFolderId] = useState(null) // Track which folder is being deleted
  const [successToast, setSuccessToast] = useState(null) // Success toast state
  const [deleteToast, setDeleteToast] = useState(null) // Delete toast state
  const [pendingDelete, setPendingDelete] = useState(null) // Track pending file deletion
  const [editingFile, setEditingFile] = useState(null) // File being edited (name)
  const [editingFolder, setEditingFolder] = useState(null)
  const [folderPath, setFolderPath] = useState([]) // Current folder path: [] = root, [f1, f2] = inside f1/f2
  const sectionRef = useRef(null)
  const { getUploadRowForSection, isGlobalUploading, showUploadToast } = useUploadSession()
  const displayUploadingFiles = useMemo(() => {
    const row = getUploadRowForSection('Documents')
    return row ? [row] : []
  }, [getUploadRowForSection])

  const openUploadModal = useCallback(() => {
    if (isGlobalUploading) {
      showUploadToast(UPLOAD_ONE_AT_A_TIME_MESSAGE, 'error')
      return
    }
    setIsUploadFileModalActive(true)
  }, [isGlobalUploading, showUploadToast])

  const getUploadParentPath = useCallback(() => {
    if (!folderPath.length) return '';
    const currentFolder = folderPath[folderPath.length - 1];
    const remotePath = String(currentFolder?.remotePath || '').replace(/\\/g, '/');
    const parts = remotePath.split('/').filter(Boolean);
    // remotePath shape: /u_<uuid>/Documents[/nested/...]
    if (parts.length <= 2) return '';
    return parts.slice(2).join('/');
  }, [folderPath]);
  
  // Fetch folders from API (root when parentId is null, or children of parentId when inside a folder)
  const fetchFolders = useCallback(async (parentId = null) => {
    setIsLoadingFolders(true);
    try {
      const response = await getFolders('document', parentId ?? undefined);
      if (response && response.folders) {
        setFolders(response.folders);
      } else {
        setFolders([]);
      }
    } catch (error) {
      console.error('Error fetching folders:', error);
      setFolders([]);
    } finally {
      setIsLoadingFolders(false);
    }
  }, []);

  // Fetch files from API
  const fetchFiles = useCallback(async () => {
    setIsLoadingFiles(true);
    
    try {
      console.log('Fetching files from server...');
      const response = await getFiles('document');
      console.log('Files API response:', response);
      
      if (response && response.files) {
        console.log('Setting files:', response.files);
        setFiles(response.files);
      } else {
        console.warn('No files in response:', response);
        setFiles([]);
      }
    } catch (error) {
      console.error('Error fetching files:', error);
      console.error('Error details:', {
        message: error.message,
        response: error.response?.data,
        status: error.response?.status,
        code: error.code
      });
      
      // Only set empty array if it's a real error, not a network timeout that might retry
      if (error.code === 'ERR_NETWORK' || error.code === 'ECONNABORTED') {
        console.warn('Network error or timeout - keeping existing files if any');
        // Don't clear files on network errors, keep what we have
      } else {
        setFiles([]);
      }
    } finally {
      setIsLoadingFiles(false);
    }
  }, []);

  // Fetch files once on mount and when cache updates (files are filtered below by current folder)
  useEffect(() => {
    setIsLoadingFiles(true);
    fetchFiles();
  }, [fetchFiles]);

  // Fetch folders for current path: root when folderPath is empty, else children of current folder
  useEffect(() => {
    const parentId = folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null;
    fetchFolders(parentId);
  }, [folderPath, fetchFolders]);

  // Auto-reload file list periodically so it stays in sync (e.g. after changes from another tab or cache updates)
  const FILE_LIST_POLL_INTERVAL_MS = 30000; // 30 seconds
  useEffect(() => {
    const intervalId = setInterval(() => {
      fetchFiles();
    }, FILE_LIST_POLL_INTERVAL_MS);
    return () => clearInterval(intervalId);
  }, [fetchFiles]);

  // Auto-refresh when Redis is updated (e.g. after successful upload from any section)
  useEffect(() => {
    const onCacheUpdated = () => fetchFiles();
    window.addEventListener('files:cache-updated', onCacheUpdated);
    return () => window.removeEventListener('files:cache-updated', onCacheUpdated);
  }, [fetchFiles]);

  useEffect(() => {
    const onFinished = (e) => {
      const st = e.detail?.sectionType
      if (normalizeSectionType(st) !== 'Documents') return
      setSuccessToast({
        fileName: e.detail?.name || 'File',
        message: 'Upload complete'
      })
      setTimeout(() => setSuccessToast(null), 5000)
      fetchFiles()
    }
    window.addEventListener('vault-upload-finished', onFinished)
    return () => window.removeEventListener('vault-upload-finished', onFinished)
  }, [fetchFiles])

  // Handle folder creation success
  const handleFolderCreated = useCallback((newFolder) => {
    setFolders(prevFolders => [newFolder, ...prevFolders]);
    setIsCreateFolderModelActive(false);
    const parentId = folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null;
    setTimeout(() => fetchFolders(parentId), 500);
  }, [fetchFolders, folderPath]);

  // Files to show: at Documents root = only files at section root (not in any folder); inside folder = only files in that folder; else empty
  const displayedFiles = useMemo(() => {
    if (folderPath.length === 0) {
      // Documents root: show only files whose remotePath is directly under section (e.g. /u_xxx/Documents/file.pdf) — 3 segments
      const segments = (path) => (path || '').split('/').filter(Boolean);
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

  // Handle folder click: navigate into folder (add to path)
  const handleFolderClick = useCallback((folder) => {
    setFolderPath((prev) => [...prev, folder])
  }, [])

  // Handle folder navigation from FolderNavBar (back/forward/crumb/dropdown)
  const handleFolderNavigate = useCallback((newPath) => {
    setFolderPath(Array.isArray(newPath) ? newPath : [])
  }, [])

  // Handle folder deletion
  const handleFolderDelete = useCallback(async (folder) => {
    // Confirm deletion
    const confirmed = window.confirm(`Are you sure you want to delete the folder "${folder.name}"?\n\nThis will permanently delete the folder from:\n• Your account\n• Database\n• MEGA storage\n\nThis action cannot be undone.`);
    
    if (!confirmed) {
      return;
    }

    // Set loading state for this specific folder
    setDeletingFolderId(folder._id);

    try {
      await deleteFolder(folder._id);
      const pid = folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null;
      await fetchFolders(pid ?? undefined);
      await fetchFiles();
      console.log(`Folder "${folder.name}" deleted successfully from MEGA and database`);
    } catch (error) {
      console.error('Error deleting folder:', error);
      const errorMessage = error.response?.data?.message || error.message || 'Failed to delete folder. Please try again.';
      alert(`Error: ${errorMessage}`);
    } finally {
      setDeletingFolderId(null);
    }
  }, [fetchFolders, fetchFiles, folderPath]);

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

  const handleUploadSuccess = useCallback(() => {
    fetchFiles()
    setTimeout(() => fetchFiles(), 800)
    setTimeout(() => fetchFiles(), 2000)
  }, [fetchFiles])

  // Handle file deletion
  const handleFileDelete = useCallback((file) => {
    console.log('File delete requested:', file);
    const fileName = file.name || file.originalName || 'File';
    console.log('Setting delete toast with fileName:', fileName);
    // Show delete toast instead of confirmation dialog
    setDeleteToast({
      fileName: fileName,
      fileId: file._id
    });
    // Store pending delete
    setPendingDelete(file);
    console.log('Delete toast state set, pendingDelete set');
  }, []);

  // Confirm file deletion
  const confirmFileDelete = useCallback(async () => {
    if (!pendingDelete) return;

    const fileToDelete = pendingDelete;
    setPendingDelete(null);

    try {
      // Delete from backend (which deletes from MEGA and DB)
      await deleteFile(fileToDelete._id);
      
      // Remove file from the list on success
      //setFiles(prevFiles => prevFiles.filter(f => f._id !== fileToDelete._id));
      await fetchFiles();
      
      console.log(`File "${fileToDelete.name}" deleted successfully from MEGA and database`);
    } catch (error) {
      console.error('Error deleting file:', error);
      const errorMessage = error.response?.data?.message || error.message || 'Failed to delete file. Please try again.';
      alert(`Error: ${errorMessage}`);
    }
  }, [pendingDelete]);

  // Undo file deletion
  const undoFileDelete = useCallback(() => {
    setPendingDelete(null);
    setDeleteToast(null);
  }, []);
  
  return (
    <div ref={sectionRef} className="relative w-full">
      <SectionHeader 
        icon={FileText} 
        title="Documents" 
        fileCount={displayedFiles.length} 
        folderCount={folders.length} 
        gradient="linear-gradient(135deg, #1565C0, #3B9EFF)"
        glow="rgba(59,158,255,0.4)"
        onNewFolderClick={() => setIsCreateFolderModelActive(true)} 
        onUploadFileClick={openUploadModal}
      />

      {/* Smart folder navigation: breadcrumbs, back/forward, sibling dropdown, path pill */}
      <div className="mb-6">
        <FolderNavBar
          sectionName="Documents"
          path={folderPath}
          siblings={folders}
          onNavigate={handleFolderNavigate}
        />
      </div>
      
        <div className='flex flex-col'>
        {/* Folders Section - Always visible */}
        <h2 className='text-white text-[28px] font-medium mt-2'>Folders Section</h2>
        
        {/* Folders Container */}
        {isLoadingFolders ? (
          <FolderListSkeleton count={3} />
        ) : folders.length > 0 ? (
          <div className='bg-slate-800/30 rounded-lg border border-slate-700/50 mt-6'>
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
        
        {/* Files Section - Always visible */}
        <h2 className='text-white text-[28px] font-medium mt-10'>Files Section</h2>
        
        {/* Files Container */}
        {isLoadingFiles ? (
          <FolderListSkeleton count={3} />
        ) : (displayedFiles.length > 0 || displayUploadingFiles.length > 0) ? (
          <div className='bg-slate-800/30 rounded-lg border border-slate-700/50 mt-6'>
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
        sectionType="document"
        parentId={folderPath.length > 0 ? folderPath[folderPath.length - 1]._id : null}
        onFolderCreated={handleFolderCreated}
      />
      <UploadFileModal
        isOpen={isUploadFileModalActive}
        onClose={() => setIsUploadFileModalActive(false)}
        onUploadSuccess={handleUploadSuccess}
        containerRef={sectionRef}
        sectionType="document"
        parentPath={getUploadParentPath()}
      />

      {/* Success Toast - Top Centered */}
      {successToast && createPortal(
        <div className="fixed top-6 left-1/2 transform -translate-x-1/2 z-[10001] animate-upload-slideIn">
          <div className="bg-[#1a2332] border-2 border-[#48bb78] rounded-xl p-4 shadow-2xl min-w-[320px] max-w-[420px] relative overflow-hidden">
            <div className="flex items-center gap-3">
              <p className="text-white font-medium text-base flex-1 text-center">
                <span className="truncate block" title={successToast.fileName}>
                  {successToast.fileName}
                </span>
                <span className="text-sm text-[#94a3b8]"> – {successToast.message || 'Upload complete'}</span>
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

      {/* Delete Toast - Top Centered */}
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
  )
}

export default DocumentsSection