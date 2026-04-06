import React, { useState, useEffect, useMemo, memo } from 'react';
import diskUsage from '../../assets/disk-usage.png';
import { DEFAULT_STORAGE_QUOTA_GB } from '../../utils/storageConstants';

const DocIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7 shrink-0">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="16" y1="13" x2="8" y2="13" />
    <line x1="16" y1="17" x2="8" y2="17" />
    <polyline points="10 9 9 9 8 9" />
  </svg>
);
const ImageIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7 shrink-0">
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <polyline points="21 15 16 10 5 21" />
  </svg>
);
const VideoIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7 shrink-0">
    <polygon points="23 7 16 12 23 17 23 7" />
    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
  </svg>
);
const AudioIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7 shrink-0">
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </svg>
);
const LockIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7 shrink-0">
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>
);
const TrashIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7 shrink-0">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
  </svg>
);

const CATEGORY_CONFIG = [
  { id: 'documents', sectionKey: 'Documents', label: 'Documents', color: '#3B9EFF', gradient: 'linear-gradient(135deg, #1565C0, #3B9EFF)', glow: 'rgba(59,158,255,0.4)', Icon: DocIcon },
  { id: 'images', sectionKey: 'Images', label: 'Images', color: '#FF4FA3', gradient: 'linear-gradient(135deg, #C2185B, #FF4FA3)', glow: 'rgba(255,79,163,0.4)', Icon: ImageIcon },
  { id: 'videos', sectionKey: 'Videos', label: 'Videos', color: '#00E5A0', gradient: 'linear-gradient(135deg, #00796B, #00E5A0)', glow: 'rgba(0,229,160,0.4)', Icon: VideoIcon },
  { id: 'audio', sectionKey: 'Audio', label: 'Audio', color: '#A855F7', gradient: 'linear-gradient(135deg, #6D28D9, #A855F7)', glow: 'rgba(168,85,247,0.4)', Icon: AudioIcon },
  { id: 'private', sectionKey: 'Private', label: 'Private', color: '#FBBF24', gradient: 'linear-gradient(135deg, #B45309, #FBBF24)', glow: 'rgba(251,191,36,0.4)', Icon: LockIcon },
  { id: 'trash', sectionKey: 'Trash', label: 'Trash', color: '#F87171', gradient: 'linear-gradient(135deg, #B91C1C, #F87171)', glow: 'rgba(248,113,113,0.4)', Icon: TrashIcon },
];

function formatLastUpdated(dateString) {
  if (!dateString) return 'N/A';
  try {
    const d = new Date(dateString);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  } catch (_) {
    return 'N/A';
  }
}

function toDisplaySize(storageGB) {
  const gb = Number(storageGB) || 0;
  if (gb === 0) return { size: 0, unit: 'KB' };
  const bytes = gb * 1024 * 1024 * 1024;
  if (bytes < 1024) return { size: Math.round(bytes), unit: 'B' };
  if (bytes < 1024 * 1024) return { size: (bytes / 1024).toFixed(2), unit: 'KB' };
  if (bytes < 1024 * 1024 * 1024) return { size: (bytes / (1024 * 1024)).toFixed(2), unit: 'MB' };
  return { size: gb.toFixed(2), unit: 'GB' };
}

/** Display in KB until >= 1000 KB, then MB until >= 1000 MB, then GB. Uses 1024 base. */
function formatStorageFromBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b === 0) return { size: 0, unit: 'KB' };
  const KB = 1024;
  const MB = 1024 * 1024;
  const GB = 1024 * 1024 * 1024;
  const THRESHOLD_MB = 1000 * KB;   // 1000 KB → switch to MB
  const THRESHOLD_GB = 1000 * MB;   // 1000 MB → switch to GB
  if (b < THRESHOLD_MB) return { size: (b / KB).toFixed(2), unit: 'KB' };
  if (b < THRESHOLD_GB) return { size: (b / MB).toFixed(2), unit: 'MB' };
  return { size: (b / GB).toFixed(2), unit: 'GB' };
}

