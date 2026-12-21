export type CropRotation = 0 | 90 | 180 | 270;

export const MIN_PHOTO_ZOOM = 1;
export const MAX_PHOTO_ZOOM = 3;
export const PHOTO_ZOOM_STEP = 0.2;

export interface CropImageDimensions {
  width: number;
  height: number;
}

export interface CropDrawGeometry {
  /** Base cover scale before user zoom (in stage pixels per source pixel) */
  baseScale: number;
  /** Final draw width on the output canvas (before rotation) */
  drawWidth: number;
  /** Final draw height on the output canvas (before rotation) */
  drawHeight: number;
  /** Output canvas horizontal center offset */
  centerX: number;
  /** Output canvas vertical center offset */
  centerY: number;
  /** Rotation in radians */
  rotationRad: number;
}

/** Clamp zoom smoothly into [MIN_PHOTO_ZOOM, MAX_PHOTO_ZOOM], rounded to 2 decimals. */
export function clampPhotoZoom(value: number): number {
  if (!Number.isFinite(value)) return MIN_PHOTO_ZOOM;
  const clamped = Math.min(MAX_PHOTO_ZOOM, Math.max(MIN_PHOTO_ZOOM, value));
  return Math.round(clamped * 100) / 100;
}

/** Step zoom up or down by `delta` and clamp. */
export function stepPhotoZoom(current: number, delta: number): number {
  return clampPhotoZoom(current + delta);
}

/** Normalize any degree step into a canonical 90-degree quadrant: 0 | 90 | 180 | 270. */
export function rotateClockwise(current: CropRotation): CropRotation {
  const next = (current + 90) % 360;
  return next as CropRotation;
}

/** Format zoom multiplier (1..3) as a crisp integer percentage string like "125%". */
export function formatZoomPercent(zoom: number): string {
  return `${Math.round(clampPhotoZoom(zoom) * 100)}%`;
}

/** Effective displayed dimensions after applying a 90/270 degree rotation. */
export function getRotatedDimensions(
  width: number,
  height: number,
  rotation: CropRotation
): CropImageDimensions {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  if (rotation === 90 || rotation === 270) {
    return { width: safeH, height: safeW };
  }
  return { width: safeW, height: safeH };
}

/**
 * Compute exact output canvas draw geometry so the exported square JPEG matches
 * the interactive 1:1 preview stage (including rotation, zoom, and pan offset).
 */
export function computeCropDrawGeometry(params: {
  naturalWidth: number;
  naturalHeight: number;
  stageSize: number;
  outputSize: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotation: CropRotation;
}): CropDrawGeometry {
  const { naturalWidth, naturalHeight, stageSize, outputSize, rotation } = params;
  const safeStage = Math.max(1, stageSize);
  const safeOutput = Math.max(1, outputSize);
  const zoom = clampPhotoZoom(params.zoom);

  const rotated = getRotatedDimensions(naturalWidth, naturalHeight, rotation);
  const baseScale = Math.max(safeStage / rotated.width, safeStage / rotated.height);
  const ratio = safeOutput / safeStage;

  const drawWidth = Math.max(1, naturalWidth) * baseScale * zoom * ratio;
  const drawHeight = Math.max(1, naturalHeight) * baseScale * zoom * ratio;

  const centerX = safeOutput / 2 + params.offsetX * ratio;
  const centerY = safeOutput / 2 + params.offsetY * ratio;
  const rotationRad = (rotation * Math.PI) / 180;

  return {
    baseScale,
    drawWidth,
    drawHeight,
    centerX,
    centerY,
    rotationRad,
  };
}

/** Clamp drag offset so the image cannot be dragged completely off the crop circle. */
export function clampCropOffset(params: {
  offsetX: number;
  offsetY: number;
  naturalWidth: number;
  naturalHeight: number;
  stageSize: number;
  zoom: number;
  rotation: CropRotation;
}): { x: number; y: number } {
  const { offsetX, offsetY, naturalWidth, naturalHeight, stageSize, rotation } = params;
  const safeStage = Math.max(1, stageSize);
  const zoom = clampPhotoZoom(params.zoom);
  const rotated = getRotatedDimensions(naturalWidth, naturalHeight, rotation);
  const baseScale = Math.max(safeStage / rotated.width, safeStage / rotated.height);

  const renderedW = rotated.width * baseScale * zoom;
  const renderedH = rotated.height * baseScale * zoom;

  const maxX = Math.max(0, (renderedW - safeStage) / 2);
  const maxY = Math.max(0, (renderedH - safeStage) / 2);

  const x = Math.min(maxX, Math.max(-maxX, Number.isFinite(offsetX) ? offsetX : 0));
  const y = Math.min(maxY, Math.max(-maxY, Number.isFinite(offsetY) ? offsetY : 0));

  return {
    x: x === 0 ? 0 : x,
    y: y === 0 ? 0 : y,
  };
}

export interface ProfilePhotoOption {
  uri: string;
  url: string;
  name: string;
}

/**
 * Deduplicate and normalize customer in-app Photos into selectable avatar options,
 * accepting either `{ url, name }` metadata maps or plain URL string maps.
 */
export function buildProfilePhotoOptions(
  uris: readonly string[],
  resolvedMap: Record<string, { url: string; name?: string } | string | undefined>
): ProfilePhotoOption[] {
  const seen = new Set<string>();
  const options: ProfilePhotoOption[] = [];

  for (const rawUri of uris) {
    const uri = rawUri.trim();
    if (!uri || seen.has(uri)) continue;
    const entry = resolvedMap[uri];
    const url = typeof entry === 'string' ? entry : entry?.url;
    if (!url) continue;
    seen.add(uri);
    const name =
      (typeof entry === 'object' && entry?.name?.trim()) || `Photo ${options.length + 1}`;
    options.push({ uri, url, name });
  }

  return options;
}
