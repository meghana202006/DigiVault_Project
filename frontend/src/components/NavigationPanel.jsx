import React, { memo, useRef, useState, useCallback, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ShieldCheck, LayoutDashboard, FileText, Image, Music, Video, Lock, Trash2 } from 'lucide-react';
import folderImage from '../assets/folder_image.png';

/** Single list: Private, then Trash directly below (same row styling as other sections). */
const navItems = [
  { id: 1, label: 'Dashboard', icon: LayoutDashboard, path: '/vault' },
  { id: 2, label: 'Documents', icon: FileText, path: '/vault/documents' },
  { id: 3, label: 'Images', icon: Image, path: '/vault/images' },
  { id: 4, label: 'Audio', icon: Music, path: '/vault/audio' },
  { id: 5, label: 'Videos', icon: Video, path: '/vault/videos' },
  { id: 6, label: 'Private', icon: Lock, path: '/vault/private' },
  { id: 7, label: 'Trash', icon: Trash2, path: '/vault/trash' },
];

const activeRowCls =
  'bg-gradient-to-r from-cyan-500/30 to-blue-500/20 backdrop-blur-sm text-cyan-400 border border-cyan-500/10';
const idleRowCls =
  'text-slate-300 border border-transparent hover:bg-gradient-to-r hover:from-cyan-500/30 hover:to-blue-500/20 hover:backdrop-blur-sm hover:text-cyan-400';

/** How long the thin cyan scrollbar stays visible after scroll / wheel (ms). */
const SCROLLBAR_VISIBLE_MS = 1400;

function NavRow({ item, isActive }) {
  const IconComponent = item.icon;
  return (
    <Link
      to={item.path}
      className={`flex items-center gap-5 cursor-pointer py-4 px-5 rounded-2xl transition-all duration-200 w-full ${
        isActive ? activeRowCls : idleRowCls
      }`}
    >
      <IconComponent className="w-7 h-7 flex-shrink-0" />
      <span className="text-xl font-medium">{item.label}</span>
    </Link>
  );
}

const NavigationPanel = memo(function NavigationPanel() {
  const location = useLocation();
  const navScrollHideTimer = useRef(null);
  const [navScrollbarActive, setNavScrollbarActive] = useState(false);

  const showNavScrollbarBriefly = useCallback(() => {
    setNavScrollbarActive(true);
    if (navScrollHideTimer.current) clearTimeout(navScrollHideTimer.current);
    navScrollHideTimer.current = setTimeout(() => {
      setNavScrollbarActive(false);
      navScrollHideTimer.current = null;
    }, SCROLLBAR_VISIBLE_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (navScrollHideTimer.current) clearTimeout(navScrollHideTimer.current);
    };
  }, []);

  const isActive = (path) => {
    if (path === '/vault') {
      return location.pathname === '/vault' || location.pathname === '/vault/';
    }
    return location.pathname.startsWith(path);
  };

  return (
    <aside className="bg-slate-900 border-r border-slate-400 p-6 flex flex-col h-screen min-h-0">
      <div className="flex-shrink-0 flex items-center gap-5 mb-6">
        <ShieldCheck className="text-blue-500 w-12 h-12 font-bold flex-shrink-0" />
        <div className="flex flex-col gap-1 min-w-0">
          <h2 className="text-white text-3xl font-bold truncate">DigiVault</h2>
          <p className="text-slate-400 text-lg">Secure Storage</p>
        </div>
      </div>

      {/* Scrolls when items don’t fit; scrollbar only while / shortly after scrolling */}
      <div
        className={`vault-nav-scroll flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-2 -mr-1 ${
          navScrollbarActive ? 'vault-nav-scroll--scrollbar-active' : ''
        }`}
        onScroll={showNavScrollbarBriefly}
        onWheel={showNavScrollbarBriefly}
      >
        <nav className="space-y-3 mt-5 pb-4" aria-label="Vault sections">
          {navItems.map((item) => (
            <NavRow key={item.id} item={item} isActive={isActive(item.path)} />
          ))}
        </nav>
      </div>

      <div className="flex-shrink-0 mt-4">
        <img
          src={folderImage}
          alt="Secure folder illustration"
          className="w-[280px] h-[280px] rounded-lg object-cover mx-auto"
        />
      </div>
    </aside>
  );
});

export default NavigationPanel;
