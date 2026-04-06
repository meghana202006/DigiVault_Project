import React, { useState, useEffect } from "react";
import {
  Download,
  AlertCircle,
  CheckCircle,
  Key,
  Shield,
  RefreshCw,
  Lock,
  Lightbulb,
} from "lucide-react";
import ModalContainer from "./ModalContainer";

export default function UpdatedRecoveryKeyDownloadModal({
  isOpen,
  onClose,
  onDownload,
  onDownloaded,
  userEmail,
  keyPreview = "rk-8f2a•••••••••••••••••3e9c",
}) {
  const [downloading, setDownloading] = useState(false);
  const [visible, setVisible] = useState(false);

  const timestamp = new Date().toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => setVisible(true), 100);
      return () => clearTimeout(t);
    } else {
      setVisible(false);
    }
  }, [isOpen]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      if (onDownload) await onDownload();
      // Immediately navigate to success step (ResetSuccessStep), don't show this modal's success view
      if (onDownloaded) onDownloaded();
    } finally {
      setDownloading(false);
    }
  };

  if (!isOpen) return null;

  const tips = [
    "Delete your old recovery key file from all devices",
    "Save in a password manager or secure offline location",
    "Make an encrypted backup copy if possible",
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/10 backdrop-blur-sm">
      <div
        className="absolute inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <ModalContainer
        maxWidth="xl"
        padding="lg"
        showCloseButton={true}
        onClose={onClose}
        maxHeight="4xl"
        backgroundClass="bg-slate-900"
      >
        <div
          className={`transition-all duration-500 ease-out pb-8 ${
            visible
              ? "opacity-100 translate-y-0 scale-100"
              : "opacity-0 translate-y-4 scale-[0.98]"
          }`}
        >
          {/* Main content: we navigate away on download so no in-modal success view */}
          {/* Icon */}
          <div className="text-center mb-3">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-xl bg-gradient-to-br from-blue-600 via-blue-500 to-blue-400 text-white shadow-lg shadow-blue-500/40 ring-1 ring-blue-400/20 mb-3">
              <Key className="w-7 h-7" strokeWidth={2} />
            </div>
            <div className="flex justify-center mb-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-semibold uppercase tracking-wider">
                <RefreshCw className="w-3.5 h-3.5" />
                New Key Generated
              </span>
            </div>
            <h1 className="text-[22px] font-bold text-slate-100 mb-1 tracking-tight">
              Updated Recovery Key
            </h1>
          
          </div>

          {/* Critical Warning */}
          <div className="flex gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 mb-3">
            <AlertCircle className="w-6 h-6 text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-amber-400 font-semibold text-md mb-1">
                Action Required
              </p>
              <p className="text-amber-200/90 text-md leading-snug">
                Your previous recovery key is now invalid. This new key is the
                only way to access your account if you forget your password again.
                Download and store it immediately.
              </p>
            </div>
          </div>

          {/* Old key invalidated */}
          <div className="flex items-center gap-2 p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 mb-3">
            <Lock className="w-6 h-6 text-red-400 flex-shrink-0" />
            <p className="text-red-300/90 text-md leading-snug">
              <span className="font-semibold text-red-200">Previous key revoked</span>
              {" "}— any saved copies of your old recovery key will no longer work.
            </p>
          </div>

          {/* Account Email & Key Preview */}
          <div className="p-3 rounded-xl bg-white/5 border border-white/10 mb-3">
            <p className="text-[15px] font-semibold uppercase tracking-wider text-slate-300 mb-1">
              Account Email
            </p>
            <p className="text-[18px] font-semibold text-slate-200">
              {userEmail || "—"}
            </p>
            <p className="text-md text-slate-400 mt-0.5">
              Key regenerated on {timestamp}
            </p>
            <div className="mt-2 flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-800/60 border border-blue-500/20">
              <span className="font-mono text-md text-blue-200 tracking-wide truncate">
                {keyPreview}
              </span>
              <span className="text-[14px] font-medium text-blue-400 bg-blue-500/10 border border-blue-500/20 rounded px-1.5 py-0.5 flex-shrink-0">
                AES-256
              </span>
            </div>
          </div>

          <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent my-3" />

          {/* Storage Tips */}
          <div className="mb-4">
            <div className="flex items-center gap-2 text-amber-400 text-md font-bold mb-2">
              <Lightbulb className="w-5 h-5" />
              Storage Tips
            </div>
            <ul className="space-y-1.5">
              {tips.map((tip, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 text-md text-slate-400 leading-snug border-b border-white/5 last:border-0 pb-1.5 last:pb-0"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-1.5 flex-shrink-0" />
                  {tip}
                </li>
              ))}
            </ul>
          </div>

          {/* Download Button */}
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="w-full rounded-xl py-3.5 px-4 font-bold text-lg flex items-center justify-center gap-2 transition-all duration-300 disabled:opacity-70 disabled:cursor-not-allowed bg-gradient-to-br from-blue-600 via-blue-500 to-blue-400 text-white shadow-lg shadow-blue-500/40 hover:shadow-blue-500/50 hover:-translate-y-0.5 active:translate-y-0"
          >
            {downloading ? (
              <>
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Encrypting & Preparing…
              </>
            ) : (
              <>
                <Download className="w-5 h-5" strokeWidth={2.5} />
                Download New Recovery Key
              </>
            )}
          </button>

        </div>
      </ModalContainer>
    </div>
  );
}
