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
    if (!VALID_PAN_ENTITY_CODES.has(value[3])) return;
    if (seen.has(value)) return;
    seen.add(value);
    let score = bonus;
    const entity = value[3];
    if (entity === 'P') score += 30; // Individual PAN is most common
    else score += 20;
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

function normalizeIndianDigits(value: string): string {
  return value.replace(/[૦-૯०-९]/g, (digit) => {
    const code = digit.charCodeAt(0);
    const zeroCode = code >= 0x0AE6 && code <= 0x0AEF ? 0x0AE6 : 0x0966;
    return String(code - zeroCode);
  });
}

export function extractAadhaarNumber(text: string): string | null {
  if (!text || !text.trim()) return null;
  text = normalizeIndianDigits(text);

  // Strip 16-digit VIDs and enrollment IDs (xxxx/xxxxx/xxxxx) before searching
  const sanitized = text
    .replace(/\bVID\s*[:#-]?\s*(?:\d[\s-]?){16}\b/gi, ' ')
    .replace(/(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g, ' ')
    .replace(/(?<!\d)\d{4}\/\d{5}\/\d{5}(?!\d)/g, ' ');

  const upper = sanitized.toUpperCase();
  const verhoeffCandidates: Array<{ digits: string; score: number }> = [];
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
    }
  }

  if (verhoeffCandidates.length > 0) {
    verhoeffCandidates.sort((a, b) => b.score - a.score);
    return formatAadhaarNumber(verhoeffCandidates[0].digits);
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

export interface ParsedAddressFields {
  houseNo?: string;
  street?: string;
  villageCity?: string;
  taluka?: string;
  district?: string;
  state?: string;
  pinCode?: string;
}

export interface ParsedAadhaarDetails {
  name?: string;
  fatherName?: string;
  spouseName?: string;
  aadhaarNumber?: string;
  mobile?: string;
  address?: ParsedAddressFields;
}

export interface ParsedPanDetails {
  panNumber?: string;
  name?: string;
  fatherName?: string;
}

const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Orissa',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Dadra and Nagar Haveli',
  'Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry',
];

const AADHAAR_NOISE_PATTERNS = [
  /government\s+of\s+india/i,
  /unique\s+identification/i,
  /\buidai\b/i,
  /\baadhaar?\b/i,
  /\baddress\b/i,
  /\bdownload\s*date\b/i,
  /\bissue\s*date\b/i,
  /\benrol/i,
  /\bvid\b/i,
  /\bmale\b|\bfemale\b|\btransgender\b/i,
  /\bdob\b|date\s+of\s+birth|year\s+of\s+birth|\byob\b/i,
  /help@|www\.|http|1947/i,
  /mera\s+aadhaar|meri\s+pehchan|proof\s+of\s+identity/i,
  /income\s+tax|permanent\s+account|govt\.?\s+of\s+india/i,
  /^(to|from|signature|verified|valid|digitally\s+signed)$/i,
];

function cleanNameLine(raw: string): string {
  return raw
    .replace(/^[^A-Za-z]+/, '')
    .replace(/[^A-Za-z.\s'-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLikelyEnglishPersonName(raw: string): boolean {
  const cleaned = cleanNameLine(raw);
  if (cleaned.length < 3 || cleaned.length > 50) return false;
  if (/\d/.test(cleaned)) return false;
  if (/^(S\/O|D\/O|W\/O|C\/O|S\.O|D\.O|W\.O|C\.O)\b/i.test(cleaned)) return false;
  if (AADHAAR_NOISE_PATTERNS.some((re) => re.test(cleaned))) return false;
  // Must be primarily Latin letters and spaces
  const lettersOnly = cleaned.replace(/[^A-Za-z]/g, '');
  if (lettersOnly.length < 3) return false;
  if (lettersOnly.length / cleaned.replace(/\s/g, '').length < 0.85) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 5) return false;
  return true;
}

function extractRelativeFromSegment(segment: string): {
  kind: 'father' | 'spouse';
  name: string;
  remainder: string;
} | null {
  const match = segment.match(
    /^\s*(?:(S\s*\/\s*O|D\s*\/\s*O|C\s*\/\s*O|S\.O\.?|D\.O\.?|C\.O\.?|Father(?:'s)?\s*Name)|(W\s*\/\s*O|W\.O\.?|Husband(?:'s)?\s*Name))\s*[:.\-]?\s*(.+)$/i
  );
  if (!match) return null;
  const isSpouse = Boolean(match[2]);
  const afterLabel = match[3].trim();
  // Stop at first comma or digit-led house/address token if on the same line
  const commaIdx = afterLabel.indexOf(',');
  const rawRel = commaIdx >= 0 ? afterLabel.slice(0, commaIdx) : afterLabel;
  const remainder = commaIdx >= 0 ? afterLabel.slice(commaIdx + 1).trim() : '';
  const relName = cleanNameLine(rawRel);
  if (!relName || relName.length < 2) return null;
  return {
    kind: isSpouse ? 'spouse' : 'father',
    name: relName,
    remainder,
  };
}

function looksLikeHouseNumber(token: string): boolean {
  const t = token.trim();
  if (!t || t.length > 28) return false;
  if (/^(house|flat|plot|shop|block|h\.?\s*no|f\.?\s*no|no\.?|sr\.?\s*no|ward|room|bldg|building|bungalow|quarter)\b/i.test(t)) {
    return true;
  }
  if (/^[A-Za-z]?\s*-?\s*\d+[A-Za-z0-9/\-]*$/.test(t)) return true;
  if (/^\d+[A-Za-z0-9/\-]*\s+[A-Za-z]/.test(t) && t.length <= 18) return true;
  return false;
}

function parseAddressBlock(rawBlock: string): {
  address: ParsedAddressFields;
  fatherName?: string;
  spouseName?: string;
} {
  let block = normalizeIndianDigits(rawBlock)
    .replace(/\r/g, '\n')
    .replace(/[|]+/g, ',')
    .replace(/\b(help@uidai[^\s]*|www\.uidai[^\s]*|1947)\b/gi, '')
    .trim();

  let fatherName: string | undefined;
  let spouseName: string | undefined;
  const address: ParsedAddressFields = {};

  // Extract 6-digit Indian PIN code (prefer last valid 6-digit PIN in block)
  const pinMatches = Array.from(block.matchAll(/(?<!\d)([1-9]\d{5})(?!\d)/g));
  if (pinMatches.length > 0) {
    const lastPin = pinMatches[pinMatches.length - 1];
    address.pinCode = lastPin[1];
    // Trim anything after the PIN code (e.g. footer / barcode text / Aadhaar number)
    block = block.slice(0, (lastPin.index ?? block.length)).trim();
  }

  // Strip explicit "Address:" prefix if still present
  block = block.replace(/^(?:address|પતા|સરનામું|पता)\s*[:.\-]?\s*/i, '').trim();

  // Extract state name if present
  for (const state of INDIAN_STATES) {
    const stateRe = new RegExp(`(?:^|[,\\s\\-])${state.replace(/\s+/g, '\\s+')}(?=$|[,\\s\\-])`, 'i');
    if (stateRe.test(block)) {
      address.state = state === 'Orissa' ? 'Odisha' : state;
      block = block.replace(stateRe, ',').trim();
      break;
    }
  }

  // Split into cleaned tokens by newline and comma
  const rawTokens = block
    .split(/[\n,]+/)
    .map((s) => s.replace(/^[\s\-:;]+|[\s\-:;]+$/g, '').trim())
    .filter(Boolean);

  const addressTokens: string[] = [];
  for (const token of rawTokens) {
    if (AADHAAR_NOISE_PATTERNS.some((re) => re.test(token))) continue;
    // Skip standalone 10-12 digit numbers (mobile/aadhaar)
    if (/^\d[\d\s\-]{8,}$/.test(token)) continue;
    if (/^(?:india|pin|pincode|pin\s*code)$/i.test(token)) continue;

    // Check S/O, D/O, W/O, C/O
    const rel = extractRelativeFromSegment(token);
    if (rel) {
      if (rel.kind === 'spouse' && !spouseName) spouseName = rel.name;
      if (rel.kind === 'father' && !fatherName) fatherName = rel.name;
      if (rel.remainder) addressTokens.push(rel.remainder);
      continue;
    }

    // Check explicit labeled tokens (Dist, Taluka, VTC/PO/Village)
    const distMatch = token.match(/^(?:dist(?:rict)?)\s*[:.\-]?\s*(.+)$/i);
    if (distMatch) {
      address.district = distMatch[1].trim();
      continue;
    }
    const talMatch = token.match(/^(?:tal(?:uka)?|tehsil|sub[\s-]*dist(?:rict)?|block)\s*[:.\-]?\s*(.+)$/i);
    if (talMatch) {
      address.taluka = talMatch[1].trim();
      continue;
    }
    const vtcMatch = token.match(/^(?:vtc|vill(?:age)?|city|town|p\.?o\.?|post(?:\s*office)?)\s*[:.\-]?\s*(.+)$/i);
    if (vtcMatch) {
      if (!address.villageCity) address.villageCity = vtcMatch[1].trim();
      continue;
    }

    // Strip embedded "DIST: X" or "PIN: 123456" tails
    const cleanedToken = token.replace(/\bpin\s*(?:code)?\s*[:.\-]?$/i, '').trim();
    if (cleanedToken) addressTokens.push(cleanedToken);
  }

  // De-duplicate adjacent identical tokens (e.g., "Rajula, Rajula" common on Aadhaar back)
  const deduped: string[] = [];
  for (const tok of addressTokens) {
    if (deduped.length === 0 || deduped[deduped.length - 1].toLowerCase() !== tok.toLowerCase()) {
      deduped.push(tok);
    }
  }

  // Assign structured fields from remaining positional tokens
  const remaining = [...deduped];
  if (remaining.length > 0 && looksLikeHouseNumber(remaining[0])) {
    address.houseNo = remaining.shift();
  }

  if (!address.district && remaining.length >= 2) {
    address.district = remaining.pop();
  }
  if (!address.villageCity && remaining.length >= 1) {
    // If more than 1 token left, last is village/city and earlier ones are street/area
    if (remaining.length >= 2 || address.houseNo) {
      address.villageCity = remaining.pop();
    }
  }
  if (remaining.length > 0) {
    address.street = remaining.join(', ');
  }

  return { address, fatherName, spouseName };
}

/**
 * Extracts structured Applicant/Co-applicant fields (Name, Father/Spouse Name,
 * Aadhaar Number, Mobile, and Address breakdown) from Aadhaar card OCR or PDF text.
 */
export function parseAadhaarDetailsFromText(rawText: string): ParsedAadhaarDetails {
  if (!rawText || !rawText.trim()) return {};

  const text = normalizeIndianDigits(rawText).replace(/\r/g, '\n');
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const result: ParsedAadhaarDetails = {};

  const aadhaarNumber = extractAadhaarNumber(text);
  if (aadhaarNumber) result.aadhaarNumber = aadhaarNumber;

  // Mobile number if explicitly labeled (common in e-Aadhaar PDFs)
  const mobileMatch = text.match(/(?:mobile|mob|phone|ph)\s*(?:no\.?|number)?\s*[:.\-]?\s*(?:\+?91[\s\-]?)?([6-9]\d{9})(?!\d)/i);
  if (mobileMatch) {
    result.mobile = mobileMatch[1];
  }

  // 1. Extract Name:
  // Strategy A: Explicit "Name:" label (excluding Father's/Mother's/Spouse's Name)
  for (const line of lines) {
    const labeled = line.match(/^(?:full\s+)?name\s*[:.\-]\s*(.+)$/i);
    if (labeled && isLikelyEnglishPersonName(labeled[1])) {
      result.name = cleanNameLine(labeled[1]);
      break;
    }
  }

  // Strategy B: Line(s) directly above DOB / Year of Birth line (standard Aadhaar front)
  if (!result.name) {
    const dobIdx = lines.findIndex((l) =>
      /\b(dob|date\s+of\s+birth|year\s+of\s+birth|yob)\b|જન્મ|जन्म/i.test(l)
    );
    if (dobIdx > 0) {
      for (let i = dobIdx - 1; i >= Math.max(0, dobIdx - 4); i--) {
        if (isLikelyEnglishPersonName(lines[i])) {
          result.name = cleanNameLine(lines[i]);
          break;
        }
      }
    }
  }

  // Strategy C: Line following "To" (standard e-Aadhaar letter)
  if (!result.name) {
    const toIdx = lines.findIndex((l) => /^to\b[:.\-]?$/i.test(l));
    if (toIdx >= 0) {
      for (let i = toIdx + 1; i < Math.min(lines.length, toIdx + 5); i++) {
        if (isLikelyEnglishPersonName(lines[i])) {
          result.name = cleanNameLine(lines[i]);
          break;
        }
      }
    }
  }

  // Strategy D: First clean person name line appearing right before S/O, D/O, W/O, C/O
  if (!result.name) {
    const relIdx = lines.findIndex((l) => /^(S\s*\/\s*O|D\s*\/\s*O|W\s*\/\s*O|C\s*\/\s*O)\b/i.test(l));
    if (relIdx > 0) {
      for (let i = relIdx - 1; i >= Math.max(0, relIdx - 3); i--) {
        if (isLikelyEnglishPersonName(lines[i])) {
          result.name = cleanNameLine(lines[i]);
          break;
        }
      }
    }
  }

  // 2. Scan lines for explicit S/O, D/O, W/O, C/O even if outside Address block
  for (const line of lines) {
    const rel = extractRelativeFromSegment(line);
    if (rel) {
      if (rel.kind === 'spouse' && !result.spouseName) result.spouseName = rel.name;
      if (rel.kind === 'father' && !result.fatherName) result.fatherName = rel.name;
    }
  }

  // 3. Extract Address block:
  // Look for explicit "Address" keyword first, otherwise start from S/O|D/O|W/O|C/O line
  const addrLabelMatch = text.match(/(?:^|\n)\s*(?:address|પતા|સરનામું|पता)\s*[:.\-]?\s*([\s\S]+)/i);
  let rawAddrBlock = '';
  if (addrLabelMatch) {
    rawAddrBlock = addrLabelMatch[1];
  } else {
    const relStartMatch = text.match(/(?:^|\n)\s*((?:S\s*\/\s*O|D\s*\/\s*O|W\s*\/\s*O|C\s*\/\s*O)[\s\S]+)/i);
    if (relStartMatch) {
      rawAddrBlock = relStartMatch[1];
    }
  }

  if (rawAddrBlock) {
    const parsedAddr = parseAddressBlock(rawAddrBlock);
    if (parsedAddr.fatherName && !result.fatherName) result.fatherName = parsedAddr.fatherName;
    if (parsedAddr.spouseName && !result.spouseName) result.spouseName = parsedAddr.spouseName;
    const hasAnyAddress = Object.values(parsedAddr.address).some((v) => Boolean(v && v.trim()));
    if (hasAnyAddress) {
      result.address = parsedAddr.address;
    }
  } else {
    // Minimal PIN fallback if address label wasn't recognized at all
    const pinMatch = text.match(/(?<!\d)([1-9]\d{5})(?!\d)/);
    if (pinMatch) {
      result.address = { pinCode: pinMatch[1] };
    }
  }

  return result;
}

/**
 * Extracts PAN Number, Name, and Father's Name from PAN card OCR or PDF text.
 */
export function parsePanDetailsFromText(rawText: string): ParsedPanDetails {
  if (!rawText || !rawText.trim()) return {};

  const text = normalizeIndianDigits(rawText).replace(/\r/g, '\n');
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const result: ParsedPanDetails = {};
  const panNumber = extractPanNumber(text);
  if (panNumber) result.panNumber = panNumber;

  // Labeled PAN 2.0 format: "Name" / "Father's Name"
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:father'?s?\s*name)\s*[:.\-]?$/i.test(line) && lines[i + 1] && isLikelyEnglishPersonName(lines[i + 1])) {
      result.fatherName = cleanNameLine(lines[i + 1]);
      continue;
    }
    const inlineFather = line.match(/^father'?s?\s*name\s*[:.\-]\s*(.+)$/i);
    if (inlineFather && isLikelyEnglishPersonName(inlineFather[1])) {
      result.fatherName = cleanNameLine(inlineFather[1]);
      continue;
    }
    if (/^(?:name)\s*[:.\-]?$/i.test(line) && lines[i + 1] && isLikelyEnglishPersonName(lines[i + 1])) {
      if (!result.name) result.name = cleanNameLine(lines[i + 1]);
      continue;
    }
    const inlineName = line.match(/^name\s*[:.\-]\s*(.+)$/i);
    if (inlineName && isLikelyEnglishPersonName(inlineName[1]) && !result.name) {
      result.name = cleanNameLine(inlineName[1]);
    }
  }

  // Classic PAN layout fallback: candidate alphabetic lines before DOB date (DD/MM/YYYY)
  if (!result.name || !result.fatherName) {
    const dobIdx = lines.findIndex((l) => /\b\d{2}[\/\-]\d{2}[\/\-]\d{4}\b/.test(l));
    const searchEnd = dobIdx > 0 ? dobIdx : lines.length;
    const candidateNames: string[] = [];
    for (let i = 0; i < searchEnd; i++) {
      const line = lines[i];
      if (panNumber && line.toUpperCase().includes(panNumber)) continue;
      if (/^name\b|^father'?s?\s*name\b|^permanent\s+account/i.test(line)) continue;
      if (isLikelyEnglishPersonName(line)) {
        candidateNames.push(cleanNameLine(line));
      }
    }
    if (!result.name && candidateNames[0]) result.name = candidateNames[0];
    if (!result.fatherName && candidateNames[1]) result.fatherName = candidateNames[1];
  }

  return result;
}
