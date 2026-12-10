import jsQR from 'jsqr';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getMediaRecord } from './db';
import { decodeAadhaarQrPayload } from '../utils/aadhaarQrDecoder';
import {
  extractAadhaarNumber,
  extractIndianPinCode,
  extractPanNumber,
  mergeAadhaarDetails,
  parseAadhaarDetailsFromText,
  parsePanDetailsFromText,
  type ParsedAadhaarDetails,
  type ParsedPanDetails,
} from '../utils/idCardExtractor';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface IdentityScanResult {
  aadhaarNumber: string | null;
  panNumber: string | null;
  scannedDocsCount: number;
}

export interface DirectIdUploadScanResult {
  aadhaar?: ParsedAadhaarDetails;
  pan?: ParsedPanDetails;
  rawText: string;
}

function isPdfMimeOrName(mimeType: string, name: string): boolean {
  return mimeType.toLowerCase().includes('pdf') || name.toLowerCase().endsWith('.pdf');
}

function isImageMimeOrName(mimeType: string, name: string): boolean {
  return (
    mimeType.toLowerCase().startsWith('image/') ||
    /\.(png|jpe?g|webp|bmp|gif)$/i.test(name)
  );
}

function hasFullUnmaskedAadhaar(num?: string): boolean {
  return Boolean(num && /^\d{4}\s\d{4}\s\d{4}$/.test(num.trim()));
}

function hasAllThreeAadhaarFields(details?: ParsedAadhaarDetails | null): boolean {
  if (!details) return false;
  return Boolean(
    details.name?.trim() &&
      hasFullUnmaskedAadhaar(details.aadhaarNumber) &&
      details.pinCode?.trim()
  );
}

interface PositionedPdfText {
  x: number;
  y: number;
  str: string;
}

function groupItemsIntoLines(items: PositionedPdfText[]): string {
  if (items.length === 0) return '';
  // Sort top-to-bottom (higher Y first in PDF coordinates), then left-to-right
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: string[] = [];
  let currentLine = '';
  let lastY: number | null = null;
  for (const item of sorted) {
    if (lastY !== null && Math.abs(item.y - lastY) > 3.5) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = item.str;
    } else {
      currentLine = currentLine ? `${currentLine} ${item.str}` : item.str;
    }
    lastY = item.y;
  }
  if (currentLine.trim()) lines.push(currentLine.trim());
  return lines.join('\n');
}

async function extractPdfText(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  try {
    const maxPages = pdf.numPages;
    const chunks: string[] = [];
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const items: PositionedPdfText[] = [];
      for (const item of textContent.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const transform = 'transform' in item && Array.isArray(item.transform) ? item.transform : null;
        const x = transform ? Number(transform[4]) : 0;
        const y = transform ? Number(transform[5]) : 0;
        items.push({ x, y, str: item.str.trim() });
      }

      // Detect 2-column e-Aadhaar cutout layout (front on left half, back/PIN on right half)
      const midX = viewport.width * 0.48;
      const leftItems = items.filter((it) => it.x < midX);
      const rightItems = items.filter((it) => it.x >= midX);
      const rightText = rightItems.length > 0 ? groupItemsIntoLines(rightItems) : '';
      const hasRightBackHint =
        /(?:addr(?:ess)?|સરનામું|પતા|पता|s\/o|w\/o|d\/o|c\/o|pin|\b[1-9]\d{5}\b)/i.test(rightText);
      const rightLineCount = rightText ? rightText.split('\n').length : 0;
      const overlappingRows = rightItems.filter((r) =>
        leftItems.some((l) => Math.abs(l.y - r.y) <= 14)
      ).length;

      let pageText: string;
      if (
        leftItems.length >= 3 &&
        rightItems.length >= 3 &&
        rightLineCount >= 2 &&
        overlappingRows >= 2 &&
        hasRightBackHint
      ) {
        const leftText = groupItemsIntoLines(leftItems);
        pageText = [leftText, rightText].filter(Boolean).join('\n\n');
      } else {
        pageText = groupItemsIntoLines(items);
      }

      if (pageText.trim()) chunks.push(pageText);
    }
    return chunks.join('\n\n');
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
}

