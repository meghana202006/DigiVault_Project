import React, { memo , useState , useEffect, useCallback } from 'react'
import EmptyRecentFiles from './EmptyRecentFiles';
import FilesList from './FilesList';
import EditFileNameModal from './EditFileNameModal';
import DeleteToast from './DeleteToast';
import axiosInstance from '../../utils/axiosInstance';
import { useSearchOptional } from '../../context/SearchContext';
import { deleteFile } from '../../utils/fileApi';

const RecentFiles = memo(function RecentFiles({
  onUploadSuccessWithData,
  onDownloadSuccess,
  refreshTrigger = 0,
  sectionId = null
}) {
  const { searchQuery } = useSearchOptional();
  const [files , setFiles] = useState([]);
  const [loading , setLoading] = useState(true);
  const [editingFile, setEditingFile] = useState(null);
  const [deleteToast, setDeleteToast] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);

  const fetchRecentFiles = useCallback(async () => {
    try {
      setLoading(true);
      const params = { limit: 10, _: Date.now() };
      if (sectionId) {
        params.section = sectionId;
      }
      
      const res = await axiosInstance.get("/files/recent", { params });
      setFiles(res.data?.files || []);
    } catch (err) {
      console.error("Error fetching recent files:", err);
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, [sectionId]);

  // 1. Initial Load and Refresh Trigger Logic
  useEffect(() => {
    fetchRecentFiles();
  }, [fetchRecentFiles, refreshTrigger]);

  // Event listener for cache updates (e.g. from upload/delete in same tab)
  useEffect(() => {
    const onCacheUpdated = () => fetchRecentFiles();
    window.addEventListener('files:cache-updated', onCacheUpdated);
    return () => window.removeEventListener('files:cache-updated', onCacheUpdated);
  }, [fetchRecentFiles]);

  const handleFileDelete = useCallback((file) => {
    const fileName = file?.name || file?.originalName || 'File';
    setDeleteToast({ fileName, fileId: file._id });
    setPendingDelete(file);
  }, []);

  const confirmFileDelete = useCallback(async () => {
    if (!pendingDelete) return;
    const fileToDelete = pendingDelete;
    setPendingDelete(null);
    setDeleteToast(null);
    try {
      await deleteFile(fileToDelete._id);
      await fetchRecentFiles();
    } catch (err) {
      console.error('Error deleting file:', err);
      const msg = err?.response?.data?.message || err?.message || 'Failed to delete file.';
      setDeleteToast(null);
      if (typeof window !== 'undefined') window.alert(msg);
    }
  }, [pendingDelete, fetchRecentFiles]);

  const undoFileDelete = useCallback(() => {
    setPendingDelete(null);
    setDeleteToast(null);
  }, []);

  if (loading) return null;
 

  if (files.length === 0) {
    return (
      <EmptyRecentFiles
        onUploadSuccess={(data) => {
          fetchRecentFiles();
          onUploadSuccessWithData?.(data);
        }}
      />
    );
  }

  return (
    <>
      <EditFileNameModal
        file={editingFile}
        isOpen={Boolean(editingFile)}
        onClose={() => setEditingFile(null)}
        onSuccess={() => { setEditingFile(null); fetchRecentFiles(); }}
      />
      <FilesList
        files={files}
        searchQuery={searchQuery}
        onFileDelete={handleFileDelete}
        onFileEdit={(file) => setEditingFile(file)}
        onDownloadSuccess={onDownloadSuccess}
      />
      {deleteToast && (
        <DeleteToast
          fileName={deleteToast.fileName}
          onConfirm={confirmFileDelete}
          onUndo={undoFileDelete}
          onClose={() => { setDeleteToast(null); setPendingDelete(null); }}
          duration={5000}
        />
      )}
    </>
  );
});

export default RecentFiles