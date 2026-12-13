import test from 'node:test';
import assert from 'node:assert/strict';
import { countAadhaarSideFiles, tagAadhaarFileName } from './aadhaarSideHelper.ts';

test('tagAadhaarFileName prefixes untagged files cleanly for front and back sides', () => {
  assert.equal(tagAadhaarFileName('scan.jpg', 'front', 100), 'Aadhaar_Front_scan.jpg');
  assert.equal(tagAadhaarFileName('scan.jpg', 'back', 100), 'Aadhaar_Back_scan.jpg');
  assert.equal(tagAadhaarFileName('', 'front', 42), 'Aadhaar_Front_42.pdf');
  assert.equal(tagAadhaarFileName('', 'back', 42), 'Aadhaar_Back_42.pdf');
});

test('tagAadhaarFileName preserves already-tagged matching filenames without double prefix', () => {
  assert.equal(tagAadhaarFileName('Aadhaar_Front_123.pdf', 'front'), 'Aadhaar_Front_123.pdf');
  assert.equal(tagAadhaarFileName('aadhaar_back_photo.png', 'back'), 'aadhaar_back_photo.png');
  // Re-tags if a front-named file is explicitly uploaded under back side
  assert.equal(tagAadhaarFileName('front_img.jpg', 'back'), 'Aadhaar_Back_front_img.jpg');
});

test('countAadhaarSideFiles counts front, back, and legacy untagged files accurately', () => {
  const counts = countAadhaarSideFiles([
    { uri: 'media:1', name: 'Aadhaar_Front_1.jpg', source: 'Imported' },
    { uri: 'media:2', name: 'Aadhaar_Back_1.pdf', source: 'Google Scanner' },
    { uri: 'media:3', name: 'Aadhaar_Back_2.jpg', source: 'Imported' },
    { uri: 'media:4', name: 'combined_aadhaar.pdf', source: 'Imported' },
  ]);

  assert.deepEqual(counts, {
    front: 1,
    back: 2,
    other: 1,
    total: 4,
  });
});

test('countAadhaarSideFiles handles empty or null input safely', () => {
  assert.deepEqual(countAadhaarSideFiles([]), { front: 0, back: 0, other: 0, total: 0 });
  assert.deepEqual(countAadhaarSideFiles(null), { front: 0, back: 0, other: 0, total: 0 });
});
