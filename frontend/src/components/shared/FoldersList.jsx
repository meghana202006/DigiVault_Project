import React from 'react';
import FolderItem from './FolderItem';

function matchesFolderSearch(folder, query) {
  if (!query || !query.trim()) return true;
  const q = query.trim().toLowerCase();
  const name = (folder.name || '').toLowerCase();
  return name.includes(q);
}

const FoldersList = ({
  folders,
  onFolderClick,
  onFolderEdit,
  onFolderDelete,
  deletingFolderId,
  searchQuery = ''
}) => {
  if (!folders || folders.length === 0) {
    return null;
  }

  return (
    <div className="divide-y divide-slate-700/50">
      {folders.map((folder) => {
        const matches = matchesFolderSearch(folder, searchQuery);
        return (
          <div
            key={folder._id}
            className={`search-filter-item overflow-hidden transition-all duration-300 ease-out ${
              matches
                ? 'opacity-100 max-h-[150px]'
                : 'opacity-0 max-h-0 min-h-0 py-0 pointer-events-none'
            }`}
          >
            <FolderItem
              folder={folder}
              onClick={onFolderClick}
              onEdit={onFolderEdit}
              onDelete={onFolderDelete}
              isDeleting={deletingFolderId === folder._id}
            />
          </div>
        );
      })}
    </div>
  );
};

export default FoldersList;
