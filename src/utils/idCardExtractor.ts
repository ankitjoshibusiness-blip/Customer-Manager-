import type { DocumentChecklistData, UploadedDocFile } from '../types/customer';
import { isMaskedAadhaarFile } from './aadhaarMaskFiles';

// Verhoeff algorithm tables used by UIDAI for 12-digit Indian Aadhaar checksum validation
const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function isValidVerhoeff(numStr: string): boolean {
  if (!/^\d+$/.test(numStr) || numStr.length === 0) return false;
  let c = 0;
  const len = numStr.length;
  for (let i = 0; i < len; i++) {
    const digit = Number(numStr[len - 1 - i]);
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][digit]];
  }
  return c === 0;
}

export function formatAadhaarNumber(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Preserve masked Aadhaar format like "XXXX XXXX 1234"
  const maskedMatch = trimmed.match(/^[xX*]{4}[\s-]?[xX*]{4}[\s-]?(\d{4})$/);
  if (maskedMatch) {
    return `XXXX XXXX ${maskedMatch[1]}`;
  }

  const digits = trimmed.replace(/\D/g, '').slice(0, 12);
  if (!digits) return '';
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function formatPanNumber(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

const VALID_PAN_ENTITY_CODES = new Set(['P', 'C', 'H', 'F', 'A', 'T', 'B', 'L', 'J', 'G']);

export function extractPanNumber(text: string): string | null {
  if (!text || !text.trim()) return null;

  const upper = text.toUpperCase();
  const candidates: Array<{ value: string; score: number }> = [];
  const seen = new Set<string>();

  const addCandidate = (value: string, bonus = 0) => {
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(value)) return;
    if (seen.has(value)) return;
    seen.add(value);
    let score = bonus;
    const entity = value[3];
    if (entity === 'P') score += 30; // Individual PAN is most common
    else if (VALID_PAN_ENTITY_CODES.has(entity)) score += 20;
    else score -= 10;
    candidates.push({ value, score });
  };

  // 1. Direct clean 10-char PAN matches
  const directRegex = /(?<![A-Z0-9])([A-Z]{5}[0-9]{4}[A-Z])(?![A-Z0-9])/g;
  let match: RegExpExecArray | null;
  while ((match = directRegex.exec(upper)) !== null) {
    const start = Math.max(0, match.index - 80);
    const context = upper.slice(start, match.index + 20);
    const nearKeyword =
      context.includes('PERMANENT ACCOUNT') ||
      context.includes('INCOME TAX') ||
      /\bPAN\b/.test(context);
    addCandidate(match[1], nearKeyword ? 40 : 10);
  }

  // 2. Spaced OCR output like "ABCDE 1234 F" or "A B C D E 1 2 3 4 F"
  const spacedRegex = /(?<![A-Z0-9])([A-Z]{5})\s+([0-9]{4})\s*([A-Z])(?![A-Z0-9])/g;
  while ((match = spacedRegex.exec(upper)) !== null) {
    addCandidate(`${match[1]}${match[2]}${match[3]}`, 15);
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].value;
}

export function extractAadhaarNumber(text: string): string | null {
  if (!text || !text.trim()) return null;

  // Strip 16-digit VIDs and enrollment IDs (xxxx/xxxxx/xxxxx) before searching
  const sanitized = text
    .replace(/\bVID\s*[:#-]?\s*(?:\d[\s-]?){16}\b/gi, ' ')
    .replace(/(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g, ' ')
    .replace(/(?<!\d)\d{4}\/\d{5}\/\d{5}(?!\d)/g, ' ');

  const upper = sanitized.toUpperCase();
  const verhoeffCandidates: Array<{ digits: string; score: number }> = [];
  const formattedFallbackCandidates: Array<{ digits: string; score: number }> = [];
  const seen = new Set<string>();

  // Match 4-4-4 spaced/hyphenated or contiguous 12-digit numbers starting with 2-9
  const aadhaarRegex = /(?<!\d)([2-9]\d{3})([\s-]?)(\d{4})\2(\d{4})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = aadhaarRegex.exec(sanitized)) !== null) {
    const sep = match[2];
    const digits = `${match[1]}${match[3]}${match[4]}`;
    if (seen.has(digits)) continue;
    // Reject trivial repeated patterns like 222222222222
    if (/^(\d)\1{11}$/.test(digits)) continue;
    seen.add(digits);

    const start = Math.max(0, match.index - 100);
    const end = Math.min(upper.length, match.index + match[0].length + 60);
    const context = upper.slice(start, end);
    const nearAadhaarKeyword =
      context.includes('AADHAAR') ||
      context.includes('AADHAR') ||
      context.includes('UIDAI') ||
      context.includes('UNIQUE IDENTIFICATION') ||
      context.includes('GOVERNMENT OF INDIA') ||
      context.includes('YOUR AADHAAR') ||
      sanitized.slice(start, end).includes('આધાર') ||
      sanitized.slice(start, end).includes('आधार');

    const score = (sep ? 20 : 0) + (nearAadhaarKeyword ? 40 : 0);

    if (isValidVerhoeff(digits)) {
      verhoeffCandidates.push({ digits, score });
    } else if (sep && nearAadhaarKeyword) {
      formattedFallbackCandidates.push({ digits, score });
    }
  }

  if (verhoeffCandidates.length > 0) {
    verhoeffCandidates.sort((a, b) => b.score - a.score);
    return formatAadhaarNumber(verhoeffCandidates[0].digits);
  }

  if (formattedFallbackCandidates.length > 0) {
    formattedFallbackCandidates.sort((a, b) => b.score - a.score);
    return formatAadhaarNumber(formattedFallbackCandidates[0].digits);
  }

  // Final fallback: masked Aadhaar number like "XXXX XXXX 1234"
  const maskedMatch = sanitized.match(/(?<![A-Za-z0-9])[xX*]{4}[\s-][xX*]{4}[\s-](\d{4})(?!\d)/);
  if (maskedMatch) {
    return `XXXX XXXX ${maskedMatch[1]}`;
  }

  return null;
}

export interface PersonIdentityDocs {
  aadhaarUris: string[];
  panUris: string[];
  signature: string;
}

function asUploadedList(value: unknown): UploadedDocFile[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is UploadedDocFile =>
      Boolean(item && typeof item === 'object' && typeof (item as UploadedDocFile).uri === 'string')
  );
}

export function collectIdentityDocUrisForPerson(
  checklist: DocumentChecklistData | undefined,
  personIndex: number
): PersonIdentityDocs {
  const bucket = checklist?.[`person_${personIndex}`];
  if (!bucket || typeof bucket !== 'object') {
    return { aadhaarUris: [], panUris: [], signature: '' };
  }

  const aadhaarFiles: UploadedDocFile[] = [];
  const panFiles: UploadedDocFile[] = [];

  for (const [key, value] of Object.entries(bucket)) {
    if (!key.startsWith('files_')) continue;
    const files = asUploadedList(value);
    if (files.length === 0) continue;

    const lowerKey = key.toLowerCase();
    if (lowerKey.includes('aadhaar') || lowerKey.includes('aadhar')) {
      aadhaarFiles.push(...files);
    } else if (lowerKey.includes('pan card') || /_pan\b/.test(lowerKey) || lowerKey.endsWith('pan')) {
      panFiles.push(...files);
    }
  }

  // Prioritize unmasked Aadhaar files before masked ones so the full 12-digit number is found first
  const sortedAadhaar = [...aadhaarFiles].sort((a, b) => {
    const aMasked = isMaskedAadhaarFile(a) ? 1 : 0;
    const bMasked = isMaskedAadhaarFile(b) ? 1 : 0;
    return aMasked - bMasked;
  });

  const aadhaarUris = Array.from(new Set(sortedAadhaar.map((f) => f.uri).filter(Boolean)));
  const panUris = Array.from(new Set(panFiles.map((f) => f.uri).filter(Boolean)));

  return {
    aadhaarUris,
    panUris,
    signature: `a:${aadhaarUris.join(',')}|p:${panUris.join(',')}`,
  };
}
