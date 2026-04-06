import { useState, useRef } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff } from "lucide-react";
import { useNavigate } from "react-router-dom";
import ModalContainer from "../../shared/ModalContainer";
import Toast from "../../shared/Toast";
import { vaultSetup } from "../../../utils/vaultApi";
import passwordLock from "../../../assets/password-lock.gif";

const HINT_CANNOT_MATCH_PASSWORD =
  "Your security hint cannot be the same as your private password. Choose a different hint.";

const strengthLevels = [
  { label: "Too Weak", color: "#ef4444", width: "20%" },
  { label: "Weak", color: "#f97316", width: "40%" },
  { label: "Fair", color: "#eab308", width: "60%" },
  { label: "Strong", color: "#22c55e", width: "80%" },
  { label: "Very Strong", color: "#10b981", width: "100%" },
];

function getStrength(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return Math.min(score, 4);
}

const rules = [
  { label: "At least 8 characters", test: (pw) => pw.length >= 8 },
  { label: "One uppercase letter", test: (pw) => /[A-Z]/.test(pw) },
  { label: "One number", test: (pw) => /[0-9]/.test(pw) },
  { label: "One special character", test: (pw) => /[^A-Za-z0-9]/.test(pw) },
];

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20,6 9,17 4,12" />
    </svg>
  );
}

