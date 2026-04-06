import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getMasterKey } from '../../utils/megaHelpers/deriveMasterKey';
import { detectFileType } from '../../utils/fileTypeDetection';
import { normalizeSectionType } from '../../utils/sectionTypeHelper';
import { validateFileForSection } from '../../utils/sectionUploadValidation';
import { useUploadSession } from '../../context/UploadSessionContext';

/** Per-upload limit shown in the modal (must stay in sync with any server limits you add later). */
const MAX_UPLOAD_FILE_MB = 20;
const MAX_UPLOAD_FILE_BYTES = MAX_UPLOAD_FILE_MB * 1024 * 1024;

const UploadFileModal = ({
  isOpen,
  onClose,
  onUploadSuccess,
  sectionType: sectionTypeProp,
  parentPath = ''
}) => {
  const [selectedFile, setSelectedFile] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const { beginUpload, showUploadToast } = useUploadSession();

  const fileInputRef = useRef(null);

  const handleFileSelect = (file) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_FILE_BYTES) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      showUploadToast(
        `File too large (${sizeMb} MB). Maximum upload size is ${MAX_UPLOAD_FILE_MB} MB. Choose a smaller file.`,
        'warning',
        6500
      );
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    const name = (file.name && typeof file.name === 'string')
      ? file.name.replace(/^.*[/\\]/, '').trim() || 'file'
      : 'file';
    setSelectedFile({
      file,
      name,
      size: file.size,
      formattedSize: (file.size / (1024 * 1024)).toFixed(2) + ' MB',
      type: file.type
    });
  };

  const handleUpload = async () => {
    if (!selectedFile || isUploading) return;
    if (selectedFile.file.size > MAX_UPLOAD_FILE_BYTES) {
      showUploadToast(
        `This file exceeds the ${MAX_UPLOAD_FILE_MB} MB limit. Choose a smaller file.`,
        'warning',
        6500
      );
      return;
    }

    setIsUploading(true);
    try {
      const [fileTypeResult, masterKey] = await Promise.all([
        detectFileType(selectedFile.file, { useMagicNumbers: true }),
        getMasterKey()
      ]);

      if (!masterKey) {
        showUploadToast('Master key missing. Please refresh or log in again.', 'error');
        return;
      }

      const validation = await validateFileForSection(selectedFile.file, sectionTypeProp);
      if (!validation.ok) {
        showUploadToast(validation.message, 'warning');
        return;
      }

      const sectionForUpload = sectionTypeProp
        ? normalizeSectionType(sectionTypeProp)
        : (fileTypeResult.section || 'Private');

      const started = beginUpload({
        file: selectedFile.file,
        displayName: selectedFile.name,
        sectionType: sectionForUpload,
        parentPath,
        onSuccess: (completedFile) => {
          onUploadSuccess?.(completedFile);
        }
      });

      if (!started) return;

      onClose();
      setSelectedFile(null);
    } catch (error) {
      console.error('Upload process failed:', error);
      const msg = error.response?.data?.message || error.message;
      showUploadToast(`Upload failed: ${msg || error.message}`, 'error');
    } finally {
      setIsUploading(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-gray-900/50 backdrop-blur-sm p-5">
      <div className="max-w-[500px] w-full bg-[#1a2332] p-10 rounded-3xl border border-[#2d3748]">
        <h2 className="text-2xl font-bold text-white mb-6">Upload & Encrypt</h2>

        <div
          onClick={() => !isUploading && fileInputRef.current?.click()}
          className={`border-2 border-dashed border-[#3d4a5c] rounded-2xl p-10 text-center transition-all hover:border-[#2dd4bf] ${isUploading ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'}`}
        >
          <input
            type="file"
            ref={fileInputRef}
            className="hidden"
            onChange={(e) => handleFileSelect(e.target.files?.[0])}
          />
          <p className="text-[#94a3b8]">{selectedFile ? selectedFile.name : 'Select a file to begin'}</p>
          <p className="text-[#64748b] text-sm mt-3">
            Maximum file size: <span className="text-[#94a3b8] font-medium">{MAX_UPLOAD_FILE_MB} MB</span>
          </p>
        </div>

        <div className="flex gap-4 mt-8">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 cursor-pointer bg-[#2d3748] text-white rounded-xl hover:brightness-110 active:brightness-95 transition-all"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleUpload}
            disabled={!selectedFile || isUploading}
            className={`flex-1 py-3 bg-[#2dd4bf] text-[#0f1419] font-bold rounded-xl transition-all hover:brightness-110 active:brightness-95 disabled:opacity-100 disabled:brightness-[0.88] disabled:hover:brightness-[0.88] ${
              !selectedFile && !isUploading
                ? 'cursor-not-allowed'
                : isUploading
                  ? 'cursor-wait disabled:cursor-wait'
                  : 'cursor-pointer'
            }`}
          >
            {isUploading ? 'Processing...' : 'Upload Now'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default UploadFileModal;
