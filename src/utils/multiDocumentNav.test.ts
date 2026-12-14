import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canStepDocument,
  clampDocumentIndex,
  formatCompactDocTabLabel,
  formatDocumentSlotSubtitle,
  getAdjacentDocumentIndex,
  pruneInlineSelectionIndices,
  toggleExpandedSlotKey,
  toggleInlineFileIndex,
  toggleSelectAllInlineFiles,
} from './multiDocumentNav';

test('clampDocumentIndex bounds index within valid document range', () => {
  assert.equal(clampDocumentIndex(-2, 3), 0);
  assert.equal(clampDocumentIndex(1, 3), 1);
  assert.equal(clampDocumentIndex(10, 3), 2);
  assert.equal(clampDocumentIndex(0, 0), 0);
});

test('getAdjacentDocumentIndex and canStepDocument step safely across sibling files', () => {
  assert.equal(canStepDocument(0, 3, 'prev'), false);
  assert.equal(canStepDocument(0, 3, 'next'), true);
  assert.equal(getAdjacentDocumentIndex(0, 3, 'next'), 1);
  assert.equal(getAdjacentDocumentIndex(2, 3, 'next'), 2);
  assert.equal(canStepDocument(2, 3, 'next'), false);
  assert.equal(canStepDocument(2, 3, 'prev'), true);
  assert.equal(getAdjacentDocumentIndex(2, 3, 'prev'), 1);
  assert.equal(canStepDocument(0, 1, 'next'), false);
});

test('formatDocumentSlotSubtitle communicates direct 1-tap open vs expandable multi-file view', () => {
  assert.equal(formatDocumentSlotSubtitle(0, false), 'Awaiting document');
  assert.equal(formatDocumentSlotSubtitle(1, false), '1 file uploaded · Tap to view');
  assert.equal(formatDocumentSlotSubtitle(3, false), '3 files · Tap to view all');
  assert.equal(formatDocumentSlotSubtitle(3, true), '3 files · Tap any file below');
});

test('formatCompactDocTabLabel strips file extension and falls back cleanly', () => {
  assert.equal(formatCompactDocTabLabel('Aadhaar_Front.jpg', 0), 'Aadhaar_Front');
  assert.equal(formatCompactDocTabLabel('Salary Slip Jan 2026.pdf', 1), 'Salary Slip Jan 2026');
  assert.equal(formatCompactDocTabLabel('   ', 2), 'Document 3');
});

test('toggleExpandedSlotKey toggles open and switches cleanly between slots', () => {
  assert.equal(toggleExpandedSlotKey(null, 'person::aadhaar'), 'person::aadhaar');
  assert.equal(toggleExpandedSlotKey('person::aadhaar', 'person::aadhaar'), null);
  assert.equal(toggleExpandedSlotKey('person::aadhaar', 'person::pan'), 'person::pan');
});

test('toggleInlineFileIndex selects, unselects, sorts, and resets across slots cleanly', () => {
  const s1 = toggleInlineFileIndex(null, 'person::aadhaar', 2);
  assert.deepEqual(s1, { slotId: 'person::aadhaar', indices: [2] });
  const s2 = toggleInlineFileIndex(s1, 'person::aadhaar', 0);
  assert.deepEqual(s2, { slotId: 'person::aadhaar', indices: [0, 2] });
  const s3 = toggleInlineFileIndex(s2, 'person::aadhaar', 2);
  assert.deepEqual(s3, { slotId: 'person::aadhaar', indices: [0] });
  const s4 = toggleInlineFileIndex(s3, 'person::aadhaar', 0);
  assert.equal(s4, null);
  const s5 = toggleInlineFileIndex(s2, 'person::pan', 1);
  assert.deepEqual(s5, { slotId: 'person::pan', indices: [1] });
});

test('toggleSelectAllInlineFiles selects all or clears all cleanly', () => {
  const all = toggleSelectAllInlineFiles(null, 'person::aadhaar', 3);
  assert.deepEqual(all, { slotId: 'person::aadhaar', indices: [0, 1, 2] });
  const cleared = toggleSelectAllInlineFiles(all, 'person::aadhaar', 3);
  assert.equal(cleared, null);
  assert.equal(toggleSelectAllInlineFiles(null, 'person::aadhaar', 0), null);
});

test('pruneInlineSelectionIndices drops out-of-range indices after file delete or move', () => {
  const sel = { slotId: 'person::aadhaar', indices: [0, 2] };
  assert.deepEqual(pruneInlineSelectionIndices(sel, 'person::aadhaar', 2), {
    slotId: 'person::aadhaar',
    indices: [0],
  });
  assert.equal(pruneInlineSelectionIndices({ slotId: 'person::aadhaar', indices: [2] }, 'person::aadhaar', 2), null);
  assert.equal(pruneInlineSelectionIndices(sel, 'person::aadhaar', 0), null);
});
