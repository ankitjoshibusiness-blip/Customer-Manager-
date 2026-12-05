import { PDFDocument } from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  computePdfCompressionPercent,
  computeScaledDimensions,
  PDF_COMPRESSION_PRESETS,
  PHOTO_COMPRESSION_PRESETS,
  type CompressionPresetId,
  type PdfCompressionProgressInfo,
} from '../utils/mediaCompression';

export interface PhotoCompressionOptions {
  preset: CompressionPresetId;
  targetSizeKb?: number | null;
}

export interface PdfCompressionOptions {
  preset: CompressionPresetId;
  targetSizeKb?: number | null;
  pageRotations?: Record<number, number>;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Could not encode compressed image.'));
      },
      'image/jpeg',
      Math.max(0.12, Math.min(0.95, quality))
    );
  });
}

async function decodeImageBlob(blob: Blob): Promise<{ image: HTMLImageElement; revoke: () => void }> {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not read this photo for compression.'));
      image.src = url;
    });
    return { image, revoke: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

async function encodeImageAt(
  image: HTMLImageElement,
  maxDimension: number,
  quality: number
): Promise<Blob> {
  const { width, height } = computeScaledDimensions(
    image.naturalWidth || image.width || 1,
    image.naturalHeight || image.height || 1,
    maxDimension
  );
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable for image compression.');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, width, height);
  return canvasToJpegBlob(canvas, quality);
}

/**
 * Compresses an image Blob to a smaller JPEG Blob using either a preset or a target KB budget.
 */
export async function compressPhotoBlob(
  blob: Blob,
  options: PhotoCompressionOptions
): Promise<Blob> {
  const presetConfig =
    PHOTO_COMPRESSION_PRESETS.find((p) => p.id === options.preset) ?? PHOTO_COMPRESSION_PRESETS[1];
  const { image, revoke } = await decodeImageBlob(blob);

  try {
    const targetBytes =
      options.targetSizeKb && options.targetSizeKb > 0 ? options.targetSizeKb * 1024 : null;

    if (!targetBytes) {
      return await encodeImageAt(image, presetConfig.maxDimensionPx, presetConfig.jpegQuality);
    }

    // Target-size mode: try progressively tighter dimensions & qualities until <= targetBytes
    const dimSteps = [
      presetConfig.maxDimensionPx,
      Math.min(presetConfig.maxDimensionPx, 1280),
      960,
      720,
      540,
      400,
    ].filter((v, idx, arr) => idx === 0 || v < arr[idx - 1]);

    let bestBlob: Blob | null = null;
    for (const dim of dimSteps) {
      let low = 0.14;
      let high = Math.min(0.9, presetConfig.jpegQuality + 0.08);
      let candidateAtDim: Blob | null = null;

      // Quick check at lowest quality for this dimension to see if target is achievable here
      const floorBlob = await encodeImageAt(image, dim, low);
      if (!bestBlob || floorBlob.size < bestBlob.size) {
        bestBlob = floorBlob;
      }
      if (floorBlob.size > targetBytes) {
        continue;
      }

      // Binary search for highest quality that stays <= targetBytes
      candidateAtDim = floorBlob;
      for (let i = 0; i < 5; i += 1) {
        const mid = (low + high) / 2;
        const probe = await encodeImageAt(image, dim, mid);
        if (probe.size <= targetBytes) {
          candidateAtDim = probe;
          low = mid;
        } else {
          high = mid;
        }
      }
      if (candidateAtDim && candidateAtDim.size <= targetBytes) {
        return candidateAtDim;
      }
    }

    return bestBlob ?? (await encodeImageAt(image, presetConfig.maxDimensionPx, presetConfig.jpegQuality));
  } finally {
    revoke();
  }
}

function yieldPaintFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function buildRasterizedPdf(
  pdfDoc: PDFDocumentProxy,
  pageNumbers: number[],
  renderScale: number,
  maxEdgePx: number,
  jpegQuality: number,
  pageRotations: Record<number, number> | undefined,
  passIndex: number,
  totalPasses: number,
  emitProgress?: (info: PdfCompressionProgressInfo) => void
): Promise<Blob> {
  const output = await PDFDocument.create();
  const total = pageNumbers.length;

  for (let i = 0; i < total; i += 1) {
    const pageNo = pageNumbers[i];
    const startPercent = computePdfCompressionPercent({
      completedPagesInPass: i,
      totalPages: total,
      passIndex,
      totalPasses,
      phase: 'rendering',
    });
    emitProgress?.({
      percent: startPercent,
      pageDone: i,
      totalPages: total,
      passIndex,
      totalPasses,
      phase: 'rendering',
      label:
        totalPasses > 1
          ? `Optimizing pass ${passIndex}/${totalPasses} · Page ${i + 1} of ${total}…`
          : `Compressing page ${i + 1} of ${total}…`,
    });
    await yieldPaintFrame();

    const pdfPage = await pdfDoc.getPage(pageNo);
    const extraRot = pageRotations?.[pageNo] || 0;
    const effectiveRotation = ((pdfPage.rotate || 0) + extraRot + 360) % 360;
    const baseViewport = pdfPage.getViewport({ scale: 1, rotation: effectiveRotation });
    const longestBase = Math.max(baseViewport.width, baseViewport.height, 1);
    const clampedScale = Math.max(0.35, Math.min(renderScale, maxEdgePx / longestBase));
    const renderViewport = pdfPage.getViewport({
      scale: clampedScale,
      rotation: effectiveRotation,
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(renderViewport.width));
    canvas.height = Math.max(1, Math.ceil(renderViewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for PDF compression.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({ canvasContext: ctx, viewport: renderViewport }).promise;

    const jpgBlob = await canvasToJpegBlob(canvas, jpegQuality);
    const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
    const embedded = await output.embedJpg(jpgBytes);

    const newPage = output.addPage([baseViewport.width, baseViewport.height]);
    newPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: baseViewport.width,
      height: baseViewport.height,
    });

    const afterPagePercent = computePdfCompressionPercent({
      completedPagesInPass: i + 1,
      totalPages: total,
      passIndex,
      totalPasses,
      phase: 'rendering',
    });
    emitProgress?.({
      percent: afterPagePercent,
      pageDone: i + 1,
      totalPages: total,
      passIndex,
      totalPasses,
      phase: 'rendering',
      label:
        totalPasses > 1
          ? `Optimizing pass ${passIndex}/${totalPasses} · Page ${i + 1} of ${total}`
          : `Compressed page ${i + 1} of ${total}`,
    });
    await yieldPaintFrame();
  }

  emitProgress?.({
    percent: computePdfCompressionPercent({
      completedPagesInPass: total,
      totalPages: total,
      passIndex,
      totalPasses,
      phase: 'finalizing',
    }),
    pageDone: total,
    totalPages: total,
    passIndex,
    totalPasses,
    phase: 'finalizing',
    label: totalPasses > 1 ? `Checking size (pass ${passIndex}/${totalPasses})…` : 'Finalizing PDF…',
  });
  await yieldPaintFrame();

  const outBytes = await output.save({ useObjectStreams: true });
  return new Blob([Uint8Array.from(outBytes)], { type: 'application/pdf' });
}

/**
 * Compresses an open PDFDocumentProxy (including unlocked password-protected PDFs)
 * by re-encoding pages at controlled resolution & JPEG quality into a compact PDF.
 */
export async function compressPdfDocument(
  pdfDoc: PDFDocumentProxy,
  pageNumbers: number[],
  options: PdfCompressionOptions,
  onProgress?: (info: PdfCompressionProgressInfo) => void
): Promise<Blob> {
  if (!pageNumbers.length) {
    throw new Error('At least one page is required to compress this PDF.');
  }

  let highestPercent = 0;
  const emitMonotonic = (info: PdfCompressionProgressInfo) => {
    const safePercent = info.phase === 'done' ? 100 : Math.max(highestPercent, info.percent);
    highestPercent = safePercent;
    onProgress?.({ ...info, percent: safePercent });
  };

  const presetConfig =
    PDF_COMPRESSION_PRESETS.find((p) => p.id === options.preset) ?? PDF_COMPRESSION_PRESETS[1];
  const targetBytes =
    options.targetSizeKb && options.targetSizeKb > 0 ? options.targetSizeKb * 1024 : null;

  if (!targetBytes) {
    const result = await buildRasterizedPdf(
      pdfDoc,
      pageNumbers,
      presetConfig.renderScale,
      presetConfig.maxEdgePx,
      presetConfig.jpegQuality,
      options.pageRotations,
      1,
      1,
      emitMonotonic
    );
    emitMonotonic({
      percent: 100,
      pageDone: pageNumbers.length,
      totalPages: pageNumbers.length,
      passIndex: 1,
      totalPasses: 1,
      phase: 'done',
      label: 'Compression complete',
    });
    return result;
  }

  // Target-size mode: test progressively tighter passes until <= targetBytes
  const passes: Array<{ scale: number; maxEdge: number; quality: number }> = [
    {
      scale: presetConfig.renderScale,
      maxEdge: presetConfig.maxEdgePx,
      quality: presetConfig.jpegQuality,
    },
    { scale: 1.1, maxEdge: 1120, quality: 0.48 },
    { scale: 0.9, maxEdge: 920, quality: 0.34 },
    { scale: 0.75, maxEdge: 760, quality: 0.24 },
    { scale: 0.6, maxEdge: 620, quality: 0.16 },
  ];

  let smallest: Blob | null = null;
  for (let idx = 0; idx < passes.length; idx += 1) {
    const pass = passes[idx];
    const candidate = await buildRasterizedPdf(
      pdfDoc,
      pageNumbers,
      pass.scale,
      pass.maxEdge,
      pass.quality,
      options.pageRotations,
      idx + 1,
      passes.length,
      emitMonotonic
    );
    if (!smallest || candidate.size < smallest.size) {
      smallest = candidate;
    }
    if (candidate.size <= targetBytes) {
      emitMonotonic({
        percent: 100,
        pageDone: pageNumbers.length,
        totalPages: pageNumbers.length,
        passIndex: idx + 1,
        totalPasses: passes.length,
        phase: 'done',
        label: 'Compression complete',
      });
      return candidate;
    }
  }

  emitMonotonic({
    percent: 100,
    pageDone: pageNumbers.length,
    totalPages: pageNumbers.length,
    passIndex: passes.length,
    totalPasses: passes.length,
    phase: 'done',
    label: 'Compression complete',
  });
  return smallest!;
}
