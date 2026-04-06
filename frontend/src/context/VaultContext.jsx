import React, { createContext, useContext, useState, useCallback, useMemo, useRef } from 'react';
import axiosInstance from '../utils/axiosInstance';

const VaultContext = createContext();

export const VaultProvider = ({ children }) => {
  const [isUnlocked, setIsUnlocked] = useState(false);
  const lockTimerRef = useRef(null);

  const lockVault = useCallback(async () => {
    try {
      await axiosInstance.post('/vault/lock');
    } finally {
      setIsUnlocked(false);
      if (lockTimerRef.current) clearTimeout(lockTimerRef.current);
    }
  }, []);

  const unlockVault = useCallback(() => {
    setIsUnlocked(true);
    if (lockTimerRef.current) clearTimeout(lockTimerRef.current);
  }, []);

  const value = useMemo(
    () => ({
      isUnlocked,
      unlockVault,
      lockVault,
      lockTimerRef,
    }),
    [isUnlocked, unlockVault, lockVault]
  );

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
};

export const useVault = () => {
  const ctx = useContext(VaultContext);
  if (!ctx) {
    throw new Error('useVault must be used within a VaultProvider');
  }
  return ctx;
};
