import React, { useState, useEffect, useCallback, useRef } from 'react';
import ModalContainer from './ModalContainer';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
import ProfileTab from './ProfileComponents.jsx/ProfileTab';
import SecurityTab from './ProfileComponents.jsx/SecurityTab';
import SettingsTab from './ProfileComponents.jsx/SettingsTab';
import { User, Shield, Settings, LogOut, Loader2 } from 'lucide-react';
import {
  passkeyRegisterOptions,
  passkeyRegisterVerify,
  passkeyAuthenticationOptions,
  updateProfileWithPasskey,
} from '../../utils/passkeyApi';
import { isPasskeyHostnameBlocked, passkeyBlockedMessage } from '../../utils/webauthnEnv';
import axiosInstance from '../../utils/axiosInstance';
import { isSecurityBlockError } from '../../utils/securityBlock';
import { getRecoveryKey } from '../../utils/megaHelpers/dbStorage';
import {
  rekeyVaultWithRecoveryCryptoKey,
  rekeyVaultFromRawRecoveryBytes,
} from '../../utils/rekeyVaultPassword';
import { extractKeyAndSecurityFromCertificate } from '../../utils/recoveryKeyExtraction';
import { generateRecoveryKeyFile, downloadFileWithSaveDialog } from '../../utils/recoveryKeyDownload';
import Toast from './Toast';
import { DEFAULT_STORAGE_QUOTA_GB } from '../../utils/storageConstants';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'settings', label: 'Settings', icon: Settings },
];

/** Fresh WebAuthn auth options so the first await after Save can be startAuthentication (user-activation friendly). */
const PASSKEY_PREFETCH_MAX_AGE_MS = 4 * 60 * 1000;

/** Prefer server message; map common failures to clear copy for profile save / passkey. */
function mapProfileSaveError(err) {
  const serverMsg = err?.response?.data?.message;
  if (typeof serverMsg === 'string' && serverMsg.trim()) return serverMsg.trim();

  const name = err?.name || '';
  const status = err?.response?.status;
  const code = err?.response?.data?.code;

  if (name === 'NotAllowedError') {
    return 'Passkey was blocked or cancelled. Try again and complete the device prompt.';
  }
  if (name === 'InvalidStateError') {
    return 'This passkey is not available. Try another device or register a new passkey in Security.';
  }
  if (name === 'SecurityError') {
    return 'Passkey requires a secure context (HTTPS or localhost).';
  }
  if (
    typeof err?.message === 'string' &&
    (err.message.includes('abort') || err.message.includes('AbortError') || err.message.includes('canceled'))
  ) {
    return 'Passkey step was cancelled. Click Save Changes again when you’re ready.';
  }
  if (code === 'NO_PASSKEY') {
    return 'Register a passkey in the Security tab before saving.';
  }
  if (status === 401) return 'Your session expired. Sign in again.';
  if (status === 403) return 'You are not allowed to perform this action.';
  if (status === 408 || err?.code === 'ECONNABORTED') return 'Request timed out. Try again.';
  if (!err?.response && typeof err?.message === 'string' && err.message.includes('Network')) {
    return 'Network error. Check your connection and try again.';
  }
  if (!err?.response) return 'Could not reach the server. Check your connection and try again.';

  return typeof err?.message === 'string' && err.message.trim()
    ? err.message.trim()
    : 'Save failed. Please try again.';
}

