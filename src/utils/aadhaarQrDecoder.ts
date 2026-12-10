import { formatAadhaarNumber, type ParsedAadhaarDetails } from './idCardExtractor';

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .trim();
}

function cleanPinCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/\D/g, '');
  return /^[1-9]\d{5}$/.test(digits) ? digits : undefined;
}

/**
 * Parses legacy plain-XML UIDAI Aadhaar QR codes (<PrintLetterBarcodeData ... />).
 * Extracts strictly Name, 12-digit Aadhaar Number, and 6-digit PIN Code.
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
    const cleanedName = attrs.name.replace(/\s+/g, ' ').trim();
    if (cleanedName) result.name = cleanedName;
  }
  const pinCode = cleanPinCode(attrs.pc);
  if (pinCode) result.pinCode = pinCode;

  return result.name || result.aadhaarNumber || result.pinCode ? result : null;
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
 * Extracts strictly Name, Reference-ID masked Aadhaar fallback, and 6-digit PIN Code.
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

  // Split decompressed byte stream by 0xFF delimiter (up to 16 text fields; binary photo/signature follow)
  const fields: string[] = [];
  const decoder = new TextDecoder('iso-8859-1');
  let start = 0;
  for (let i = 0; i < decompressed.length && fields.length < 16; i++) {
    if (decompressed[i] === 0xff) {
      fields.push(decoder.decode(decompressed.subarray(start, i)).trim());
      start = i + 1;
    }
  }

  if (fields.length < 12) return null;

  // Secure QR V2 / V3 / V4 puts version tag ("V2", "V3", "V4") as field 0; V1 starts directly at email/mobile bit
  const hasVersionHeader = /^V\d+$/i.test(fields[0]);
  const offset = hasVersionHeader ? 1 : 0;
  if (fields.length < offset + 11) return null;

  const referenceId = fields[offset + 1] || '';
  const name = (fields[offset + 2] || '').replace(/\s+/g, ' ').trim();
  const pinCode = cleanPinCode(fields[offset + 10]);

  const result: ParsedAadhaarDetails = {};
  if (name) result.name = name;

  // Reference ID's first 4 digits are the last 4 digits of the Aadhaar number (upgraded by OCR)
  const refLast4 = referenceId.match(/^(\d{4})/);
  if (refLast4) {
    result.aadhaarNumber = `XXXX XXXX ${refLast4[1]}`;
  }

  if (pinCode) result.pinCode = pinCode;

  return result.name || result.aadhaarNumber || result.pinCode ? result : null;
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
