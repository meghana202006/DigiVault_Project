import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Lock, Eye, EyeOff, ArrowLeft, Lightbulb } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import ModalContainer from '../../shared/ModalContainer';
import { vaultVerify } from '../../../utils/vaultApi';

/**
 * No upfront copy about hints — users learn that during setup. After 3 wrong tries this session,
 * the saved hint appears here if the server returns it. Server enforces global backoff.
 */
function UnlockPrivateStep({ onSuccess, onForgot, onClose }) {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  /** Wrong attempts since this unlock modal was opened */
  const [sessionFailCount, setSessionFailCount] = useState(0);
  /** Set from server once we know hint text or confirmed none (after enough failures) */
  const [hintSnapshot, setHintSnapshot] = useState(null);

  useEffect(() => {
    setSessionFailCount(0);
    setHintSnapshot(null);
    setError('');
  }, []);

  const handleClose = () => {
    if (onClose) onClose();
    navigate('/vault');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!password.trim()) return;
    setError('');
    setLoading(true);
    try {
      await vaultVerify({ privatePassword: password.trim() });
      setPassword('');
      setSessionFailCount(0);
      setHintSnapshot(null);
      onSuccess?.();
    } catch (err) {
      const status = err.response?.status;
      const data = err.response?.data || {};
      const msg = data.message || err.message || 'Unlock failed';
      setError(msg);

      const invalidPrivate =
        status === 401 &&
        (msg === 'Invalid private password' || typeof data.wrongAttempts === 'number');
      const verifyLockout429 =
        status === 429 &&
        data.code === 'RATE_LIMIT_VAULT_UNLOCK' &&
        typeof data.wrongAttempts === 'number';

      if (invalidPrivate || verifyLockout429) {
        setSessionFailCount((c) => c + 1);
        const hintStr = data.securityHint && String(data.securityHint).trim();
        if (hintStr) {
          setHintSnapshot({ kind: 'hint', text: hintStr });
        } else if (typeof data.wrongAttempts === 'number' && data.wrongAttempts >= 3) {
          setHintSnapshot((prev) => (prev?.kind === 'hint' ? prev : { kind: 'none' }));
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const showHintPanel = sessionFailCount >= 3 && hintSnapshot !== null;

  const modalContent = (
    <ModalContainer maxWidth="lg" padding="lg" onClose={handleClose} backgroundClass="bg-slate-900">
      <button
        type="button"
        onClick={handleClose}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 hover:text-amber-400 transition-colors mb-2"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Dashboard
      </button>
      <div className="w-full mb-0">
        <div className="flex flex-col items-center text-center">
          <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center mx-auto mb-2 shadow-lg shadow-amber-500/30">
            <Lock className="w-7 h-7 text-white" />
          </div>
          <h2 className="text-2xl font-bold text-white mb-1">Unlock Private Section</h2>
        </div>
        <p className="w-full text-left text-slate-400 text-base leading-snug mt-2">
          Enter your private section password to view your files.
        </p>
        <div className="h-0.5 bg-slate-400/90 w-full mt-4 mb-4" aria-hidden />
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-slate-400 text-sm font-semibold uppercase tracking-wider mb-3">Private Password</label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
              placeholder="Enter your private password"
              className="w-full rounded-xl bg-slate-800/80 mb-3 border border-slate-600 px-4 py-3 pr-10 text-white placeholder-slate-500 focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/30 outline-none transition"
              autoComplete="current-password"
              autoFocus
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {error && (
          <p className="text-red-400 text-sm text-left rounded-lg bg-red-950/40 border border-red-500/25 px-3 py-2">{error}</p>
        )}

        {showHintPanel && (
          <div
            className={`rounded-xl border px-4 py-3 text-left ${
              hintSnapshot.kind === 'hint'
                ? 'border-amber-500/35 bg-gradient-to-br from-amber-950/50 to-slate-900/80 shadow-lg shadow-amber-900/20'
                : 'border-slate-600/60 bg-slate-800/60'
            }`}
            role="status"
            aria-live="polite"
          >
            <div className="flex items-start gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  hintSnapshot.kind === 'hint' ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-700 text-slate-400'
                }`}
              >
                <Lightbulb className="h-5 w-5" aria-hidden />
              </div>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/80 mb-1">
                  {hintSnapshot.kind === 'hint' ? 'Your security hint' : 'No hint on file'}
                </p>
                {hintSnapshot.kind === 'hint' ? (
                  <p className="text-amber-50/95 text-sm leading-relaxed break-words font-medium">
                    {hintSnapshot.text}
                  </p>
                ) : (
                  <p className="text-slate-400 text-sm leading-relaxed">
                    This account has no saved hint (e.g. older setup). Use &ldquo;Forgot private password&rdquo; or account recovery if you cannot remember it.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={!password.trim() || loading}
          className="w-full py-3.5 rounded-xl font-bold bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-lg shadow-amber-500/30 hover:shadow-amber-500/40 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
        >
          {loading ? (
            <>
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              Verifying…
            </>
          ) : (
            <>Unlock Private Section</>
          )}
        </button>

        {onForgot && (
          <button
            type="button"
            onClick={onForgot}
            className="w-full text-slate-400 hover:text-amber-400 text-sm font-medium transition-colors"
          >
            Forgot private password?
          </button>
        )}
      </form>
    </ModalContainer>
  );

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-gray-900/60 backdrop-blur-sm">
      <div className="p-4 w-full flex items-center justify-center">
        {modalContent}
      </div>
    </div>,
    document.body
  );
}

export default UnlockPrivateStep;
