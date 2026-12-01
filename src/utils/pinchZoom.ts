export interface Point2D {
  x: number;
  y: number;
}

export interface ZoomTransform {
  scale: number;
  tx: number;
  ty: number;
}

export interface ViewportMetrics {
  viewWidth: number;
  viewHeight: number;
  contentWidth: number;
  contentHeight: number;
}

export const IDENTITY_ZOOM_TRANSFORM: ZoomTransform = {
  scale: 1,
  tx: 0,
  ty: 0,
};

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function getPointDistance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function getPointMidpoint(a: Point2D, b: Point2D): Point2D {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

/**
 * Clamps scale and translation symmetrically inside the viewport.
 * - When scaled content fits inside the viewport along an axis, it is centered on that axis.
 * - When scaled content exceeds the viewport, translation is clamped cleanly between
 *   [viewSize - scaledSize, 0] so BOTH edges (left/right, top/bottom) are equally reachable.
 */
export function clampZoomTransform(
  transform: ZoomTransform,
  metrics: ViewportMetrics,
  minScale = 1,
  maxScale = 5
): ZoomTransform {
  const scale = clampNumber(transform.scale, minScale, maxScale);
  const viewWidth = Math.max(1, metrics.viewWidth);
  const viewHeight = Math.max(1, metrics.viewHeight);
  const contentWidth = Math.max(1, metrics.contentWidth);
  const contentHeight = Math.max(1, metrics.contentHeight);

  const scaledW = contentWidth * scale;
  const scaledH = contentHeight * scale;

  const tx =
    scaledW <= viewWidth
      ? (viewWidth - scaledW) / 2
      : clampNumber(transform.tx, viewWidth - scaledW, 0);

  const ty =
    scaledH <= viewHeight
      ? (viewHeight - scaledH) / 2
      : clampNumber(transform.ty, viewHeight - scaledH, 0);

  return {
    scale: Number(scale.toFixed(4)),
    tx: Number(tx.toFixed(2)),
    ty: Number(ty.toFixed(2)),
  };
}

/**
 * Zooms smoothly around any viewport-local focal point (left, center, right, top, bottom)
 * so the content pixel beneath `focalPoint` stays pinned under `focalPoint`.
 */
export function zoomAroundFocalPoint(
  current: ZoomTransform,
  nextScale: number,
  focalPoint: Point2D,
  metrics: ViewportMetrics,
  minScale = 1,
  maxScale = 5
): ZoomTransform {
  const clampedScale = clampNumber(nextScale, minScale, maxScale);
  const safeCurrentScale = Math.max(0.01, current.scale);
  const contentX = (focalPoint.x - current.tx) / safeCurrentScale;
  const contentY = (focalPoint.y - current.ty) / safeCurrentScale;

  return clampZoomTransform(
    {
      scale: clampedScale,
      tx: focalPoint.x - contentX * clampedScale,
      ty: focalPoint.y - contentY * clampedScale,
    },
    metrics,
    minScale,
    maxScale
  );
}

/**
 * Computes the updated transform for a two-finger pinch + simultaneous two-finger pan.
 * Uses the gesture-start snapshot (startTransform, startA, startB) to eliminate incremental drift.
 */
export function applyPinchGesture(
  startTransform: ZoomTransform,
  startA: Point2D,
  startB: Point2D,
  currentA: Point2D,
  currentB: Point2D,
  metrics: ViewportMetrics,
  minScale = 1,
  maxScale = 5
): ZoomTransform {
  const startDist = Math.max(12, getPointDistance(startA, startB));
  const currentDist = Math.max(1, getPointDistance(currentA, currentB));
  const nextScale = clampNumber(
    startTransform.scale * (currentDist / startDist),
    minScale,
    maxScale
  );

  const startMid = getPointMidpoint(startA, startB);
  const currentMid = getPointMidpoint(currentA, currentB);
  const safeStartScale = Math.max(0.01, startTransform.scale);

  const contentX = (startMid.x - startTransform.tx) / safeStartScale;
  const contentY = (startMid.y - startTransform.ty) / safeStartScale;

  return clampZoomTransform(
    {
      scale: nextScale,
      tx: currentMid.x - contentX * nextScale,
      ty: currentMid.y - contentY * nextScale,
    },
    metrics,
    minScale,
    maxScale
  );
}

/**
 * Pans smoothly from a gesture-start snapshot while keeping content inside viewport bounds.
 */
export function applyPanGesture(
  startTransform: ZoomTransform,
  startPoint: Point2D,
  currentPoint: Point2D,
  metrics: ViewportMetrics,
  minScale = 1,
  maxScale = 5
): ZoomTransform {
  return clampZoomTransform(
    {
      scale: startTransform.scale,
      tx: startTransform.tx + (currentPoint.x - startPoint.x),
      ty: startTransform.ty + (currentPoint.y - startPoint.y),
    },
    metrics,
    minScale,
    maxScale
  );
}
