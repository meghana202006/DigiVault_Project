import React, { useState } from 'react';
import { Lock, Eye, EyeOff, Shield } from 'lucide-react';
import ModalContainer from '../../shared/ModalContainer';
import Toast from '../../shared/Toast';
import { vaultSetup } from '../../../utils/vaultApi';

const MIN_LENGTH = 6;
const HINT_CANNOT_MATCH_PASSWORD =
  'Your security hint cannot be the same as your private password. Choose a different hint.';

function SetupPrivateStep({ onSuccess }) {
  const [privatePassword, setPrivatePassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [securityHint, setSecurityHint] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);

  const passwordsMatch = privatePassword && confirmPassword && privatePassword === confirmPassword;
  const validLength = privatePassword.length >= MIN_LENGTH;
  const hintLen = securityHint.trim().length;
  const pwdNorm = privatePassword.trim().toLowerCase();
  const hintNorm = securityHint.trim().toLowerCase();
  const hintDuplicatesPassword =
    pwdNorm.length > 0 && hintNorm.length > 0 && pwdNorm === hintNorm;
  const hintOk = hintLen >= 3 && !hintDuplicatesPassword;
  const canSubmit = validLength && passwordsMatch && hintOk && !loading;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) {
      if (hintDuplicatesPassword) {
        setToast({ message: HINT_CANNOT_MATCH_PASSWORD, type: 'warning' });
      }
      return;
    }
    setError('');
    setLoading(true);
    try {
      await vaultSetup({
        privatePassword: privatePassword.trim(),
        securityHint: securityHint.trim(),
      });
      onSuccess?.();
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Setup failed';
      if (
        err.response?.data?.code === 'VAULT_HINT_MATCHES_PASSWORD' ||
        (typeof msg === 'string' && msg.toLowerCase().includes('hint cannot be the same'))
      ) {
        setToast({ message: HINT_CANNOT_MATCH_PASSWORD, type: 'warning' });
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
    <ModalContainer maxWidth="md" padding="lg" onClose={() => window.location.hash = ''} backgroundClass="bg-slate-900">
      <div className="flex flex-col items-center text-center mb-6">
        <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center mx-auto mb-3 shadow-lg shadow-amber-500/30">
          <Lock className="w-7 h-7 text-white" />
        </div>
        <h2 className="text-2xl font-bold text-white mb-1">Set up Private Section</h2>
        <p className="text-slate-400 text-sm">Create a password to protect your private files. You will need it each time you open this section.</p>
        <div className="inline-flex items-center gap-1.5 mt-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-400 text-xs font-semibold uppercase tracking-wider">
          <Shield className="w-3.5 h-3.5" />
          AES-256 Protected
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-slate-400 text-xs font-semibold uppercase tracking-wider mb-1.5">New Private Password</label>
          <div className="relative">
            <input
              type={showNew ? 'text' : 'password'}
              value={privatePassword}
              onChange={(e) => { setPrivatePassword(e.target.value); setError(''); }}
              placeholder="At least 6 characters"
              className="w-full rounded-xl bg-slate-800/80 border border-slate-600 px-4 py-3 pr-10 text-white placeholder-slate-500 focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/30 outline-none transition"
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              {showNew ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
            </button>
          </div>
          {privatePassword && privatePassword.length < MIN_LENGTH && (
            <p className="text-amber-400 text-xs mt-1">Minimum {MIN_LENGTH} characters</p>
          )}
        </div>

        <div>
          <label className="block text-slate-400 text-xs font-semibold uppercase tracking-wider mb-1.5">Confirm Password</label>
          <div className="relative">
            <input
              type={showConfirm ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); setError(''); }}
              placeholder="Re-enter password"
              className={`w-full rounded-xl bg-slate-800/80 border px-4 py-3 pr-10 text-white placeholder-slate-500 outline-none transition ${
                confirmPassword ? (passwordsMatch ? 'border-emerald-500/50' : 'border-red-500/50') : 'border-slate-600 focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/30'
              }`}
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShowConfirm((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              {showConfirm ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
            </button>
          </div>
          {confirmPassword && !passwordsMatch && (
            <p className="text-red-400 text-xs mt-1">Passwords do not match</p>
          )}
        </div>

        <div>
          <label className="block text-slate-400 text-xs font-semibold uppercase tracking-wider mb-1.5">
            Security hint <span className="text-amber-400/90 normal-case font-medium">(required)</span>
          </label>
          <p className="text-slate-500 text-xs mb-1.5 text-left leading-relaxed">
            Shown in the unlock screen after <span className="text-slate-400 font-medium">three wrong password attempts</span>. Must not match your private password.
          </p>
          <input
            type="text"
            value={securityHint}
            onChange={(e) => setSecurityHint(e.target.value)}
            placeholder="e.g. nickname only you use"
            className={`w-full rounded-xl bg-slate-800/80 border px-4 py-3 text-white placeholder-slate-500 focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/30 outline-none transition ${
              hintDuplicatesPassword
                ? 'border-red-500/60'
                : securityHint.length > 0 && hintLen < 3
                  ? 'border-amber-500/50'
                  : 'border-slate-600'
            }`}
            maxLength={200}
          />
          <p
            className={`text-xs mt-1 text-left ${
              hintDuplicatesPassword ? 'text-red-400' : hintOk ? 'text-emerald-400/90' : 'text-slate-500'
            }`}
          >
            {hintDuplicatesPassword
              ? HINT_CANNOT_MATCH_PASSWORD
              : `${hintLen}/200 · minimum 3 characters`}
          </p>
        </div>

        {error && (
          <p className="text-red-400 text-sm">{error}</p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full py-3.5 rounded-xl font-bold bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-lg shadow-amber-500/30 hover:shadow-amber-500/40 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
        >
          {loading ? (
            <>
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              Setting up…
            </>
          ) : (
            <>🔒 Set Private Password</>
          )}
        </button>
      </form>
    </ModalContainer>
    {toast && (
      <Toast
        message={toast.message}
        type={toast.type}
        duration={5500}
        onClose={() => setToast(null)}
      />
    )}
    </>
  );
}

export default SetupPrivateStep;
