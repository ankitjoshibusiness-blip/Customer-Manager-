import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDENTITY_ZOOM_TRANSFORM,
  applyPanGesture,
  applyPinchGesture,
  clampZoomTransform,
  zoomAroundFocalPoint,
  type ViewportMetrics,
} from './pinchZoom';

const PAGE_METRICS: ViewportMetrics = {
  viewWidth: 360,
  viewHeight: 240,
  contentWidth: 360,
  contentHeight: 240,
};

test('pinching on the right side keeps the right-side focal point anchored instead of sticking to the left', () => {
  const result = applyPinchGesture(
    IDENTITY_ZOOM_TRANSFORM,
    { x: 260, y: 120 },
    { x: 320, y: 120 },
    { x: 230, y: 120 },
    { x: 350, y: 120 },
    PAGE_METRICS
  );
  assert.equal(result.scale, 2);
  // Midpoint is x=290 -> contentX=290 -> tx = 290 - 290*2 = -290 (clamped within [-360, 0])
  assert.equal(result.tx, -290);
  assert.equal(result.ty, -120);
});

test('pinching on the left side keeps the left-side focal point anchored', () => {
  const result = applyPinchGesture(
    IDENTITY_ZOOM_TRANSFORM,
    { x: 30, y: 40 },
    { x: 90, y: 40 },
    { x: 0, y: 40 },
    { x: 120, y: 40 },
    PAGE_METRICS
  );
  assert.equal(result.scale, 2);
  // Midpoint is x=60 -> contentX=60 -> tx = 60 - 60*2 = -60
  assert.equal(result.tx, -60);
  assert.equal(result.ty, -40);
});

test('pinching back out to 1x symmetrically re-centers the page on both axes', () => {
  const zoomedRight = zoomAroundFocalPoint(
    IDENTITY_ZOOM_TRANSFORM,
    2.5,
    { x: 310, y: 190 },
    PAGE_METRICS
  );
  assert.ok(zoomedRight.tx < -200);
  assert.ok(zoomedRight.ty < -100);

  const resetOut = applyPinchGesture(
    zoomedRight,
    { x: 100, y: 120 },
    { x: 300, y: 120 },
    { x: 170, y: 120 },
    { x: 230, y: 120 },
    PAGE_METRICS
  );
  assert.equal(resetOut.scale, 1);
  assert.equal(resetOut.tx, 0);
  assert.equal(resetOut.ty, 0);
});

test('clampZoomTransform centers smaller content in a larger viewport (PDF viewer)', () => {
  const pdfMetrics: ViewportMetrics = {
    viewWidth: 390,
    viewHeight: 680,
    contentWidth: 340,
    contentHeight: 480,
  };
  const centered = clampZoomTransform({ scale: 1, tx: -999, ty: 999 }, pdfMetrics);
  assert.equal(centered.scale, 1);
  assert.equal(centered.tx, 25);
  assert.equal(centered.ty, 100);
});

test('applyPanGesture allows reaching both left and right edges symmetrically when zoomed', () => {
  const zoomed = { scale: 2, tx: -180, ty: -120 };
  const pannedToLeftEdge = applyPanGesture(zoomed, { x: 100, y: 100 }, { x: 400, y: 300 }, PAGE_METRICS);
  assert.equal(pannedToLeftEdge.tx, 0);
  assert.equal(pannedToLeftEdge.ty, 0);

  const pannedToRightEdge = applyPanGesture(zoomed, { x: 300, y: 200 }, { x: 0, y: 0 }, PAGE_METRICS);
  assert.equal(pannedToRightEdge.tx, -360);
  assert.equal(pannedToRightEdge.ty, -240);
});
