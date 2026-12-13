export const BASE_PDF_EDIT_WIDTH = 600;

export function stripPdfExtension(name: string): string {
  return (name || 'Document').trim().replace(/\.pdf$/i, '') || 'Document';
}

export function isPdfFile(name: string, mimeType?: string): boolean {
  if (mimeType && mimeType.toLowerCase().includes('pdf')) return true;
  return /\.pdf$/i.test((name || '').trim());
}

export function buildEditedPdfFileName(
  originalName: string,
  kind: 'edited' | 'extracted' | 'merged' = 'edited'
): string {
  const base = stripPdfExtension(originalName);
  if (kind === 'extracted') {
    return `${base.replace(/_extracted$/i, '')}_extracted.pdf`;
  }
  if (kind === 'merged') {
    return `${base.replace(/_merged$/i, '')}_merged.pdf`;
  }
  if (/\(Edited\)$/i.test(base)) {
    return `${base}.pdf`;
  }
  return `${base} (Edited).pdf`;
}

export function hasPdfEditorChanges(state: {
  strokeCount: number;
  textCount: number;
  imageCount: number;
  deletedPages: number[];
  rotation: Record<number, number>;
  pageOrder: number[];
}): boolean {
  if (state.strokeCount > 0 || state.textCount > 0 || state.imageCount > 0) return true;
  if (state.deletedPages.length > 0) return true;
  if (Object.values(state.rotation).some((deg) => normalizeAngleDegrees(deg) !== 0)) return true;
  if (state.pageOrder.some((pageNo, idx) => pageNo !== idx + 1)) return true;
  return false;
}

export function buildDownloadPdfFileName(originalName: string, hasEdits: boolean): string {
  if (hasEdits) {
    return buildEditedPdfFileName(originalName, 'edited');
  }
  return `${stripPdfExtension(originalName)}.pdf`;
}

export function normalizeAngleDegrees(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  return ((angle % 360) + 360) % 360;
}

/**
 * CSS rotate(deg) rotates clockwise, whereas pdf-lib degrees(deg) rotates counter-clockwise.
 */
export function cssToPdfRotationDegrees(cssAngle: number): number {
  const normalized = normalizeAngleDegrees(cssAngle);
  if (normalized === 0) return 0;
  return (360 - normalized) % 360;
}

export function computePdfPageRotation(intrinsicRotation: number, deltaRotation: number): number {
  return normalizeAngleDegrees((intrinsicRotation || 0) + (deltaRotation || 0));
}

/**
 * Computes the next CSS rotation angle (0..359) relative to the pointer's starting angle
 * around the item's center, preventing any sudden angle jump regardless of which corner
 * holds the rotate handle.
 */
export function computeRelativeRotationDegrees(
  originRotation: number,
  centerX: number,
  centerY: number,
  startX: number,
  startY: number,
  currentX: number,
  currentY: number
): number {
  const startAngle = (Math.atan2(startY - centerY, startX - centerX) * 180) / Math.PI;
  const currentAngle = (Math.atan2(currentY - centerY, currentX - centerX) * 180) / Math.PI;
  const delta = currentAngle - startAngle;
  return normalizeAngleDegrees(Math.round((originRotation || 0) + delta));
}

/**
 * Standard PDF Type-1 fonts (Helvetica/Times/Courier) use WinAnsi encoding,
 * which throws if given non-Latin characters like Gujarati, Hindi, or emoji.
 */
export function needsUnicodeRasterization(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13 || code === 9) continue;
    if (code < 32 || code > 255) return true;
  }
  return false;
}

export const PDF_PASSWORD_REASON = {
  NEED_PASSWORD: 1,
  INCORRECT_PASSWORD: 2,
} as const;

export function getPdfPasswordPromptMessage(reason: number): string {
  if (reason === PDF_PASSWORD_REASON.INCORRECT_PASSWORD) {
    return 'Incorrect password. Please check and try again.';
  }
  return '';
}

export function isPdfPasswordError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; code?: unknown; message?: unknown };
  if (err.name === 'PasswordException') return true;
  if (
    err.code === PDF_PASSWORD_REASON.NEED_PASSWORD ||
    err.code === PDF_PASSWORD_REASON.INCORRECT_PASSWORD
  ) {
    return true;
  }
  const msg = typeof err.message === 'string' ? err.message.toLowerCase() : '';
  return msg.includes('password') || msg.includes('encrypted');
}

export function isEncryptedPdfLibError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const msg = typeof (error as { message?: unknown }).message === 'string'
    ? ((error as { message: string }).message).toLowerCase()
    : '';
  return msg.includes('encrypted') || msg.includes('password');
}

