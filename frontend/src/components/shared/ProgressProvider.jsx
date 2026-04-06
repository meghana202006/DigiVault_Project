import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';

const ProgressContext = createContext();

export const ProgressProvider = ({ children }) => {
    // Stores progress as { fileId: { progress: number, stage: string, isSocketData: boolean } }
    const [uploads, setUploads] = useState({});

    /**
     * MANUAL UPDATE: Call this from your Axios/Fetch upload function.
     * Progress 0-100% (no backend WebSocket).
     */
    const updateLocalProgress = useCallback((fileId, percent) => {
        setUploads((prev) => ({
            ...prev,
            [fileId]: {
                progress: Math.round(percent),
                stage: percent >= 100 ? 'Complete' : 'Uploading...',
                isSocketData: false
            }
        }));
    }, []);

    // Clear completed uploads after delay so UI returns to normal
    useEffect(() => {
        const completed = Object.entries(uploads).filter(([, v]) => v?.progress >= 100);
        if (completed.length === 0) return;
        const t = setTimeout(() => {
            setUploads((prev) => {
                const next = { ...prev };
                completed.forEach(([id]) => delete next[id]);
                return next;
            });
        }, 2000);
        return () => clearTimeout(t);
    }, [uploads]);

    return (
        <ProgressContext.Provider value={{ uploads, updateLocalProgress }}>
            {children}
        </ProgressContext.Provider>
    );
};

export const useUploadProgress = () => useContext(ProgressContext);