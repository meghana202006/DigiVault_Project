import { detectFileType } from './fileTypeDetection';
import { normalizeSectionType } from './sectionTypeHelper';

const SECTION_TO_EXPECTED_TYPE = {
  Documents: 'document',
  Images: 'image',
  Videos: 'video',
  Audio: 'audio',
};

const TYPE_TO_SECTION_LABEL = {
  document: 'Documents',
  image: 'Images',
  video: 'Videos',
  audio: 'Audio',
  other: 'Private',
};

/**
 * When `sectionTypeProp` is set (vault section upload), the detected file kind must match.
 * Private and dashboard/recent (no prop) allow any type.
 */
export async function validateFileForSection(file, sectionTypeProp) {
  if (!file || !sectionTypeProp) return { ok: true };

  const normalized = normalizeSectionType(sectionTypeProp);
  if (normalized === 'Private') return { ok: true };

  const expected = SECTION_TO_EXPECTED_TYPE[normalized];
  if (!expected) return { ok: true };

  const detected = await detectFileType(file, { useMagicNumbers: true });
  if (detected.type === expected) return { ok: true };

  const suggested = TYPE_TO_SECTION_LABEL[detected.type] || 'Private';
  return {
    ok: false,
    message: `This file belongs in the ${suggested} section, not ${normalized}. Please switch to ${suggested} and upload there.`,
  };
}
