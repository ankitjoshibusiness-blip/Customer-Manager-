import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRotationAngleFromCenter,
  normalizeAngleDeg,
  snapAngleNearCardinal,
  translateMaskWithinBounds,
} from './maskTransform';

test('computeRotationAngleFromCenter returns 0 directly above, +90 right, -90 left, and preserves tilt', () => {
  const center = { x: 200, y: 200 };
  assert.equal(computeRotationAngleFromCenter(center, { x: 200, y: 100 }), 0);
  assert.equal(computeRotationAngleFromCenter(center, { x: 300, y: 200 }), 90);
  assert.equal(computeRotationAngleFromCenter(center, { x: 100, y: 200 }), -90);
  // 45 degrees clockwise from straight up -> dx=+100, dy=-100
  assert.equal(computeRotationAngleFromCenter(center, { x: 300, y: 100 }), 45);
  // Subtle tilt for angled Aadhaar scans (outside 3 deg snap)
  assert.equal(computeRotationAngleFromCenter(center, { x: 220, y: 100 }), 11.3);
});

test('snapAngleNearCardinal snaps gently near 0 and 90 while keeping fine tilts intact', () => {
  assert.equal(snapAngleNearCardinal(2.1, 3), 0);
  assert.equal(snapAngleNearCardinal(-1.8, 3), 0);
  assert.equal(snapAngleNearCardinal(88.5, 3), 90);
  assert.equal(snapAngleNearCardinal(12.5, 3), 12.5);
  assert.equal(normalizeAngleDeg(200), -160);
});

test('translateMaskWithinBounds moves the black bar smoothly and keeps its center inside the page', () => {
  const mask = { x: 100, y: 100, width: 120, height: 30, angle: 15 };
  const moved = translateMaskWithinBounds(mask, 40, -20, 500, 300);
  assert.equal(moved.x, 140);
  assert.equal(moved.y, 80);
  assert.equal(moved.angle, 15);

  const clamped = translateMaskWithinBounds(mask, 900, 900, 500, 300);
  assert.equal(clamped.x + clamped.width / 2, 500);
  assert.equal(clamped.y + clamped.height / 2, 300);
});
