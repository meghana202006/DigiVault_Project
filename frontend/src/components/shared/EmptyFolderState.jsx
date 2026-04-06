import React, { useState, useEffect } from 'react';
import NoFolderIcon from '../../assets/NoFolderIcon.png';
import emptyFolder from '../../assets/no-data_transparent.gif';

export default function EmptyFolderState({ onCreateFolder }) {
  const [mounted, setMounted] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 100);
    return () => clearTimeout(t);
  }, []);

  return (
    <>
      {/* Section Header - matches reference */}
      <div className="flex items-center gap-2.5 mb-5">
        <div className="w-0.5 h-5 rounded-sm bg-gradient-to-b from-amber-500 to-orange-500" />
        <span className="text-slate-200 text-base font-semibold tracking-wider uppercase">
          Folders
        </span>
      </div>

      {/* Empty State Container - glow spread same as empty file section (radial from center) */}
      <div
        className={`
          relative w-full rounded-2xl overflow-hidden
          border-2 border-dashed border-amber-400/60
          backdrop-blur-[20px]
          py-16 px-10 flex flex-col items-center justify-center
          transition-all duration-300 ease-out
          hover:border-amber-400
          hover:shadow-[0_0_32px_rgba(252,211,77,0.16)]
          before:absolute before:inset-0 before:content-[''] before:pointer-events-none
          bg-[radial-gradient(ellipse_80%_80%_at_50%_50%,rgba(252,211,77,0.12)_0%,rgba(252,211,77,0.05)_50%,transparent_70%)]
          before:bg-[radial-gradient(ellipse_100%_100%_at_50%_50%,rgba(252,211,77,0.09)_0%,transparent_65%)]
          shadow-[0_0_28px_rgba(252,211,77,0.12)]
          ${mounted ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'}
        `}
      >
        {/* Folder Icon - circle glow (same pattern as empty file), larger gif */}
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
          <div className="relative mx-auto flex items-center justify-center rounded-full bg-amber-400/10 border-2 border-amber-400/40 p-5 shadow-[0_0_24px_rgba(252,211,77,0.25)]">
            <img src={emptyFolder} alt="No folders" className="w-40 h-40 object-contain sm:w-52 sm:h-52" />
          </div>
        </div>

        {/* Text content */}
        <div className="relative z-10 text-center">
          <h3
            className={`
              text-slate-100 text-2xl font-bold font-[Syne] scale-y-125 inline-block mb-2.5
              transition-all duration-[0.6s] ease-out delay-[0.2s]
              ${mounted ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}
            `}
          >
            No Folders Yet
          </h3>
          <p
            className={`
              text-slate-500 text-[18px] mb-7 max-w-[260px] mx-auto leading-relaxed
              transition-opacity duration-[0.6s] ease-out delay-[0.3s]
              ${mounted ? 'opacity-100' : 'opacity-0'}
            `}
          >
            Organize your files by creating your first folder. Keep everything tidy and easy to find.
          </p>

          {/* CTA Button */}
          <button
            type="button"
            onClick={() => onCreateFolder?.()}
            className={`
              inline-flex items-center justify-center gap-2 py-3 px-6 rounded-xl cursor-pointer
              border border-amber-500/30
              bg-gradient-to-br from-amber-500/15 to-orange-500/10
              text-amber-400 text-lg font-semibold tracking-wide
              backdrop-blur-sm
              shadow-[0_0_20px_rgba(245,158,11,0.1)]
              transition-all duration-250 ease-out
              hover:bg-gradient-to-br hover:from-amber-500/25 hover:to-orange-500/20
              hover:border-amber-500/60 hover:shadow-[0_0_30px_rgba(245,158,11,0.2),0_4px_16px_rgba(0,0,0,0.3)]
              hover:-translate-y-0.5
              active:translate-y-0
              ${mounted ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}
            `}
            style={{ transitionDelay: '0.4s' }}
          >
            <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 1v12M1 7h12" />
            </svg>
            Create New Folder
          </button>
        </div>

        {/* Bottom decorative line */}
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[120px] h-px bg-gradient-to-r from-transparent via-amber-500/40 to-transparent" />
      </div>
    </>
  );
}
