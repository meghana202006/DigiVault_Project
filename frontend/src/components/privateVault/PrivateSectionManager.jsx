import React, { useState, useEffect } from 'react';
import { useHashRoute } from '../hooks/useHashRoute';
import SecurePrivateModal from './steps/SecurePrivateModal';
import UnlockPrivateStep from './steps/UnlockPrivateStep';
import PrivateSection from '../PrivateSection';
import { getVaultStatus } from '../../utils/vaultApi';
import { useVault } from '../../context/VaultContext';

/**
 * Wraps the Private Section. Checks vault status on mount and uses hash to show
 * Setup (#setup-private) or Unlock (#unlock-private). When the user enters a valid
 * password in Unlock, onSuccess runs: hash is cleared and unlockVault() is called,
 * so PrivateSection (files/folders content) is rendered. Uses VaultContext for lock/unlock state.
 */
function PrivateSectionManager() {
  const { step, close, navigation } = useHashRoute();
  const { isUnlocked, unlockVault, lockVault } = useVault();
  const [hasVaultSet, setHasVaultSet] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const checkVaultStatus = async () => {
      setStatusLoading(true);
      try {
        const data = await getVaultStatus();
        if (!cancelled) {
          setHasVaultSet(Boolean(data.hasPrivateVault));
          if (!window.location.hash && !isUnlocked) {
            navigation(data.hasPrivateVault ? '#unlock-private' : '#setup-private');
          }
        }
      } catch (err) {
        if (!cancelled) {
          setHasVaultSet(false);
          if (!window.location.hash && !isUnlocked) {
            navigation('#setup-private');
          }
        }
      } finally {
        if (!cancelled) setStatusLoading(false);
      }
    };
    checkVaultStatus();
    return () => { cancelled = true; };
  }, [navigation, isUnlocked]);

  if (statusLoading && hasVaultSet === null) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="w-8 h-8 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      {isUnlocked ? (
        <>
          <div className="flex items-center justify-end gap-2 mb-4">
            <button
              type="button"
              onClick={() => lockVault()}
              className="px-4 py-2 rounded-xl bg-slate-700/80 border border-slate-500/50 text-slate-300 font-medium hover:bg-slate-600/80 transition-colors"
            >
              Lock Private Section
            </button>
          </div>
          <PrivateSection />
        </>
      ) : (
        <div className="flex flex-col items-center justify-center min-h-[40vh] text-slate-400">
          <p className="text-lg">Please unlock the private section to view files.</p>
          {!step && (
            <button
              type="button"
              onClick={() => navigation(hasVaultSet ? '#unlock-private' : '#setup-private')}
              className="mt-4 px-5 py-2.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-400 font-medium hover:bg-amber-500/30 transition-colors"
            >
              {hasVaultSet ? 'Unlock' : 'Set up'} Private Section
            </button>
          )}
        </div>
      )}

      {step && (
        <div className="fixed inset-0 z-50 flex justify-center items-center p-4">
          <div
            className="absolute inset-0 bg-gray-900/80 backdrop-blur-md"
            onClick={close}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full flex justify-center items-center max-w-2xl">
            {step === 'setup-private' && (
              <SecurePrivateModal
                embedded
                onSuccess={() => {
                  setHasVaultSet(true);
                  navigation('#unlock-private');
                }}
                onClose={close}
              />
            )}
            {step === 'unlock-private' && (
              <UnlockPrivateStep
                onSuccess={() => {
                  close();
                  unlockVault();
                }}
                onForgot={() => navigation('#forgot-private-password')}
                onClose={close}
              />
            )}
            {step === 'forgot-private-password' && (
              <div className="bg-slate-900 rounded-2xl border border-slate-600 p-8 text-center max-w-md">
                <p className="text-slate-300 mb-4">
                  Forgot private password flow can be added here (e.g. reset via account password or support).
                </p>
                <button
                  type="button"
                  onClick={() => navigation('#unlock-private')}
                  className="text-amber-400 hover:text-amber-300 font-medium"
                >
                  Back to Unlock
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default PrivateSectionManager;
