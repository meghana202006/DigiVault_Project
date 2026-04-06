import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import ModalContainer from './ModalContainer';
import { Loader2, Folder } from 'lucide-react';
import { renameFile } from '../../utils/fileApi';
import { renameFolder } from '../../utils/folderApi';

function getBaseNameAndExtension(fullName) {
  const name = (fullName || '').trim();
  if (!name) return { baseName: '', extension: '' };
  const lastDot = name.lastIndexOf('.');
  if (lastDot <= 0) return { baseName: name, extension: '' };
  return {
    baseName: name.slice(0, lastDot),
    extension: name.slice(lastDot),
  };
}

/**
 * @param {object} [file] - File to rename (file mode)
 * @param {object} [folder] - Folder to rename (folder mode; no extension UI)
 */
export default function EditFileNameModal({ file, folder, isOpen, onClose, onSuccess }) {
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [isShaking, setIsShaking] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const isFolderMode = Boolean(folder);
  const entity = isFolderMode ? folder : file;
  const fullName = (entity?.name || entity?.originalName || '').trim();
  const { baseName, extension } = isFolderMode
    ? { baseName: fullName, extension: '' }
    : getBaseNameAndExtension(fullName);

  useEffect(() => {
    if (isOpen && entity) {
      setInputValue(isFolderMode ? fullName.trim() : baseName);
      setIsSaved(false);
      setIsShaking(false);
      setError('');
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 200);
    }
  }, [isOpen, entity, isFolderMode, baseName, fullName]);

  if (!isOpen || !entity) return null;

  const handleClose = () => {
    if (!isLoading && onClose) onClose();
  };

  const handleSave = async () => {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setIsShaking(true);
      setTimeout(() => setIsShaking(false), 500);
      return;
    }
    setError('');
    if (isFolderMode && !folder?._id) return;
    if (!isFolderMode && !file?._id) return;
    setIsLoading(true);
    try {
      if (isFolderMode) {
        const res = await renameFolder(folder._id, trimmed);
        setIsSaved(true);
        if (onSuccess) onSuccess(res?.folder || { ...folder, name: trimmed });
        setTimeout(() => handleClose(), 800);
      } else {
        const userEnteredNewName = trimmed + extension;
        await renameFile(file._id, userEnteredNewName);
        setIsSaved(true);
        if (onSuccess) onSuccess({ ...file, name: userEnteredNewName, originalName: userEnteredNewName });
        setTimeout(() => handleClose(), 800);
      }
    } catch (err) {
      console.error('Edit name error:', err);
      const msg =
        err.response?.data?.message ||
        err.response?.data?.details ||
        err.message ||
        'Save failed';
      setError(typeof msg === 'string' ? msg : 'Save failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') handleSave();
    if (e.key === 'Escape') handleClose();
  };

  const isEmpty = inputValue.trim().length === 0;
  const titleId = isFolderMode ? 'edit-folder-modal-title' : 'edit-file-modal-title';

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-gray-900/60 backdrop-blur-sm animate-[fadeIn_0.18s_ease]"
      onClick={(e) => e.target === e.currentTarget && handleClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="w-full max-w-[600px] mx-4">
        <ModalContainer onClose={handleClose} maxWidth="xl" padding="lg" borderRadius="lg">
          <div className="relative pt-2">
            <div className="flex items-center gap-3.5 mb-6">
              <div className="w-14 h-14 rounded-xl bg-amber-600 flex items-center justify-center shrink-0 shadow-[0_4px_14px_rgba(198,139,47,0.45)]">
                {isFolderMode ? (
                  <Folder className="w-7 h-7 text-white shrink-0" strokeWidth={2.2} />
                ) : (
                  <svg className="w-7 h-7 text-white shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                  </svg>
                )}
              </div>
              <h2 id={titleId} className="text-3xl font-bold text-white">
                {isFolderMode ? 'Folder rename' : 'Edit File Name'}
              </h2>
            </div>

            <div className="flex items-center gap-2 mb-5 py-4 px-3.5 bg-white/5 rounded-lg border-l-4 border-amber-600">
              <span className="text-[14px] text-white/35 font-semibold uppercase tracking-wider whitespace-nowrap">
                Current :
              </span>
              <span className="text-[16px] text-white/60 truncate min-w-0">
                {fullName || '—'}
              </span>
            </div>

            <label htmlFor="edit-file-name-input" className="block text-[18px] text-white/55 font-normal mb-3">
              {isFolderMode ? 'Enter a new name for your folder' : 'Enter a new name for your file'}
            </label>

            <div
              className={`
                flex items-center gap-0 mb-6 rounded-lg overflow-hidden border transition-colors
                ${isShaking
                  ? 'border-red-500 ring-[3px] ring-red-500/15'
                  : isSaved
                    ? 'border-green-500 ring-[3px] ring-green-500/15'
                    : 'border-cyan-400/55 focus-within:border-cyan-400 focus-within:ring-[3px] focus-within:ring-cyan-400/15'
                }
              `}
            >
              <input
                id="edit-file-name-input"
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  setError('');
                }}
                onKeyDown={handleKeyDown}
                disabled={isLoading}
                placeholder={isFolderMode ? 'Folder name' : 'File name'}
                spellCheck={false}
                className={`flex-1 min-w-0 py-3 px-4 bg-transparent text-white text-lg font-normal outline-none placeholder:text-white/30 caret-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed ${isShaking ? 'edit-input-shake' : ''}`}
              />
              {!isFolderMode && extension ? (
                <span className="py-3 px-5 text-white/50 text-sm font-medium bg-white/5 border-l border-white/10 pointer-events-none select-none">
                  {extension}
                </span>
              ) : null}
            </div>
            {isShaking && <p className="text-red-400 text-sm -mt-4 mb-4">Enter a name.</p>}
            {error && <p className="text-red-400 text-sm -mt-4 mb-4">{error}</p>}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={handleClose}
                disabled={isLoading}
                className="flex-1 py-4 px-4 rounded-lg bg-slate-600 text-white/80 text-lg font-semibold hover:bg-slate-500 hover:text-white transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={isEmpty || isLoading || isSaved}
                className={`
                  flex-1 py-3 px-4 rounded-lg text-lg font-bold transition-all duration-200 flex items-center justify-center gap-1.5
                  disabled:cursor-not-allowed
                  ${isSaved
                    ? 'bg-green-500 text-white shadow-[0_6px_20px_rgba(34,197,94,0.4)]'
                    : isEmpty || isLoading
                      ? 'bg-slate-600 text-white/25 cursor-not-allowed'
                      : 'bg-amber-600 text-white shadow-[0_6px_20px_rgba(198,139,47,0.4)] hover:bg-amber-500 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(198,139,47,0.5)] active:translate-y-0'
                  }
                `}
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    Saving…
                  </>
                ) : isSaved ? (
                  <>
                    <span className="check-pop inline-block">✓</span>
                    Saved!
                  </>
                ) : (
                  <>
                    <svg className="w-6 h-6 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                      <polyline points="17 21 17 13 7 13 7 21" />
                      <polyline points="7 3 7 8 15 8" />
                    </svg>
                    Save
                  </>
                )}
              </button>
            </div>
          </div>
        </ModalContainer>
      </div>
    </div>,
    document.body
  );
}
