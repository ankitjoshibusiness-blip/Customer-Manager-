import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePageCurlGeometry,
  constrainPeelPoint,
  reflectPointAcrossFold,
  sampleAutoCurlPoint,
} from './pageCurl3d';

test('constrainPeelPoint keeps paper inextensible from the left spine', () => {
  const width = 400;
  const height = 600;
  const corner = { x: width, y: height };
  // Dragging way past bottom-left cannot stretch farther than W from (0, H)
  const constrained = constrainPeelPoint({ x: -800, y: 1200 }, width, height, corner);
  const distToSpineBottom = Math.hypot(constrained.x - 0, constrained.y - height);
  const distToSpineTop = Math.hypot(constrained.x - 0, constrained.y - 0);
  assert.ok(distToSpineBottom <= width + 0.01);
  assert.ok(distToSpineTop <= Math.hypot(width, height) + 0.01);
});

test('computePageCurlGeometry is inactive when peel point sits at the resting corner', () => {
  const geom = computePageCurlGeometry(400, 600, { x: 400, y: 600 });
  assert.equal(geom.active, false);
  assert.equal(geom.progress, 0);
  assert.equal(geom.revealedUnderPoly.length, 0);
});

test('computePageCurlGeometry produces valid front, revealed, and reflected back polygons during diagonal corner curl', () => {
  const geom = computePageCurlGeometry(400, 600, { x: 180, y: 480 });
  assert.equal(geom.active, true);
  assert.ok(geom.progress > 0.2 && geom.progress < 0.4);
  assert.ok(geom.flatFrontPoly.length >= 3);
  assert.ok(geom.revealedUnderPoly.length >= 3);
  assert.equal(geom.curledBackPoly.length, geom.revealedUnderPoly.length);

  // Reflecting the original corner across the fold line lands back on the peel point
  const reflectedCorner = reflectPointAcrossFold(geom.corner, geom.foldMidpoint, geom.foldNormal);
  assert.ok(Math.abs(reflectedCorner.x - geom.peelPoint.x) < 1e-4);
  assert.ok(Math.abs(reflectedCorner.y - geom.peelPoint.y) < 1e-4);

  // Reflection matrix transforms original corner to peelPoint identically
  const [a, b, c, d, e, f] = geom.reflectionMatrix;
  const mx = a * geom.corner.x + c * geom.corner.y + e;
  const my = b * geom.corner.x + d * geom.corner.y + f;
  assert.ok(Math.abs(mx - geom.peelPoint.x) < 1e-4);
  assert.ok(Math.abs(my - geom.peelPoint.y) < 1e-4);
});

test('computePageCurlGeometry supports top-right corner curl cleanly', () => {
  const geom = computePageCurlGeometry(400, 600, { x: 200, y: 120 }, true);
  assert.equal(geom.active, true);
  assert.deepEqual(geom.corner, { x: 400, y: 0 });
  assert.ok(geom.curledBackPoly.length >= 3);
});

test('sampleAutoCurlPoint sweeps smoothly from right edge to past left spine with mid-page lift', () => {
  const start = sampleAutoCurlPoint(400, 600, 0);
  const mid = sampleAutoCurlPoint(400, 600, 0.5);
  const end = sampleAutoCurlPoint(400, 600, 1);

  assert.equal(start.x, 400);
  assert.equal(start.y, 600);
  assert.ok(mid.x < 50 && mid.x > -50);
  assert.ok(mid.y < 520, 'Mid-turn corner should visibly lift upward');
  assert.ok(end.x <= -400);
});
