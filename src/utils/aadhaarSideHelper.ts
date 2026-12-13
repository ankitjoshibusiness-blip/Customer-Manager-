import type { UploadedDocFile } from '../types/customer';

export type AadhaarSide = 'front' | 'back';

export interface AadhaarSideCounts {
  front: number;
  back: number;
  other: number;
  total: number;
}

/**
 * Normalizes an Aadhaar filename so Front and Back uploads remain clearly labeled
 * in Documents and can be counted separately across sessions.
 */
export function tagAadhaarFileName(rawName: string, side: AadhaarSide, timestamp = Date.now()): string {
  const trimmed = rawName.trim();
  const prefix = side === 'front' ? 'Aadhaar_Front' : 'Aadhaar_Back';

  if (!trimmed) {
    return `${prefix}_${timestamp}.pdf`;
  }

  const lower = trimmed.toLowerCase();
  const hasFront = /\bfront\b|_front\b|front_/.test(lower);
  const hasBack = /\bback\b|_back\b|back_/.test(lower);

  if (side === 'front' && hasFront && !hasBack) return trimmed;
  if (side === 'back' && hasBack && !hasFront) return trimmed;

  return `${prefix}_${trimmed}`;
}

/**
 * Counts Front, Back, and untagged Aadhaar files saved in a person's checklist bucket.
 */
export function countAadhaarSideFiles(files: UploadedDocFile[] | undefined | null): AadhaarSideCounts {
  if (!Array.isArray(files) || files.length === 0) {
    return { front: 0, back: 0, other: 0, total: 0 };
  }

  let front = 0;
  let back = 0;
  let other = 0;

  for (const file of files) {
    const lower = (file?.name || '').toLowerCase();
    const isBack = /\bback\b|_back\b|back_/.test(lower);
    const isFront = /\bfront\b|_front\b|front_/.test(lower);

    if (isBack && !isFront) {
      back += 1;
    } else if (isFront && !isBack) {
      front += 1;
    } else {
      other += 1;
    }
  }

  return {
    front,
    back,
    other,
    total: files.length,
  };
}
