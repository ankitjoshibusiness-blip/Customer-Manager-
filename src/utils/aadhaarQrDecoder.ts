import { formatAadhaarNumber, type ParsedAadhaarDetails, type ParsedAddressFields } from './idCardExtractor';

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .trim();
}

function parseCareOfName(rawCareOf: string): { fatherName?: string; spouseName?: string } {
  const cleaned = rawCareOf.replace(/\s+/g, ' ').trim();
  if (!cleaned) return {};

  const spouseMatch = cleaned.match(/^(?:[WH]\s*\/\s*O|[WH]\.O\.?|WIFE\s+OF|HUSBAND\s+OF)\s*[:.\-,]?\s*(.+)$/i);
  if (spouseMatch) {
    const val = spouseMatch[1].replace(/^[\s:.\-,]+|[\s:.\-,]+$/g, '').trim();
    return val.length >= 2 ? { spouseName: val } : {};
  }

  const fatherMatch = cleaned.match(/^(?:[SDC]\s*\/\s*O|[SDC]\.O\.?|SON\s+OF|DAUGHTER\s+OF|CARE\s+OF)\s*[:.\-,]?\s*(.+)$/i);
  if (fatherMatch) {
    const val = fatherMatch[1].replace(/^[\s:.\-,]+|[\s:.\-,]+$/g, '').trim();
    return val.length >= 2 ? { fatherName: val } : {};
  }

  // Some QR cards store the father/guardian name directly without S/O prefix
  if (/^[A-Za-z][A-Za-z.\s'-]{2,60}$/.test(cleaned)) {
    return { fatherName: cleaned };
  }
  return {};
}

function buildStructuredAddress(parts: {
  house?: string;
  street?: string;
  landmark?: string;
  location?: string;
  vtc?: string;
  postOffice?: string;
  subDistrict?: string;
  district?: string;
  state?: string;
  pinCode?: string;
}): ParsedAddressFields | undefined {
  const clean = (v?: string) => (v ? v.replace(/\s+/g, ' ').replace(/^[\s,\-:;]+|[\s,\-:;]+$/g, '').trim() : '');

  const houseNo = clean(parts.house);
  const vtc = clean(parts.vtc);
  const postOffice = clean(parts.postOffice);
  const subDistrict = clean(parts.subDistrict);
  const district = clean(parts.district);
  const state = clean(parts.state);
  const pinRaw = clean(parts.pinCode).replace(/\D/g, '');
  const pinCode = /^[1-9]\d{5}$/.test(pinRaw) ? pinRaw : '';

  const villageCity = vtc || postOffice;

  // Combine street, location, and landmark without duplicating adjacent/identical parts or city/district
  const streetCandidates = [clean(parts.street), clean(parts.location), clean(parts.landmark)].filter(Boolean);
  const uniqueStreetParts: string[] = [];
  const lowerExisting = new Set<string>(
    [houseNo, villageCity, district, state].filter(Boolean).map((s) => s.toLowerCase())
  );

  for (const part of streetCandidates) {
    const lower = part.toLowerCase();
    if (lowerExisting.has(lower)) continue;
    if (uniqueStreetParts.some((u) => u.toLowerCase() === lower || u.toLowerCase().includes(lower))) {
      continue;
    }
    uniqueStreetParts.push(part);
  }
  const street = uniqueStreetParts.join(', ');

  const addr: ParsedAddressFields = {};
  if (houseNo) addr.houseNo = houseNo;
  if (street) addr.street = street;
  if (villageCity) addr.villageCity = villageCity;
  if (subDistrict) addr.taluka = subDistrict;
  if (district) addr.district = district;
  if (state) addr.state = state;
  if (pinCode) addr.pinCode = pinCode;

  return Object.keys(addr).length > 0 ? addr : undefined;
}

/**
 * Parses legacy plain-XML UIDAI Aadhaar QR codes (<PrintLetterBarcodeData ... />).
 */
export function parseLegacyAadhaarXmlQr(rawText: string): ParsedAadhaarDetails | null {
  if (!rawText || !/PrintLetterBarcodeData/i.test(rawText)) return null;

  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawText)) !== null) {
    attrs[match[1].toLowerCase()] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  }

  const result: ParsedAadhaarDetails = {};
  if (attrs.uid && /^\d{12}$/.test(attrs.uid.replace(/\D/g, ''))) {
    result.aadhaarNumber = formatAadhaarNumber(attrs.uid);
  }
  if (attrs.name) {
    result.name = attrs.name.replace(/\s+/g, ' ').trim();
  }

  const careOf = parseCareOfName(attrs.co || attrs.gname || '');
  if (careOf.fatherName) result.fatherName = careOf.fatherName;
  if (careOf.spouseName) result.spouseName = careOf.spouseName;

  const address = buildStructuredAddress({
    house: attrs.house,
    street: attrs.street,
    landmark: attrs.lm,
    location: attrs.loc,
    vtc: attrs.vtc,
    postOffice: attrs.po,
    subDistrict: attrs.subdist,
    district: attrs.dist,
    state: attrs.state,
    pinCode: attrs.pc,
  });
  if (address) result.address = address;

  return result.name || result.aadhaarNumber || result.address ? result : null;
}

