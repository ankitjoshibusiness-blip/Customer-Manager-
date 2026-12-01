import type { Point2D } from './pinchZoom';

export interface MaskRect {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

export function normalizeAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180) wrapped = 180;
  return Number(wrapped.toFixed(1));
}

export function snapAngleNearCardinal(deg: number, threshold = 3): number {
  const normalized = normalizeAngleDeg(deg);
  if (threshold <= 0) return normalized;
  for (const cardinal of [-180, -90, 0, 90, 180]) {
    if (Math.abs(normalized - cardinal) <= threshold) {
      return cardinal === -180 ? 180 : cardinal;
    }
  }
  return normalized;
}

/**
 * Computes rotation angle (in degrees) when dragging the top-center handle around the mask center.
 * Straight above the center = 0 deg, directly to the right = +90 deg, directly to the left = -90 deg.
 */
export function computeRotationAngleFromCenter(
  center: Point2D,
  pointer: Point2D,
  snapThreshold = 3
): number {
  const dx = pointer.x - center.x;
  const dy = pointer.y - center.y;
  if (Math.hypot(dx, dy) < 1) return 0;
  const rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return snapAngleNearCardinal(rawDeg, snapThreshold);
}

/**
 * Translates a mask rectangle smoothly while keeping its center inside the page bounds.
 */
export function translateMaskWithinBounds(
  mask: MaskRect,
  dx: number,
  dy: number,
  boundsWidth: number,
  boundsHeight: number
): MaskRect {
  const halfW = mask.width / 2;
  const halfH = mask.height / 2;
  const nextCenterX = Math.max(0, Math.min(boundsWidth, mask.x + halfW + dx));
  const nextCenterY = Math.max(0, Math.min(boundsHeight, mask.y + halfH + dy));
  return {
    ...mask,
    x: Number((nextCenterX - halfW).toFixed(2)),
    y: Number((nextCenterY - halfH).toFixed(2)),
  };
}
