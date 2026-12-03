import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getMediaRecord } from './db';
import { extractAadhaarNumber, extractPanNumber } from '../utils/idCardExtractor';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface IdentityScanResult {
  aadhaarNumber: string | null;
  panNumber: string | null;
  scannedDocsCount: number;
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
    const maxPages = Math.min(pdf.numPages, 3);
    const chunks: string[] = [];
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const pageText = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ');
      if (pageText.trim()) chunks.push(pageText);
    }
    return chunks.join('\n');
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
}

async function renderPdfPageToCanvas(blob: Blob, pageNum = 1): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined') return null;
  const buffer = await blob.arrayBuffer();
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  try {
    if (pageNum > pdf.numPages) return null;
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
}

async function runOcrWithTimeout(source: Blob | HTMLCanvasElement, timeoutMs = 18000): Promise<string> {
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
    // If embedded text already has useful content, return it immediately without slow OCR
    if (text.trim().length >= 10 && (extractAadhaarNumber(text) || extractPanNumber(text))) {
      return { text, scanned: true };
    }
    if (allowOcrFallback) {
      try {
        const canvas = await renderPdfPageToCanvas(record.blob, 1);
        if (canvas) {
          const ocrText = await runOcrWithTimeout(canvas);
          return { text: `${text}\n${ocrText}`.trim(), scanned: true };
        }
      } catch {
        // Keep any partial embedded text if OCR fails offline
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
