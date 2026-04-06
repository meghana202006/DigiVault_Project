import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';

/**
 * Empty state for Trash files — same pattern as EmptyFileState (cyan), red / rose theme.
 * No upload CTA; informational only.
 */
export default function EmptyTrashFileState() {
  const [hovered, setHovered] = useState(false);

  return (
    <div
      className={`
        relative overflow-hidden rounded-2xl border-2 border-dashed text-center
        transition-all duration-250 ease-out
        py-16 px-8 min-h-[260px] flex flex-col items-center justify-center mt-6
        bg-[radial-gradient(ellipse_80%_80%_at_50%_50%,rgba(239,68,68,0.16)_0%,rgba(244,63,94,0.07)_50%,transparent_70%)]
        before:absolute before:inset-0 before:content-[''] before:pointer-events-none
        before:bg-[radial-gradient(ellipse_100%_100%_at_50%_50%,rgba(248,113,113,0.12)_0%,transparent_65%)]
        shadow-[0_0_32px_rgba(239,68,68,0.22),0_0_48px_rgba(220,38,38,0.1)]
        ${
          hovered
            ? 'border-red-400 bg-red-500/10 shadow-[0_0_40px_rgba(239,68,68,0.35),inset_0_0_40px_rgba(254,202,202,0.06)]'
            : 'border-red-400/70 hover:border-red-400 hover:shadow-[0_0_40px_rgba(239,68,68,0.3)]'
        }
      `}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        className="
        relative mx-auto mb-6 flex items-center justify-center rounded-full
        bg-red-950/50 border border-red-500/40 p-6 sm:p-7
      "
      >
        <Trash2
          className="w-16 h-16 sm:w-20 sm:h-20 text-red-300"
          strokeWidth={1.75}
        />
      </div>

      <h3 className="text-2xl font-medium text-white mb-3 font-[Syne] scale-y-125 inline-block">
        No deleted files yet
      </h3>
      <p className="text-xl text-white/45 max-w-[400px] mx-auto mb-2 leading-relaxed">
        Files you delete from your vault can appear here for recovery before they are permanently removed.
      </p>
      <p className="mt-2 text-lg text-red-300/50 font-normal">
        Trash is empty — nothing to restore or purge.
      </p>
    </div>
  );
}