const CircularProgress = memo(function CircularProgress({ percentage, size = 120, strokeWidth = 9 }) {
  const [animated, setAnimated] = useState(0);
  const radius = (size - strokeWidth) / 2;
  const circumference = radius * 2 * Math.PI;
  const offset = circumference - (animated / 100) * circumference;

  useEffect(() => {
    const t = setTimeout(() => setAnimated(percentage), 300);
    return () => clearTimeout(t);
  }, [percentage]);

  return (
    <svg width={size} height={size} className="rotate-[-90deg] absolute top-0 left-0" aria-hidden>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="rgba(255,255,255,0.2)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="url(#storageProgressGrad)"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className="transition-[stroke-dashoffset] duration-[1400ms] ease-out"
      />
      <defs>
        <linearGradient id="storageProgressGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="rgba(255,255,255,0.9)" />
          <stop offset="50%" stopColor="rgba(255,220,240,0.95)" />
          <stop offset="100%" stopColor="rgba(255,255,255,1)" />
        </linearGradient>
      </defs>
    </svg>
  );
});

const CategoryCard = memo(function CategoryCard({ cat }) {
  const { size, unit, label, lastUpdate, color, gradient, glow, Icon } = cat;
  const [hovered, setHovered] = useState(false);
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="relative overflow-hidden rounded-[18px] p-8 cursor-pointer border
        transition-all duration-300 ease-out
        hover:-translate-y-1 hover:scale-[1.02] hover:shadow-lg"
      style={{
        background: hovered ? 'linear-gradient(135deg, rgba(255,255,255,0.07), rgba(255,255,255,0.03))' : 'linear-gradient(135deg, rgba(255,255,255,0.04), rgba(255,255,255,0.015))',
        borderColor: hovered ? `${color}44` : 'rgba(255,255,255,0.07)',
        boxShadow: hovered ? `0 12px 40px ${glow}, 0 0 0 1px ${color}22` : '0 4px 20px rgba(0,0,0,0.25)',
      }}
    >
      <div
        className="absolute top-0 right-0 w-20 h-20 pointer-events-none rounded-full opacity-60"
        style={{ background: `radial-gradient(circle at 100% 0%, ${color}18, transparent 70%)` }}
      />
      <div className="relative flex items-start gap-3.5 h-[100px]">
        <div
          className="w-[65px] h-[65px] rounded-[16px] flex items-center justify-center text-white shrink-0 transition-transform duration-300 hover:scale-110"
          style={{ background: gradient, boxShadow: `0 6px 20px ${glow}` }}
        >
          <Icon />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[22px] font-bold text-[#f0f4ff] leading-tight">
            {size} <span className="text-[20px] font-medium text-[#b4bedc]/70">{unit}</span>
          </div>
          <div className="text-[20px] font-semibold mt-0.5 tracking-wide" style={{ color }}>
            {label}
          </div>
        </div>
      </div>
      <div
        className="h-px my-3.5"
        style={{ background: `linear-gradient(90deg, ${color}33, transparent)` }}
      />
      <div className="text-[13px] text-[#a0afd2]/60 tracking-wide">
        Last Updated: <span className="text-[#c8d2f0]/75">{lastUpdate}</span>
      </div>
    </div>
  );
});

export default function StorageOverviewSection({ storageData: apiStorage, totalGB = DEFAULT_STORAGE_QUOTA_GB, globalUsedGB }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const t = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(t);
  }, []);

  const categories = useMemo(() => {
    return CATEGORY_CONFIG.map(({ sectionKey, label, color, gradient, glow, Icon }) => {
      const section = apiStorage[sectionKey] || { storage: 0, usageBytes: 0, lastUpdated: null };
      const bytes = section.usageBytes != null ? Number(section.usageBytes) : null;
      const { size, unit } = bytes != null && bytes >= 0
        ? formatStorageFromBytes(bytes)
        : toDisplaySize(section.storage);
      const sizeGB = Number(section.storage) || 0;
      return {
        id: sectionKey.toLowerCase(),
        label,
        size,
        unit,
        sizeGB,
        lastUpdate: formatLastUpdated(section.lastUpdated),
        color,
        gradient,
        glow,
        Icon,
      };
    });
  }, [apiStorage]);

  const usedGBFromApi = useMemo(() => {
    return Object.values(apiStorage || {}).reduce((sum, s) => sum + (Number(s?.storage) || 0), 0);
  }, [apiStorage]);

  // Main card: use Redis global total when provided (upload/delete); else fallback to sum from apiStorage
  const usedGB = typeof globalUsedGB === 'number' ? globalUsedGB : usedGBFromApi;
  const usedPercent = totalGB > 0 ? Math.min(100, (usedGB / totalGB) * 100) : 0;

  return (
    <div className="w-full">
      {/* Section Title – above Available Storage */}
      

      {/* Available Storage – Header Banner */}
      <div
        className={`relative rounded-3xl p-14 mb-6 overflow-hidden transition-all duration-700 ease-out
          bg-[linear-gradient(125deg,#6B21C8_0%,#8B3CF7_25%,#C026A0_65%,#E8409A_85%,#F472B6_100%)]
          shadow-[0_20px_60px_rgba(139,60,247,0.45),0_8px_24px_rgba(192,38,160,0.3)]
          ${mounted ? 'translate-y-0 opacity-100' : '-translate-y-5 opacity-0'}`}
      >
        {/* Decorative orb – top right */}
        <div
          className="absolute -top-[30px] -right-[30px] w-40 h-40 rounded-full pointer-events-none bg-[radial-gradient(circle,rgba(255,255,255,0.18)_0%,rgba(255,180,220,0.12)_40%,transparent_70%)]"
          aria-hidden
        />
        {/* Soft glow – bottom left */}
        <div
          className="absolute -bottom-5 left-5 w-[100px] h-[100px] rounded-full pointer-events-none bg-[radial-gradient(circle,rgba(255,255,255,0.08)_0%,transparent_70%)]"
          aria-hidden
        />

        <div className="relative flex items-center gap-8">
          <div className="relative shrink-0 w-[150px] h-[150px]">
            <CircularProgress percentage={usedPercent} size={150} strokeWidth={11} />
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xl font-extrabold text-white leading-none">
                {usedPercent.toFixed(1)}%
              </span>
              <span className="text-xs text-white/70 mt-1 tracking-[0.08em] uppercase">
                Used
              </span>
            </div>
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-lg tracking-[0.18em] text-white/70 uppercase font-semibold mb-2">
              Storage Status
            </div>
            <div className="text-4xl font-['Syne'] font-bold text-white leading-tight mb-4">
              Available Storage
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-xl font-bold text-white">{usedGB.toFixed(2)}GB</span>
              <span className="text-base text-white/60">/ {totalGB}GB</span>
            </div>
            <div className="mt-4 h-2 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full rounded-full bg-white/85 transition-[width] duration-500 ease-out"
                style={{ width: `${usedPercent}%` }}
              />
            </div>
            <div className="flex justify-between mt-2 text-xs text-white/60">
              <span className='text-lg'>{usedGB.toFixed(2)}GB used</span>
              <span className='text-lg'>{(totalGB - usedGB).toFixed(2)}GB free</span>
            </div>
          </div>
          <img src={diskUsage} alt="Disk Usage" className="w-42 h-42" />
        </div>
      </div>

      {/* Grid - three cards per row */}
      <div className="grid grid-cols-3 gap-5 w-full px-10 mt-15">
        {categories.map((cat) => (
          <CategoryCard key={cat.id} cat={cat} />
        ))}
      </div>

      {/* <div
        className={`text-center mt-5 text-[11px] text-slate-400/60 transition-opacity duration-500 delay-500
          ${mounted ? 'opacity-100' : 'opacity-0'}`}
      >
        Hover cards to explore • Click to manage
      </div> */}
    </div>
  );
}
