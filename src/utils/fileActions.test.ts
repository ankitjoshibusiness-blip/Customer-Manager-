import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRenamedFilename,
  toggleSelectAllItems,
  toggleSelectionItem,
} from './fileActions';

test('normalizeRenamedFilename preserves extension when user omits it', () => {
  assert.equal(normalizeRenamedFilename('aadhaar_front.pdf', 'Rajesh Aadhaar'), 'Rajesh Aadhaar.pdf');
  assert.equal(normalizeRenamedFilename('photo_01.jpg', 'House Front'), 'House Front.jpg');
});

test('normalizeRenamedFilename keeps explicit extension and strips illegal characters', () => {
  assert.equal(normalizeRenamedFilename('scan.pdf', 'Final:Copy?.pdf'), 'Final_Copy_.pdf');
  assert.equal(normalizeRenamedFilename('doc.pdf', '   '), 'doc.pdf');
});

test('toggleSelectionItem adds and removes items cleanly', () => {
  assert.deepEqual(toggleSelectionItem(['a', 'b'], 'c'), ['a', 'b', 'c']);
  assert.deepEqual(toggleSelectionItem(['a', 'b', 'c'], 'b'), ['a', 'c']);
});

test('toggleSelectAllItems selects all or clears when all already selected', () => {
  assert.deepEqual(toggleSelectAllItems(['a', 'b'], ['a']), ['a', 'b']);
  assert.deepEqual(toggleSelectAllItems(['a', 'b'], ['a', 'b']), []);
  assert.deepEqual(toggleSelectAllItems([], []), []);
});
