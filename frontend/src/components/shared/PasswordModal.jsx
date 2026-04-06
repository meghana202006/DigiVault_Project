import { useState, useEffect, useRef } from "react";
import passwordLock from '../../assets/password-lock.gif'

const EyeIcon = ({ open }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {open ? (
      <>
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
        <circle cx="12" cy="12" r="3"/>
      </>
    ) : (
      <>
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
        <line x1="1" y1="1" x2="23" y2="23"/>
      </>
    )}
  </svg>
);

const LockIcon = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
    <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
  </svg>
);

const ShieldIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
    <polyline points="9,12 11,14 15,10"/>
  </svg>
);

const CheckIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20,6 9,17 4,12"/>
  </svg>
);

const XIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"/>
    <line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
);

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

export default function PasswordModal() {
  const [visible, setVisible] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saved, setSaved] = useState(false);
  const [shake, setShake] = useState(false);
  const modalRef = useRef(null);

  const strength = password ? getStrength(password) : -1;
  const strengthInfo = strength >= 0 ? strengthLevels[strength] : null;
  const allRulesPassed = rules.every(r => r.test(password));
  const passwordsMatch = password && confirm && password === confirm;
  const canSave = allRulesPassed && passwordsMatch;

  const handleSave = () => {
    if (!canSave) {
      setShake(true);
      setTimeout(() => setShake(false), 500);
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

  if (!visible) return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      background: "linear-gradient(135deg, #0f1117 0%, #1a1f2e 50%, #0f1117 100%)",
      fontFamily: "'Sora', sans-serif"
    }}>
      <button onClick={() => setVisible(true)} style={{
        background: "rgba(251,146,60,0.15)", border: "1px solid rgba(251,146,60,0.4)",
        color: "#fb923c", padding: "12px 28px", borderRadius: "10px",
        cursor: "pointer", fontSize: "14px", fontFamily: "inherit", letterSpacing: "0.05em"
      }}>
        Open Password Modal
      </button>
    </div>
  );

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Sora:wght@300;400;500;600;700&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        
        .modal-overlay {
          position: fixed; inset: 0;
          background: rgba(5, 7, 15, 0.85);
          backdrop-filter: blur(12px);
          display: flex; align-items: center; justify-content: center;
          z-index: 1000;
          animation: fadeIn 0.3s ease;
        }
        
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        
        @keyframes slideUp {
          from { opacity: 0; transform: translateY(30px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        
        @keyframes shake {
          0%,100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          40% { transform: translateX(8px); }
          60% { transform: translateX(-5px); }
          80% { transform: translateX(5px); }
        }
        
        @keyframes successPop {
          0% { transform: scale(0); opacity: 0; }
          60% { transform: scale(1.1); }
          100% { transform: scale(1); opacity: 1; }
        }
        
        @keyframes pulse-ring {
          0% { transform: scale(0.9); opacity: 0.8; }
          50% { transform: scale(1.05); opacity: 0.4; }
          100% { transform: scale(0.9); opacity: 0.8; }
        }

        @keyframes barFill {
          from { width: 0; }
        }
        
        .modal-card {
          background: linear-gradient(160deg, #1c2035 0%, #161929 50%, #131726 100%);
          border: 1px solid rgba(255,255,255,0.07);
          border-radius: 20px;
          padding: 0;
          width: 460px;
          max-width: 95vw;
          box-shadow: 0 32px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(251,146,60,0.06), inset 0 1px 0 rgba(255,255,255,0.05);
          animation: slideUp 0.4s cubic-bezier(0.16, 1, 0.3, 1);
          overflow: hidden;
          position: relative;
        }
        
        .modal-card.shake {
          animation: shake 0.45s ease;
        }

        .header-glow {
          position: absolute;
          top: -60px; left: 50%;
          transform: translateX(-50%);
          width: 200px; height: 120px;
          background: radial-gradient(ellipse, rgba(251,146,60,0.15) 0%, transparent 70%);
          pointer-events: none;
        }
        
        .modal-header {
          padding: 32px 32px 24px;
          border-bottom: 1px solid rgba(255,255,255,0.05);
          position: relative;
        }
        
        .icon-wrap {
          width: 80px; height: 80px;
        
          background: linear-gradient(135deg, #fb923c 0%, #f97316 100%);
          border-radius: 16px;
          display: flex; align-items: center; justify-content: center;
          color: white;
          box-shadow: 0 8px 24px rgba(251,146,60,0.35);
          position: relative;
          margin-bottom: 16px;
        }

        .icon-ring {
          position: absolute; inset: -8px;
          border-radius: 22px;
          border: 1px solid rgba(251,146,60,0.2);
          animation: pulse-ring 2.5s ease-in-out infinite;
        }
        
        .close-btn {
          position: absolute; top: 20px; right: 20px;
          width: 32px; height: 32px;
          border-radius: 8px;
          border: 1px solid rgba(255,255,255,0.08);
          background: rgba(255,255,255,0.04);
          color: rgba(255,255,255,0.4);
          cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          transition: all 0.2s;
        }
        .close-btn:hover {
          background: rgba(255,255,255,0.08);
          color: rgba(255,255,255,0.7);
          border-color: rgba(255,255,255,0.15);
        }
        
        .title {
          font-size: 20px;
          font-weight: 700;
          color: #f1f3f9;
          letter-spacing: -0.02em;
          margin-bottom: 4px;
        }
        
        .subtitle {
          font-size: 13px;
          color: rgba(255,255,255,0.38);
          font-weight: 400;
          line-height: 1.5;
        }

        .badge {
          display: inline-flex; align-items: center; gap: 5px;
          background: rgba(34,197,94,0.1);
          border: 1px solid rgba(34,197,94,0.2);
          color: #4ade80;
          font-size: 11px; font-weight: 600;
          padding: 3px 10px; border-radius: 20px;
          margin-top: 8px;
          letter-spacing: 0.04em;
        }
        
        .modal-body {
          padding: 28px 32px 32px;
        }
        
        .field-group {
          margin-bottom: 18px;
        }
        
        .field-label {
          display: block;
          font-size: 12px;
          font-weight: 600;
          color: rgba(255,255,255,0.45);
          letter-spacing: 0.08em;
          text-transform: uppercase;
          margin-bottom: 8px;
        }
        
        .input-wrap {
          position: relative;
        }
        
        .input-field {
          width: 100%;
          background: rgba(255,255,255,0.04);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 12px;
          padding: 13px 46px 13px 16px;
          color: #e8ecf4;
          font-size: 14px;
          font-family: 'Sora', sans-serif;
          font-weight: 500;
          outline: none;
          transition: all 0.25s;
          letter-spacing: 0.02em;
        }
        
        .input-field::placeholder { color: rgba(255,255,255,0.2); font-weight: 400; }
        
        .input-field:focus {
          border-color: rgba(251,146,60,0.5);
          background: rgba(251,146,60,0.04);
          box-shadow: 0 0 0 3px rgba(251,146,60,0.08);
        }
        
        .input-field.match { border-color: rgba(34,197,94,0.4); }
        .input-field.mismatch { border-color: rgba(239,68,68,0.4); }
        
        .toggle-btn {
          position: absolute; right: 14px; top: 50%;
          transform: translateY(-50%);
          background: none; border: none;
          color: rgba(255,255,255,0.3);
          cursor: pointer; padding: 4px;
          transition: color 0.2s;
          display: flex; align-items: center;
        }
        .toggle-btn:hover { color: rgba(255,255,255,0.6); }
        
        .strength-row {
          display: flex; align-items: center; gap: 10px;
          margin-top: 10px;
        }
        
        .strength-bar-track {
          flex: 1; height: 4px;
          background: rgba(255,255,255,0.07);
          border-radius: 4px; overflow: hidden;
        }
        
        .strength-bar-fill {
          height: 100%; border-radius: 4px;
          transition: width 0.4s cubic-bezier(0.34,1.56,0.64,1), background-color 0.4s;
          animation: barFill 0.4s ease;
        }
        
        .strength-text {
          font-size: 11px; font-weight: 600;
          letter-spacing: 0.05em;
          min-width: 72px;
          text-align: right;
        }
        
        .rules-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 7px;
          margin-top: 14px;
          padding: 14px;
          background: rgba(255,255,255,0.025);
          border-radius: 10px;
          border: 1px solid rgba(255,255,255,0.05);
        }
        
        .rule-item {
          display: flex; align-items: center; gap: 7px;
          font-size: 11.5px;
          font-weight: 500;
          transition: color 0.3s;
        }
        
        .rule-dot {
          width: 16px; height: 16px; border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          flex-shrink: 0;
          transition: all 0.3s;
        }
        
        .match-hint {
          font-size: 12px; font-weight: 500;
          margin-top: 7px;
          transition: color 0.2s;
        }

        .divider {
          height: 1px;
          background: rgba(255,255,255,0.05);
          margin: 0 0 24px;
        }
        
        .btn-row {
          display: flex; gap: 12px;
        }
        
        .btn-cancel {
          flex: 1; padding: 13px;
          background: rgba(255,255,255,0.05);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 12px;
          color: rgba(255,255,255,0.5);
          font-size: 14px; font-weight: 600;
          cursor: pointer; transition: all 0.2s;
          font-family: 'Sora', sans-serif;
          letter-spacing: 0.01em;
        }
        .btn-cancel:hover {
          background: rgba(255,255,255,0.08);
          color: rgba(255,255,255,0.75);
        }
        
        .btn-save {
          flex: 2; padding: 13px;
          background: linear-gradient(135deg, #fb923c 0%, #f97316 100%);
          border: none; border-radius: 12px;
          color: white;
          font-size: 14px; font-weight: 700;
          cursor: pointer; transition: all 0.2s;
          font-family: 'Sora', sans-serif;
          letter-spacing: 0.02em;
          position: relative; overflow: hidden;
          box-shadow: 0 6px 20px rgba(251,146,60,0.3);
        }
        .btn-save:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 10px 28px rgba(251,146,60,0.4);
        }
        .btn-save:active:not(:disabled) { transform: translateY(0); }
        .btn-save:disabled {
          background: rgba(255,255,255,0.08);
          color: rgba(255,255,255,0.25);
          box-shadow: none; cursor: not-allowed;
        }

        .success-overlay {
          position: absolute; inset: 0;
          background: linear-gradient(160deg, #1c2035 0%, #161929 100%);
          display: flex; flex-direction: column;
          align-items: center; justify-content: center;
          gap: 16px; z-index: 10;
          animation: fadeIn 0.3s ease;
        }

        .success-icon {
          width: 72px; height: 72px;
          background: linear-gradient(135deg, #22c55e, #10b981);
          border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          animation: successPop 0.5s cubic-bezier(0.34,1.56,0.64,1);
          box-shadow: 0 12px 32px rgba(34,197,94,0.35);
        }

        .success-title {
          font-size: 18px; font-weight: 700; color: #f1f3f9;
        }
        .success-sub {
          font-size: 13px; color: rgba(255,255,255,0.38);
          text-align: center; max-width: 240px; line-height: 1.6;
        }
      `}</style>

      <div className="modal-overlay">
        <div className={`modal-card ${shake ? "shake" : ""}`} ref={modalRef}>
          
          {saved && (
            <div className="success-overlay">
              <div className="success-icon">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20,6 9,17 4,12"/>
                </svg>
              </div>
              <div className="success-title">Password Set Successfully</div>
              <div className="success-sub">Your private section is now protected and secure.</div>
            </div>
          )}

          {/* Header */}
          <div className="modal-header">
            <div className="header-glow"/>
            <button className="close-btn" onClick={() => setVisible(false)}><XIcon/></button>
            <div className="icon-wrap">
              <div className="icon-ring"/>
              <img src={passwordLock} alt="passwordLock" className='w-20 h-20'/>
            </div>
            <div className="title">Secure Private Section</div>
            <div className="subtitle">Create a strong password to protect your private workspace from unauthorized access.</div>
            <div className="badge">
              <ShieldIcon/>
              AES-256 Encrypted
            </div>
          </div>

          {/* Body */}
          <div className="modal-body">
            <div className="divider"/>

            {/* New Password */}
            <div className="field-group">
              <label className="field-label">New Password</label>
              <div className="input-wrap">
                <input
                  className="input-field"
                  type={showNew ? "text" : "password"}
                  placeholder="Enter a strong password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
                <button className="toggle-btn" onClick={() => setShowNew(v => !v)}>
                  <EyeIcon open={showNew}/>
                </button>
              </div>

              {/* Strength bar */}
              {password && (
                <div className="strength-row">
                  <div className="strength-bar-track">
                    <div className="strength-bar-fill" style={{
                      width: strengthInfo.width,
                      background: strengthInfo.color
                    }}/>
                  </div>
                  <span className="strength-text" style={{ color: strengthInfo.color }}>
                    {strengthInfo.label}
                  </span>
                </div>
              )}

              {/* Rules */}
              <div className="rules-grid">
                {rules.map((rule, i) => {
                  const passed = password ? rule.test(password) : false;
                  return (
                    <div className="rule-item" key={i} style={{ color: passed ? "#4ade80" : "rgba(255,255,255,0.28)" }}>
                      <div className="rule-dot" style={{
                        background: passed ? "rgba(34,197,94,0.15)" : "rgba(255,255,255,0.05)",
                        border: `1px solid ${passed ? "rgba(34,197,94,0.4)" : "rgba(255,255,255,0.08)"}`
                      }}>
                        {passed
                          ? <CheckIcon/>
                          : <span style={{ width: 6, height: 6, borderRadius: "50%", background: "rgba(255,255,255,0.2)", display: "block", margin: "auto" }}/>
                        }
                      </div>
                      {rule.label}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Confirm Password */}
            <div className="field-group">
              <label className="field-label">Confirm Password</label>
              <div className="input-wrap">
                <input
                  className={`input-field ${confirm ? (passwordsMatch ? "match" : "mismatch") : ""}`}
                  type={showConfirm ? "text" : "password"}
                  placeholder="Re-enter your password"
                  value={confirm}
                  onChange={e => setConfirm(e.target.value)}
                />
                <button className="toggle-btn" onClick={() => setShowConfirm(v => !v)}>
                  <EyeIcon open={showConfirm}/>
                </button>
              </div>
              {confirm && (
                <div className="match-hint" style={{ color: passwordsMatch ? "#4ade80" : "#f87171" }}>
                  {passwordsMatch ? "✓ Passwords match" : "✗ Passwords do not match"}
                </div>
              )}
            </div>

            {/* Buttons */}
            <div className="btn-row">
              <button className="btn-cancel" onClick={() => setVisible(false)}>Cancel</button>
              <button className="btn-save" disabled={!canSave} onClick={handleSave}>
                🔒 Set Password
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}