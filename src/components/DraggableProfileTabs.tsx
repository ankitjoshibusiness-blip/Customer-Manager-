import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GripVertical, SlidersHorizontal } from 'lucide-react';
import {
  computeSiblingShiftPx,
  computeTargetSlotIndex,
  type TabSlotRect,
} from '../utils/profileTabs';

export interface ProfileTabItem {
  id: number;
  label: string;
}

interface DraggableProfileTabsProps {
  tabs: readonly ProfileTabItem[];
  activeTabId: number;
  onSelectTab: (tabId: number) => void;
  onReorderTab: (draggedTabId: number, targetIndex: number) => void;
  onOpenCustomize: () => void;
}

interface ActiveDragState {
  tabId: number;
  fromIndex: number;
  targetIndex: number;
  startClientX: number;
  startScrollLeft: number;
  currentClientX: number;
  currentScrollLeft: number;
  slots: TabSlotRect[];
  draggedFootprintPx: number;
  minDeltaX: number;
  maxDeltaX: number;
}

const HOLD_DELAY_MS = 260;
const CANCEL_MOVE_THRESHOLD_PX = 8;
const EDGE_AUTOSCROLL_ZONE_PX = 38;
const EDGE_AUTOSCROLL_SPEED_PX = 6;

export const DraggableProfileTabs: React.FC<DraggableProfileTabsProps> = ({
  tabs,
  activeTabId,
  onSelectTab,
  onReorderTab,
  onOpenCustomize,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const holdTimerRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{
    pointerId: number;
    tabId: number;
    startX: number;
    startY: number;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const dragStateRef = useRef<ActiveDragState | null>(null);
  const onReorderRef = useRef(onReorderTab);

  const [dragState, setDragState] = useState<ActiveDragState | null>(null);

  useEffect(() => {
    onReorderRef.current = onReorderTab;
  }, [onReorderTab]);

  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pendingPointerRef.current = null;
  }, []);

  const beginDrag = useCallback(
    (tabId: number, pointerId: number, clientX: number) => {
      const container = scrollContainerRef.current;
      if (!container || tabs.length <= 1) return;

      const containerRect = container.getBoundingClientRect();
      const scrollLeft = container.scrollLeft;

      const slots: TabSlotRect[] = [];
      for (const tab of tabs) {
        const el = buttonRefs.current.get(tab.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        slots.push({
          id: tab.id,
          left: rect.left - containerRect.left + scrollLeft,
          width: rect.width,
        });
      }

      const fromIndex = slots.findIndex((s) => s.id === tabId);
      if (fromIndex === -1 || slots.length <= 1) return;

      let gapPx = 2;
      if (slots.length >= 2) {
        const measuredGap = slots[1].left - (slots[0].left + slots[0].width);
        if (Number.isFinite(measuredGap) && measuredGap >= 0) {
          gapPx = measuredGap;
        }
      }

      const draggedSlot = slots[fromIndex];
      const firstSlot = slots[0];
      const lastSlot = slots[slots.length - 1];
      const minDeltaX = firstSlot.left - draggedSlot.left - 8;
      const maxDeltaX = lastSlot.left + lastSlot.width - (draggedSlot.left + draggedSlot.width) + 8;

      activePointerIdRef.current = pointerId;
      suppressClickRef.current = true;

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(16);
        } catch {
          // Ignore unsupported vibration environments
        }
      }

      const nextDrag: ActiveDragState = {
        tabId,
        fromIndex,
        targetIndex: fromIndex,
        startClientX: clientX,
        startScrollLeft: scrollLeft,
        currentClientX: clientX,
        currentScrollLeft: scrollLeft,
        slots,
        draggedFootprintPx: draggedSlot.width + gapPx,
        minDeltaX,
        maxDeltaX,
      };
      dragStateRef.current = nextDrag;
      setDragState(nextDrag);
    },
    [tabs]
  );

  // Cancel pending hold if user moves significantly before hold delay completes (preserves horizontal scroll)
  useEffect(() => {
    const handlePendingMove = (e: PointerEvent) => {
      const pending = pendingPointerRef.current;
      if (!pending || e.pointerId !== pending.pointerId) return;
      const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
      if (dist > CANCEL_MOVE_THRESHOLD_PX) {
        clearHoldTimer();
      }
    };

    const handlePendingEnd = (e: PointerEvent) => {
      const pending = pendingPointerRef.current;
      if (!pending || e.pointerId !== pending.pointerId) return;
      clearHoldTimer();
    };

    window.addEventListener('pointermove', handlePendingMove, { passive: true });
    window.addEventListener('pointerup', handlePendingEnd, { passive: true });
    window.addEventListener('pointercancel', handlePendingEnd, { passive: true });

    return () => {
      window.removeEventListener('pointermove', handlePendingMove);
      window.removeEventListener('pointerup', handlePendingEnd);
      window.removeEventListener('pointercancel', handlePendingEnd);
    };
  }, [clearHoldTimer]);

  // Active drag pointer tracking, edge auto-scroll, and touch scroll lock
  useEffect(() => {
    if (!dragState) return;

    let rafId: number | null = null;

    const updateDragPosition = (clientX: number) => {
      const cur = dragStateRef.current;
      const container = scrollContainerRef.current;
      if (!cur || !container) return;

      const currentScrollLeft = container.scrollLeft;
      const rawDeltaX = clientX - cur.startClientX + (currentScrollLeft - cur.startScrollLeft);
      const clampedDeltaX = Math.max(cur.minDeltaX, Math.min(cur.maxDeltaX, rawDeltaX));
      const draggedSlot = cur.slots[cur.fromIndex];
      const draggedCenterX = draggedSlot.left + draggedSlot.width / 2 + clampedDeltaX;
      const nextTargetIndex = computeTargetSlotIndex(draggedCenterX, cur.slots, cur.tabId);

      if (
        nextTargetIndex !== cur.targetIndex &&
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        try {
          navigator.vibrate(8);
        } catch {
          // Ignore unsupported vibration environments
        }
      }

      const updated: ActiveDragState = {
        ...cur,
        currentClientX: clientX,
        currentScrollLeft,
        targetIndex: nextTargetIndex,
      };
      dragStateRef.current = updated;
      setDragState(updated);
    };

    const stepAutoScroll = () => {
      const cur = dragStateRef.current;
      const container = scrollContainerRef.current;
      if (!cur || !container) return;

      const rect = container.getBoundingClientRect();
      let scrollDelta = 0;
      if (cur.currentClientX < rect.left + EDGE_AUTOSCROLL_ZONE_PX) {
        scrollDelta = -EDGE_AUTOSCROLL_SPEED_PX;
      } else if (cur.currentClientX > rect.right - EDGE_AUTOSCROLL_ZONE_PX) {
        scrollDelta = EDGE_AUTOSCROLL_SPEED_PX;
      }

      if (scrollDelta !== 0) {
        const before = container.scrollLeft;
        container.scrollLeft += scrollDelta;
        if (container.scrollLeft !== before) {
          updateDragPosition(cur.currentClientX);
        }
      }

      rafId = window.requestAnimationFrame(stepAutoScroll);
    };

    rafId = window.requestAnimationFrame(stepAutoScroll);

    const handlePointerMove = (e: PointerEvent) => {
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
      updateDragPosition(e.clientX);
    };

    const finishDrag = (commit: boolean) => {
      const cur = dragStateRef.current;
      activePointerIdRef.current = null;
      dragStateRef.current = null;
      setDragState(null);

      if (commit && cur && cur.targetIndex !== cur.fromIndex) {
        onReorderRef.current(cur.tabId, cur.targetIndex);
      }

      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 120);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
      finishDrag(true);
    };

    const handlePointerCancel = (e: PointerEvent) => {
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
      finishDrag(false);
    };

    const preventTouchScroll = (e: TouchEvent) => {
      e.preventDefault();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('touchmove', preventTouchScroll, { passive: false });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('touchmove', preventTouchScroll);
    };
  }, [dragState !== null]);

  useEffect(() => {
    return () => {
      clearHoldTimer();
    };
  }, [clearHoldTimer]);

  const activeDeltaX = dragState
    ? Math.max(
        dragState.minDeltaX,
        Math.min(
          dragState.maxDeltaX,
          dragState.currentClientX -
            dragState.startClientX +
            (dragState.currentScrollLeft - dragState.startScrollLeft)
        )
      )
    : 0;

  return (
    <div className="flex items-center justify-between gap-1.5 sm:gap-2 border-b border-[#E4E7EC]">
      <div
        ref={scrollContainerRef}
        data-testid="profile-tabs-list"
        data-reordering={dragState ? 'true' : 'false'}
        className={`flex items-center gap-0.5 sm:gap-1 overflow-x-auto min-w-0 pt-1 -mt-1 select-none ${
          dragState ? 'touch-none' : ''
        }`}
      >
        {tabs.map((tab, index) => {
          const active = activeTabId === tab.id;
          const isDragged = dragState?.tabId === tab.id;
          const siblingShiftPx = dragState
            ? computeSiblingShiftPx(
                index,
                dragState.fromIndex,
                dragState.targetIndex,
                dragState.draggedFootprintPx
              )
            : 0;

          const transformStyle = isDragged
            ? `translate3d(${activeDeltaX}px, -1px, 0) scale(1.02)`
            : dragState
              ? `translate3d(${siblingShiftPx}px, 0, 0)`
              : undefined;

          return (
            <button
              key={tab.id}
              ref={(el) => {
                if (el) buttonRefs.current.set(tab.id, el);
                else buttonRefs.current.delete(tab.id);
              }}
              type="button"
              data-testid={`profile-tab-${tab.id}`}
              data-tab-id={tab.id}
              data-dragging={isDragged ? 'true' : 'false'}
              title="Tap to open · Hold and drag to reorder"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                if (tabs.length <= 1) return;
                clearHoldTimer();
                const pointerId = e.pointerId;
                const startX = e.clientX;
                const startY = e.clientY;
                pendingPointerRef.current = { pointerId, tabId: tab.id, startX, startY };
                holdTimerRef.current = window.setTimeout(() => {
                  const pending = pendingPointerRef.current;
                  if (!pending || pending.tabId !== tab.id) return;
                  pendingPointerRef.current = null;
                  holdTimerRef.current = null;
                  beginDrag(tab.id, pending.pointerId, pending.startX);
                }, HOLD_DELAY_MS);
              }}
              onClick={() => {
                if (suppressClickRef.current) return;
                onSelectTab(tab.id);
              }}
              style={
                transformStyle
                  ? {
                      transform: transformStyle,
                      willChange: 'transform',
                    }
                  : undefined
              }
              className={`px-2.5 sm:px-4 py-2.5 sm:py-3 text-[13px] sm:text-sm font-semibold border-b-2 whitespace-nowrap shrink-0 select-none inline-flex items-center gap-1 ${
                isDragged
                  ? 'relative z-20 rounded-xl border-transparent bg-[#F0FDFA] text-[#0F766E] ring-1 ring-[#0F766E]/35 shadow-[0_4px_12px_rgba(15,118,110,0.22)] cursor-grabbing transition-[background-color,box-shadow] duration-150'
                  : dragState
                    ? 'relative z-10 transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] opacity-80 ' +
                      (active
                        ? 'border-[#0F766E] text-[#0F766E]'
                        : 'border-transparent text-[#475467]')
                    : 'transition-colors duration-150 ' +
                      (active
                        ? 'border-[#0F766E] text-[#0F766E]'
                        : 'border-transparent text-[#475467] hover:text-[#0F172A]')
              }`}
            >
              {isDragged && (
                <GripVertical className="w-3.5 h-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
              )}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onOpenCustomize}
        className="p-2 rounded-lg text-[#667085] hover:text-[#0F766E] hover:bg-[#ECEFF3] shrink-0"
        title="Customize tabs"
        aria-label="Customize profile tabs"
      >
        <SlidersHorizontal className="w-4 h-4" />
      </button>
    </div>
  );
};
