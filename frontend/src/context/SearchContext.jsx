import React, { createContext, useContext, useState, useCallback } from 'react';

const SearchContext = createContext(null);

export function SearchProvider({ children }) {
  const [searchQuery, setSearchQueryState] = useState('');

  const setSearchQuery = useCallback((value) => {
    setSearchQueryState(value);
  }, []);

  const value = { searchQuery: searchQuery.trim(), setSearchQuery };
  return (
    <SearchContext.Provider value={value}>
      {children}
    </SearchContext.Provider>
  );
}

export function useSearch() {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error('useSearch must be used within SearchProvider');
  return ctx;
}

/** Optional: use when SearchProvider might not be present (e.g. Dashboard) */
export function useSearchOptional() {
  return useContext(SearchContext) || { searchQuery: '', setSearchQuery: () => {} };
}
