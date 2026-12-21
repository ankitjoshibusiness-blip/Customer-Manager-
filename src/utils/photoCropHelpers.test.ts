import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPhotoZoom,
  stepPhotoZoom,
  rotateClockwise,
  formatZoomPercent,
  getRotatedDimensions,
  computeCropDrawGeometry,
  clampCropOffset,
  buildProfilePhotoOptions,
} from './photoCropHelpers.ts';

test('clampPhotoZoom bounds zoom to [1, 3] and handles NaN', () => {
  assert.equal(clampPhotoZoom(0.4), 1);
  assert.equal(clampPhotoZoom(1.555), 1.56);
  assert.equal(clampPhotoZoom(5), 3);
  assert.equal(clampPhotoZoom(Number.NaN), 1);
});

test('stepPhotoZoom increments and clamps cleanly', () => {
  assert.equal(stepPhotoZoom(1, 0.2), 1.2);
  assert.equal(stepPhotoZoom(2.9, 0.2), 3);
  assert.equal(stepPhotoZoom(1.1, -0.3), 1);
});

test('rotateClockwise cycles through 0 -> 90 -> 180 -> 270 -> 0', () => {
  assert.equal(rotateClockwise(0), 90);
  assert.equal(rotateClockwise(90), 180);
  assert.equal(rotateClockwise(180), 270);
  assert.equal(rotateClockwise(270), 0);
});

test('formatZoomPercent formats clean integer percentages', () => {
  assert.equal(formatZoomPercent(1), '100%');
  assert.equal(formatZoomPercent(1.75), '175%');
  assert.equal(formatZoomPercent(4), '300%');
});

test('getRotatedDimensions swaps width and height on 90 and 270 degrees', () => {
  assert.deepEqual(getRotatedDimensions(800, 600, 0), { width: 800, height: 600 });
  assert.deepEqual(getRotatedDimensions(800, 600, 90), { width: 600, height: 800 });
  assert.deepEqual(getRotatedDimensions(800, 600, 180), { width: 800, height: 600 });
  assert.deepEqual(getRotatedDimensions(800, 600, 270), { width: 600, height: 800 });
});

test('computeCropDrawGeometry scales landscape photo to cover stage and maps offset to output', () => {
  const geom = computeCropDrawGeometry({
    naturalWidth: 1200,
    naturalHeight: 600,
    stageSize: 260,
    outputSize: 1040,
    zoom: 1,
    offsetX: 15,
    offsetY: -10,
    rotation: 0,
  });

  // ratio = 1040 / 260 = 4; baseScale = max(260/1200, 260/600) = 260/600
  assert.ok(Math.abs(geom.drawHeight - 1040) < 0.001);
  assert.ok(Math.abs(geom.drawWidth - 2080) < 0.001);
  assert.equal(geom.centerX, 520 + 60);
  assert.equal(geom.centerY, 520 - 40);
  assert.equal(geom.rotationRad, 0);
});

test('computeCropDrawGeometry respects 90 degree rotation', () => {
  const geom = computeCropDrawGeometry({
    naturalWidth: 1200,
    naturalHeight: 600,
    stageSize: 260,
    outputSize: 1040,
    zoom: 1.5,
    offsetX: 0,
    offsetY: 0,
    rotation: 90,
  });

  // After 90 deg rotation, effective width=600, height=1200 -> baseScale = 260/600
  assert.ok(Math.abs(geom.drawHeight - 1040 * 1.5) < 0.001);
  assert.ok(Math.abs(geom.rotationRad - Math.PI / 2) < 0.0001);
});

test('clampCropOffset keeps portrait inside crop bounds when panning', () => {
  // Square image at zoom=1 cannot pan off center
  assert.deepEqual(
    clampCropOffset({
      offsetX: 50,
      offsetY: -30,
      naturalWidth: 600,
      naturalHeight: 600,
      stageSize: 260,
      zoom: 1,
      rotation: 0,
    }),
    { x: 0, y: 0 }
  );

  // Landscape 2:1 image at zoom=1 has horizontal pan room = (520 - 260)/2 = 130, vertical = 0
  const panned = clampCropOffset({
    offsetX: 200,
    offsetY: 50,
    naturalWidth: 1200,
    naturalHeight: 600,
    stageSize: 260,
    zoom: 1,
    rotation: 0,
  });
  assert.ok(Math.abs(panned.x - 130) < 0.001);
  assert.equal(panned.y, 0);
});

test('buildProfilePhotoOptions deduplicates URIs, skips unresolved items, and preserves names', () => {
  const options = buildProfilePhotoOptions(
    ['idb:1', '  ', 'idb:2', 'idb:1', 'idb:missing', 'idb:3'],
    {
      'idb:1': { url: 'blob:one', name: 'Front.jpg' },
      'idb:2': 'blob:two',
      'idb:3': { url: 'blob:three', name: '  ' },
    }
  );

  assert.deepEqual(options, [
    { uri: 'idb:1', url: 'blob:one', name: 'Front.jpg' },
    { uri: 'idb:2', url: 'blob:two', name: 'Photo 2' },
    { uri: 'idb:3', url: 'blob:three', name: 'Photo 3' },
  ]);
});
