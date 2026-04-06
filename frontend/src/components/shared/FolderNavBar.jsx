import React, { useState, useRef, useEffect } from 'react';
// In your src/App.jsx or main.jsx

import { FaCaretLeft } from "react-icons/fa";
import { FaCaretRight } from "react-icons/fa";
import { FaCaretDown } from "react-icons/fa";
import { FolderOpen } from 'lucide-react';
import { FileText, Image as ImageIcon, Music, Video, Lock } from 'lucide-react';
import {FolderOpenIcon  , DocumentTextIcon} from '@heroicons/react/24/solid'
/**
 * Smart folder navigation bar: breadcrumbs, back/forward, sibling dropdown with search, path pill.
 * path: array of { _id, name } from root to current folder ([] = section root).
 * siblings: array of { _id, name } at current level (e.g. root folders when path is []).
 * onNavigate: (newPath: array of { _id, name }) => void.
 */
export default function FolderNavBar({ sectionName = 'Documents', path = [], siblings = [], onNavigate }) {
  const [dropdownIdx, setDropdownIdx] = useState(null);
  const [navState, setNavState] = useState({ history: [[]], histIdx: 0 });
  const [search, setSearch] = useState('');
  const dropdownRef = useRef(null);
  const { history, histIdx } = navState;

  // When path from parent changes (e.g. user clicked folder in list), add to history
  const prevPathRef = useRef(null);
  useEffect(() => {
    const pathKey = path.map((p) => p._id).join(',');
    if (pathKey === prevPathRef.current) return;
    prevPathRef.current = pathKey;
    setNavState((prev) => {
      const { history: h, histIdx: hi } = prev;
      const trimmed = h.slice(0, hi + 1);
      const last = trimmed[trimmed.length - 1] || [];
      const lastKey = last.map((p) => p._id).join(',');
      if (pathKey === lastKey) return prev;
      return { history: [...trimmed, path], histIdx: trimmed.length };
    });
  }, [path]);

  useEffect(() => {
    function handleClick(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownIdx(null);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  function navigate(newPath) {
    setNavState((prev) => {
      const trimmed = prev.history.slice(0, prev.histIdx + 1);
      return { history: [...trimmed, newPath], histIdx: trimmed.length };
    });
    onNavigate(newPath);
    setDropdownIdx(null);
    setSearch('');
  }

  function goBack() {
    if (histIdx > 0) {
      const newIdx = histIdx - 1;
      setNavState((prev) => ({ ...prev, histIdx: newIdx }));
      onNavigate(history[newIdx]);
    }
  }

  function goForward() {
    if (histIdx < history.length - 1) {
      const newIdx = histIdx + 1;
      setNavState((prev) => ({ ...prev, histIdx: newIdx }));
      onNavigate(history[newIdx]);
    }
  }

  const breadcrumbs = [
    { name: sectionName, pathTo: [] },
    ...path.map((seg, i) => ({ name: seg.name, pathTo: path.slice(0, i + 1) })),
  ];

  const siblingList = siblings || [];
  const filteredSiblings = search
    ? siblingList.filter((s) => (s.name || s).toLowerCase().includes(search.toLowerCase()))
    : siblingList;

  const currentCrumbName = path.length > 0 ? path[path.length - 1].name : sectionName;

  const pathDisplayText = [sectionName, ...path.map((p) => p.name)].join(' / ');
  const sectionKey = String(sectionName || '').toLowerCase();
  const sectionIconClass = 'size-7';
  const SectionRootIcon =
    sectionKey === 'images'
      ? ImageIcon
      : sectionKey === 'audio'
        ? Music
        : sectionKey === 'videos'
          ? Video
          : sectionKey === 'private'
            ? Lock
            : FileText;

  return (
  <div className="w-full mt-6 relative z-50 mb-10">
      <div className="text-[28px] font-semibold text-white mb-4">
        Folder Navigation
      </div>

      <div className="flex items-center gap-4 w-full min-w-0 bg-slate-700/30 border border-[#1e2733] rounded-[14px] py-4 px-4 shadow-lg">
        
        <div className="flex-1 min-w-0 flex items-center gap-1" ref={dropdownRef}>
          {/* Navigation Buttons */}
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              className="w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-lg bg-slate-400/10 border border-[#252d3d] text-gray-400 text-[15px] transition-all duration-150 hover:enabled:bg-[#1e2a3d] hover:enabled:text-cyan-400 hover:enabled:border-cyan-400/30 disabled:opacity-30 disabled:cursor-default"
              onClick={goBack}
              disabled={histIdx === 0}
            >
              <FaCaretLeft className="text-cyan-300 size-6" />
            </button>
            <button
              type="button"
              className="w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-lg bg-[#1a2030] border border-[#252d3d] text-gray-400 text-[15px] transition-all duration-150 hover:enabled:bg-[#1e2a3d] hover:enabled:text-cyan-400 hover:enabled:border-cyan-400/30 disabled:opacity-30 disabled:cursor-default"
              onClick={goForward}
              disabled={histIdx >= history.length - 1}
            >
              <FaCaretRight className="text-cyan-300 size-6" />
            </button>
            <div className="w-px h-10 bg-gray-300/20 mx-2 flex-shrink-0" />
          </div>

          {/* Breadcrumbs Section */}
          <div className="flex-1 min-w-0 flex items-center gap-1 relative">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              const pathTo = crumb.pathTo;
              const siblingForPath = pathTo.length === 0 ? siblingList : [];
              // Do not show dropdown on the section/root label (idx === 0).
              const showDropdown = isLast && idx !== 0 && siblingForPath.length > 0;
              const isActive = dropdownIdx === idx;

              return (
                <div key={idx} className="relative flex items-center gap-0.5">
                  {idx > 0 && (
                    <span className="text-[#2d3748] text-xl select-none px-1">›</span>
                  )}
                  <button
                    type="button"
                    className={`group flex items-center gap-2 border-none py-2 px-2.5 rounded-lg cursor-pointer transition-all duration-150 whitespace-nowrap text-[20px] font-medium
                      ${isLast ? 'text-cyan-400 bg-cyan-500/25 font-semibold ring-1 ring-cyan-400/30' : 'bg-transparent text-slate-400'}
                      ${isActive ? 'bg-cyan-500/20 text-cyan-400' : ''}
                      ${!isLast ? 'hover:bg-[#1a2535] hover:text-cyan-400' : ''}`}
                    onClick={() => {
                      if (isLast && showDropdown) {
                        setDropdownIdx(dropdownIdx === idx ? null : idx);
                      } else {
                        navigate(pathTo);
                      }
                    }}
                  >
                    {idx === 0 ? <SectionRootIcon className={`text-cyan-400 ${sectionIconClass}`} /> : <FolderOpenIcon className="text-amber-400 size-8" />}
                    {crumb.name}
                    {isLast && showDropdown && (
                      <FaCaretDown className={`text-cyan-300 size-6 ml-1 transition-transform ${isActive ? 'rotate-180' : ''}`} />
                    )}
                  </button>
                </div>
              );
            })}

            {/* Depth Indicators */}
            {/* ISSUE 2 FIX: The Dropdown Container 
               Moved inside the relative breadcrumb container to ensure alignment 
               and added 'z-[110]' to stay above any sibling content.
            */}
            {dropdownIdx !== null && (() => {
              const pathTo = breadcrumbs[dropdownIdx]?.pathTo ?? [];
              const siblingForPath = pathTo.length === 0 ? siblingList : [];
              if (siblingForPath.length === 0) return null;
              return (
                <div className="absolute top-[calc(100%+12px)] left-0 right-0 w-full z-[110] min-h-[200px] max-h-[400px] overflow-y-auto rounded-xl border border-[#1e2d3f] bg-slate-800 p-3 shadow-2xl ring-1 ring-cyan-400/20 animate-in fade-in slide-in-from-top-2 duration-200">
                  <input
                    className="mb-3 w-full rounded-lg border border-[#253040] bg-[#1a2535] py-3 px-4 text-[18px] text-[#c8d3e0] outline-none focus:border-cyan-400/40"
                    placeholder="Search folders…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    autoFocus
                  />
                  {filteredSiblings.map((s) => {
                    const name = (s && s.name) || s;
                    const isCurrent = name === currentCrumbName;
                    return (
                      <div
                        key={(s && s._id) || name}
                        role="button"
                        className={`flex items-center gap-3 rounded-lg px-4 py-3.5 text-[18px] transition-all
                          ${isCurrent ? 'bg-[#0d2030] text-cyan-400' : 'text-slate-400 hover:bg-[#1a2a3d] hover:text-cyan-400'}`}
                        onClick={() => navigate(pathTo.length === 0 ? (s?._id ? [s] : []) : [...pathTo.slice(0, -1), s].filter(Boolean))}
                      >
                        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-amber-500/20 text-amber-500 text-xl">📁</span>
                        <span className="truncate">{name}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>

        {/* Path Display */}
        <div className="flex-shrink-0 max-w-[40%] flex items-center gap-2 rounded-full border border-[#1a2d3e] bg-[#0d1a26] py-3.5 px-5 text-[18px] text-cyan-400/80">
          <SectionRootIcon className="size-5 text-cyan-300/90 flex-shrink-0" />
          <span className="truncate" title={pathDisplayText}>{pathDisplayText}</span>
        </div>
      </div>

      {/* When dropdown is open, reserve space below the bar so Folders Section is pushed down and does not overlap */}
      {dropdownIdx !== null && (
        <div className="min-h-[150px] w-full" aria-hidden="true" />
      )}
    </div>
  );
}