export default function SecurePrivateModal({ onSuccess, onClose, embedded = false }) {
  const navigate = useNavigate();
  const [visible, setVisible] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [securityHint, setSecurityHint] = useState("");
  const [saved, setSaved] = useState(false);
  const [shake, setShake] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const modalRef = useRef(null);

  const strength = password ? getStrength(password) : -1;
  const strengthInfo = strength >= 0 ? strengthLevels[strength] : null;
  const allRulesPassed = rules.every((r) => r.test(password));
  const passwordsMatch = password && confirm && password === confirm;
  const hintTrimmedLen = securityHint.trim().length;
  const pwdNorm = password.trim().toLowerCase();
  const hintNorm = securityHint.trim().toLowerCase();
  const hintDuplicatesPassword =
    embedded && pwdNorm.length > 0 && hintNorm.length > 0 && pwdNorm === hintNorm;
  const hintOk = !embedded || (hintTrimmedLen >= 3 && !hintDuplicatesPassword);
  const canSave = allRulesPassed && passwordsMatch && hintOk;

  const handleSave = async () => {
    if (!canSave) {
      if (embedded && hintDuplicatesPassword) {
        setToast({ message: HINT_CANNOT_MATCH_PASSWORD, type: "warning" });
      }
      setShake(true);
      setTimeout(() => setShake(false), 500);
      return;
    }
    if (embedded && onSuccess) {
      setError("");
      setLoading(true);
      try {
        await vaultSetup({
          privatePassword: password.trim(),
          securityHint: securityHint.trim(),
        });
        setSaved(true);
        setTimeout(() => {
          setSaved(false);
          setPassword("");
          setConfirm("");
          setSecurityHint("");
          onSuccess?.();
        }, 1500);
      } catch (err) {
        const msg = err.response?.data?.message || err.message || "Setup failed";
        if (
          err.response?.data?.code === "VAULT_HINT_MATCHES_PASSWORD" ||
          (typeof msg === "string" && msg.toLowerCase().includes("hint cannot be the same"))
        ) {
          setToast({ message: HINT_CANNOT_MATCH_PASSWORD, type: "warning" });
        }
        setError(msg);
      } finally {
        setLoading(false);
      }
      return;
    }
    setSaved(true);
    setTimeout(() => {
      setSaved(false);
      setVisible(false);
      setTimeout(() => setVisible(true), 1000);
      setPassword("");
      setConfirm("");
    }, 2200);
  };

  const handleClose = () => {
    if (embedded && onClose) {
      onClose();
    }
    navigate("/vault");
    if (!embedded) setVisible(false);
  };

  if (!embedded && !visible) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950">
        <button
          type="button"
          onClick={() => setVisible(true)}
          className="bg-amber-500/15 border border-amber-500/40 text-amber-400 py-3 px-7 rounded-xl text-sm font-semibold tracking-wide hover:bg-amber-500/25 transition-colors"
        >
          Open Password Modal
        </button>
      </div>
    );
  }

  const modalContent = (
    <div ref={modalRef} className={`w-full max-w-2xl ${shake ? "edit-input-shake" : ""}`}>
      <ModalContainer
        maxWidth="xl"
        padding="lg"
        onClose={handleClose}
        showCloseButton
        backgroundClass="bg-slate-800/95 border border-slate-600/50"
        borderRadius="2xl"
      >
          <div className="relative">
            {/* Success overlay */}
            {saved && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 rounded-2xl bg-slate-800/98 py-12 animate-fade-in">
                <div className="w-20 h-20 rounded-full bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center shadow-lg shadow-emerald-500/30">
                  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20,6 9,17 4,12" />
                  </svg>
                </div>
                <p className="text-xl font-bold text-white">Password Set Successfully</p>
                <p className="text-slate-200 text-sm text-center max-w-[260px] leading-relaxed">
                  Your private section is now protected and secure.
                </p>
              </div>
            )}

            {/* Header - no AES tag */}
            <div className="text-center pb-3 border-b border-white/10">
              <div className="w-20 h-20 mx-auto mb-2 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center shadow-lg shadow-amber-500/30 overflow-hidden">
                <img src={passwordLock} alt="Secure" className="w-full h-full object-cover" />
              </div>
              <h2 className="text-2xl font-bold text-white mb-0.5">Secure Private Section</h2>
              <p className="text-slate-200 text-md leading-snug">
                Create a strong password to protect your private workspace from unauthorized access.
              </p>
            </div>

            {/* Body */}
            <div className="pt-3 space-y-4">
              {/* New Password */}
              <div>
                <label className="block text-slate-200 text-sm font-semibold uppercase tracking-wider mb-2">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type={showNew ? "text" : "password"}
                    placeholder="Enter a strong password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl bg-slate-700/50 border border-slate-600 px-4 py-3 pr-12 text-base text-white placeholder-slate-400 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                  >
                    {showNew ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                {password && strengthInfo && (
                  <div className="flex items-center gap-2 mt-2">
                    <div className="flex-1 h-1 rounded-full bg-slate-700 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: strengthInfo.width, backgroundColor: strengthInfo.color }}
                      />
                    </div>
                    <span
                      className="text-sm font-semibold min-w-[72px] text-right"
                      style={{ color: strengthInfo.color }}
                    >
                      {strengthInfo.label}
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 mt-3 p-3 rounded-lg bg-slate-700/30 border border-slate-600/50">
                  {rules.map((rule, i) => {
                    const passed = password ? rule.test(password) : false;
                    return (
                      <div
                        key={i}
                        className={`flex items-center gap-2 text-sm font-medium ${passed ? "text-emerald-400" : "text-slate-400"}`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 border ${
                            passed
                              ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-400"
                              : "bg-slate-600/50 border-slate-500 text-slate-500"
                          }`}
                        >
                          {passed ? <CheckIcon /> : <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />}
                        </span>
                        {rule.label}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Confirm Password */}
              <div>
                <label className="block text-slate-200 text-sm font-semibold uppercase tracking-wider mb-2">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    type={showConfirm ? "text" : "password"}
                    placeholder="Re-enter your password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    className={`w-full rounded-xl bg-slate-700/50 border px-4 py-3 pr-12 text-base text-white placeholder-slate-400 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/50 ${
                      confirm
                        ? passwordsMatch
                          ? "border-emerald-500/50"
                          : "border-red-500/50"
                        : "border-slate-600"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                  >
                    {showConfirm ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                {confirm && (
                  <p className={`text-sm font-medium mt-1.5 ${passwordsMatch ? "text-emerald-400" : "text-red-400"}`}>
                    {passwordsMatch ? "✓ Passwords match" : "✗ Passwords do not match"}
                  </p>
                )}
              </div>

              {/* Security Hint — required for vault setup (shown after 3 wrong unlock attempts) */}
              {embedded && (
                <div>
                  <label className="block text-slate-200 text-sm font-semibold uppercase tracking-wider mb-1.5">
                    Security hint <span className="text-amber-400/90 normal-case font-medium">(required)</span>
                  </label>
                  <p className="text-slate-400 text-md mb-1.5 leading-snug">
                    Shown when unlock fails <strong className="text-slate-300">three times</strong>. Pick something only you would know — <strong className="text-slate-300">never your password</strong>.
                  </p>
                  <input
                    type="text"
                    value={securityHint}
                    onChange={(e) => setSecurityHint(e.target.value)}
                    placeholder="e.g. nickname only you use"
                    className={`w-full rounded-xl bg-slate-700/50 border px-4 py-3 text-base text-white placeholder-slate-400 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/50 ${
                      hintDuplicatesPassword
                        ? "border-red-500/60"
                        : securityHint.length > 0 && hintTrimmedLen < 3
                          ? "border-amber-500/50"
                          : "border-slate-600"
                    }`}
                    maxLength={200}
                    aria-invalid={securityHint.length > 0 && hintTrimmedLen < 3}
                  />
                  <p className={`text-xs mt-1.5 ${hintDuplicatesPassword ? "text-red-400" : hintTrimmedLen >= 3 ? "text-emerald-400/90" : "text-slate-500"}`}>
                    {hintDuplicatesPassword
                      ? HINT_CANNOT_MATCH_PASSWORD
                      : `${hintTrimmedLen}/200 · minimum 3 characters`}
                  </p>
                </div>
              )}

              {error && (
                <p className="text-red-400 text-sm">{error}</p>
              )}

              {/* Buttons */}
              <div className="flex gap-4 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex-1 py-3 rounded-xl bg-slate-700/50 border border-slate-600 text-slate-200 font-semibold text-lg hover:bg-slate-600/50 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!canSave || loading}
                  onClick={handleSave}
                  className="flex-[2] py-3 rounded-xl font-bold bg-gradient-to-r from-amber-500 to-orange-600 text-white text-lg shadow-lg shadow-amber-500/30 hover:shadow-amber-500/40 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      Setting up…
                    </>
                  ) : (
                    "🔒 Set Password"
                  )}
                </button>
              </div>
            </div>
          </div>
        </ModalContainer>
      </div>
  );

  // Full-screen overlay with blur (same pattern as CreateFolderModel) – use createPortal to document.body
  const portalContent = (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-gray-900/60 backdrop-blur-sm">
      <div className="p-4 w-full flex items-center justify-center">
        {modalContent}
      </div>
    </div>
  );

  return (
    <>
      {createPortal(portalContent, document.body)}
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