async function runOcrWithTimeout(source: Blob | HTMLCanvasElement, timeoutMs = 30000): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  let timer: number | undefined;
  try {
    const recognition = worker.recognize(source).then((result) => result.data.text || '');
    const timeout = new Promise<string>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('OCR timed out')), timeoutMs);
    });
    return await Promise.race([recognition, timeout]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
    await worker.terminate().catch(() => undefined);
  }
}

async function runOcrOnAllPdfPages(blob: Blob, existingText = ''): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  const buffer = await blob.arrayBuffer();
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const chunks: string[] = [];
  try {
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      let timer: number | undefined;
      try {
        const recognition = worker.recognize(canvas).then((result) => result.data.text || '');
        const timeout = new Promise<string>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('OCR timed out')), 30000);
        });
        const pageText = await Promise.race([recognition, timeout]);
        if (pageText.trim()) chunks.push(pageText);
        const combined = [existingText, ...chunks].join('\n');
        if (extractAadhaarNumber(combined) && extractPanNumber(combined)) break;
      } finally {
        if (timer !== undefined) window.clearTimeout(timer);
      }
    }
  } finally {
    await worker.terminate().catch(() => undefined);
    await pdf.destroy().catch(() => undefined);
  }
  return chunks.join('\n');
}

async function extractTextFromUri(
  uri: string,
  allowOcrFallback: boolean
): Promise<{ text: string; scanned: boolean }> {
  const record = await getMediaRecord(uri);
  if (!record) return { text: '', scanned: false };

  const mime = record.mimeType || record.blob.type || '';
  const name = record.name || '';

  if (isPdfMimeOrName(mime, name)) {
    let text = '';
    try {
      text = await extractPdfText(record.blob);
    } catch {
      text = '';
    }
    if (allowOcrFallback && (!extractAadhaarNumber(text) || !extractPanNumber(text))) {
      try {
        const ocrText = await runOcrOnAllPdfPages(record.blob, text);
        text = `${text}\n${ocrText}`.trim();
      } catch {
        // Keep any partial embedded text if OCR fails or times out.
      }
    }
    return { text, scanned: true };
  }

  if (isImageMimeOrName(mime, name) && allowOcrFallback) {
    try {
      const ocrText = await runOcrWithTimeout(record.blob);
      return { text: ocrText, scanned: true };
    } catch {
      return { text: '', scanned: true };
    }
  }

  return { text: '', scanned: false };
}

export async function scanIdentityNumbersFromDocs(params: {
  aadhaarUris: string[];
  panUris: string[];
}): Promise<IdentityScanResult> {
  let aadhaarNumber: string | null = null;
  let panNumber: string | null = null;
  let scannedDocsCount = 0;

  // Pass 1: Fast PDF text extraction first across Aadhaar & PAN documents
  for (const uri of params.aadhaarUris) {
    const { text, scanned } = await extractTextFromUri(uri, false);
    if (scanned) scannedDocsCount += 1;
    if (text) {
      if (!aadhaarNumber) aadhaarNumber = extractAadhaarNumber(text);
      if (!panNumber) panNumber = extractPanNumber(text);
    }
    if (aadhaarNumber) break;
  }

  for (const uri of params.panUris) {
    const { text, scanned } = await extractTextFromUri(uri, false);
    if (scanned) scannedDocsCount += 1;
    if (text) {
      if (!panNumber) panNumber = extractPanNumber(text);
      if (!aadhaarNumber) aadhaarNumber = extractAadhaarNumber(text);
    }
    if (panNumber) break;
  }

  // Pass 2: OCR fallback for image files or scanned image-only PDFs (max 2 files per doc type)
  if (!aadhaarNumber && params.aadhaarUris.length > 0) {
    for (const uri of params.aadhaarUris.slice(0, 2)) {
      const { text, scanned } = await extractTextFromUri(uri, true);
      if (scanned) scannedDocsCount += 1;
      if (text) {
        if (!aadhaarNumber) aadhaarNumber = extractAadhaarNumber(text);
        if (!panNumber) panNumber = extractPanNumber(text);
      }
      if (aadhaarNumber) break;
    }
  }

  if (!panNumber && params.panUris.length > 0) {
    for (const uri of params.panUris.slice(0, 2)) {
      const { text, scanned } = await extractTextFromUri(uri, true);
      if (scanned) scannedDocsCount += 1;
      if (text) {
        if (!panNumber) panNumber = extractPanNumber(text);
        if (!aadhaarNumber) aadhaarNumber = extractAadhaarNumber(text);
      }
      if (panNumber) break;
    }
  }

  return { aadhaarNumber, panNumber, scannedDocsCount };
}

