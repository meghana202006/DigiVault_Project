import React, { createContext, useContext, useState, useCallback } from 'react';

const ViewFileContext = createContext(null);

export function ViewFileProvider({ children }) {
  const [viewingFile, setViewingFile] = useState(null);

  const openViewer = useCallback((file) => {
    if (file && file._id) setViewingFile(file);
  }, []);

  const closeViewer = useCallback(() => {
    setViewingFile(null);
  }, []);

  const value = { viewingFile, openViewer, closeViewer };
  return (
    <ViewFileContext.Provider value={value}>
      {children}
    </ViewFileContext.Provider>
  );
}

export function useViewFile() {
  const ctx = useContext(ViewFileContext);
  if (!ctx) throw new Error('useViewFile must be used within ViewFileProvider');
  return ctx;
}
