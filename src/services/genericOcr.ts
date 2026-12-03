import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type GenericOcrProgress = {
  currentPage: number;
  totalPages: number;
  phase: 'reading' | 'recognizing';
};

async function createOcrWorker() {
  const { createWorker } = await import('tesseract.js');
  return createWorker('eng+hin+guj');
}

export async function extractDocumentTextWithOcr(
  blob: Blob,
  fileName: string,
  onProgress?: (progress: GenericOcrProgress) => void
): Promise<string> {
  const isPdf = blob.type.toLowerCase().includes('pdf') || fileName.toLowerCase().endsWith('.pdf');
  const worker = await createOcrWorker();

  try {
    if (!isPdf) {
      onProgress?.({ currentPage: 1, totalPages: 1, phase: 'recognizing' });
      const result = await worker.recognize(blob);
      return (result.data.text || '').trim();
    }

    const data = new Uint8Array(await blob.arrayBuffer());
    const pdf = await getDocument({ data }).promise;
    const pageTexts: string[] = [];

    try {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        onProgress?.({ currentPage: pageNumber, totalPages: pdf.numPages, phase: 'reading' });
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const embeddedText = textContent.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .trim();

        let pageText = embeddedText;
        if (embeddedText.replace(/\s/g, '').length < 25) {
          onProgress?.({ currentPage: pageNumber, totalPages: pdf.numPages, phase: 'recognizing' });
          const viewport = page.getViewport({ scale: 1.8 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.ceil(viewport.width));
          canvas.height = Math.max(1, Math.ceil(viewport.height));
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Could not prepare a PDF page for OCR.');
          context.fillStyle = '#FFFFFF';
          context.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: context, viewport }).promise;
          const result = await worker.recognize(canvas);
          const recognized = (result.data.text || '').trim();
          pageText = [embeddedText, recognized].filter(Boolean).join('\n');
          canvas.width = 1;
          canvas.height = 1;
        }

        pageTexts.push(pageText ? `--- Page ${pageNumber} ---\n${pageText}` : `--- Page ${pageNumber}: No text detected ---`);
      }
    } finally {
      await pdf.destroy().catch(() => undefined);
    }

    return pageTexts.join('\n\n').trim();
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}
