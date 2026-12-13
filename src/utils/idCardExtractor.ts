import type { DocumentChecklistData, UploadedDocFile } from '../types/customer';

// Verhoeff algorithm tables used by UIDAI for official 12-digit Aadhaar checksum validation
const VERHOEFF_D: number[][] = [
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

const VERHOEFF_P: number[][] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function isValidVerhoeff(num: string): boolean {
  if (!/^\d+$/.test(num)) return false;
  let c = 0;
  const digits = num.split('').reverse();
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[i]);
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][digit]];
  }
  return c === 0;
}

export function formatAadhaarNumber(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const masked = trimmed.match(/^[xX*]{4}[\s-]*[xX*]{4}[\s-]*(\d{4})$/);
  if (masked) return `XXXX XXXX ${masked[1]}`;
  const digits = trimmed.replace(/\D/g, '').slice(0, 12);
  if (!digits) return '';
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function formatPanNumber(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

const VALID_PAN_HOLDER_TYPES = new Set(['A', 'B', 'C', 'F', 'G', 'H', 'J', 'L', 'P', 'T']);

export function extractPanNumber(text: string): string | null {
  if (!text || !text.trim()) return null;
  const upper = text.toUpperCase();
  const candidates: Array<{ value: string; score: number }> = [];
  const seen = new Set<string>();

  const addCandidate = (raw: string, baseScore: number) => {
    const clean = raw.replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(clean)) return;
    if (!VALID_PAN_HOLDER_TYPES.has(clean[3])) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ value: clean, score: baseScore + 25 });
  };

  // 1. Standard 10-character PAN format
  const exactRegex = /(?<![A-Z0-9])([A-Z]{5}[0-9]{4}[A-Z])(?![A-Z0-9])/g;
  let match: RegExpExecArray | null;
  while ((match = exactRegex.exec(upper)) !== null) {
    const start = Math.max(0, match.index - 80);
    const end = Math.min(upper.length, match.index + 90);
    const context = upper.slice(start, end);
    const nearKeyword =
      context.includes('INCOME TAX') ||
      context.includes('PERMANENT ACCOUNT') ||
      /\bPAN\b/.test(context);
    addCandidate(match[1], nearKeyword ? 40 : 10);
  }

  // 2. Spaced OCR output like "ABCDE 1234 F"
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
    const zeroCode = code >= 0x0ae6 && code <= 0x0aef ? 0x0ae6 : 0x0966;
    return String(code - zeroCode);
  });
}

/**
 * Extracts and Verhoeff-validates a 12-digit Indian Aadhaar number from PDF/OCR text.
 * Ignores 16-digit VIDs and 14-digit Enrollment IDs, and repairs common OCR digit lookalikes.
 */