/**
 * Decodes an uploaded image onto a clean canvas at optimal resolution (up to 2200px)
 * so both QR decoding and English OCR have sharp pixel detail.
 */
async function loadImageToCanvas(blob: Blob): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    const maxDim = 2200;
    const minDim = 1200;
    const longest = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    let scale = 1;
    if (longest > maxDim) scale = maxDim / longest;
    else if (longest < minDim) scale = Math.min(2.2, minDim / longest);

    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface CropRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

function createOcrCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  if (!ctx) return source;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.filter = 'grayscale(100%) contrast(118%)';
  ctx.drawImage(source, 0, 0, out.width, out.height);
  ctx.filter = 'none';
  return out;
}

/**
 * Produces a crisp Otsu-thresholded black-and-white canvas for dense QRs and shadowed phone photos.
 */
function createBinarizedCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, 0, 0, out.width, out.height);

  try {
    const imgData = ctx.getImageData(0, 0, out.width, out.height);
    const data = imgData.data;
    const totalPixels = out.width * out.height;
    const histogram = new Uint32Array(256);

    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      histogram[lum]++;
    }

    let sumAll = 0;
    for (let t = 0; t < 256; t++) sumAll += t * histogram[t];

    let sumBg = 0;
    let weightBg = 0;
    let maxVariance = -1;
    let threshold = 135;

    for (let t = 0; t < 256; t++) {
      weightBg += histogram[t];
      if (weightBg === 0) continue;
      const weightFg = totalPixels - weightBg;
      if (weightFg === 0) break;
      sumBg += t * histogram[t];
      const meanBg = sumBg / weightBg;
      const meanFg = (sumAll - sumBg) / weightFg;
      const diff = meanBg - meanFg;
      const variance = weightBg * weightFg * diff * diff;
      if (variance > maxVariance) {
        maxVariance = variance;
        threshold = t;
      }
    }

    threshold = Math.max(70, Math.min(205, threshold));

    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      const val = lum > threshold ? 255 : 0;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }

    ctx.putImageData(imgData, 0, 0);
  } catch {
    return source;
  }
  return out;
}

function cropCanvas(source: HTMLCanvasElement, region: CropRegion, minTargetWidth = 1250): HTMLCanvasElement {
  const sx = Math.max(0, Math.floor(source.width * region.x));
  const sy = Math.max(0, Math.floor(source.height * region.y));
  const sw = Math.max(1, Math.min(source.width - sx, Math.floor(source.width * region.w)));
  const sh = Math.max(1, Math.min(source.height - sy, Math.floor(source.height * region.h)));

  const maxTargetDim = 2000;
  let scale = 1;
  if (sw < minTargetWidth) {
    scale = Math.min(2.2, minTargetWidth / sw);
  }
  if (Math.max(sw * scale, sh * scale) > maxTargetDim) {
    scale = maxTargetDim / Math.max(sw, sh);
  }

  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  const ctx = out.getContext('2d');
  if (!ctx) return source;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out;
}

interface BrowserBarcodeDetector {
  detect: (source: HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>>;
}

interface AndroidQrScannerBridge {
  scanQrFromBase64?: (base64Png: string) => string;
}

function getAndroidQrScannerBridge(): AndroidQrScannerBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { AndroidQrScanner?: AndroidQrScannerBridge }).AndroidQrScanner;
  return bridge && typeof bridge.scanQrFromBase64 === 'function' ? bridge : null;
}

async function tryNativeAndroidQr(canvas: HTMLCanvasElement): Promise<ParsedAadhaarDetails | null> {
  const bridge = getAndroidQrScannerBridge();
  if (!bridge?.scanQrFromBase64) return null;
  try {
    let target = canvas;
    const longest = Math.max(canvas.width, canvas.height);
    if (longest > 1600) {
      const ratio = 1600 / longest;
      const resized = document.createElement('canvas');
      resized.width = Math.max(1, Math.round(canvas.width * ratio));
      resized.height = Math.max(1, Math.round(canvas.height * ratio));
      const rCtx = resized.getContext('2d');
      if (rCtx) {
        rCtx.fillStyle = '#FFFFFF';
        rCtx.fillRect(0, 0, resized.width, resized.height);
        rCtx.drawImage(canvas, 0, 0, resized.width, resized.height);
        target = resized;
      }
    }
    const dataUrl = target.toDataURL('image/png');
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const rawValue = bridge.scanQrFromBase64(dataUrl.slice(commaIdx + 1));
    if (rawValue && rawValue.trim()) {
      const parsed = await decodeAadhaarQrPayload(rawValue.trim());
      if (parsed) return parsed;
    }
  } catch {
    // Fall through to web decoders
  }
  return null;
}

