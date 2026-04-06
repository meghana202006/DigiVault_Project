import React, { useState, useEffect } from 'react';
import { Trash2 } from 'lucide-react';

/**
 * Empty state for Trash — same layout pattern as EmptyFolderState (amber),
 * with red / rose glow and trash icon (no “create folder” action).
 */
export default function EmptyTrashFolderState() {
  const [mounted, setMounted] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 100);
    return () => clearTimeout(t);
  }, []);

  return (
    <>
      <div className="flex items-center gap-2.5 mb-5">
        <div className="w-0.5 h-5 rounded-sm bg-gradient-to-b from-red-500 to-rose-500 shadow-[0_0_12px_rgba(239,68,68,0.7)]" />
        <span className="text-slate-200 text-base font-semibold tracking-wider uppercase">
          Folders
        </span>
      </div>

      <div
        className={`
          relative w-full rounded-2xl overflow-hidden
          border-2 border-dashed border-red-400/70
          backdrop-blur-[20px]
          py-16 px-10 flex flex-col items-center justify-center
          transition-all duration-300 ease-out
          hover:border-red-400
          hover:shadow-[0_0_40px_rgba(239,68,68,0.35),0_0_60px_rgba(244,63,94,0.15)]
          before:absolute before:inset-0 before:content-[''] before:pointer-events-none
          bg-[radial-gradient(ellipse_80%_80%_at_50%_50%,rgba(239,68,68,0.18)_0%,rgba(244,63,94,0.08)_50%,transparent_70%)]
          before:bg-[radial-gradient(ellipse_100%_100%_at_50%_50%,rgba(248,113,113,0.14)_0%,transparent_65%)]
          shadow-[0_0_32px_rgba(239,68,68,0.25),0_0_48px_rgba(220,38,38,0.12)]
          ${mounted ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'}
        `}
      >
        <div
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          className={`
            relative mb-7 cursor-default
            transition-transform duration-300 ease-out
            ${hovered ? '-translate-y-1.5 scale-105' : 'translate-y-0 scale-100'}
          `}
          style={{ transitionTimingFunction: 'cubic-bezier(0.34, 1.56, 0.64, 1)' }}
        >
          <div
            className="
            relative mx-auto flex items-center justify-center rounded-full
            bg-red-950/50 border border-red-500/40
            p-8 sm:p-10
          "
          >
            <Trash2
              className="w-20 h-20 sm:w-24 sm:h-24 text-red-300"
              strokeWidth={1.75}
            />
          </div>
        </div>

        <div className="relative z-10 text-center">
          <h3
            className={`
              text-slate-100 text-2xl font-bold font-[Syne] scale-y-125 inline-block mb-2.5
              transition-all duration-[0.6s] ease-out delay-[0.2s]
              ${mounted ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}
            `}
          >
            No folders in trash
          </h3>
          <p
            className={`
              text-slate-500 text-[18px] mb-2 max-w-[320px] mx-auto leading-relaxed
              transition-opacity duration-[0.6s] ease-out delay-[0.3s]
              ${mounted ? 'opacity-100' : 'opacity-0'}
            `}
          >
            Deleted folders will show up here. You can restore them or remove them permanently when that
            option is available.
          </p>
        </div>

        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[120px] h-px bg-gradient-to-r from-transparent via-red-500/50 to-transparent shadow-[0_0_8px_rgba(239,68,68,0.6)]" />
      </div>
    </>
  );
}
