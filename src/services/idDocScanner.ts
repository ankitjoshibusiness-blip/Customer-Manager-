import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getMediaRecord } from './db';
import {
  containsOcrQrNoise,
  extractAadhaarNumber,
  extractPanNumber,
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

      // Detect 2-column e-Aadhaar cutout layout (front on left half, address/back on right half)
      const midX = viewport.width * 0.48;
      const leftItems = items.filter((it) => it.x < midX);
      const rightItems = items.filter((it) => it.x >= midX);
      const rightText = rightItems.length > 0 ? groupItemsIntoLines(rightItems) : '';
      const hasRightAddressHint =
        /(?:addr(?:ess)?|સરનામું|પતા|पता|s\/o|w\/o|d\/o|c\/o|dist|taluka|vtc|state|\b[1-9]\d{5}\b)/i.test(
          rightText
        );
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
        hasRightAddressHint
      ) {
        // Emit left column cleanly, then right column cleanly so front & address never interleave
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
  const worker = await createWorker('eng+hin+guj');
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
  const worker = await createWorker('eng+hin+guj');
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
    // OCR every page when either identifier is still missing from embedded text.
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
  const aadhaarTexts: string[] = [];
  for (const uri of params.aadhaarUris) {
    const { text, scanned } = await extractTextFromUri(uri, false);
    if (scanned) scannedDocsCount += 1;
    if (text) {
      aadhaarTexts.push(text);
      if (!aadhaarNumber) aadhaarNumber = extractAadhaarNumber(text);
      if (!panNumber) panNumber = extractPanNumber(text);
    }
    if (aadhaarNumber) break;
  }

  const panTexts: string[] = [];
  for (const uri of params.panUris) {
    const { text, scanned } = await extractTextFromUri(uri, false);
    if (scanned) scannedDocsCount += 1;
    if (text) {
      panTexts.push(text);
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
 * Scales and boosts contrast on uploaded Aadhaar/PAN photos so Tesseract OCR
 * accurately reads small address text without timing out on huge camera images.
 */
async function preprocessImageForOcr(blob: Blob): Promise<HTMLCanvasElement | Blob> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return blob;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    const maxDim = 1800;
    const minDim = 1100;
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
    if (!ctx) return blob;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.filter = 'grayscale(100%) contrast(135%) brightness(105%)';
    ctx.drawImage(img, 0, 0, w, h);
    ctx.filter = 'none';
    return canvas;
  } catch {
    return blob;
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

function createHighContrastCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  if (!ctx) return source;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.filter = 'grayscale(100%) contrast(140%) brightness(105%)';
  ctx.drawImage(source, 0, 0, out.width, out.height);
  ctx.filter = 'none';
  return out;
}

function cropCanvasForOcr(source: HTMLCanvasElement, region: CropRegion): HTMLCanvasElement {
  const sx = Math.max(0, Math.floor(source.width * region.x));
  const sy = Math.max(0, Math.floor(source.height * region.y));
  const sw = Math.max(1, Math.min(source.width - sx, Math.floor(source.width * region.w)));
  const sh = Math.max(1, Math.min(source.height - sy, Math.floor(source.height * region.h)));

  // Upscale small crops so small Aadhaar back-side address lines remain crisp for Tesseract
  const minTargetWidth = 1250;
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

function hasStrongParsedAddress(details: ParsedAadhaarDetails): boolean {
  const a = details.address;
  if (!a) return false;
  const populatedCount = [
    a.houseNo,
    a.street,
    a.villageCity,
    a.taluka,
    a.district,
    a.state,
    a.pinCode,
  ].filter((v) => Boolean(v && v.trim())).length;
  const hasLocality = Boolean(
    a.street?.trim() || a.villageCity?.trim() || a.district?.trim() || a.houseNo?.trim()
  );
  return populatedCount >= 2 && hasLocality;
}

async function recognizeWithWorkerTimeout(
  worker: { recognize: (image: Blob | HTMLCanvasElement) => Promise<{ data: { text?: string } }> },
  source: Blob | HTMLCanvasElement,
  timeoutMs = 30000
): Promise<string> {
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

async function runFastEnglishImageOcr(
  source: Blob | HTMLCanvasElement,
  docType: 'aadhaar' | 'pan'
): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  const chunks: string[] = [];
  try {
    const fullText = await recognizeWithWorkerTimeout(worker, source, 35000);
    if (fullText.trim()) chunks.push(fullText.trim());

    // If single image contains Front+Back Aadhaar and full-image OCR missed the back address
    // OR picked up QR-code noise alongside it, scan targeted back-side crops using the same worker.
    const initialCombined = chunks.join('\n\n');
    const initialParsed = parseAadhaarDetailsFromText(initialCombined);
    const needsCropPass =
      !hasStrongParsedAddress(initialParsed) ||
      (containsOcrQrNoise(initialCombined) && !initialParsed.address?.houseNo);

    if (docType === 'aadhaar' && source instanceof HTMLCanvasElement && needsCropPass) {
      const cropRegions: CropRegion[] = [
        { x: 0, y: 0.44, w: 0.65, h: 0.56 }, // Bottom-left (isolates address cleanly from QR code!)
        { x: 0, y: 0.44, w: 1, h: 0.56 }, // Bottom half (Front top, Back bottom)
        { x: 0.44, y: 0, w: 0.56, h: 1 }, // Right half (Front left, Back right)
        { x: 0.35, y: 0.44, w: 0.65, h: 0.56 }, // Bottom-right cutout
      ];
      for (const region of cropRegions) {
        try {
          const cropped = cropCanvasForOcr(source, region);
          const cropText = await recognizeWithWorkerTimeout(worker, cropped, 20000);
          if (cropText.trim()) {
            chunks.push(cropText.trim());
            const parsedCrop = parseAadhaarDetailsFromText(cropText);
            if (hasStrongParsedAddress(parsedCrop) && !containsOcrQrNoise(cropText)) {
              break;
            }
          }
        } catch {
          // Continue to next crop candidate
        }
      }
    }
  } finally {
    await worker.terminate().catch(() => undefined);
  }
  return chunks.join('\n\n');
}

async function runFastEnglishPdfOcr(
  blob: Blob,
  docType: 'aadhaar' | 'pan',
  existingText = '',
  maxPagesToScan = 3
): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  const buffer = await blob.arrayBuffer();
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const chunks: string[] = [];
  const renderedPages: HTMLCanvasElement[] = [];

  try {
    const total = Math.min(pdf.numPages, maxPagesToScan);
    for (let pageNum = 1; pageNum <= total; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const longestBase = Math.max(baseViewport.width || 1, baseViewport.height || 1);
      // Target ~2000px longest side so small Aadhaar back-side text on A4 PDFs is sharp
      const scale = Math.min(2.6, Math.max(1.8, 2000 / longestBase));
      const viewport = page.getViewport({ scale });

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = Math.max(1, Math.floor(viewport.width));
      rawCanvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = rawCanvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const enhancedCanvas = createHighContrastCanvas(rawCanvas);
      renderedPages.push(enhancedCanvas);

      try {
        const pageText = await recognizeWithWorkerTimeout(worker, enhancedCanvas, 35000);
        if (pageText.trim()) chunks.push(pageText.trim());
      } catch {
        // Continue to next page or crop fallback
      }
    }

    // Targeted crop fallback for Aadhaar PDFs where full-page OCR missed the address
    // OR picked up QR-code noise alongside the back-side address
    if (docType === 'aadhaar' && renderedPages.length > 0) {
      const fullCombined = [existingText, ...chunks].join('\n\n');
      const fullParsed = parseAadhaarDetailsFromText(fullCombined);
      const needsCropPass =
        !hasStrongParsedAddress(fullParsed) ||
        (containsOcrQrNoise(fullCombined) && !fullParsed.address?.houseNo);

      if (needsCropPass) {
        const cropTasks: Array<{ pageCanvas: HTMLCanvasElement; region: CropRegion }> = [];

        if (renderedPages.length === 1) {
          const p1 = renderedPages[0];
          cropTasks.push(
            { pageCanvas: p1, region: { x: 0, y: 0.44, w: 0.65, h: 0.56 } }, // Bottom-left FIRST (isolates address from QR code!)
            { pageCanvas: p1, region: { x: 0, y: 0.44, w: 1, h: 0.56 } }, // Bottom half (vertical Front+Back)
            { pageCanvas: p1, region: { x: 0.44, y: 0, w: 0.56, h: 1 } }, // Right half (side-by-side Front+Back)
            { pageCanvas: p1, region: { x: 0.35, y: 0.44, w: 0.65, h: 0.56 } } // Bottom-right cutout
          );
        } else {
          // 2+ page PDF: back side is usually page 2 (index 1), occasionally page 1 (index 0)
          const p2 = renderedPages[1];
          const p1 = renderedPages[0];
          cropTasks.push(
            { pageCanvas: p2, region: { x: 0, y: 0, w: 0.65, h: 1 } }, // Page 2 left (away from QR)
            { pageCanvas: p2, region: { x: 0, y: 0.38, w: 1, h: 0.62 } }, // Page 2 bottom
            { pageCanvas: p2, region: { x: 0.38, y: 0, w: 0.62, h: 1 } }, // Page 2 right
            { pageCanvas: p1, region: { x: 0, y: 0.44, w: 0.65, h: 0.56 } } // Page 1 bottom-left fallback
          );
        }

        for (const task of cropTasks) {
          try {
            const cropped = cropCanvasForOcr(task.pageCanvas, task.region);
            const cropText = await recognizeWithWorkerTimeout(worker, cropped, 20000);
            if (cropText.trim()) {
              chunks.push(cropText.trim());
              const parsedCrop = parseAadhaarDetailsFromText(cropText);
              if (hasStrongParsedAddress(parsedCrop) && !containsOcrQrNoise(cropText)) {
                break;
              }
            }
          } catch {
            // Continue to next crop candidate
          }
        }
      }
    }
  } finally {
    await worker.terminate().catch(() => undefined);
    await pdf.destroy().catch(() => undefined);
  }
  return chunks.join('\n\n');
}

async function extractTextFromUploadedFile(
  file: File,
  docType: 'aadhaar' | 'pan'
): Promise<string> {
  const mime = file.type || '';
  const name = file.name || '';

  if (isPdfMimeOrName(mime, name)) {
    let text = '';
    try {
      text = await extractPdfText(file);
    } catch {
      text = '';
    }

    // For Aadhaar PDFs, only skip OCR if embedded text already yielded a strong structured address
    if (docType === 'aadhaar') {
      const parsed = parseAadhaarDetailsFromText(text);
      if (text.trim().length >= 30 && hasStrongParsedAddress(parsed)) {
        return text;
      }
    } else if (text.trim().length >= 25 && extractPanNumber(text)) {
      return text;
    }

    // Run fast English OCR + targeted region crops on PDF pages (handles scanned Front+Back PDFs)
    try {
      const ocrText = await runFastEnglishPdfOcr(file, docType, text, 3);
      return [text, ocrText].filter((s) => s.trim().length > 0).join('\n\n');
    } catch {
      return text;
    }
  }

  if (isImageMimeOrName(mime, name)) {
    try {
      const preprocessed = await preprocessImageForOcr(file);
      return await runFastEnglishImageOcr(preprocessed, docType);
    } catch {
      return '';
    }
  }

  return '';
}

/**
 * Extracts full structured details directly from one or more uploaded Aadhaar or PAN files
 * (supports images and PDFs, e.g., Aadhaar front + back uploaded together).
 */
export async function scanIdentityDetailsFromFiles(
  files: File[],
  docType: 'aadhaar' | 'pan'
): Promise<DirectIdUploadScanResult> {
  const texts: string[] = [];
  for (const file of files.slice(0, 3)) {
    const text = await extractTextFromUploadedFile(file, docType);
    if (text.trim()) texts.push(text.trim());
  }
  const combinedText = texts.join('\n\n');

  if (docType === 'aadhaar') {
    return {
      aadhaar: parseAadhaarDetailsFromText(combinedText),
      rawText: combinedText,
    };
  }

  return {
    pan: parsePanDetailsFromText(combinedText),
    rawText: combinedText,
  };
}
