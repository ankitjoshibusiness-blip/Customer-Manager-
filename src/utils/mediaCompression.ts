export type CompressionPresetId = 'light' | 'balanced' | 'strong';

export interface PdfCompressionPreset {
  id: CompressionPresetId;
  label: string;
  description: string;
  renderScale: number;
  maxEdgePx: number;
  jpegQuality: number;
}

export interface PhotoCompressionPreset {
  id: CompressionPresetId;
  label: string;
  description: string;
  maxDimensionPx: number;
  jpegQuality: number;
}

export const PDF_COMPRESSION_PRESETS: readonly PdfCompressionPreset[] = [
  {
    id: 'light',
    label: 'High Quality',
    description: 'Crisp text, moderate reduction',
    renderScale: 1.5,
    maxEdgePx: 1600,
    jpegQuality: 0.78,
  },
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Clear readability, strong reduction',
    renderScale: 1.2,
    maxEdgePx: 1280,
    jpegQuality: 0.56,
  },
  {
    id: 'strong',
    label: 'Smallest Size',
    description: 'Maximum reduction for strict limits',
    renderScale: 0.9,
    maxEdgePx: 920,
    jpegQuality: 0.36,
  },
];

export const PHOTO_COMPRESSION_PRESETS: readonly PhotoCompressionPreset[] = [
  {
    id: 'light',
    label: 'High Quality',
    description: 'Sharp detail, smaller file',
    maxDimensionPx: 1920,
    jpegQuality: 0.8,
  },
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Best mix of clarity & size',
    maxDimensionPx: 1280,
    jpegQuality: 0.6,
  },
  {
    id: 'strong',
    label: 'Small File',
    description: 'Compact photo for fast sharing',
    maxDimensionPx: 900,
    jpegQuality: 0.38,
  },
];

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export interface SizeReductionStats {
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  savedPercent: number;
  isSmaller: boolean;
}

export function computeSizeReductionStats(
  originalBytes: number,
  compressedBytes: number
): SizeReductionStats {
  const safeOriginal = Math.max(0, Number.isFinite(originalBytes) ? originalBytes : 0);
  const safeCompressed = Math.max(0, Number.isFinite(compressedBytes) ? compressedBytes : 0);
  const savedBytes = Math.max(0, safeOriginal - safeCompressed);
  const rawPercent = safeOriginal > 0 ? Math.round((savedBytes / safeOriginal) * 100) : 0;
  const savedPercent =
    safeCompressed > 0 && safeCompressed < safeOriginal ? Math.min(99, rawPercent) : rawPercent;
  return {
    originalBytes: safeOriginal,
    compressedBytes: safeCompressed,
    savedBytes,
    savedPercent,
    isSmaller: safeOriginal > 0 && safeCompressed < safeOriginal,
  };
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension: number
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const safeMax = Math.max(64, Math.round(maxDimension));
  const longest = Math.max(safeW, safeH);
  if (longest <= safeMax) {
    return { width: safeW, height: safeH };
  }
  const ratio = safeMax / longest;
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

export function buildCompressedFileName(
  originalName: string,
  extension: 'pdf' | 'jpg'
): string {
  const trimmed = originalName.trim() || (extension === 'pdf' ? 'Document' : 'Photo');
  const withoutExt = trimmed.replace(/\.[a-z0-9]{2,5}$/i, '');
  const base = withoutExt.replace(/\s*\(Compressed\)$/i, '').trim() || (extension === 'pdf' ? 'Document' : 'Photo');
  return `${base} (Compressed).${extension}`;
}

export function parseTargetSizeKb(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 10 || num > 50000) return null;
  return Math.round(num);
}

export interface PdfCompressionProgressInfo {
  percent: number;
  pageDone: number;
  totalPages: number;
  passIndex: number;
  totalPasses: number;
  phase: 'rendering' | 'finalizing' | 'done';
  label: string;
}

export function computePdfCompressionPercent(params: {
  completedPagesInPass: number;
  totalPages: number;
  passIndex: number;
  totalPasses: number;
  phase: 'rendering' | 'finalizing' | 'done';
}): number {
  if (params.phase === 'done') return 100;

  const totalPages = Math.max(1, params.totalPages);
  const completed = Math.max(0, Math.min(totalPages, params.completedPagesInPass));
  const totalPasses = Math.max(1, params.totalPasses);
  const passIndex = Math.max(1, Math.min(totalPasses, params.passIndex));

  if (totalPasses === 1) {
    if (params.phase === 'finalizing') return 95;
    const pct = 5 + Math.round((completed / totalPages) * 87);
    return Math.max(5, Math.min(92, pct));
  }

  const passSpan = 90 / totalPasses;
  const passStart = 5 + (passIndex - 1) * passSpan;
  const passRatio =
    params.phase === 'finalizing' ? 0.95 : (completed / totalPages) * 0.9;
  const pct = Math.round(passStart + passRatio * passSpan);
  return Math.max(5, Math.min(98, pct));
}
