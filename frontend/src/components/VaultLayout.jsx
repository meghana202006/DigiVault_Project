import React from 'react'
import { useState, useCallback, useEffect, useRef } from 'react';
import useUser from './hooks/useUser';
import { ViewFileProvider, useViewFile } from '../context/ViewFileContext';
import { SearchProvider } from '../context/SearchContext';
import { VaultProvider, useVault } from '../context/VaultContext';
import { UploadSessionProvider } from '../context/UploadSessionContext';
import NavigationPanel from './NavigationPanel';
import VaultHeader from './shared/VaultHeader';
import SearchBar from './shared/SearchBar';
import FileViewer from './shared/FileViewer';
import ProfileSettingsModal from '../components/shared/ProfileSettingsModal';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';

function VaultLayoutContent() {
    const { user, loading, refetch } = useUser();
    const location = useLocation();
    const navigate = useNavigate();
    const { viewingFile } = useViewFile();
    const { isUnlocked, lockVault, lockTimerRef } = useVault();
    const contentRef = useRef(null);

    const handleLogout = useCallback(() => {
        localStorage.removeItem('accessToken');
        navigate('/login');
    }, [navigate]);

    useEffect(() => {
      if (contentRef.current) {
        contentRef.current.scrollTop = 0;
      }
    }, [location.pathname]);

    useEffect(() => {
      const inPrivateSection = location.pathname.startsWith('/vault/private');
      if (inPrivateSection) {
        if (lockTimerRef.current) {
          clearTimeout(lockTimerRef.current);
          lockTimerRef.current = null;
        }
        return;
      }
      if (!isUnlocked) return;
      lockTimerRef.current = setTimeout(() => {
        lockVault();
      }, 5000);
      return () => {
        if (lockTimerRef.current) {
          clearTimeout(lockTimerRef.current);
          lockTimerRef.current = null;
        }
      };
    }, [location.pathname, isUnlocked, lockVault, lockTimerRef]);

    const isViewingFile = Boolean(viewingFile);

    return (
    <>
    {loading && user ? (
    <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    ):(
        <>
        <div className="min-h-screen w-full">
          <div className={`grid min-h-screen transition-[grid-template-columns] duration-300 ease-out ${isViewingFile ? 'grid-cols-[0_1fr]' : 'grid-cols-[320px_1fr]'}`}>
            {/* Left Side Panel - shrinks to 0 when viewing a file */}
            <div className={`overflow-hidden transition-all duration-300 ${isViewingFile ? 'w-0 min-w-0' : ''}`}>
              <NavigationPanel />
            </div>
            {/* Right Content Area */}
            <main className="relative bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 h-screen overflow-hidden min-w-0">
              {isViewingFile ? (
                <div className="h-full w-full relative">
                  <FileViewer />
                </div>
              ) : (
              <div 
                ref={contentRef}
                className="relative z-10 p-8 h-full overflow-y-auto overflow-x-hidden max-w-full smooth-scroll"
              >
                <VaultHeader user={user} onProfileClick={() => navigate(`${location.pathname}#profile`)} />
                <SearchBar/>
                <div className="section-enter">
                  <Outlet/>
                </div>
              </div>
              )}
            </main>
            <ProfileSettingsModal
              user={user}
              onLogout={handleLogout}
              onUserUpdated={refetch}
            />
          </div>
        </div>
        </>
    )}
    </>
  );
}

function VaultLayout() {
  return (
    <ViewFileProvider>
      <SearchProvider>
        <VaultProvider>
          <UploadSessionProvider>
            <VaultLayoutContent />
          </UploadSessionProvider>
        </VaultProvider>
      </SearchProvider>
    </ViewFileProvider>
  );
}

export default VaultLayout