async function tryDecodeSingleCanvasQr(canvas: HTMLCanvasElement): Promise<ParsedAadhaarDetails | null> {
  // 0. Native Android Google ML Kit Barcode Scanner (best accuracy on dense UIDAI V1-V4 Secure QRs)
  const nativeParsed = await tryNativeAndroidQr(canvas);
  if (nativeParsed) return nativeParsed;

  // 1. Native Chromium/WebView BarcodeDetector
  const DetectorCtor = (
    globalThis as unknown as {
      BarcodeDetector?: new (opts: { formats: string[] }) => BrowserBarcodeDetector;
    }
  ).BarcodeDetector;

  if (typeof DetectorCtor === 'function') {
    try {
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const codes = await detector.detect(canvas);
      for (const code of codes) {
        if (!code.rawValue) continue;
        const parsed = await decodeAadhaarQrPayload(code.rawValue);
        if (parsed) return parsed;
      }
    } catch {
      // Fallback to jsQR below
    }
  }

  // 2. Pure-JS jsQR on original canvas
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
      inversionAttempts: 'dontInvert',
    });
    if (decoded?.data) {
      const parsed = await decodeAadhaarQrPayload(decoded.data);
      if (parsed) return parsed;
    }
  } catch {
    // Continue to binarized pass
  }

  // 3. Otsu-binarized jsQR pass
  try {
    const binarized = createBinarizedCanvas(canvas);
    const bCtx = binarized.getContext('2d', { willReadFrequently: true });
    if (bCtx) {
      const bImg = bCtx.getImageData(0, 0, binarized.width, binarized.height);
      const bDecoded = jsQR(bImg.data, bImg.width, bImg.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (bDecoded?.data) {
        const parsed = await decodeAadhaarQrPayload(bDecoded.data);
        if (parsed) return parsed;
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Scans full canvas and common Aadhaar QR code quadrants to extract Name, Aadhaar Number, and PIN Code.
 */
async function detectAadhaarQrFromCanvas(canvas: HTMLCanvasElement): Promise<ParsedAadhaarDetails | null> {
  const full = await tryDecodeSingleCanvasQr(canvas);
  if (full) return full;

  const qrRegions: CropRegion[] = [
    { x: 0.42, y: 0.42, w: 0.58, h: 0.58 }, // Bottom-right (single-page Front+Back or cutout)
    { x: 0.45, y: 0, w: 0.55, h: 1 }, // Right half
    { x: 0, y: 0.42, w: 1, h: 0.58 }, // Bottom half
    { x: 0, y: 0.42, w: 0.58, h: 0.58 }, // Bottom-left
    { x: 0.45, y: 0, w: 0.55, h: 0.55 }, // Top-right (e-Aadhaar letter QR)
    { x: 0, y: 0, w: 0.58, h: 0.58 }, // Top-left
  ];

  for (const region of qrRegions) {
    const sub = cropCanvas(canvas, region, 1050);
    const parsed = await tryDecodeSingleCanvasQr(sub);
    if (parsed) return parsed;
  }

  return null;
}

async function renderHighDpiPdfRegion(
  page: {
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> };
  },
  region: CropRegion
): Promise<HTMLCanvasElement | null> {
  const baseVp = page.getViewport({ scale: 1 });
  const regionW = Math.max(1, baseVp.width * region.w);
  const regionH = Math.max(1, baseVp.height * region.h);
  const maxRegionDim = Math.max(regionW, regionH);
  const scale = Math.min(4.8, Math.max(3.2, 1800 / maxRegionDim));
  const fullVp = page.getViewport({ scale });

  const sx = Math.floor(fullVp.width * region.x);
  const sy = Math.floor(fullVp.height * region.y);
  const cw = Math.max(1, Math.min(2000, Math.floor(fullVp.width * region.w)));
  const ch = Math.max(1, Math.min(2000, Math.floor(fullVp.height * region.h)));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, cw, ch);
  ctx.save();
  ctx.translate(-sx, -sy);
  await page.render({ canvasContext: ctx, viewport: fullVp }).promise;
  ctx.restore();
  return canvas;
}

interface TesseractWorkerLike {
  recognize: (image: Blob | HTMLCanvasElement) => Promise<{ data: { text?: string } }>;
  setParameters?: (params: Record<string, string>) => Promise<unknown>;
}

async function recognizeWithWorkerTimeout(
  worker: TesseractWorkerLike,
  source: Blob | HTMLCanvasElement,
  timeoutMs = 30000,
  psm?: '3' | '6',
  charWhitelist = ''
): Promise<string> {
  if (typeof worker.setParameters === 'function') {
    const params: Record<string, string> = {
      tessedit_char_whitelist: charWhitelist,
    };
    if (psm) params.tessedit_pageseg_mode = psm;
    try {
      await worker.setParameters(params);
    } catch {
      // Proceed with default parameters if unsupported
    }
  }
  let timer: number | undefined;
  try {
    const recognition = worker.recognize(source).then((result) => result.data.text || '');
    const timeout = new Promise<string>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('OCR timed out')), timeoutMs);
    });
    return await Promise.race([recognition, timeout]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

interface FileScanOutcome {
  text: string;
  qrAadhaar?: ParsedAadhaarDetails;
}

/**
 * Targeted, early-exit OCR recovery for strictly the 3 Aadhaar fields:
 * 1. Name (crop right of passport photo)
 * 2. 12-digit Aadhaar Number (Otsu-binarized digits-only whitelist pass on number bands)
 * 3. 6-digit PIN Code (targeted back-side crops away from QR speckles)
 */
async function runTargetedAadhaarFieldCrops(
  worker: TesseractWorkerLike,
  rawPages: HTMLCanvasElement[],
  ocrPages: HTMLCanvasElement[],
  chunks: string[],
  existingText: string,
  qrAadhaar?: ParsedAadhaarDetails
): Promise<void> {
  if (ocrPages.length === 0 || rawPages.length === 0) return;

  const getCurrentMerged = (): ParsedAadhaarDetails =>
    mergeAadhaarDetails(qrAadhaar, parseAadhaarDetailsFromText([existingText, ...chunks].join('\n\n')));

  let current = getCurrentMerged();
  if (hasAllThreeAadhaarFields(current)) return;

  const frontOcr = ocrPages[0];
  const frontRaw = rawPages[0];
  const isPortraitOrTall = frontOcr.height >= frontOcr.width * 0.95;

  // 1. Targeted Name crop (only if Name is missing)
  if (!current.name) {
    const nameRegions: CropRegion[] = isPortraitOrTall
      ? [
          { x: 0.24, y: 0.06, w: 0.74, h: 0.44 }, // Right of photo on stacked Front+Back
          { x: 0, y: 0, w: 1, h: 0.54 }, // Top half
          { x: 0, y: 0, w: 0.56, h: 1 }, // Left half (side-by-side)
        ]
      : [
          { x: 0.24, y: 0.12, w: 0.74, h: 0.72 }, // Right of photo on single front card
          { x: 0, y: 0, w: 0.56, h: 1 }, // Left half (side-by-side)
        ];

    for (const region of nameRegions) {
      try {
        const cropped = cropCanvas(frontOcr, region, 1300);
        const cropText = await recognizeWithWorkerTimeout(worker, cropped, 20000, '6');
        if (cropText.trim()) {
          chunks.push(cropText.trim());
          current = getCurrentMerged();
          if (current.name) break;
        }
      } catch {
        // Continue to next crop
      }
    }

    // Otsu-binarized retry on primary Name crop if still missing
    if (!current.name) {
      try {
        const binNameCrop = createBinarizedCanvas(cropCanvas(frontRaw, nameRegions[0], 1300));
        const binText = await recognizeWithWorkerTimeout(worker, binNameCrop, 20000, '6');
        if (binText.trim()) {
          chunks.push(binText.trim());
          current = getCurrentMerged();
        }
      } catch {
        // Ignore
      }
    }
  }

  if (hasAllThreeAadhaarFields(current)) return;

  // 2. Targeted Digits-Only Aadhaar Number crop (only if full 12-digit unmasked number is missing)
  if (!hasFullUnmaskedAadhaar(current.aadhaarNumber)) {
    const numberTasks: Array<{ canvas: HTMLCanvasElement; region: CropRegion }> = isPortraitOrTall
      ? [
          { canvas: frontRaw, region: { x: 0.08, y: 0.30, w: 0.84, h: 0.26 } }, // Front card bottom band
          { canvas: frontRaw, region: { x: 0.08, y: 0.72, w: 0.84, h: 0.28 } }, // Back card bottom band
        ]
      : [{ canvas: frontRaw, region: { x: 0.08, y: 0.62, w: 0.84, h: 0.36 } }];

    if (rawPages.length > 1) {
      numberTasks.push({ canvas: rawPages[1], region: { x: 0.08, y: 0.65, w: 0.84, h: 0.35 } });
    }

    for (const task of numberTasks) {
      try {
        const bandCanvas = createBinarizedCanvas(cropCanvas(task.canvas, task.region, 1300));
        const digitsText = await recognizeWithWorkerTimeout(worker, bandCanvas, 15000, '6', '0123456789 ');
        if (digitsText.trim()) {
          chunks.push(digitsText.trim());
          if (hasFullUnmaskedAadhaar(extractAadhaarNumber(digitsText) ?? undefined)) {
            current = getCurrentMerged();
            break;
          }
        }
      } catch {
        // Continue to next number band
      }
    }
    current = getCurrentMerged();
  }

  if (hasAllThreeAadhaarFields(current)) return;

  // 3. Targeted PIN Code crop (only if 6-digit PIN Code is missing)
  if (!current.pinCode) {
    const pinTasks: Array<{ ocrCanvas: HTMLCanvasElement; rawCanvas: HTMLCanvasElement; region: CropRegion }> =
      ocrPages.length === 1
        ? [
            { ocrCanvas: frontOcr, rawCanvas: frontRaw, region: { x: 0, y: 0.44, w: 0.65, h: 0.56 } }, // Bottom-left (away from QR)
            { ocrCanvas: frontOcr, rawCanvas: frontRaw, region: { x: 0, y: 0.44, w: 1, h: 0.56 } }, // Bottom half
            { ocrCanvas: frontOcr, rawCanvas: frontRaw, region: { x: 0.44, y: 0, w: 0.56, h: 1 } }, // Right half
            { ocrCanvas: frontOcr, rawCanvas: frontRaw, region: { x: 0.35, y: 0.44, w: 0.65, h: 0.56 } }, // Bottom-right cutout
          ]
        : [
            { ocrCanvas: ocrPages[1], rawCanvas: rawPages[1], region: { x: 0, y: 0, w: 0.65, h: 1 } }, // Page 2 left (away from QR)
            { ocrCanvas: ocrPages[1], rawCanvas: rawPages[1], region: { x: 0, y: 0.38, w: 1, h: 0.62 } }, // Page 2 bottom
            { ocrCanvas: ocrPages[1], rawCanvas: rawPages[1], region: { x: 0.38, y: 0, w: 0.62, h: 1 } }, // Page 2 right
            { ocrCanvas: frontOcr, rawCanvas: frontRaw, region: { x: 0, y: 0.44, w: 0.65, h: 0.56 } }, // Page 1 bottom-left
          ];

    for (const task of pinTasks) {
      try {
        const cropped = cropCanvas(task.ocrCanvas, task.region, 1300);
        const cropText = await recognizeWithWorkerTimeout(worker, cropped, 18000, '6');
        if (cropText.trim()) {
          chunks.push(cropText.trim());
          if (extractIndianPinCode(cropText)) {
            current = getCurrentMerged();
            break;
          }
        }
      } catch {
        // Continue to next crop
      }
    }

    // Otsu-binarized retry on top 2 back-side crops if PIN Code is still missing
    if (!current.pinCode) {
      for (const task of pinTasks.slice(0, 2)) {
        try {
          const binCrop = createBinarizedCanvas(cropCanvas(task.rawCanvas, task.region, 1300));
          const binText = await recognizeWithWorkerTimeout(worker, binCrop, 18000, '6');
          if (binText.trim()) {
            chunks.push(binText.trim());
            if (extractIndianPinCode(binText)) break;
          }
        } catch {
          // Ignore
        }
      }
    }
  }
}

async function scanUploadedImage(file: File, docType: 'aadhaar' | 'pan'): Promise<FileScanOutcome> {
  const rawCanvas = await loadImageToCanvas(file);
  if (!rawCanvas) return { text: '' };

  let qrAadhaar: ParsedAadhaarDetails | undefined;
  if (docType === 'aadhaar') {
    const decoded = await detectAadhaarQrFromCanvas(rawCanvas);
    if (decoded) qrAadhaar = decoded;
  }

  // Fast exit: if QR already provided all 3 fields (Name + full 12-digit Aadhaar + PIN), skip OCR entirely!
  if (docType === 'aadhaar' && hasAllThreeAadhaarFields(qrAadhaar)) {
    return { text: '', qrAadhaar };
  }

  const ocrCanvas = createOcrCanvas(rawCanvas);
  const { createWorker } = await import('tesseract.js');
  // English is scanned as the primary OCR language
  const worker = (await createWorker('eng')) as unknown as TesseractWorkerLike & {
    terminate: () => Promise<unknown>;
  };
  const chunks: string[] = [];
  try {
    const fullText = await recognizeWithWorkerTimeout(worker, ocrCanvas, 35000, '3');
    if (fullText.trim()) chunks.push(fullText.trim());

    if (docType === 'aadhaar') {
      await runTargetedAadhaarFieldCrops(worker, [rawCanvas], [ocrCanvas], chunks, '', qrAadhaar);
    }
  } finally {
    await worker.terminate().catch(() => undefined);
  }
  return { text: chunks.join('\n\n'), qrAadhaar };
}

async function scanUploadedPdf(
  file: File,
  docType: 'aadhaar' | 'pan',
  maxPagesToScan = 3
): Promise<FileScanOutcome> {
  let embeddedText = '';
  try {
    embeddedText = await extractPdfText(file);
  } catch {
    embeddedText = '';
  }

  // Fast exit if embedded PDF text already has all 3 Aadhaar fields (or PAN number)
  if (docType === 'aadhaar') {
    const parsedEmbedded = parseAadhaarDetailsFromText(embeddedText);
    if (embeddedText.trim().length >= 25 && hasAllThreeAadhaarFields(parsedEmbedded)) {
      return { text: embeddedText };
    }
  } else if (embeddedText.trim().length >= 25 && extractPanNumber(embeddedText)) {
    return { text: embeddedText };
  }

  const buffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const rawPages: HTMLCanvasElement[] = [];
  const ocrPages: HTMLCanvasElement[] = [];
  const chunks: string[] = [];
  let qrAadhaar: ParsedAadhaarDetails | undefined;

  try {
    const total = Math.min(pdf.numPages, maxPagesToScan);
    for (let pageNum = 1; pageNum <= total; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const longestBase = Math.max(baseViewport.width || 1, baseViewport.height || 1);
      const scale = Math.min(3.2, Math.max(2.0, 2200 / longestBase));
      const viewport = page.getViewport({ scale });

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = Math.max(1, Math.floor(viewport.width));
      rawCanvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = rawCanvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      rawPages.push(rawCanvas);

      // Phase A1: Scan for UIDAI Aadhaar QR code on crisp PDF render
      if (docType === 'aadhaar' && !qrAadhaar) {
        const decoded = await detectAadhaarQrFromCanvas(rawCanvas);
        if (decoded) qrAadhaar = decoded;
      }

      // Phase A2: High-DPI quadrant render (~4.2x) for dense UIDAI Secure QRs
      if (docType === 'aadhaar' && !qrAadhaar) {
        const highDpiQrRegions: CropRegion[] = [
          { x: 0.45, y: 0.45, w: 0.55, h: 0.55 }, // Bottom-right
          { x: 0.45, y: 0, w: 0.55, h: 0.55 }, // Top-right
          { x: 0, y: 0.45, w: 0.55, h: 0.55 }, // Bottom-left
        ];
        for (const qrRegion of highDpiQrRegions) {
          try {
            const hiCanvas = await renderHighDpiPdfRegion(
              page as unknown as Parameters<typeof renderHighDpiPdfRegion>[0],
              qrRegion
            );
            if (!hiCanvas) continue;
            const hiDecoded = await tryDecodeSingleCanvasQr(hiCanvas);
            if (hiDecoded) {
              qrAadhaar = hiDecoded;
              break;
            }
          } catch {
            // Continue to next quadrant
          }
        }
      }
    }

    // Early exit if QR + embedded PDF text already satisfy all 3 fields
    if (docType === 'aadhaar') {
      const mergedPreOcr = mergeAadhaarDetails(qrAadhaar, parseAadhaarDetailsFromText(embeddedText));
      if (hasAllThreeAadhaarFields(mergedPreOcr)) {
        return { text: embeddedText, qrAadhaar };
      }
    }

    // Phase B: English OCR on rendered PDF pages
    const { createWorker } = await import('tesseract.js');
    const worker = (await createWorker('eng')) as unknown as TesseractWorkerLike & {
      terminate: () => Promise<unknown>;
    };
    try {
      // If QR already gave Name & PIN, we only need page 1 OCR to read the full 12-digit Aadhaar number
      const needOnlyFrontNumber = Boolean(docType === 'aadhaar' && qrAadhaar?.name && qrAadhaar?.pinCode);
      const pagesToOcr = needOnlyFrontNumber ? rawPages.slice(0, 1) : rawPages;

      for (const rawCanvas of pagesToOcr) {
        const enhanced = createOcrCanvas(rawCanvas);
        ocrPages.push(enhanced);
        try {
          const pageText = await recognizeWithWorkerTimeout(worker, enhanced, 35000, '3');
          if (pageText.trim()) chunks.push(pageText.trim());
        } catch {
          // Continue to next page or targeted crop
        }
        if (docType === 'aadhaar') {
          const mergedNow = mergeAadhaarDetails(
            qrAadhaar,
            parseAadhaarDetailsFromText([embeddedText, ...chunks].join('\n\n'))
          );
          if (hasAllThreeAadhaarFields(mergedNow)) break;
        }
      }

      if (docType === 'aadhaar' && ocrPages.length > 0) {
        await runTargetedAadhaarFieldCrops(worker, rawPages, ocrPages, chunks, embeddedText, qrAadhaar);
      }
    } finally {
      await worker.terminate().catch(() => undefined);
    }
  } finally {
    await pdf.destroy().catch(() => undefined);
  }

  const combinedText = [embeddedText, ...chunks].filter((s) => s.trim().length > 0).join('\n\n');
  return { text: combinedText, qrAadhaar };
}

async function scanUploadedFile(file: File, docType: 'aadhaar' | 'pan'): Promise<FileScanOutcome> {
  const mime = file.type || '';
  const name = file.name || '';

  if (isPdfMimeOrName(mime, name)) {
    try {
      return await scanUploadedPdf(file, docType, 3);
    } catch {
      return { text: '' };
    }
  }

  if (isImageMimeOrName(mime, name)) {
    try {
      return await scanUploadedImage(file, docType);
    } catch {
      return { text: '' };
    }
  }

  return { text: '' };
}

/**
 * Extracts identity fields directly from one or more uploaded Aadhaar or PAN files.
 * For Aadhaar: strictly extracts Name, 12-digit Aadhaar Number, and 6-digit PIN Code
 * using QR-first decoding + English-first targeted OCR with immediate early-exit.
 */
export async function scanIdentityDetailsFromFiles(
  files: File[],
  docType: 'aadhaar' | 'pan'
): Promise<DirectIdUploadScanResult> {
  const texts: string[] = [];
  let qrAadhaar: ParsedAadhaarDetails | undefined;

  for (const file of files.slice(0, 3)) {
    const outcome = await scanUploadedFile(file, docType);
    if (outcome.text.trim()) texts.push(outcome.text.trim());
    if (outcome.qrAadhaar) {
      qrAadhaar = qrAadhaar ? mergeAadhaarDetails(qrAadhaar, outcome.qrAadhaar) : outcome.qrAadhaar;
    }
    if (docType === 'aadhaar') {
      const mergedSoFar = mergeAadhaarDetails(qrAadhaar, parseAadhaarDetailsFromText(texts.join('\n\n')));
      if (hasAllThreeAadhaarFields(mergedSoFar)) break;
    }
  }
  const combinedText = texts.join('\n\n');

  if (docType === 'aadhaar') {
    const textParsed = parseAadhaarDetailsFromText(combinedText);
    return {
      aadhaar: mergeAadhaarDetails(qrAadhaar, textParsed),
      rawText: combinedText,
    };
  }

  return {
    pan: parsePanDetailsFromText(combinedText),
    rawText: combinedText,
  };
}