export function extractAadhaarNumber(text: string): string | null {
  if (!text || !text.trim()) return null;
  text = normalizeIndianDigits(text);

  // Strip 16-digit VIDs and enrollment IDs (xxxx/xxxxx/xxxxx) before searching
  const sanitized = text
    .replace(/\bVID\s*[:#-]?\s*(?:\d[\s-]?){16}\b/gi, ' ')
    .replace(/(?<!\d)\d{4}[\s.\-–—_]?\d{4}[\s.\-–—_]?\d{4}[\s.\-–—_]?\d{4}(?!\d)/g, ' ')
    .replace(/(?<!\d)\d{4}\/\d{5}\/\d{5}(?!\d)/g, ' ');

  const upper = sanitized.toUpperCase();
  const verhoeffCandidates: Array<{ digits: string; score: number }> = [];
  const seen = new Set<string>();

  const addVerhoeffCandidate = (
    rawDigits: string,
    hasSeparator: boolean,
    matchIndex: number,
    matchLen: number
  ) => {
    if (!/^[2-9]\d{11}$/.test(rawDigits)) return;
    if (seen.has(rawDigits)) return;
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

  // Pass 1: Clean 4-4-4 or contiguous 12-digit numbers
  const aadhaarRegex = /(?<!\d)([2-9]\d{3})([\s.\-–—_]+)?(\d{4})([\s.\-–—_]+)?(\d{4})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = aadhaarRegex.exec(sanitized)) !== null) {
    const sep1 = Boolean(match[2]);
    const sep2 = Boolean(match[4]);
    addVerhoeffCandidate(`${match[1]}${match[3]}${match[5]}`, sep1 && sep2, match.index, match[0].length);
  }

  // Pass 2: Repair common OCR digit lookalikes (O/D->0, I/l/|->1, Z->2, S->5, G->6, T->7, B->8, q->9)
  // strictly guarded by Verhoeff checksum validation.
  if (verhoeffCandidates.length === 0) {
    const fuzzyRegex =
      /(?<![A-Za-z0-9])([2-9OoDIl|ZzSsGTBq\d]{4})[\s.\-–—_]+([0-9OoDIl|ZzSsGTBq]{4})[\s.\-–—_]+([0-9OoDIl|ZzSsGTBq]{4})(?![A-Za-z0-9])/g;
    while ((match = fuzzyRegex.exec(sanitized)) !== null) {
      const raw = `${match[1]}${match[2]}${match[3]}`;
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

  const isMaskedAadhaarFile = (f: UploadedDocFile) =>
    /masked/i.test(f.name || '') || /masked/i.test(f.source || '');

  for (const [key, value] of Object.entries(bucket)) {
    if (!key.startsWith('files_')) continue;
    const title = key.slice(6).toLowerCase();
    const list = asUploadedList(value);
    if (list.length === 0) continue;

    if (title.includes('aadhaar') || title.includes('aadhar')) {
      aadhaarFiles.push(...list);
    } else if (title.includes('pan')) {
      panFiles.push(...list);
    }
  }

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

/**
 * Redesigned lean Aadhaar extraction output: strictly Aadhaar Number, Name, and 6-digit PIN Code.
 */
export interface ParsedAadhaarDetails {
  name?: string;
  aadhaarNumber?: string;
  pinCode?: string;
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

const REGIONAL_STATE_PATTERNS: RegExp[] = [
  /ગુજરાત|गुजरात/,
  /મહારાષ્ટ્ર|महाराष्ट्र/,
  /રાજસ્થાન|राजस्थान/,
  /મધ્ય\s*પ્રદેશ|मध्य\s*प्रदेश/,
  /ઉત્તર\s*પ્રદેશ|उत्तर\s*प्रदेश/,
  /દિલ્હી|दिल्ली/,
  /કર્ણાટક|कर्नाटक/,
  /પંજાબ|पंजाब/,
  /હરિયાણા|हरियाणा/,
  /બિહાર|बिहार/,
];

function containsIndianState(value: string): boolean {
  for (const state of INDIAN_STATES) {
    const stateRe = new RegExp(`(?:^|[,\\s\\-:/])${state.replace(/\s+/g, '\\s+')}(?=$|[,\\s\\-:/])`, 'i');
    if (stateRe.test(value)) return true;
  }
  return REGIONAL_STATE_PATTERNS.some((re) => re.test(value));
}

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

const ADDRESS_ONLY_KEYWORD_RE =
  /\b(road|rd|street|st|nagar|society|soc|colony|park|plot|flat|house|marg|chowk|bazar|bazaar|lane|near|opp|sector|ward|village|dist|district|taluka|tehsil|pin|pincode)\b/i;

function isQrGarbageWord(word: string): boolean {
  const clean = word.replace(/[^A-Za-z0-9]/g, '');
  if (!clean) return false;
  if (/([A-Za-z])\1{3,}/i.test(clean)) return true;
  if (clean.length >= 5 && /([A-Za-z])\1{2,}/i.test(clean)) return true;
  if (clean.length >= 6 && /^[A-Za-z]+$/.test(clean) && !/[aeiouy]/i.test(clean)) return true;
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

/**
 * Detects English-OCR gibberish (e.g., Gujarati/Hindi glyphs misread by English OCR or QR speckles).
 */
export function isGarbledOcrToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return true;
  if (/[\[\]{}<>=~^`\\]/.test(trimmed)) return true;
  if (/[A-Za-z][\]\)]:|\b[a-z]{1,3}:[a-z]/i.test(trimmed)) return true;
  if (/^[a-z]\s+[A-Z]/.test(trimmed)) return true;

  const words = trimmed.split(/\s+/).filter(Boolean);
  let weirdWordCount = 0;

  for (const rawWord of words) {
    const clean = rawWord.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    if (!clean) continue;
    if (isQrGarbageWord(clean)) return true;
    if (/^[A-Za-z]+$/.test(clean) && /[a-z][A-Z]/.test(clean)) return true;
    if (/^[a-z]{3,}$/.test(clean) && /(?:tsl|tst|fl|bv|gv|dv|kv|pv|tv|wv|zv)$/i.test(clean)) {
      weirdWordCount++;
    }
  }

  if (weirdWordCount >= 2) return true;
  if (words.length <= 2 && weirdWordCount >= 1) return true;
  return false;
}

function cleanNameLine(raw: string): string {
  // Strip leading photo-frame / card-border artifacts FIRST (e.g. `| Rameshbhai Patel`, `] Rameshbhai Patel`)
  const withoutLeadingBorder = raw.replace(/^[^A-Za-z]+/, '');
  // Cut off trailing QR/border punctuation artifacts (e.g. `Rameshbhai Patel "aaa aaa`)
  const beforeQrJunk = withoutLeadingBorder.split(/["[\]{}|=<>~_*#@^\\]/)[0] || '';
  const cleaned = beforeQrJunk
    .replace(/[^A-Za-z.\s'-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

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
  if (raw.includes(',')) return false;
  const cleaned = cleanNameLine(raw);
  if (cleaned.length < 3 || cleaned.length > 50) return false;
  if (/\d/.test(cleaned)) return false;
  if (/^(S\/O|D\/O|W\/O|C\/O|S\.O|D\.O|W\.O|C\.O)\b/i.test(cleaned)) return false;
  if (AADHAAR_NOISE_PATTERNS.some((re) => re.test(cleaned))) return false;
  if (ADDRESS_ONLY_KEYWORD_RE.test(cleaned)) return false;
  if (containsIndianState(cleaned)) return false;
  if (isGarbledOcrToken(cleaned)) return false;

  const lettersOnly = cleaned.replace(/[^A-Za-z]/g, '');
  if (lettersOnly.length < 3) return false;
  if (lettersOnly.length / cleaned.replace(/\s/g, '').length < 0.85) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 5) return false;
  return true;
}

/**
 * Extracts a clean 6-digit Indian PIN code from Aadhaar text/OCR while ignoring VIDs,
 * Aadhaar numbers, enrollment IDs, and mobile numbers, and repairing common OCR digit typos.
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
      .replace(/[OoD]/g, '0')
      .replace(/[Il|]/g, '1')
      .replace(/[Zz]/g, '2')
      .replace(/[Ss]/g, '5')
      .replace(/G/g, '6')
      .replace(/T/g, '7')
      .replace(/B/g, '8');
    return /^[1-9]\d{5}$/.test(repaired) ? repaired : null;
  };

  // Pass 1: Explicitly labeled PIN ("PIN: 364710", "Pin Code - 364 710", "PIN 36471O")
  const labeledMatch = sanitized.match(
    /\bpin\s*(?:code)?\s*[:.\-]?\s*([1-9][0-9OoDIl|SBZGT]{2}\s?[0-9OoDIl|SBZGT]{3})(?![A-Za-z0-9])/i
  );
  if (labeledMatch) {
    const pin = repairPinDigits(labeledMatch[1]);
    if (pin) return pin;
  }

  // Pass 2: PIN appearing right after an Indian State name (e.g. "Gujarat - 364710", "Gujarat, 364 71O")
  const allLooseMatches = Array.from(
    sanitized.matchAll(/(?<![A-Za-z0-9])([1-9][0-9OoDIl|SBZGT]{2}\s?[0-9OoDIl|SBZGT]{3})(?![A-Za-z0-9])/g)
  );
  for (const m of allLooseMatches) {
    const before = sanitized.slice(Math.max(0, (m.index ?? 0) - 55), m.index ?? 0);
    if (containsIndianState(before)) {
      const pin = repairPinDigits(m[1]);
      if (pin) return pin;
    }
  }

  // Pass 3: Clean exact 6-digit standalone PIN code (prefer ones preceded by hyphen/comma/space)
  const exactMatches = Array.from(sanitized.matchAll(/(?<!\d)([1-9]\d{5})(?!\d)/g));
  if (exactMatches.length > 0) {
    const anchored = exactMatches.find((m) => {
      const before = sanitized.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0);
      return /[-,:]$/.test(before.trim());
    });
    return (anchored ?? exactMatches[0])[1];
  }

  // Pass 4: Spaced exact 6-digit PIN code preceded by hyphen/comma ("- 364 710")
  const spacedAnchored = sanitized.match(/[-,]\s*([1-9]\d{2})\s(\d{3})(?!\d)/);
  if (spacedAnchored) {
    return `${spacedAnchored[1]}${spacedAnchored[2]}`;
  }

  return null;
}

/**
 * Extracts ONLY English Applicant Name, 12-digit Aadhaar Number, and 6-digit PIN Code
 * from Aadhaar card PDF text or English-first OCR output.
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

  const pinCode = extractIndianPinCode(text);
  if (pinCode) result.pinCode = pinCode;

  // Strategy A: Explicit "Name:" label
  for (const line of lines) {
    const labeled = line.match(/^(?:full\s+)?name\s*[:.\-]\s*(.+)$/i);
    if (labeled && isLikelyEnglishPersonName(labeled[1])) {
      result.name = cleanNameLine(labeled[1]);
      break;
    }
  }

  // Strategy B: Line(s) directly above DOB / Year of Birth / DD/MM/YYYY birth date line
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

  // Strategy C: Line following "To" (official e-Aadhaar letter)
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

  // Strategy D: First clean English name appearing right before S/O, D/O, W/O, C/O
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
        const cleaned = cleanNameLine(rawLine);
        const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
        if (wordCount >= 2 && wordCount <= 4 && isLikelyEnglishPersonName(rawLine)) {
          result.name = cleaned;
          break;
        }
      }
    }
  }

  return result;
}

/**
 * Merges QR-decoded Aadhaar fields (authoritative for Name & PIN Code)
 * with PDF/OCR-extracted fields (which provide the full 12-digit Aadhaar Number).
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

  return {
    name: qrDetails.name || textDetails.name,
    aadhaarNumber: mergedAadhaarNumber,
    pinCode: qrDetails.pinCode || textDetails.pinCode,
  };
}

export type AadhaarScanSide = 'aadhaar_front' | 'aadhaar_back' | 'aadhaar';

/**
 * Filters extracted Aadhaar fields according to the uploaded card side:
 * - 'aadhaar_front': strictly Name and Aadhaar Card Number
 * - 'aadhaar_back': strictly 6-digit PIN Code
 * - 'aadhaar': all 3 fields
 */
export function filterAadhaarDetailsForSide(
  details: ParsedAadhaarDetails | null | undefined,
  side: AadhaarScanSide
): ParsedAadhaarDetails {
  if (!details) return {};
  if (side === 'aadhaar_front') {
    const out: ParsedAadhaarDetails = {};
    if (details.name) out.name = details.name;
    if (details.aadhaarNumber) out.aadhaarNumber = details.aadhaarNumber;
    return out;
  }
  if (side === 'aadhaar_back') {
    const out: ParsedAadhaarDetails = {};
    if (details.pinCode) out.pinCode = details.pinCode;
    return out;
  }
  const out: ParsedAadhaarDetails = {};
  if (details.name) out.name = details.name;
  if (details.aadhaarNumber) out.aadhaarNumber = details.aadhaarNumber;
  if (details.pinCode) out.pinCode = details.pinCode;
  return out;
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

  const fatherLabelInlineRe = /\bfather\s*['`’]?\s*s?\s*name\s*[:.\-]\s*(.+)$/i;
  const fatherLabelLineRe = /\bfather\s*['`’]?\s*s?\s*name\b/i;
  const nameLabelInlineRe = /(?:^|\/)\s*name\s*[:.\-]\s*(.+)$/i;
  const nameLabelLineRe = /(?:^|\/)\s*name\s*[:.\-]?$/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const inlineFather = line.match(fatherLabelInlineRe);
    if (inlineFather && isLikelyEnglishPersonName(inlineFather[1])) {
      result.fatherName = cleanNameLine(inlineFather[1]);
      continue;
    }
    if (fatherLabelLineRe.test(line)) {
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j++) {
        if (fatherLabelLineRe.test(lines[j]) || nameLabelLineRe.test(lines[j])) continue;
        if (isLikelyEnglishPersonName(lines[j])) {
          result.fatherName = cleanNameLine(lines[j]);
          break;
        }
      }
      continue;
    }

    const inlineName = line.match(nameLabelInlineRe);
    if (inlineName && !fatherLabelLineRe.test(line) && isLikelyEnglishPersonName(inlineName[1]) && !result.name) {
      result.name = cleanNameLine(inlineName[1]);
      continue;
    }
    if (nameLabelLineRe.test(line) && !fatherLabelLineRe.test(line)) {
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j++) {
        if (fatherLabelLineRe.test(lines[j])) break;
        if (isLikelyEnglishPersonName(lines[j]) && !result.name) {
          result.name = cleanNameLine(lines[j]);
          break;
        }
      }
    }
  }

  if (!result.name || !result.fatherName) {
    const dobIdx = lines.findIndex((l) => /\b\d{2}[\/.\-]\d{2}[\/.\-]\d{4}\b/.test(l));
    const searchEnd = dobIdx > 0 ? dobIdx : lines.length;
    const candidateNames: string[] = [];
    for (let i = 0; i < searchEnd; i++) {
      const line = lines[i];
      if (panNumber && line.toUpperCase().includes(panNumber)) continue;
      if (/\b(?:father\s*['`’]?\s*s?\s*name|name|permanent\s+account|date\s+of\s+birth|signature|govt\.?\s+of\s+india|income\s+tax)\b/i.test(line)) {
        continue;
      }
      if (isLikelyEnglishPersonName(line)) {
        candidateNames.push(cleanNameLine(line));
      }
    }
    if (!result.name && candidateNames[0]) result.name = candidateNames[0];
    if (!result.fatherName && candidateNames[1]) result.fatherName = candidateNames[1];
  }

  return result;
}
