import type React from 'react';
import { useCallback, useRef } from 'react';

export function normalizeRenamedFilename(currentName: string, requestedName: string): string {
  const trimmed = requestedName.trim().replace(/[\\/:*?"<>|]+/g, '_');
  if (!trimmed) return currentName;

  const currentDot = currentName.lastIndexOf('.');
  const hasCurrentExt = currentDot > 0 && currentDot < currentName.length - 1;
  const currentExt = hasCurrentExt ? currentName.slice(currentDot) : '';

  const requestedDot = trimmed.lastIndexOf('.');
  const hasRequestedExt = requestedDot > 0 && requestedDot < trimmed.length - 1;

  if (!hasRequestedExt && currentExt) {
    return `${trimmed}${currentExt}`;
  }
  return trimmed;
}

export function toggleSelectionItem<T>(selected: T[], item: T): T[] {
  return selected.includes(item)
    ? selected.filter((entry) => entry !== item)
    : [...selected, item];
}

export function toggleSelectAllItems<T>(allItems: T[], selected: T[]): T[] {
  if (allItems.length === 0) return [];
  return selected.length === allItems.length ? [] : [...allItems];
}

interface LongPressBinding {
  onPointerDown: (event: React.PointerEvent) => void;
  onPointerMove: (event: React.PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onPointerLeave: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
  consumeClick: () => boolean;
}

export function useLongPressController(delayMs = 420) {
  const timerRef = useRef<number | null>(null);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPointRef.current = null;
  }, []);

  const bind = useCallback(
    (onLongPress: () => void, enabled = true): LongPressBinding => ({
      onPointerDown: (event: React.PointerEvent) => {
        if (!enabled) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('[data-no-longpress="true"]')) return;
        longPressFiredRef.current = false;
        startPointRef.current = { x: event.clientX, y: event.clientY };
        clear();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          longPressFiredRef.current = true;
          try {
            navigator.vibrate?.(15);
          } catch {
            // vibration not available
          }
          onLongPress();
        }, delayMs);
      },
      onPointerMove: (event: React.PointerEvent) => {
        if (!startPointRef.current || timerRef.current === null) return;
        const dx = Math.abs(event.clientX - startPointRef.current.x);
        const dy = Math.abs(event.clientY - startPointRef.current.y);
        if (dx > 10 || dy > 10) {
          clear();
        }
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onPointerLeave: clear,
      onContextMenu: (event: React.MouseEvent) => {
        if (!enabled) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('[data-no-longpress="true"]')) return;
        event.preventDefault();
      },
      consumeClick: () => {
        if (longPressFiredRef.current) {
          longPressFiredRef.current = false;
          return true;
        }
        return false;
      },
    }),
    [clear, delayMs]
  );

  return { bind, clear };
}
