import React, { useState, useCallback, useEffect } from 'react'
import { Clock, CheckCircle2, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import useUser from './hooks/useUser';
import UploadFileModal from './shared/UploadFileModal';
import RecentFiles from './shared/RecentFiles';
import StorageOverviewSection from './shared/StorageOverviewSection';
import axiosInstance from '../utils/axiosInstance';
import { DEFAULT_STORAGE_QUOTA_GB } from '../utils/storageConstants';
import { useUploadSession, UPLOAD_ONE_AT_A_TIME_MESSAGE } from '../context/UploadSessionContext';

function Dashboard() {
  const { user, loading } = useUser();
  const { isGlobalUploading, showUploadToast } = useUploadSession();
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [successToast, setSuccessToast] = useState(null);
  const [recentFilesRefreshTrigger, setRecentFilesRefreshTrigger] = useState(0);
  const [activeSection , setActiveSection] = useState('Dashboard');
  const [storageData, setStorageData] = useState({
    Documents: { storage: 0, usageBytes: 0, lastUpdated: null },
    Images: { storage: 0, usageBytes: 0, lastUpdated: null },
    Audio: { storage: 0, usageBytes: 0, lastUpdated: null },
    Videos: { storage: 0, usageBytes: 0, lastUpdated: null },
    Private: { storage: 0, usageBytes: 0, lastUpdated: null },
    Trash: { storage: 0, usageBytes: 0, lastUpdated: null }
  });
  const [globalUsedGB, setGlobalUsedGB] = useState(null);

  // Fetch storage from backend (storage-stats: MongoDB aggregation + Redis cache)
  const calculateStorage = useCallback(async () => {
    try {
      const response = await axiosInstance.get('/files/storage-stats');
      const data = response.data;
      if (typeof data?.totalUsedGB === 'number') {
        setGlobalUsedGB(data.totalUsedGB);
      }
      if (Array.isArray(data?.sections)) {
        const gb = 1024 * 1024 * 1024;
        const overview = {
          Documents: { storage: 0, usageBytes: 0, lastUpdated: null },
          Images: { storage: 0, usageBytes: 0, lastUpdated: null },
          Audio: { storage: 0, usageBytes: 0, lastUpdated: null },
          Videos: { storage: 0, usageBytes: 0, lastUpdated: null },
          Private: { storage: 0, usageBytes: 0, lastUpdated: null },
          Trash: { storage: 0, usageBytes: 0, lastUpdated: null }
        };
        data.sections.forEach((s) => {
          if (overview[s.name] !== undefined) {
            const bytes = Number(s.usage) || 0;
            overview[s.name] = {
              storage: bytes / gb,
              usageBytes: bytes,
              lastUpdated: null
            };
          }
        });
        setStorageData(overview);
      }
    } catch (error) {
      console.error('Error fetching storage stats:', error);
    }
  }, []);
  
  const handleUploadSuccess = useCallback((data) => {
    console.log('Upload successful:', data);
    setSuccessToast({ fileName: data?.name || 'File' });
    setTimeout(() => setSuccessToast(null), 4000);
    calculateStorage();
    setRecentFilesRefreshTrigger((t) => t + 1);
  }, [calculateStorage]);

  const handleSetActiveSection = useCallback((section) => {
    setActiveSection(section);
  }, []);

  const handleCloseModal = useCallback(() => {
    setIsUploadModalOpen(false);
  }, []);

  const handleOpenModal = useCallback(() => {
    if (isGlobalUploading) {
      showUploadToast(UPLOAD_ONE_AT_A_TIME_MESSAGE, 'error');
      return;
    }
    setIsUploadModalOpen(true);
  }, [isGlobalUploading, showUploadToast]);
  
  useEffect(() => {
    if (!user?._id && !user?.id) return;
    calculateStorage();
  }, [calculateStorage, user?._id, user?.id]);

  // Refetch storage when files change (upload/delete) so Total Storage and section cards stay in sync
  useEffect(() => {
    const onCacheUpdated = () => calculateStorage();
    window.addEventListener('files:cache-updated', onCacheUpdated);
    return () => window.removeEventListener('files:cache-updated', onCacheUpdated);
  }, [calculateStorage]);
  
  return (
    <>
             <main>
             <div
          className={`flex items-center gap-2.5 mb-4 transition-all duration-500 ease-out delay-200 mt-10 
            `}
           >
            <div className="w-0.5 h-[18px] rounded-full bg-gradient-to-b from-[#8B3CF7] to-[#E8409A] shrink-0" />
            <span className="text-3xl text-slate-200 font-medium">
            Storage Overview
        </span>
      </div>
              <div className='container mx-auto px-15 py-5 w-full'>
             
                <StorageOverviewSection
                  storageData={storageData}
                  totalGB={DEFAULT_STORAGE_QUOTA_GB}
                  globalUsedGB={globalUsedGB}
                />
              </div>

                {/* Recent Files Section */}
                <div className='flex flex-col mt-10 px-5'>
                  <div className='flex items-center gap-4 mt-2'>
                    <Clock className='w-8 h-8 text-cyan-500'/>
                    <h2 className='text-white text-[28px] font-medium'>Recent Files</h2>
                  </div>
                  
                  {/* Files Container */}
                  <div className='mt-5'>
                    <RecentFiles
                    onUploadSuccessWithData={handleUploadSuccess}
                    onDownloadSuccess={(fileName) => {
                      setSuccessToast({ fileName, message: 'Downloaded successfully!' });
                      setTimeout(() => setSuccessToast(null), 4000);
                    }}
                    refreshTrigger={recentFilesRefreshTrigger}
                  />
                  </div>
                </div>
                 
                <div className='h-8'></div>
              
            </main>
            <UploadFileModal
        isOpen={isUploadModalOpen}
        onClose={handleCloseModal}
        onUploadSuccess={handleUploadSuccess}
      />

      {/* Success Toast - when upload completes from Dashboard/Recent Files */}
      {successToast && createPortal(
        <div className="fixed top-6 left-1/2 transform -translate-x-1/2 z-[10001] animate-upload-slideIn">
          <div className="bg-[#1a2332] border-2 border-[#48bb78] rounded-xl p-4 shadow-2xl min-w-[320px] max-w-[420px] relative overflow-hidden">
            <div className="flex items-center gap-3">
              <p className="text-white font-medium text-base flex-1 text-center">
                <span className="truncate block" title={successToast.fileName}>{successToast.fileName}</span>
                <span className="text-sm text-[#94a3b8]"> {successToast.message || 'uploaded successfully!'}</span>
              </p>
              <CheckCircle2 className="w-6 h-6 text-[#48bb78] flex-shrink-0" strokeWidth={2.5} />
              <button onClick={() => setSuccessToast(null)} className="text-[#94a3b8] hover:text-white transition-colors flex-shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
          </>
    )
}

export default Dashboard;