function ProfileSettingsModal({ onClose, user, onLogout, onUserUpdated }) {
  const [activeTab, setActiveTab] = useState('profile');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [notificationsOn, setNotificationsOn] = useState(false);
  const [autoBackupOn, setAutoBackupOn] = useState(false);
  const [registerBusy, setRegisterBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [recoveryCertificateFile, setRecoveryCertificateFile] = useState(null);
  /** null = not applicable or checking; true = IndexedDB has session key; false = need recovery .txt */
  const [sessionRecoveryKeyAvailable, setSessionRecoveryKeyAvailable] = useState(null);
  /** Live total used GB — same API as Dashboard Storage Overview */
  const [profileStorageUsedGB, setProfileStorageUsedGB] = useState(null);
  const [profileStorageLoading, setProfileStorageLoading] = useState(false);

  const prefetchedPasskeyAuthRef = useRef(null);

  const location = useLocation();
  const navigate = useNavigate();
  const isOpen = location.hash === '#profile';

  // Whenever the modal opens or user data updates, show current username + email from the account.
  useEffect(() => {
    if (!isOpen || !user) return;
    const displayUsername = user.name ?? user.username ?? '';
    const displayEmail = user.email ?? '';
    setFullName(displayUsername);
    setEmail(displayEmail);
    setNotificationsOn(Boolean(user.profilePreferences?.emailNotifications));
    setAutoBackupOn(Boolean(user.profilePreferences?.autoBackup));
  }, [
    isOpen,
    user?._id,
    user?.id,
    user?.name,
    user?.username,
    user?.email,
    user?.profilePreferences?.emailNotifications,
    user?.profilePreferences?.autoBackup,
  ]);

  // While user types a new password, detect vault session key in IndexedDB (debounced).
  useEffect(() => {
    if (!isOpen || newPassword.trim().length === 0) {
      setSessionRecoveryKeyAvailable(null);
      return;
    }
    setSessionRecoveryKeyAvailable(null);
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        await getRecoveryKey();
        if (!cancelled) setSessionRecoveryKeyAvailable(true);
      } catch {
        if (!cancelled) setSessionRecoveryKeyAvailable(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isOpen, newPassword]);

  // Prefetch passkey authentication options while modal is open (challenge ~5m TTL).
  useEffect(() => {
    if (!isOpen || !user?.hasPasskeys || isPasskeyHostnameBlocked()) {
      prefetchedPasskeyAuthRef.current = null;
      return;
    }
    let cancelled = false;
    const tid = setTimeout(() => {
      passkeyAuthenticationOptions()
        .then((options) => {
          if (!cancelled) prefetchedPasskeyAuthRef.current = { options, fetchedAt: Date.now() };
        })
        .catch(() => {
          if (!cancelled) prefetchedPasskeyAuthRef.current = null;
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(tid);
    };
  }, [isOpen, user?.hasPasskeys, user?._id, user?.id]);

  const fetchProfileStorage = useCallback(async () => {
    const uid = user?._id || user?.id;
    if (!isOpen || !uid) return;
    setProfileStorageLoading(true);
    try {
      const { data } = await axiosInstance.get('/files/storage-stats');
      if (typeof data?.totalUsedGB === 'number') {
        setProfileStorageUsedGB(data.totalUsedGB);
      } else {
        setProfileStorageUsedGB(0);
      }
    } catch (e) {
      console.warn('[Profile] storage-stats:', e);
      setProfileStorageUsedGB(null);
    } finally {
      setProfileStorageLoading(false);
    }
  }, [isOpen, user?._id, user?.id]);

  useEffect(() => {
    if (!isOpen) {
      setProfileStorageUsedGB(null);
      return;
    }
    fetchProfileStorage();
  }, [isOpen, fetchProfileStorage]);

  useEffect(() => {
    if (!isOpen) return;
    const onFilesChanged = () => fetchProfileStorage();
    window.addEventListener('files:cache-updated', onFilesChanged);
    return () => window.removeEventListener('files:cache-updated', onFilesChanged);
  }, [isOpen, fetchProfileStorage]);

  const refreshPasskeyPrefetch = useCallback(() => {
    if (!isOpen || !user?.hasPasskeys || isPasskeyHostnameBlocked()) return;
    passkeyAuthenticationOptions()
      .then((options) => {
        prefetchedPasskeyAuthRef.current = { options, fetchedAt: Date.now() };
      })
      .catch(() => {
        prefetchedPasskeyAuthRef.current = null;
      });
  }, [isOpen, user?.hasPasskeys, user?._id, user?.id]);

  const handleClose = () => {
    navigate(location.pathname, { replace: true });
    setToast(null);
    setRecoveryCertificateFile(null);
    setSessionRecoveryKeyAvailable(null);
    prefetchedPasskeyAuthRef.current = null;
    if (onClose) onClose();
  };

  const handleSecurityField = useCallback((field, value) => {
    setToast(null);
    if (field === 'currentPassword') setCurrentPassword(value);
    if (field === 'newPassword') setNewPassword(value);
    if (field === 'confirmPassword') setConfirmPassword(value);
  }, []);

  const handleSettingsToggle = useCallback((key, checked) => {
    if (key === 'notifications') setNotificationsOn(checked);
    if (key === 'autoBackup') setAutoBackupOn(checked);
  }, []);

  const handleRegisterPasskey = async () => {
    setToast(null);
    if (isPasskeyHostnameBlocked()) {
      setToast({ type: 'error', message: passkeyBlockedMessage() });
      return;
    }
    setRegisterBusy(true);
    try {
      const opts = await passkeyRegisterOptions();
      const reg = await startRegistration({ optionsJSON: opts });
      await passkeyRegisterVerify(reg);
      await onUserUpdated?.();
      refreshPasskeyPrefetch();
      setToast({
        type: 'success',
        message: 'Passkey registered. You can save profile changes with Save Changes.',
      });
    } catch (err) {
      const serverReg = err?.response?.data?.message;
      const text =
        (typeof serverReg === 'string' && serverReg.trim()) ||
        mapProfileSaveError(err) ||
        'Could not register passkey (use HTTPS or localhost, and try again).';
      setToast({ type: 'error', message: text });
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleSave = async () => {
    setToast(null);
    if (isPasskeyHostnameBlocked()) {
      setToast({ type: 'error', message: passkeyBlockedMessage() });
      setActiveTab('security');
      return;
    }
    if (!user?.hasPasskeys) {
      setToast({
        type: 'error',
        message: 'Register a passkey in the Security tab before saving.',
      });
      setActiveTab('security');
      return;
    }

    const wantsPw = newPassword.trim().length > 0 || currentPassword.trim().length > 0;
    if (wantsPw) {
      if (!currentPassword) {
        setToast({ type: 'error', message: 'Enter your current password to set a new one.' });
        setActiveTab('security');
        return;
      }
      if (newPassword.length < 8) {
        setToast({ type: 'error', message: 'New password must be at least 8 characters.' });
        return;
      }
      if (newPassword !== confirmPassword) {
        setToast({ type: 'error', message: 'New password and confirmation do not match.' });
        return;
      }
    }

    setSaveBusy(true);
    try {
      // 1) Resolve auth options: prefer fresh prefetch so the first await can be WebAuthn (continues after PIN without a second Save).
      let authOpts;
      const pref = prefetchedPasskeyAuthRef.current;
      if (
        pref?.options &&
        Date.now() - pref.fetchedAt < PASSKEY_PREFETCH_MAX_AGE_MS
      ) {
        authOpts = pref.options;
        prefetchedPasskeyAuthRef.current = null;
      } else {
        authOpts = await passkeyAuthenticationOptions();
      }

      const webauthn = await startAuthentication({ optionsJSON: authOpts });

      // 2) After passkey: password history, re-key, then single PATCH (no second user click).
      let vaultSecurityPayload = null;
      let rekeySource = 'session';
      let recoveryFileSecurityPayload = undefined;
      let rawKeyArrayForCert = null;

      if (wantsPw) {
        const userEmail = (user?.email || email || '').trim();
        if (!userEmail) {
          setToast({ type: 'error', message: 'Missing account email. Refresh and try again.' });
          setActiveTab('security');
          return;
        }
        try {
          const { data: hist } = await axiosInstance.post('/users/checkPasswordHistory', {
            email: userEmail,
            newPassword: newPassword.trim(),
          });
          if (hist?.isPreviouslyUsed) {
            setToast({
              type: 'error',
              message: hist.message || 'Choose a password you have not used before.',
            });
            setActiveTab('security');
            return;
          }
        } catch (histErr) {
          if (!isSecurityBlockError(histErr)) {
            const msg =
              histErr?.response?.data?.message ||
              histErr?.message ||
              'Could not verify password history.';
            setToast({ type: 'error', message: msg });
            setActiveTab('security');
            return;
          }
        }

        let usedSession = false;
        try {
          const recoveryKey = await getRecoveryKey();
          const { security, rawKeyArray } = await rekeyVaultWithRecoveryCryptoKey(
            recoveryKey,
            newPassword.trim()
          );
          vaultSecurityPayload = security;
          rawKeyArrayForCert = rawKeyArray;
          rekeySource = 'session';
          usedSession = true;
        } catch {
          usedSession = false;
        }

        if (!usedSession) {
          if (!recoveryCertificateFile) {
            setToast({
              type: 'error',
              message:
                'No vault session on this device. Upload your recovery certificate (.txt) on the Security tab, or log in here first, then save again.',
            });
            setActiveTab('security');
            return;
          }
          try {
            const { rawKeyBytes, fileSecurity } = await extractKeyAndSecurityFromCertificate(
              recoveryCertificateFile
            );
            const { security, rawKeyArray } = await rekeyVaultFromRawRecoveryBytes(
              rawKeyBytes,
              newPassword.trim()
            );
            vaultSecurityPayload = security;
            rawKeyArrayForCert = rawKeyArray;
            rekeySource = 'recovery_file';
            recoveryFileSecurityPayload = {
              salt: fileSecurity.salt,
              recoveryVault: fileSecurity.recoveryVault,
              vaultIv: fileSecurity.vaultIv,
            };
          } catch (parseErr) {
            const text =
              parseErr?.message ||
              'Could not read the recovery file. Use the .txt certificate for this account.';
            setToast({ type: 'error', message: text });
            setActiveTab('security');
            return;
          }
        }
      }

      const profilePayload = {
        webauthn,
        username: fullName.trim(),
        profilePreferences: {
          emailNotifications: notificationsOn,
          autoBackup: autoBackupOn,
        },
        passwordChange: wantsPw
          ? { currentPassword, newPassword: newPassword.trim() }
          : undefined,
      };
      if (wantsPw && vaultSecurityPayload) {
        profilePayload.security = vaultSecurityPayload;
        profilePayload.rekeySource = rekeySource;
        if (recoveryFileSecurityPayload) {
          profilePayload.recoveryFileSecurity = recoveryFileSecurityPayload;
        }
      }

      const result = await updateProfileWithPasskey(profilePayload);
      await onUserUpdated?.();
      fetchProfileStorage();
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setRecoveryCertificateFile(null);
      setSessionRecoveryKeyAvailable(null);

      if (result?.passwordChanged && rawKeyArrayForCert && vaultSecurityPayload) {
        const fileContent = generateRecoveryKeyFile(
          {
            rawKey: rawKeyArrayForCert,
            salt: vaultSecurityPayload.salt,
            recoveryVault: vaultSecurityPayload.recoveryVault,
            vaultIv: vaultSecurityPayload.vaultIv,
          },
          user?.email || email || ''
        );
        const safeEmail = String(user?.email || email || 'account').replace(/[^a-zA-Z0-9@._-]/g, '_');
        const filename = `DigiVault_RecoveryKey_${safeEmail}_${Date.now()}.txt`;
        // Defer save dialog so it isn’t blocked after passkey / network (browser gesture timing).
        await new Promise((r) => setTimeout(r, 200));
        try {
          await downloadFileWithSaveDialog(fileContent, filename);
        } catch (dlErr) {
          console.warn('Recovery certificate download:', dlErr);
        }
        setToast({
          type: 'success',
          message:
            'Password updated successfully! Save your new recovery certificate when prompted — your old .txt is outdated.',
        });
      } else {
        setToast({ type: 'success', message: 'Profile saved successfully.' });
      }
    } catch (err) {
      setToast({ type: 'error', message: mapProfileSaveError(err) });
    } finally {
      setSaveBusy(false);
      refreshPasskeyPrefetch();
    }
  };

  if (!isOpen) return null;
  const initial = (user?.name || 'U').charAt(0).toUpperCase();

  const modal = (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-sm">
      <ModalContainer
        onClose={handleClose}
        maxWidth="2xl"
        padding="none"
        borderRadius="2xl"
        maxHeight=""
      >
        <div className="flex flex-col bg-slate-800 min-h-[600px] max-h-[90vh]">
          <div className="flex items-center justify-between px-6 py-5 bg-gradient-to-r from-pink-500 via-purple-500 to-blue-500 shrink-0 h-28">
            <div className="flex items-center gap-5">
              <div className="w-15 h-15 rounded-full bg-white/20 flex items-center justify-center text-white text-2xl font-bold border-2 border-white/30">
                {initial}
              </div>
              <div>
                <h1 className="text-[25px] font-bold text-white">Profile Settings</h1>
                <p className="text-white/90 text-[16px]">Manage your account</p>
              </div>
            </div>
          </div>

          <div className="flex justify-center border-b border-slate-600/50 bg-slate-900 shrink-0">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex flex-1 justify-center items-center gap-2 px-6 py-4 text-xl font-medium transition-colors ${
                  activeTab === id
                    ? 'bg-gradient-to-r from-pink-500/10 via-purple-500/10 to-blue-500/10 border-b-2 border-pink-400 text-pink-400'
                    : 'text-slate-400 hover:text-slate-300'
                }`}
              >
                <Icon className="w-6 h-6" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-6 custom-scrollbar">
            {activeTab === 'profile' && (
              <ProfileTab
                fullName={fullName}
                email={email}
                onFullNameChange={setFullName}
                storageUsedGB={profileStorageUsedGB}
                storageQuotaGB={DEFAULT_STORAGE_QUOTA_GB}
                storageLoading={profileStorageLoading}
              />
            )}
            {activeTab === 'security' && (
              <SecurityTab
                currentPassword={currentPassword}
                newPassword={newPassword}
                confirmPassword={confirmPassword}
                onChangeField={handleSecurityField}
                hasPasskeys={Boolean(user?.hasPasskeys)}
                passkeyCount={user?.passkeyCount ?? 0}
                onRegisterPasskey={handleRegisterPasskey}
                registerBusy={registerBusy}
                showRecoveryCertificateUpload={
                  newPassword.trim().length > 0 && sessionRecoveryKeyAvailable === false
                }
                vaultSessionKeyChecking={
                  newPassword.trim().length > 0 && sessionRecoveryKeyAvailable === null
                }
                recoveryCertificateFile={recoveryCertificateFile}
                onRecoveryCertificateFileChange={setRecoveryCertificateFile}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsTab
                notificationsOn={notificationsOn}
                autoBackupOn={autoBackupOn}
                onToggle={handleSettingsToggle}
              />
            )}
          </div>

          <div className="flex items-center justify-between px-6 py-5 border-t border-slate-600/50 bg-slate-900 shrink-0">
            <button
              type="button"
              onClick={onLogout}
              className="flex items-center text-xl gap-2 text-red-400 hover:text-red-300 font-medium transition-colors"
            >
              <LogOut className="w-6 h-6" />
              Logout
            </button>
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={handleClose}
                className="px-12 py-3 rounded-lg bg-slate-600 hover:bg-slate-500 text-white font-medium transition-colors text-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saveBusy}
                className="inline-flex items-center justify-center gap-2 min-w-[180px] px-8 py-3 rounded-lg bg-gradient-to-r from-pink-500 via-purple-500 to-blue-500 text-white font-medium hover:opacity-90 transition-opacity shadow-lg shadow-purple-500/20 text-lg disabled:opacity-50"
              >
                {saveBusy ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
                {saveBusy ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      </ModalContainer>
    </div>
  );

  return (
    <>
      {createPortal(modal, document.body)}
      {toast &&
        createPortal(
          <Toast
            message={toast.message}
            type={toast.type}
            duration={toast.type === 'success' ? 7000 : 6000}
            onClose={() => setToast(null)}
          />,
          document.body
        )}
    </>
  );
}

export default ProfileSettingsModal;
