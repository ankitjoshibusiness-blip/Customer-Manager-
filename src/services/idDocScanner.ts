import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getMediaRecord } from './db';
import {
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

async function extractPdfText(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  try {
    const maxPages = pdf.numPages;
    const chunks: string[] = [];
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const str = item.str;
        const y =
          'transform' in item && Array.isArray(item.transform)
            ? Number(item.transform[5])
            : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = str;
        } else {
          currentLine = currentLine ? `${currentLine} ${str}` : str;
        }
        if (y !== null) lastY = y;
        if ('hasEOL' in item && item.hasEOL) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = '';
          lastY = null;
        }
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      const pageText = lines.join('\n');
      if (pageText.trim()) chunks.push(pageText);
    }
    return chunks.join('\n');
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

async function runFastEnglishOcr(source: Blob | HTMLCanvasElement, timeoutMs = 30000): Promise<string> {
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

async function extractTextFromUploadedFile(file: File): Promise<string> {
  const mime = file.type || '';
  const name = file.name || '';

  if (isPdfMimeOrName(mime, name)) {
    let text = '';
    try {
      text = await extractPdfText(file);
    } catch {
      text = '';
    }
    if (text.trim().length >= 25) {
      return text;
    }
    // Fallback to OCR for scanned image-only PDFs
    try {
      const ocrText = await runOcrOnAllPdfPages(file, text);
      return `${text}\n${ocrText}`.trim();
    } catch {
      return text;
    }
  }

  if (isImageMimeOrName(mime, name)) {
    try {
      return await runFastEnglishOcr(file);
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
    const text = await extractTextFromUploadedFile(file);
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
