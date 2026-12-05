export const DEFAULT_PROFILE_TAB_ORDER: readonly number[] = [3, 1, 2, 0, 4];

export const VISIBLE_TABS_STORAGE_KEY = 'customer_manager_visible_tabs';
export const TAB_ORDER_STORAGE_KEY = 'customer_manager_tab_order';

const VALID_TAB_ID_SET = new Set<number>(DEFAULT_PROFILE_TAB_ORDER);

export interface TabSlotRect {
  id: number;
  left: number;
  width: number;
}

/**
 * Normalizes a persisted full tab order into a valid deduplicated array
 * containing every known profile tab ID exactly once.
 */
export function normalizeTabOrder(
  raw: unknown,
  fallback: readonly number[] = DEFAULT_PROFILE_TAB_ORDER
): number[] {
  const result: number[] = [];
  const seen = new Set<number>();

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'number' && VALID_TAB_ID_SET.has(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }

  for (const id of fallback) {
    if (VALID_TAB_ID_SET.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }

  for (const id of DEFAULT_PROFILE_TAB_ORDER) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }

  return result;
}

/**
 * Normalizes visible tab IDs so they contain at least one valid tab ID
 * ordered according to the canonical tab order.
 */
export function normalizeVisibleTabs(raw: unknown, fullOrder: readonly number[]): number[] {
  const canonicalOrder = normalizeTabOrder(fullOrder);
  const allowed = new Set<number>();

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'number' && VALID_TAB_ID_SET.has(item)) {
        allowed.add(item);
      }
    }
  }

  if (allowed.size === 0) {
    return [...canonicalOrder];
  }

  return canonicalOrder.filter((id) => allowed.has(id));
}

/**
 * Loads initial tab order and visible tabs from serialized localStorage strings.
 * If only legacy visibleTabs exists in custom order, that order is respected.
 */
export function loadProfileTabState(
  rawOrderJson: string | null,
  rawVisibleJson: string | null
): { tabOrder: number[]; visibleTabs: number[] } {
  let parsedOrder: unknown = null;
  let parsedVisible: unknown = null;

  try {
    if (rawOrderJson) parsedOrder = JSON.parse(rawOrderJson);
  } catch {
    parsedOrder = null;
  }

  try {
    if (rawVisibleJson) parsedVisible = JSON.parse(rawVisibleJson);
  } catch {
    parsedVisible = null;
  }

  const orderSeed = Array.isArray(parsedOrder) && parsedOrder.length > 0 ? parsedOrder : parsedVisible;
  const tabOrder = normalizeTabOrder(orderSeed);
  const visibleTabs = normalizeVisibleTabs(parsedVisible, tabOrder);

  return { tabOrder, visibleTabs };
}

/**
 * Moves a visible tab to a new index among visible tabs and updates the full tab order
 * consistently so hidden tabs retain relative placement.
 */
export function moveVisibleTab(
  fullOrder: readonly number[],
  visibleIds: readonly number[],
  draggedId: number,
  targetVisibleIndex: number
): { tabOrder: number[]; visibleTabs: number[] } {
  const canonicalOrder = normalizeTabOrder(fullOrder);
  const currentVisible = normalizeVisibleTabs(visibleIds, canonicalOrder);
  const fromVisibleIdx = currentVisible.indexOf(draggedId);

  if (fromVisibleIdx === -1) {
    return { tabOrder: canonicalOrder, visibleTabs: currentVisible };
  }

  const clampedTarget = Math.max(0, Math.min(currentVisible.length - 1, targetVisibleIndex));
  if (clampedTarget === fromVisibleIdx) {
    return { tabOrder: canonicalOrder, visibleTabs: currentVisible };
  }

  const nextVisible = [...currentVisible];
  nextVisible.splice(fromVisibleIdx, 1);
  nextVisible.splice(clampedTarget, 0, draggedId);

  // Rebuild fullOrder by placing nextVisible into the slots currently occupied by visible tabs.
  const visibleSet = new Set<number>(currentVisible);
  let visibleCursor = 0;
  const nextFullOrder = canonicalOrder.map((id) => {
    if (visibleSet.has(id)) {
      const replacement = nextVisible[visibleCursor];
      visibleCursor += 1;
      return replacement;
    }
    return id;
  });

  return { tabOrder: nextFullOrder, visibleTabs: nextVisible };
}

/**
 * Determines which visible slot index the dragged tab should occupy based on its
 * live horizontal center coordinate compared to each slot's resting midpoint.
 */
export function computeTargetSlotIndex(
  draggedCenterX: number,
  slots: readonly TabSlotRect[],
  draggedId: number
): number {
  const fromIdx = slots.findIndex((slot) => slot.id === draggedId);
  if (fromIdx === -1 || slots.length <= 1) return Math.max(0, fromIdx);

  let targetIdx = fromIdx;

  if (draggedCenterX > slots[fromIdx].left + slots[fromIdx].width / 2) {
    for (let i = fromIdx + 1; i < slots.length; i += 1) {
      const midpoint = slots[i].left + slots[i].width / 2;
      if (draggedCenterX >= midpoint) {
        targetIdx = i;
      } else {
        break;
      }
    }
  } else {
    for (let i = fromIdx - 1; i >= 0; i -= 1) {
      const midpoint = slots[i].left + slots[i].width / 2;
      if (draggedCenterX <= midpoint) {
        targetIdx = i;
      } else {
        break;
      }
    }
  }

  return targetIdx;
}

/**
 * Computes the horizontal pixel offset each resting sibling tab should slide by
 * while the dragged tab hovers over targetIndex.
 */
export function computeSiblingShiftPx(
  tabIndex: number,
  fromIndex: number,
  targetIndex: number,
  draggedFootprintPx: number
): number {
  if (tabIndex === fromIndex || fromIndex === targetIndex || draggedFootprintPx <= 0) {
    return 0;
  }

  if (fromIndex < targetIndex) {
    // Dragging right: tabs between (fromIndex, targetIndex] slide left
    if (tabIndex > fromIndex && tabIndex <= targetIndex) {
      return -draggedFootprintPx;
    }
  } else {
    // Dragging left: tabs between [targetIndex, fromIndex) slide right
    if (tabIndex >= targetIndex && tabIndex < fromIndex) {
      return draggedFootprintPx;
    }
  }

  return 0;
}
