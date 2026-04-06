import React from 'react';
import { User, Mail, HardDrive, Loader2 } from 'lucide-react';
import { DEFAULT_STORAGE_QUOTA_GB } from '../../../utils/storageConstants';

function ProfileTab({
  fullName,
  email,
  onFullNameChange,
  readOnlyEmail = true,
  /** From GET /files/storage-stats — same source as Dashboard Storage Overview */
  storageUsedGB = null,
  storageQuotaGB = DEFAULT_STORAGE_QUOTA_GB,
  storageLoading = false,
}) {
  const quota = Number(storageQuotaGB) > 0 ? Number(storageQuotaGB) : DEFAULT_STORAGE_QUOTA_GB;
  const hasStats = typeof storageUsedGB === 'number' && !Number.isNaN(storageUsedGB);
  const used = hasStats ? storageUsedGB : 0;
  const usedPercent = hasStats && quota > 0 ? Math.min(100, (used / quota) * 100) : 0;

  return (
    <div className="px-2 flex flex-col gap-6">
      <div>
        <label className="block text-lg font-semibold text-slate-200 mb-2">Username</label>
        <div className="relative">
          <User size={20} className="absolute left-3.5 top-1/2 transform -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            name="name"
            value={fullName}
            onChange={(e) => onFullNameChange?.(e.target.value)}
            autoComplete="username"
            className="w-full pl-11 pr-4 py-3.5 text-base bg-slate-800 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-pink-500 focus:ring-2 focus:ring-pink-500 focus:ring-opacity-30 transition-all"
          />
        </div>
      </div>
      <div>
        <label className="block text-lg font-semibold text-slate-200 mb-2">Email</label>
        <div className="relative">
          <Mail size={20} className="absolute left-3.5 top-1/2 transform -translate-y-1/2 text-slate-500" />
          <input
            type="email"
            name="email"
            value={email}
            readOnly={readOnlyEmail}
            className="w-full pl-11 pr-4 py-3.5 text-base bg-slate-800/80 border border-slate-700 rounded-xl text-slate-400 focus:outline-none cursor-not-allowed"
          />
        </div>
        <p className="text-sm text-slate-500 mt-2 leading-relaxed">
          This is your sign-in email. It cannot be changed here — edit username above, then use{' '}
          <strong className="text-slate-400">Save Changes</strong> (passkey) to apply.
        </p>
      </div>
      <div className="pt-1">
        <div className="bg-slate-800 border border-slate-700 rounded-xl p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-3">
            <HardDrive className="w-6 h-6 text-cyan-400 shrink-0" />
            <h3 className="text-white text-lg font-semibold">Storage usage</h3>
            {storageLoading && (
              <Loader2 className="w-5 h-5 text-slate-500 animate-spin shrink-0" aria-hidden />
            )}
          </div>
          <div className="space-y-3">
            <div className="flex justify-between items-baseline text-sm sm:text-base text-slate-300">
              <span>
                {storageLoading ? (
                  <span className="text-slate-500">Syncing with your vault…</span>
                ) : !hasStats ? (
                  <span className="text-slate-500">Could not load storage. Try closing and reopening.</span>
                ) : (
                  <>
                    <span className="font-semibold text-white">{used.toFixed(2)} GB</span>
                    <span className="text-slate-500"> used of </span>
                    <span className="text-slate-400">{quota} GB</span>
                  </>
                )}
              </span>
              {!storageLoading && hasStats && (
                <span className="text-slate-400 tabular-nums">{usedPercent.toFixed(1)}%</span>
              )}
            </div>
            <div className="w-full bg-slate-700 rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-gradient-to-r from-pink-500 to-purple-500 h-2.5 rounded-full transition-[width] duration-500 ease-out"
                style={{
                  width: storageLoading ? '8%' : !hasStats ? '0%' : `${usedPercent}%`,
                }}
              />
            </div>
            {!storageLoading && hasStats && (
              <p className="text-xs text-slate-500">
                Same total as Storage Overview on the dashboard (from your uploaded files).
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default ProfileTab;
