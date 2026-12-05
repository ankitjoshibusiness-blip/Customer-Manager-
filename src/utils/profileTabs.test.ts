import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROFILE_TAB_ORDER,
  computeSiblingShiftPx,
  computeTargetSlotIndex,
  loadProfileTabState,
  moveVisibleTab,
  normalizeTabOrder,
  normalizeVisibleTabs,
  type TabSlotRect,
} from './profileTabs';

test('normalizeTabOrder deduplicates valid IDs and appends missing defaults', () => {
  assert.deepEqual(normalizeTabOrder([0, 3, 0, 99]), [0, 3, 1, 2, 4]);
  assert.deepEqual(normalizeTabOrder(null), [...DEFAULT_PROFILE_TAB_ORDER]);
  assert.deepEqual(normalizeTabOrder([]), [...DEFAULT_PROFILE_TAB_ORDER]);
});

test('normalizeVisibleTabs preserves canonical order and guarantees non-empty visibility', () => {
  assert.deepEqual(normalizeVisibleTabs([4, 3], [0, 3, 1, 2, 4]), [3, 4]);
  assert.deepEqual(normalizeVisibleTabs([], [0, 3, 1, 2, 4]), [0, 3, 1, 2, 4]);
});

test('loadProfileTabState restores persisted order and legacy visible order cleanly', () => {
  const withOrder = loadProfileTabState(JSON.stringify([0, 3, 4, 1, 2]), JSON.stringify([3, 0, 4]));
  assert.deepEqual(withOrder.tabOrder, [0, 3, 4, 1, 2]);
  assert.deepEqual(withOrder.visibleTabs, [0, 3, 4]);

  const legacyOnly = loadProfileTabState(null, JSON.stringify([4, 0, 3]));
  assert.deepEqual(legacyOnly.tabOrder, [4, 0, 3, 1, 2]);
  assert.deepEqual(legacyOnly.visibleTabs, [4, 0, 3]);
});

test('moveVisibleTab reorders visible tabs and keeps hidden tabs anchored', () => {
  // Default order: [3, 1, 2, 0, 4], hide tab 2 -> visible: [3, 1, 0, 4]
  const res = moveVisibleTab([3, 1, 2, 0, 4], [3, 1, 0, 4], 0, 0);
  assert.deepEqual(res.visibleTabs, [0, 3, 1, 4]);
  // Hidden tab 2 stays in its original slot index 2
  assert.deepEqual(res.tabOrder, [0, 3, 2, 1, 4]);

  // Move right to end
  const resRight = moveVisibleTab([3, 1, 2, 0, 4], [3, 1, 2, 0, 4], 3, 4);
  assert.deepEqual(resRight.visibleTabs, [1, 2, 0, 4, 3]);
  assert.deepEqual(resRight.tabOrder, [1, 2, 0, 4, 3]);
});

test('computeTargetSlotIndex resolves smooth left and right slot crossings', () => {
  const slots: TabSlotRect[] = [
    { id: 3, left: 0, width: 100 },
    { id: 1, left: 104, width: 80 },
    { id: 2, left: 188, width: 80 },
    { id: 0, left: 272, width: 80 },
  ];

  // Dragging Details (id 0, index 3) left past Videos (mid 228) and Photos (mid 144)
  assert.equal(computeTargetSlotIndex(260, slots, 0), 3);
  assert.equal(computeTargetSlotIndex(220, slots, 0), 2);
  assert.equal(computeTargetSlotIndex(140, slots, 0), 1);
  assert.equal(computeTargetSlotIndex(40, slots, 0), 0);

  // Dragging Documents (id 3, index 0) right past Photos (mid 144) and Videos (mid 228)
  assert.equal(computeTargetSlotIndex(90, slots, 3), 0);
  assert.equal(computeTargetSlotIndex(150, slots, 3), 1);
  assert.equal(computeTargetSlotIndex(240, slots, 3), 2);
  assert.equal(computeTargetSlotIndex(330, slots, 3), 3);
});

test('computeSiblingShiftPx shifts only intervening tabs smoothly in opposite drag direction', () => {
  // Dragging index 0 -> index 2 (right): indices 1 and 2 shift left by -96px
  assert.equal(computeSiblingShiftPx(0, 0, 2, 96), 0);
  assert.equal(computeSiblingShiftPx(1, 0, 2, 96), -96);
  assert.equal(computeSiblingShiftPx(2, 0, 2, 96), -96);
  assert.equal(computeSiblingShiftPx(3, 0, 2, 96), 0);

  // Dragging index 3 -> index 1 (left): indices 1 and 2 shift right by +84px
  assert.equal(computeSiblingShiftPx(0, 3, 1, 84), 0);
  assert.equal(computeSiblingShiftPx(1, 3, 1, 84), 84);
  assert.equal(computeSiblingShiftPx(2, 3, 1, 84), 84);
  assert.equal(computeSiblingShiftPx(3, 3, 1, 84), 0);
});