function bigIntDecimalToBytes(decimalStr: string): Uint8Array | null {
  try {
    let hex = BigInt(decimalStr).toString(16);
    if (hex.length % 2 === 1) hex = `0${hex}`;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function decompressBytes(compressed: Uint8Array, format: 'gzip' | 'deflate'): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const stream = new DecompressionStream(format);
    const writer = stream.writable.getWriter();
    writer.write(new Uint8Array(compressed)).catch(() => undefined);
    writer.close().catch(() => undefined);

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLen += value.byteLength;
      }
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Decodes modern UIDAI Secure QR (V1 / V2 / V3 / V4) payloads:
 * Base-10 BigInt -> GZIP bytes -> ISO-8859-1 fields delimited by 0xFF.
 */
export async function parseSecureAadhaarQr(rawText: string): Promise<ParsedAadhaarDetails | null> {
  const trimmed = rawText.trim();
  if (!/^\d{60,}$/.test(trimmed)) return null;

  const compressed = bigIntDecimalToBytes(trimmed);
  if (!compressed || compressed.length < 16) return null;

  // UIDAI Secure QR uses GZIP (magic 0x1f 0x8b); fallback to zlib deflate if needed
  let decompressed: Uint8Array | null = null;
  if (compressed[0] === 0x1f && compressed[1] === 0x8b) {
    decompressed = await decompressBytes(compressed, 'gzip');
  } else {
    decompressed =
      (await decompressBytes(compressed, 'gzip')) ??
      (await decompressBytes(compressed, 'deflate'));
  }
  if (!decompressed || decompressed.length < 20) return null;

  // Split decompressed byte stream by 0xFF delimiter (up to 18 text fields; binary photo/signature follow)
  const fields: string[] = [];
  const decoder = new TextDecoder('iso-8859-1');
  let start = 0;
  for (let i = 0; i < decompressed.length && fields.length < 18; i++) {
    if (decompressed[i] === 0xff) {
      fields.push(decoder.decode(decompressed.subarray(start, i)).trim());
      start = i + 1;
    }
  }

  if (fields.length < 15) return null;

  // Secure QR V2 / V3 / V4 puts version tag ("V2", "V3", "V4") as field 0; V1 starts directly at email/mobile bit
  const hasVersionHeader = /^V\d+$/i.test(fields[0]);
  const offset = hasVersionHeader ? 1 : 0;

  if (fields.length < offset + 15) return null;

  const referenceId = fields[offset + 1] || '';
  const name = (fields[offset + 2] || '').replace(/\s+/g, ' ').trim();
  const careOfRaw = fields[offset + 5] || '';
  const district = fields[offset + 6] || '';
  const landmark = fields[offset + 7] || '';
  const house = fields[offset + 8] || '';
  const location = fields[offset + 9] || '';
  const pinCode = fields[offset + 10] || '';
  const postOffice = fields[offset + 11] || '';
  const state = fields[offset + 12] || '';
  const street = fields[offset + 13] || '';
  const subDistrict = fields[offset + 14] || '';
  const vtc = fields[offset + 15] || '';

  const result: ParsedAadhaarDetails = {};
  if (name) result.name = name;

  // Reference ID's first 4 digits are the last 4 digits of the Aadhaar number (masked fallback)
  const refLast4 = referenceId.match(/^(\d{4})/);
  if (refLast4) {
    result.aadhaarNumber = `XXXX XXXX ${refLast4[1]}`;
  }

  const careOf = parseCareOfName(careOfRaw);
  if (careOf.fatherName) result.fatherName = careOf.fatherName;
  if (careOf.spouseName) result.spouseName = careOf.spouseName;

  const address = buildStructuredAddress({
    house,
    street,
    landmark,
    location,
    vtc,
    postOffice,
    subDistrict,
    district,
    state,
    pinCode,
  });
  if (address) result.address = address;

  return result.name || result.address ? result : null;
}

/**
 * Decodes either a legacy XML Aadhaar QR or a modern UIDAI Secure QR payload.
 */
export async function decodeAadhaarQrPayload(rawQrText: string): Promise<ParsedAadhaarDetails | null> {
  if (!rawQrText || !rawQrText.trim()) return null;
  const xmlParsed = parseLegacyAadhaarXmlQr(rawQrText);
  if (xmlParsed) return xmlParsed;
  return parseSecureAadhaarQr(rawQrText);
}
