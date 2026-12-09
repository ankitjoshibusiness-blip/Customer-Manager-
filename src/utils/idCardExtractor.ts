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

  // Match 4-4-4 spaced/hyphenated (allowing variable whitespace) or contiguous 12-digit numbers starting with 2-9
  const addVerhoeffCandidate = (rawDigits: string, hasSeparator: boolean, matchIndex: number, matchLen: number) => {
    if (!/^[2-9]\d{11}$/.test(rawDigits)) return;
    if (seen.has(rawDigits)) return;
    // Reject trivial repeated patterns like 222222222222
    if (/^(\d)\1{11}$/.test(rawDigits)) return;
    if (!isValidVerhoeff(rawDigits)) return;
    seen.add(rawDigits);

    const start = Math.max(0, matchIndex - 100);
    const end = Math.min(upper.length, matchIndex + matchLen + 60);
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

    const score = (hasSeparator ? 20 : 0) + (nearAadhaarKeyword ? 40 : 0);
    verhoeffCandidates.push({ digits: rawDigits, score });
  };

  const aadhaarRegex = /(?<!\d)([2-9]\d{3})([\s.\-–—_]+)?(\d{4})([\s.\-–—_]+)?(\d{4})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = aadhaarRegex.exec(sanitized)) !== null) {
    const sep1 = Boolean(match[2]);
    const sep2 = Boolean(match[4]);
    addVerhoeffCandidate(`${match[1]}${match[3]}${match[5]}`, sep1 && sep2, match.index, match[0].length);
  }

  // Pass 2: Repair common OCR digit lookalikes (O/D->0, I/l/|->1, Z->2, S->5, G->6, T->7, B->8, q->9)
  // inside 4-4-4 groups, strictly guarded by Verhoeff checksum validation so false positives are rejected.
  if (verhoeffCandidates.length === 0) {
    const fuzzyRegex =
      /(?<![A-Za-z0-9])([2-9OoDIl|ZzSsGTBq\d]{4})[\s.\-–—_]+([0-9OoDIl|ZzSsGTBq]{4})[\s.\-–—_]+([0-9OoDIl|ZzSsGTBq]{4})(?![A-Za-z0-9])/g;
    while ((match = fuzzyRegex.exec(sanitized)) !== null) {
      const raw = `${match[1]}${match[2]}${match[3]}`;
      // Require at least 9 real digits so normal English words never get converted
      const realDigitCount = (raw.match(/\d/g) || []).length;
      if (realDigitCount < 9) continue;
      const repaired = raw
        .replace(/[OoD]/g, '0')
        .replace(/[Il|]/g, '1')
        .replace(/[Zz]/g, '2')
        .replace(/[Ss]/g, '5')
        .replace(/G/g, '6')
        .replace(/T/g, '7')
        .replace(/B/g, '8')
        .replace(/q/g, '9');
      addVerhoeffCandidate(repaired, true, match.index, match[0].length);
    }
  }

  if (verhoeffCandidates.length > 0) {
    verhoeffCandidates.sort((a, b) => b.score - a.score);
    return formatAadhaarNumber(verhoeffCandidates[0].digits);
  }

  // Final fallback: masked Aadhaar number like "XXXX XXXX 1234"
  const maskedMatch = sanitized.match(/(?<![A-Za-z0-9])[xX*]{4}[\s-]+([xX*]{4})[\s-]+(\d{4})(?!\d)/);
  if (maskedMatch) {
    return `XXXX XXXX ${maskedMatch[2]}`;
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
  // Strip leading photo-frame / card-border artifacts FIRST (e.g. `| Rameshbhai Patel`, `] Rameshbhai Patel`)
  const withoutLeadingBorder = raw.replace(/^[^A-Za-z]+/, '');
  // Then cut off trailing QR/border punctuation artifacts (e.g. `Maganbhai Patel "aaa aaa` or `Patel | [===]`)
  const beforeQrJunk = withoutLeadingBorder.split(/["[\]{}|=<>~_*#@^\\]/)[0] || '';
  const cleaned = beforeQrJunk
    .replace(/[^A-Za-z.\s'-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Drop trailing QR-pattern tokens (e.g. repeated chars like `aaa`, `eee`, `mmm`, or digits)
  const words = cleaned.split(' ').filter(Boolean);
  const kept: string[] = [];
  for (const w of words) {
    const bare = w.replace(/[^A-Za-z]/g, '');
    if (!bare) break;
    if (/^([a-z])\1{2,}$/i.test(bare)) break;
    if (/\d/.test(w)) break;
    kept.push(w);
  }
  return kept.join(' ').trim();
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
  // Handle OCR confusions: S/O -> S/0, SIO, S/Q; W/O -> W/0; D/O -> D/0; C/O -> C/0
  const match = segment.match(
    /^\s*(?:([SDC]\s*\/\s*[O0Q]|[SDC]\.[O0]\.?|[SDC]IO|Father(?:'s)?\s*Name)|(W\s*\/\s*[O0Q]|W\.[O0]\.?|WIO|Husband(?:'s)?\s*Name))\s*[:.\-,]?\s*(.+)$/i
  );
  if (!match) return null;
  const isSpouse = Boolean(match[2]);
  const afterLabel = match[3].trim();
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
  if (!t || t.length > 30) return false;
  if (/^(house|flat|plot|shop|block|h\.?\s*no|f\.?\s*no|no\.?|sr\.?\s*no|ward|room|bldg|building|bungalow|quarter|door|d\.?\s*no|survey|gat)\b/i.test(t)) {
    return true;
  }
  if (/^[A-Za-z]?\s*-?\s*\d+[A-Za-z0-9/\-]*$/.test(t)) return true;
  if (/^\d+[A-Za-z0-9/\-]*\s+[A-Za-z]/.test(t) && t.length <= 20) return true;
  return false;
}

const REGIONAL_STATE_MAP: Array<[RegExp, string]> = [
  [/ગુજરાત|गुजरात/, 'Gujarat'],
  [/મહારાષ્ટ્ર|महाराष्ट्र/, 'Maharashtra'],
  [/રાજસ્થાન|राजस्थान/, 'Rajasthan'],
  [/મધ્ય\s*પ્રદેશ|मध्य\s*प्रदेश/, 'Madhya Pradesh'],
  [/ઉત્તર\s*પ્રદેશ|उत्तर\s*प्रदेश/, 'Uttar Pradesh'],
  [/દિલ્હી|दिल्ली/, 'Delhi'],
  [/કર્ણાટક|कर्नाटक/, 'Karnataka'],
  [/પંજાબ|पंजाब/, 'Punjab'],
  [/હરિયાણા|हरियाणा/, 'Haryana'],
  [/બિહાર|बिहार/, 'Bihar'],
];

function findIndianStateInText(value: string): { state: string; regex: RegExp } | null {
  for (const state of INDIAN_STATES) {
    const stateRe = new RegExp(`(?:^|[,\\s\\-:/])${state.replace(/\s+/g, '\\s+')}(?=$|[,\\s\\-:/])`, 'i');
    if (stateRe.test(value)) {
      return {
        state: state === 'Orissa' ? 'Odisha' : state,
        regex: stateRe,
      };
    }
  }
  for (const [re, canonical] of REGIONAL_STATE_MAP) {
    if (re.test(value)) {
      return { state: canonical, regex: re };
    }
  }
  return null;
}

const ALLOWED_SHORT_ADDR_WORDS = new Set([
  'no', 'rd', 'st', 'nr', 'at', 'po', 'ta', 'tq', 'to', 'of', 'in', 'on', 'by',
  'co', 'so', 'wo', 'do', 'ap', 'up', 'mp', 'hp', 'jk', 'wb', 'tn', 'kl', 'ka', 'mh', 'gj', 'rj',
  'opp', 'bldg', 'soc', 'apt', 'flr', 'sec', 'blk', 'ext', 'chs', 'dist', 'tal', 'vtc',
]);

function isQrGarbageWord(word: string): boolean {
  const clean = word.replace(/[^A-Za-z0-9]/g, '');
  if (!clean) return false;
  // 4+ identical consecutive letters (e.g. "FFFF", "EEEE") or 3+ in a >=5-char word
  if (/([A-Za-z])\1{3,}/i.test(clean)) return true;
  if (clean.length >= 5 && /([A-Za-z])\1{2,}/i.test(clean)) return true;
  // Long vowel-less ASCII letter soup (6+ letters with zero vowels/digits, typical of QR blocks)
  if (clean.length >= 6 && /^[A-Za-z]+$/.test(clean) && !/[aeiouy]/i.test(clean)) return true;
  // Long mixed random case gibberish (e.g. "FePeEfP" with 3+ internal case switches)
  if (clean.length >= 6 && /^[A-Za-z]+$/.test(clean)) {
    let switches = 0;
    for (let i = 1; i < clean.length; i++) {
      const prevUpper = clean[i - 1] >= 'A' && clean[i - 1] <= 'Z';
      const curUpper = clean[i] >= 'A' && clean[i] <= 'Z';
      if (prevUpper !== curUpper) switches++;
    }
    if (switches >= 3) return true;
  }
  return false;
}

function isSuspiciousShortNoiseWord(word: string): boolean {
  const clean = word.replace(/[^A-Za-z0-9]/g, '');
  if (!clean) return true;
  if (/^\d+$/.test(clean)) return false;
  if (clean.length > 2) return false;
  if (ALLOWED_SHORT_ADDR_WORDS.has(clean.toLowerCase())) return false;
  // Single capital letter like "A" or "B" (building wing) is ok alone, but random lowercase/mixed 1-2 char tokens ("k", "Fh", "hh", "wf") are QR speckles
  if (clean.length === 1 && /^[A-Z]$/.test(clean)) return false;
  return true;
}

/**
 * Strips QR-code / barcode OCR gibberish from an address line.
 * Because Aadhaar QR codes sit to the right of the Address block, once QR garbage begins on a line,
 * everything from that garbage token to the end of the line is truncated cleanly.
 */
function sanitizeLineOfQrNoise(line: string): string {
  const words = line.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';

  const kept: string[] = [];
  let consecutiveShortNoise = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (isQrGarbageWord(w)) {
      // Truncate rest of line once QR block garbage begins
      break;
    }
    if (isSuspiciousShortNoiseWord(w)) {
      consecutiveShortNoise++;
      if (consecutiveShortNoise >= 2) {
        // Remove the previous short noise word too and stop scanning this line
        if (kept.length > 0) kept.pop();
        break;
      }
      kept.push(w);
    } else {
      consecutiveShortNoise = 0;
      kept.push(w);
    }
  }

  // Drop a lone trailing single-char speckle if present
  while (kept.length > 0 && isSuspiciousShortNoiseWord(kept[kept.length - 1])) {
    kept.pop();
  }

  // If the entire line was mostly 1-2 char speckles (e.g. "k Fh hh wf P"), reject it
  if (kept.length > 0) {
    const shortCount = kept.filter((w) => w.replace(/[^A-Za-z0-9]/g, '').length <= 2).length;
    if (kept.length >= 3 && shortCount / kept.length >= 0.7) return '';
  }

  return kept.join(' ').trim();
}

export function containsOcrQrNoise(text: string): boolean {
  if (!text) return false;
  const words = text.split(/\s+/);
  let badWords = 0;
  for (const w of words) {
    if (isQrGarbageWord(w)) {
      badWords++;
      if (badWords >= 1) return true;
    }
  }
  return false;
}

/**
 * Detects English-OCR gibberish produced when Tesseract (eng) tries to read
 * Gujarati/Devanagari script or blurry artifacts (e.g. "r Het]: well ofl etsl", "Aes rObiv").
 */
export function isGarbledOcrToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return true;

  // Stray brackets, braces, backticks, angle brackets, or tildes never appear in real Indian addresses
  if (/[\[\]{}<>=~^`\\]/.test(trimmed)) return true;

  // Mid-word colon or semicolon (e.g. "Het]:" or "a:b") outside standard prefixes like "S/O:" / "Plot:"
  if (/[A-Za-z][\]\)]:|\b[a-z]{1,3}:[a-z]/i.test(trimmed)) return true;

  // Lone lowercase single letter before a capitalized word (e.g. "r Het")
  if (/^[a-z]\s+[A-Z]/.test(trimmed)) return true;

  const words = trimmed.split(/\s+/).filter(Boolean);
  let weirdWordCount = 0;

  for (const rawWord of words) {
    const clean = rawWord.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    if (!clean) continue;

    if (isQrGarbageWord(clean)) return true;

    // Internal lowercase->UPPERCASE transition inside a word (e.g. "rObiv", "bOtad") is a classic
    // English-OCR-misreading-Gujarati-script artifact (skip valid alphanumeric codes like "10A", "B-204").
    if (/^[A-Za-z]+$/.test(clean) && /[a-z][A-Z]/.test(clean)) {
      return true;
    }

    // Impossible English/Indian consonant-cluster endings like "etsl", "edetst", "ofl"
    if (/^[a-z]{3,}$/.test(clean) && /(?:tsl|tst|fl|bv|gv|dv|kv|pv|tv|wv|zv)$/i.test(clean)) {
      weirdWordCount++;
    }
  }

  if (weirdWordCount >= 2) return true;
  if (words.length <= 2 && weirdWordCount >= 1) return true;

  return false;
}

function scoreParsedAddress(addr: ParsedAddressFields): number {
  let score = 0;
  const asciiCount = (v?: string) => (v ? v.replace(/[^A-Za-z]/g, '').length : 0);
  if (addr.pinCode && /^[1-9]\d{5}$/.test(addr.pinCode)) score += 30;
  if (addr.state) score += 22;
  if (addr.district) score += 16 + Math.min(8, asciiCount(addr.district));
  if (addr.villageCity) score += 16 + Math.min(8, asciiCount(addr.villageCity));
  if (addr.taluka) score += 12 + Math.min(6, asciiCount(addr.taluka));
  if (addr.street) {
    score += 18 + Math.min(12, asciiCount(addr.street));
    // Penalize overly long or noisy street captures so clean cropped regions win
    if (addr.street.length > 90) score -= 18;
    if (containsOcrQrNoise(addr.street)) score -= 40;
  }
  if (addr.houseNo) score += 12;
  // Penalize bogus matches that only captured a single boilerplate fragment with no PIN/state
  if (!addr.pinCode && !addr.state && !addr.district && !addr.villageCity) {
    score = Math.min(score, 5);
  }
  return score;
}

function parseAddressBlock(
  rawBlock: string,
  allowRegionalScript = false
): {
  address: ParsedAddressFields;
  fatherName?: string;
  spouseName?: string;
} {
  let block = normalizeIndianDigits(rawBlock)
    .replace(/\r/g, '\n')
    .replace(/[|]+/g, ',')
    // Remove 16-digit VIDs, 12-digit Aadhaar numbers, enrollment IDs, and helpline/URLs before PIN matching
    .replace(/\bVID\s*[:#-]?\s*(?:\d[\s-]?){16}\b/gi, '\n')
    .replace(/(?<!\d)[2-9]\d{3}[\s-]\d{4}[\s-]\d{4}(?!\d)/g, '\n')
    .replace(/(?<!\d)\d{4}\/\d{5}\/\d{5}(?!\d)/g, '\n')
    .replace(/\b(help@uidai[^\s]*|www\.uidai[^\s]*|myaadhaar[^\s]*|1947|1800\s*300\s*1947)\b/gi, '')
    .trim();

  let fatherName: string | undefined;
  let spouseName: string | undefined;
  const address: ParsedAddressFields = {};

  // Strip explicit "Address:" prefix (including OCR typos like "Addres:" or non-ASCII label prefix)
  block = block
    .replace(/^[^\nA-Za-z0-9]*(?:addr[a-z]{1,4}|પતા|સરનામું|पता)\s*[:.\-;]?\s*/i, '')
    .trim();

  // Limit block to a reasonable window (~450 chars) so distant unrelated sections never pollute it
  if (block.length > 500) {
    block = block.slice(0, 500);
  }

  // Extract 6-digit Indian PIN code — prefer PIN labeled or adjacent to state/end of address
  // Also handles OCR-spaced PINs ("364 710") and lookalike typos ("36471O" / "3647I0") right after PIN/State.
  const pinMatches = Array.from(block.matchAll(/(?<!\d)([1-9]\d{2})\s?(\d{3})(?!\d)/g));
  if (pinMatches.length > 0) {
    const chosenPin =
      pinMatches.find((m) => {
        const before = block.slice(Math.max(0, (m.index ?? 0) - 55), m.index ?? 0);
        return /\bpin\b/i.test(before) || Boolean(findIndianStateInText(before));
      }) ??
      pinMatches.find((m) => !/\s/.test(m[0])) ??
      pinMatches[0];
    address.pinCode = `${chosenPin[1]}${chosenPin[2]}`;
    // Trim footer / barcode / back-card boilerplate after the PIN code
    block = block.slice(0, chosenPin.index ?? block.length).trim();
  } else {
    // Anchored fuzzy PIN fallback inside address block (e.g. "Gujarat - 36471O" or "PIN: 3647I0")
    const fuzzyBlockPin = block.match(
      /(?:\bpin\s*(?:code)?\s*[:.\-]?|[-,])\s*([1-9][0-9OoIl|SBZG]{2}\s?[0-9OoIl|SBZG]{3})(?![A-Za-z0-9])/i
    );
    if (fuzzyBlockPin) {
      const compact = fuzzyBlockPin[1].replace(/\s+/g, '');
      const realDigits = (compact.match(/\d/g) || []).length;
      if (realDigits >= 4) {
        const repaired = compact
          .replace(/[Oo]/g, '0')
          .replace(/[Il|]/g, '1')
          .replace(/Z/gi, '2')
          .replace(/S/gi, '5')
          .replace(/G/g, '6')
          .replace(/B/g, '8');
        if (/^[1-9]\d{5}$/.test(repaired)) {
          address.pinCode = repaired;
          block = block.slice(0, fuzzyBlockPin.index ?? block.length).trim();
        }
      }
    }
  }

  // Extract state name if present (also handle "State: Gujarat")
  const explicitStateMatch = block.match(/\bstate\s*[:.\-]\s*([A-Za-z][A-Za-z\s]{2,30})/i);
  if (explicitStateMatch) {
    const found = findIndianStateInText(explicitStateMatch[1]);
    if (found) {
      address.state = found.state;
      block = block.replace(explicitStateMatch[0], ',').trim();
    }
  }
  if (!address.state) {
    const foundState = findIndianStateInText(block);
    if (foundState) {
      address.state = foundState.state;
      block = block.replace(foundState.regex, ',').trim();
    }
  }

  // First sanitize each line against QR-code OCR gibberish before splitting on commas
  const sanitizedLines = block
    .split('\n')
    .map((line) => (allowRegionalScript ? line : sanitizeLineOfQrNoise(line)))
    .filter(Boolean);

  // Split into cleaned tokens by newline and comma
  const rawTokens = sanitizedLines
    .join('\n')
    .split(/[\n,]+/)
    .map((s) => {
      const stripped = allowRegionalScript ? s : s.replace(/[^\x20-\x7E]+/g, ' ');
      const cleaned = stripped
        .replace(/^[\s\-:;./]+|[\s\-:;]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return allowRegionalScript ? cleaned : sanitizeLineOfQrNoise(cleaned);
    })
    .filter(Boolean);

  const addressTokens: string[] = [];
  for (const token of rawTokens) {
    if (AADHAAR_NOISE_PATTERNS.some((re) => re.test(token))) continue;
    // Skip UIDAI instruction sentences if any leaked into the block
    if (/\b(proof\s+of|citizenship|online|update\s+your|authentication|qr\s*code|verification)\b/i.test(token)) {
      continue;
    }
    // Skip standalone 10-12 digit numbers (mobile/aadhaar) or dates
    if (/^\d[\d\s\-]{8,}$/.test(token)) continue;
    if (/^\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(token)) continue;
    if (/^(?:india|pin|pincode|pin\s*code|state|address|addr)$/i.test(token)) continue;

    // Check S/O, D/O, W/O, C/O (including OCR S/0, W/0, etc.)
    const rel = extractRelativeFromSegment(token);
    if (rel) {
      if (rel.kind === 'spouse' && !spouseName) spouseName = rel.name;
      if (rel.kind === 'father' && !fatherName) fatherName = rel.name;
      if (rel.remainder) addressTokens.push(rel.remainder);
      continue;
    }

    // Check explicit labeled tokens (Dist, Sub-Dist/Taluka, VTC/PO/Village)
    const distMatch = token.match(/^(?:dist(?:rict)?)\s*[:.\-]?\s*(.+)$/i);
    if (distMatch) {
      const val = distMatch[1].replace(/\bpin\s*(?:code)?\s*[:.\-]?$/i, '').trim();
      if (val) address.district = val;
      continue;
    }
    const talMatch = token.match(/^(?:tal(?:uka)?|tq|tehsil|sub[\s-]*dist(?:rict)?|block)\s*[:.\-]?\s*(.+)$/i);
    if (talMatch) {
      const val = talMatch[1].trim();
      if (val) address.taluka = val;
      continue;
    }
    const vtcMatch = token.match(/^(?:vtc|vill(?:age)?|city|town|p\.?o\.?|post(?:\s*office)?)\s*[:.\-]?\s*(.+)$/i);
    if (vtcMatch) {
      const val = vtcMatch[1].trim();
      if (val && !address.villageCity) address.villageCity = val;
      continue;
    }

    // Reject English-OCR gibberish (e.g., Gujarati glyphs misread by English Tesseract)
    const hasRegionalChars = /[\u0A80-\u0AFF\u0900-\u097F]/.test(token);
    if (!hasRegionalChars && isGarbledOcrToken(token)) continue;

    // Strip embedded trailing "PIN" / "PIN Code" / "State" labels
    const cleanedToken = token
      .replace(/\b(?:pin\s*(?:code)?|state)\s*[:.\-]?$/i, '')
      .replace(/^[\s\-:;]+|[\s\-:;]+$/g, '')
      .trim();
    if (
      cleanedToken &&
      cleanedToken.length >= 2 &&
      (hasRegionalChars || !isGarbledOcrToken(cleanedToken))
    ) {
      addressTokens.push(cleanedToken);
    }
  }

  // De-duplicate adjacent identical tokens (e.g., "Rajula, Rajula" common on Aadhaar back)
  const deduped: string[] = [];
  for (const tok of addressTokens) {
    if (deduped.length === 0 || deduped[deduped.length - 1].toLowerCase() !== tok.toLowerCase()) {
      deduped.push(tok);
    }
  }

  const looksLikeStreetToken = (tok: string) =>
    /\b(road|rd|street|st|nagar|society|soc|colony|park|marg|lane|chowk|circle|bazar|bazaar|near|nr|opp|behind|sector|phase|apt|apartment|tower|complex|residency|enclave|vihar|kunj|plaza|chawl|faliya|sheri|pol|gali|main|cross)\b/i.test(
      tok
    );

  // Assign structured fields from remaining positional tokens
  const remaining = [...deduped];
  if (remaining.length > 0 && looksLikeHouseNumber(remaining[0])) {
    address.houseNo = remaining.shift();
  }

  // If the last token is a city/village and the token right before it is clearly a street/road/society,
  // assign the last token as villageCity so "Station Road" stays in street instead of becoming villageCity.
  if (
    !address.villageCity &&
    !address.district &&
    remaining.length >= 2 &&
    !looksLikeStreetToken(remaining[remaining.length - 1]) &&
    looksLikeStreetToken(remaining[remaining.length - 2])
  ) {
    address.villageCity = remaining.pop();
  }

  if (!address.district && remaining.length >= 2 && !looksLikeStreetToken(remaining[remaining.length - 1])) {
    address.district = remaining.pop();
  }
  if (!address.villageCity && remaining.length >= 1 && !looksLikeStreetToken(remaining[remaining.length - 1])) {
    if (remaining.length >= 2 || address.houseNo) {
      address.villageCity = remaining.pop();
    } else if (!address.street && address.district) {
      address.villageCity = remaining.pop();
    }
  }
  if (remaining.length > 0) {
    address.street = remaining.join(', ');
  }

  return { address, fatherName, spouseName };
}

function collectAddressCandidates(
  text: string,
  lines: string[],
  detectedName?: string
): Array<{ block: string; allowRegional: boolean; priorityBonus: number }> {
  const candidates: Array<{ block: string; allowRegional: boolean; priorityBonus: number }> = [];
  const seenBlocks = new Set<string>();
  const addCandidate = (raw: string, allowRegional = false, priorityBonus = 0) => {
    const trimmed = raw.trim();
    if (trimmed.length < 6) return;
    const key = `${allowRegional ? 'R' : 'E'}:${trimmed.slice(0, 120)}`;
    if (seenBlocks.has(key)) return;
    seenBlocks.add(key);
    candidates.push({ block: trimmed, allowRegional, priorityBonus });
  };

  // 1. ALL explicit English "Address:" occurrences (including common OCR typos, skipping instruction sentences)
  const engAddrRegex = /\b(addr(?:ess|es)?|ad[oa]ress|addre[5s]{1,2}|adrress|addess)\s*[:.\-;]?\s*/gi;
  let m: RegExpExecArray | null;
  while ((m = engAddrRegex.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 28), m.index).toLowerCase();
    // Skip boilerplate sentences like "update your address", "proof of address", "change address"
    if (/\b(update|your|proof\s+of|change|verify|same|permanent|correspondence)\s*$/.test(before)) {
      continue;
    }
    const slice = text.slice(m.index + m[0].length, m.index + m[0].length + 460);
    addCandidate(slice, false, 25);
  }

  // 2. ALL S/O, D/O, W/O, C/O occurrences (including OCR S/0, W/0, SIO, WIO)
  const relRegex = /(?:^|\n|[^A-Za-z])((?:[SDWC]\s*\/\s*[O0Q]|[SDWC]\.[O0]\.?|[SDWC]IO)\s*[:.\-,]?)/gi;
  while ((m = relRegex.exec(text)) !== null) {
    const startIdx = m.index + (m[0].length - m[1].length);
    const slice = text.slice(startIdx, startIdx + 460);
    addCandidate(slice, false, 20);
  }

  // 3. ALL 6-digit PIN code or Indian State line anchors (handles bilingual cards where Gujarati PIN comes first & English PIN comes second!)
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const hasPin = /(?<!\d)[1-9]\d{5}(?!\d)/.test(line) && !extractAadhaarNumber(line);
    const hasState = Boolean(findIndianStateInText(line));
    if (!hasPin && !hasState) continue;

    const collected: string[] = [];
    for (let i = idx; i >= Math.max(0, idx - 6); i--) {
      const cur = lines[i];
      if (i < idx) {
        if (AADHAAR_NOISE_PATTERNS.some((re) => re.test(cur))) break;
        if (extractAadhaarNumber(cur)) break;
        if (detectedName && cleanNameLine(cur).toLowerCase() === detectedName.toLowerCase()) break;
      }
      collected.unshift(cur);
    }
    if (collected.length > 0) {
      const joined = collected.join('\n');
      addCandidate(joined, false, 0);
      if (/[\u0A80-\u0AFF\u0900-\u097F]/.test(joined)) {
        addCandidate(joined, true, 0);
      }
    }
  }

  // 4. Regional Gujarati/Hindi address header fallback (only wins if no richer English candidate exists)
  const regionalAddrRegex = /(?:સરનામું|પતા|पता)\s*[:.\-;]?\s*/gi;
  while ((m = regionalAddrRegex.exec(text)) !== null) {
    const slice = text.slice(m.index + m[0].length, m.index + m[0].length + 420);
    addCandidate(slice, true, 5);
  }

  return candidates;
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

  // Strategy B: Line(s) directly above DOB / Year of Birth / DD/MM/YYYY birth date line (standard Aadhaar front)
  if (!result.name) {
    const dobIdx = lines.findIndex((l) =>
      /\b(d[o0][b8]|date\s+of\s+birth|year\s+of\s+birth|y[o0][b8]|birth)\b|જન્મ|जन्म|\b\d{2}[\/.\-]\d{2}[\/.\-](?:19|20)\d{2}\b/i.test(
        l
      )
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
    const relIdx = lines.findIndex((l) =>
      /(?:^|\s)(?:[SDWC]\s*\/\s*[O0Q]|[SDWC]\.[O0]\.?)(?:\s|:|,|$)/i.test(l)
    );
    if (relIdx > 0) {
      for (let i = relIdx - 1; i >= Math.max(0, relIdx - 3); i--) {
        if (isLikelyEnglishPersonName(lines[i])) {
          result.name = cleanNameLine(lines[i]);
          break;
        }
      }
    }
  }

  // Strategy E: Line above MALE / FEMALE gender line if DOB was blurred out
  if (!result.name) {
    const genderIdx = lines.findIndex((l) => /\b(ma[l1i]e|fema[l1i]e|transgender)\b/i.test(l));
    if (genderIdx > 0) {
      for (let i = genderIdx - 1; i >= Math.max(0, genderIdx - 5); i--) {
        if (isLikelyEnglishPersonName(lines[i])) {
          result.name = cleanNameLine(lines[i]);
          break;
        }
      }
    }
  }

  // Strategy F: First clean 2-4 word English person name right below front-card "Government of India" header
  if (!result.name) {
    const govIdx = lines.findIndex((l) => /government\s+of\s+india/i.test(l));
    if (govIdx >= 0) {
      for (let i = govIdx + 1; i < Math.min(lines.length, govIdx + 6); i++) {
        const rawLine = lines[i];
        if (rawLine.includes(',') || /\d/.test(rawLine)) continue;
        if (
          /\b(road|rd|street|nagar|society|colony|park|plot|flat|house|marg|chowk|bazar|lane|near|opp|sector|ward|village|dist|taluka)\b/i.test(
            rawLine
          )
        ) {
          continue;
        }
        const cleaned = cleanNameLine(rawLine);
        const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
        if (
          wordCount >= 2 &&
          wordCount <= 4 &&
          isLikelyEnglishPersonName(rawLine) &&
          !findIndianStateInText(cleaned) &&
          !isGarbledOcrToken(cleaned)
        ) {
          result.name = cleaned;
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

  // 3. Evaluate ALL candidate address blocks and pick the richest valid English (or regional fallback) address
  const candidates = collectAddressCandidates(text, lines, result.name);
  let best: {
    score: number;
    parsed: ReturnType<typeof parseAddressBlock>;
  } | null = null;

  for (const cand of candidates) {
    const parsed = parseAddressBlock(cand.block, cand.allowRegional);
    const hasAnyAddress = Object.values(parsed.address).some((v) => Boolean(v && v.trim()));
    if (!hasAnyAddress) continue;
    // Prefer English & explicitly anchored ("Address:", "S/O") candidates over noisy unanchored blocks
    const score =
      scoreParsedAddress(parsed.address) +
      (cand.allowRegional ? 0 : 15) +
      cand.priorityBonus;
    if (!best || score > best.score) {
      best = { score, parsed };
    }
  }

  const fallbackPin = extractIndianPinCode(text);

  if (best && best.score >= 15) {
    if (best.parsed.fatherName && !result.fatherName) result.fatherName = best.parsed.fatherName;
    if (best.parsed.spouseName && !result.spouseName) result.spouseName = best.parsed.spouseName;
    result.address = {
      ...best.parsed.address,
      pinCode: best.parsed.address.pinCode || fallbackPin || undefined,
    };
  } else if (fallbackPin) {
    result.address = { pinCode: fallbackPin };
  }

  return result;
}

/**
 * Reliably extracts a 6-digit Indian PIN code from Aadhaar text/OCR, ignoring VIDs,
 * Aadhaar numbers, enrollment IDs, and mobile numbers, while repairing common OCR lookalikes.
 */
export function extractIndianPinCode(rawText: string): string | null {
  if (!rawText || !rawText.trim()) return null;
  const sanitized = normalizeIndianDigits(rawText)
    .replace(/\bVID\s*[:#-]?\s*(?:\d[\s-]?){16}\b/gi, ' ')
    .replace(/(?<!\d)\d{4}[\s.\-–—_]?\d{4}[\s.\-–—_]?\d{4}[\s.\-–—_]?\d{4}(?!\d)/g, ' ')
    .replace(/(?<!\d)[2-9]\d{3}[\s.\-–—_]\d{4}[\s.\-–—_]\d{4}(?!\d)/g, ' ')
    .replace(/(?<!\d)\d{4}\/\d{5}\/\d{5}(?!\d)/g, ' ')
    .replace(/(?<!\d)(?:\+?91[\s\-]?)?[6-9]\d{9}(?!\d)/g, ' ');

  const repairPinDigits = (raw: string): string | null => {
    const compact = raw.replace(/\s+/g, '');
    if (compact.length !== 6) return null;
    const realDigits = (compact.match(/\d/g) || []).length;
    if (realDigits < 4) return null;
    const repaired = compact
      .replace(/[Oo]/g, '0')
      .replace(/[Il|]/g, '1')
      .replace(/Z/gi, '2')
      .replace(/S/gi, '5')
      .replace(/G/g, '6')
      .replace(/B/g, '8');
    return /^[1-9]\d{5}$/.test(repaired) ? repaired : null;
  };

  // Pass 1: Explicitly labeled PIN ("PIN: 364710", "Pin Code - 364 710", "PIN 36471O")
  const labeledMatch = sanitized.match(
    /\bpin\s*(?:code)?\s*[:.\-]?\s*([1-9][0-9OoIl|SBZG]{2}\s?[0-9OoIl|SBZG]{3})(?![A-Za-z0-9])/i
  );
  if (labeledMatch) {
    const pin = repairPinDigits(labeledMatch[1]);
    if (pin) return pin;
  }

  // Pass 2: PIN appearing right after an Indian State name (e.g. "Gujarat - 364710", "Gujarat, 364 710")
  const allLooseMatches = Array.from(
    sanitized.matchAll(/(?<![A-Za-z0-9])([1-9][0-9OoIl|SBZG]{2}\s?[0-9OoIl|SBZG]{3})(?![A-Za-z0-9])/g)
  );
  for (const m of allLooseMatches) {
    const before = sanitized.slice(Math.max(0, (m.index ?? 0) - 55), m.index ?? 0);
    if (findIndianStateInText(before)) {
      const pin = repairPinDigits(m[1]);
      if (pin) return pin;
    }
  }

  // Pass 3: Clean exact 6-digit standalone PIN code
  const exactMatch = sanitized.match(/(?<!\d)([1-9]\d{5})(?!\d)/);
  if (exactMatch) return exactMatch[1];

  return null;
}

/**
 * Merges QR-decoded Aadhaar fields (100% authoritative for Name, Care-of, and Address)
 * with PDF/OCR-extracted fields (which provide the full 12-digit Aadhaar Number & Mobile).
 */
export function mergeAadhaarDetails(
  qrDetails: ParsedAadhaarDetails | null | undefined,
  textDetails: ParsedAadhaarDetails | null | undefined
): ParsedAadhaarDetails {
  if (!qrDetails) return textDetails ?? {};
  if (!textDetails) return qrDetails;

  const isFullUnmasked = (num?: string) => Boolean(num && /^\d{4}\s\d{4}\s\d{4}$/.test(num.trim()));
  const mergedAadhaarNumber = isFullUnmasked(qrDetails.aadhaarNumber)
    ? qrDetails.aadhaarNumber
    : isFullUnmasked(textDetails.aadhaarNumber)
      ? textDetails.aadhaarNumber
      : qrDetails.aadhaarNumber || textDetails.aadhaarNumber;

  const mergedAddress: ParsedAddressFields | undefined =
    qrDetails.address || textDetails.address
      ? {
          houseNo: qrDetails.address?.houseNo || textDetails.address?.houseNo,
          street: qrDetails.address?.street || textDetails.address?.street,
          villageCity: qrDetails.address?.villageCity || textDetails.address?.villageCity,
          taluka: qrDetails.address?.taluka || textDetails.address?.taluka,
          district: qrDetails.address?.district || textDetails.address?.district,
          state: qrDetails.address?.state || textDetails.address?.state,
          pinCode: qrDetails.address?.pinCode || textDetails.address?.pinCode,
        }
      : undefined;

  return {
    name: qrDetails.name || textDetails.name,
    fatherName: qrDetails.fatherName || textDetails.fatherName,
    spouseName: qrDetails.spouseName || textDetails.spouseName,
    aadhaarNumber: mergedAadhaarNumber,
    mobile: qrDetails.mobile || textDetails.mobile,
    address: mergedAddress,
  };
}

export interface PinPostOfficeInfo {
  Name?: string;
  Block?: string;
  District?: string;
  State?: string;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[n];
}

/**
 * Reconciles OCR-extracted address fields with authoritative India Post PIN-code records.
 * Fixes OCR misreads in State, District, Taluka, and Village/City (e.g. "Bats" -> "Botad",
 * "Aes rObiv" -> "Botad") while preserving valid street/house details.
 */
export function reconcileAddressWithPinOffices<
  T extends {
    houseNo: string;
    street: string;
    villageCity: string;
    taluka: string;
    district: string;
    state: string;
    pinCode: string;
  },
>(addr: T, offices: PinPostOfficeInfo[], preferAuthoritativeDistrict = false): T {
  if (!Array.isArray(offices) || offices.length === 0) return addr;
  const primary = offices[0];
  const officialState = (primary.State || '').trim();
  const officialDistrict = (primary.District || '').trim();
  const officialTaluka = (primary.Block && primary.Block !== 'NA' ? primary.Block : '').trim();
  const cleanOfficeName = (raw: string) =>
    raw.replace(/\s+(?:H\.?O\.?|S\.?O\.?|B\.?O\.?|M\.?D\.?G\.?|G\.?P\.?O\.?)$/i, '').trim();
  const officialNames = Array.from(
    new Set(
      offices
        .map((o) => cleanOfficeName((o.Name || '').trim()))
        .filter(Boolean)
    )
  );

  // Clean street/house if they somehow contain OCR garbage
  const cleanStreet = addr.street.trim() && !isGarbledOcrToken(addr.street) ? addr.street : '';

  // State: fill if empty or garbled (or always trust PIN when reconciling fresh OCR)
  const nextState =
    officialState && (preferAuthoritativeDistrict || !addr.state.trim() || isGarbledOcrToken(addr.state))
      ? officialState
      : addr.state;

  // District: preserve if clean and matches the PIN's official district, taluka, or post office
  // (important for newly-formed Indian districts like Botad / Morbi where older India Post APIs still return the parent district).
  const validDistrictNames = new Set(
    [officialDistrict, officialTaluka, ...officialNames].filter(Boolean).map((s) => s.toLowerCase())
  );
  const currentDistrict = addr.district.trim();
  const isCurrentDistrictKnownForPin =
    Boolean(currentDistrict) &&
    !isGarbledOcrToken(currentDistrict) &&
    validDistrictNames.has(currentDistrict.toLowerCase());
  const nextDistrict = isCurrentDistrictKnownForPin
    ? currentDistrict
    : officialDistrict &&
        (preferAuthoritativeDistrict || !currentDistrict || isGarbledOcrToken(currentDistrict))
      ? officialDistrict
      : addr.district;

  // Taluka: fill if empty or garbled
  const nextTaluka =
    officialTaluka && (!addr.taluka.trim() || isGarbledOcrToken(addr.taluka))
      ? officialTaluka
      : addr.taluka;

  // Village / City: fuzzy-snap OCR typos (e.g., "Bats" or "Botao" -> "Botad") against all offices for this PIN
  let nextVillage = addr.villageCity.trim();
  if (!nextVillage || isGarbledOcrToken(nextVillage)) {
    nextVillage = officialNames[0] || officialDistrict || '';
  } else if (officialNames.length > 0 || officialDistrict) {
    const lowerVillage = nextVillage.toLowerCase();
    const candidates = Array.from(
      new Set([...officialNames, officialTaluka, officialDistrict].filter(Boolean))
    );
    const exactMatch = candidates.find((n) => n.toLowerCase() === lowerVillage);
    if (exactMatch) {
      nextVillage = exactMatch;
    } else if (preferAuthoritativeDistrict) {
      // Find closest PostOffice / Taluka / District match (handles "Bats" -> "Botad", "Rajla" -> "Rajula")
      let bestMatch: { name: string; dist: number } | null = null;
      for (const cand of candidates) {
        const lowerCand = cand.toLowerCase();
        const d = levenshteinDistance(lowerVillage, lowerCand);
        const sameFirst = lowerVillage.length >= 3 && lowerVillage[0] === lowerCand[0];
        const maxDist = sameFirst
          ? Math.max(2, Math.ceil(lowerCand.length * 0.6))
          : lowerCand.length <= 5
            ? 2
            : 3;
        if (d <= maxDist && (!bestMatch || d < bestMatch.dist)) {
          bestMatch = { name: cand, dist: d };
        }
      }
      if (bestMatch) {
        nextVillage = bestMatch.name;
      } else if (nextVillage.length <= 3) {
        nextVillage = officialNames[0] || officialDistrict || nextVillage;
      }
    }
  }

  return {
    ...addr,
    street: cleanStreet,
    villageCity: nextVillage,
    taluka: nextTaluka,
    district: nextDistrict,
    state: nextState,
  };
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
