export interface SiblingDocumentItem {
  uri: string;
  name: string;
  source?: string;
  size?: number;
}

export interface DocumentPreviewPlaylist {
  docTitle: string;
  files: SiblingDocumentItem[];
  activeIndex: number;
}

export function clampDocumentIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(total - 1, Math.trunc(index)));
}

export function getAdjacentDocumentIndex(
  currentIndex: number,
  total: number,
  direction: 'prev' | 'next'
): number {
  if (total <= 1) return 0;
  const safeCurrent = clampDocumentIndex(currentIndex, total);
  if (direction === 'prev') {
    return Math.max(0, safeCurrent - 1);
  }
  return Math.min(total - 1, safeCurrent + 1);
}

export function canStepDocument(
  currentIndex: number,
  total: number,
  direction: 'prev' | 'next'
): boolean {
  if (total <= 1) return false;
  const safeCurrent = clampDocumentIndex(currentIndex, total);
  return direction === 'prev' ? safeCurrent > 0 : safeCurrent < total - 1;
}

export function formatDocumentSlotSubtitle(uploadedCount: number, isExpanded: boolean): string {
  if (uploadedCount <= 0) return 'Awaiting document';
  if (uploadedCount === 1) return '1 file uploaded · Tap to view';
  return isExpanded
    ? `${uploadedCount} files · Tap any file below`
    : `${uploadedCount} files · Tap to view all`;
}

export function formatCompactDocTabLabel(name: string, index: number): string {
  const cleaned = (name || '').trim().replace(/\.[^/.]+$/, '');
  if (!cleaned) return `Document ${index + 1}`;
  return cleaned;
}

export function toggleExpandedSlotKey(currentExpanded: string | null, slotId: string): string | null {
  return currentExpanded === slotId ? null : slotId;
}

export interface InlineFileSelection {
  slotId: string;
  indices: number[];
}

export function toggleInlineFileIndex(
  current: InlineFileSelection | null,
  slotId: string,
  fileIndex: number
): InlineFileSelection | null {
  const prevIndices = current && current.slotId === slotId ? current.indices : [];
  const exists = prevIndices.includes(fileIndex);
  const nextIndices = exists
    ? prevIndices.filter((i) => i !== fileIndex)
    : [...prevIndices, fileIndex].sort((a, b) => a - b);
  return nextIndices.length > 0 ? { slotId, indices: nextIndices } : null;
}

export function toggleSelectAllInlineFiles(
  current: InlineFileSelection | null,
  slotId: string,
  totalFiles: number
): InlineFileSelection | null {
  if (totalFiles <= 0) return null;
  const prevIndices = current && current.slotId === slotId ? current.indices : [];
  if (prevIndices.length >= totalFiles) {
    return null;
  }
  return {
    slotId,
    indices: Array.from({ length: totalFiles }, (_, i) => i),
  };
}

export function pruneInlineSelectionIndices(
  current: InlineFileSelection | null,
  slotId: string,
  nextTotalFiles: number
): InlineFileSelection | null {
  if (!current || current.slotId !== slotId) return current;
  if (nextTotalFiles <= 0) return null;
  const kept = current.indices.filter((i) => i >= 0 && i < nextTotalFiles);
  return kept.length > 0 ? { slotId, indices: kept } : null;
}

export function inferDocumentMimeType(fileName: string, rawType?: string): string {
  const normalizedRaw = (rawType || '').trim().toLowerCase();
  if (normalizedRaw && normalizedRaw !== 'application/octet-stream') {
    return normalizedRaw;
  }
  const lowerName = (fileName || '').trim().toLowerCase();
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  if (lowerName.endsWith('.heic') || lowerName.endsWith('.heif')) return 'image/heic';
  if (lowerName.endsWith('.bmp')) return 'image/bmp';
  if (lowerName.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

export interface AutoExitSelectionState<T> {
  items: T[];
  active: boolean;
}

export function nextSelectionAfterToggle<T>(
  selected: T[],
  item: T
): AutoExitSelectionState<T> {
  const items = selected.includes(item)
    ? selected.filter((entry) => entry !== item)
    : [...selected, item];
  return {
    items,
    active: items.length > 0,
  };
}

export function nextSelectionAfterSelectAll<T>(
  allItems: T[],
  selected: T[]
): AutoExitSelectionState<T> {
  if (allItems.length === 0 || selected.length === allItems.length) {
    return { items: [], active: false };
  }
  return { items: [...allItems], active: true };
}
