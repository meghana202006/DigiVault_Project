import React, { memo } from 'react';
import { Search } from 'lucide-react';
import { useSearch } from '../../context/SearchContext';

const SearchBar = memo(function SearchBar() {
  const { searchQuery, setSearchQuery } = useSearch();

  return (
    <div className="relative mb-6">
      <Search className="w-7 h-7 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 z-10 font-medium pointer-events-none" />
      <input
        type="search"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        placeholder="Search for files and folders…"
        className="w-full h-16 rounded-2xl border border-slate-400/30 pl-14 pr-6 py-4 bg-slate-700/50 shadow-xl placeholder-slate-400 text-slate-200 text-[18px] focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-all duration-200"
        aria-label="Search files and folders"
      />
    </div>
  );
});

export default SearchBar;
