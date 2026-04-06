import React, { useRef } from 'react';
import { Lock, Fingerprint, Loader2, AlertTriangle, Upload, FileText, X } from 'lucide-react';
import { isPasskeyHostnameBlocked, passkeyBlockedMessage } from '../../../utils/webauthnEnv';

function SecurityTab({
  currentPassword,
  newPassword,
  confirmPassword,
  onChangeField,
  hasPasskeys,
  passkeyCount = 0,
  onRegisterPasskey,
  registerBusy,
  /** When true, show recovery .txt upload (only if IndexedDB has no session recovery key). */
  showRecoveryCertificateUpload = false,
  /** While checking IndexedDB for vault session key (new password filled). */
  vaultSessionKeyChecking = false,
  recoveryCertificateFile = null,
  onRecoveryCertificateFileChange,
}) {
  const passkeyBlocked = isPasskeyHostnameBlocked();
  const recoveryInputRef = useRef(null);

  return (
    <div className="space-y-5">
      {passkeyBlocked && (
        <div className="flex gap-3 rounded-xl border border-amber-500/50 bg-amber-950/40 px-4 py-3 text-sm text-amber-100">
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-200">Use localhost for passkeys</p>
            <p className="text-amber-100/90 mt-1">{passkeyBlockedMessage()}</p>
          </div>
        </div>
      )}

      <div className="bg-slate-800 border border-cyan-500/30 rounded-xl p-4">
        <div className="flex items-start gap-3">
          <Fingerprint className="w-8 h-8 text-cyan-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <h3 className="text-white text-md font-semibold">Passkeys (Face ID / fingerprint / device PIN)</h3>
            <p className="text-md text-slate-400 mt-1">
              Register once, then confirm profile saves with your device prompt (face, fingerprint, or PIN).
            </p>
            <p className="text-md text-slate-500 mt-1">
              Your account password does not replace the passkey confirmation step.
            </p>
            <p className="text-xs text-cyan-300/80 mt-2">
              {hasPasskeys
                ? `Registered: ${passkeyCount} passkey${passkeyCount === 1 ? '' : 's'}.`
                : 'No passkey yet — register below.'}
            </p>
            <button
              type="button"
              disabled={registerBusy || passkeyBlocked}
              onClick={onRegisterPasskey}
              className="mt-3 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-gradient-to-r from-cyan-600 to-blue-600 text-white hover:opacity-90 disabled:opacity-50"
            >
              {registerBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {registerBusy ? 'Registering…' : 'Register this device'}
            </button>
          </div>
        </div>
      </div>

      <div>
        <label className="block text-lg font-semibold text-slate-200 mb-2">Current Password</label>
        <div className="relative">
          <Lock size={20} className="absolute left-3.5 top-1/2 transform -translate-y-1/2 text-slate-500" />
          <input
            type="password"
            name="currentPassword"
            value={currentPassword}
            onChange={(e) => onChangeField?.('currentPassword', e.target.value)}
            className="w-full pl-11 pr-4 py-3.5 text-base bg-slate-800 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-pink-500 focus:ring-2 focus:ring-pink-500 focus:ring-opacity-30 transition-all"
            placeholder="Required only if changing password"
            autoComplete="current-password"
          />
        </div>
      </div>

      <div>
        <label className="block text-lg font-semibold text-slate-200 mb-2">New Password</label>
        <div className="relative">
          <Lock size={20} className="absolute left-3.5 top-1/2 transform -translate-y-1/2 text-slate-500" />
          <input
            type="password"
            name="newPassword"
            value={newPassword}
            onChange={(e) => onChangeField?.('newPassword', e.target.value)}
            className="w-full pl-11 pr-4 py-3.5 text-base bg-slate-800 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-pink-500 focus:ring-2 focus:ring-pink-500 focus:ring-opacity-30 transition-all"
            placeholder="Leave blank to keep current password"
            autoComplete="new-password"
          />
        </div>
      </div>

      <div>
        <label className="block text-lg font-semibold text-slate-200 mb-2">Confirm New Password</label>
        <div className="relative">
          <Lock size={20} className="absolute left-3.5 top-1/2 transform -translate-y-1/2 text-slate-500" />
          <input
            type="password"
            name="confirmPassword"
            value={confirmPassword}
            onChange={(e) => onChangeField?.('confirmPassword', e.target.value)}
            className="w-full pl-11 pr-4 py-3.5 text-base bg-slate-800 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-pink-500 focus:ring-2 focus:ring-pink-500 focus:ring-opacity-30 transition-all"
            placeholder="Confirm new password"
            autoComplete="new-password"
          />
        </div>
      </div>

      {vaultSessionKeyChecking && (
        <p className="text-xs text-slate-500 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          Checking vault unlock on this device…
        </p>
      )}

      {showRecoveryCertificateUpload && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 px-4 py-3 space-y-2">
          <p className="text-xs font-semibold text-amber-200">Recovery certificate required on this device</p>
          <p className="text-xs text-slate-400 leading-relaxed">
            This browser does not have your vault session key (e.g. other device or cleared data). Upload your
            current <strong className="text-slate-300">DigiVault recovery .txt</strong> so we can re-wrap your vault
            with the new password when you save.
          </p>
          <input
            ref={recoveryInputRef}
            type="file"
            accept=".txt,text/plain"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              onRecoveryCertificateFileChange?.(f || null);
              e.target.value = '';
            }}
          />
          {!recoveryCertificateFile ? (
            <button
              type="button"
              onClick={() => recoveryInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg bg-slate-700/80 text-slate-200 hover:bg-slate-600 border border-slate-600"
            >
              <Upload className="w-4 h-4" />
              Choose recovery .txt
            </button>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="text-xs text-slate-200 truncate max-w-[220px]">{recoveryCertificateFile.name}</span>
              <button
                type="button"
                onClick={() => onRecoveryCertificateFileChange?.(null)}
                className="p-1 rounded text-slate-400 hover:text-red-300 hover:bg-slate-700"
                aria-label="Remove file"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default SecurityTab;
