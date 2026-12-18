import { useEffect, useRef, useState } from 'react';
import {
  KEYBOARD_HEIGHT_RESTORE_THRESHOLD_PX,
  isEditableKeyboardTarget,
  isViewportShrunkForKeyboard,
  shouldHideBottomNavForKeyboard,
} from './mobileKeyboard';

declare global {
  interface Window {
    __androidImeOpen?: boolean;
    __setAndroidImeOpen?: (open: boolean) => void;
  }
}

function readViewportMetrics() {
  const vv = window.visualViewport;
  const width = Math.round(vv?.width ?? window.innerWidth);
  const height = Math.round(vv?.height ?? window.innerHeight);
  return { width, height };
}

function isElementKeyboardEditable(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement) {
    return isEditableKeyboardTarget({
      tagName: el.tagName,
      type: el.type,
      readOnly: el.readOnly,
      disabled: el.disabled,
      inputMode: el.inputMode,
    });
  }
  if (el instanceof HTMLTextAreaElement) {
    return isEditableKeyboardTarget({
      tagName: el.tagName,
      readOnly: el.readOnly,
      disabled: el.disabled,
      inputMode: el.inputMode,
    });
  }
  if (el instanceof HTMLElement) {
    return isEditableKeyboardTarget({
      tagName: el.tagName,
      isContentEditable: el.isContentEditable,
      inputMode: el.inputMode,
    });
  }
  return false;
}

/**
 * Tracks whether the soft keypad/IME is active on mobile viewports (< 768px)
 * so the bottom navigation stays off the resized keyboard zone and returns cleanly on close.
 */
export function useMobileKeyboardOpen(): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const baselineHeightRef = useRef(0);
  const lastWidthRef = useRef(0);
  const wasShrunkRef = useRef(false);
  const dismissedSinceFocusRef = useRef(false);
  const nativeImeRef = useRef<boolean | null>(
    typeof window !== 'undefined' && typeof window.__androidImeOpen === 'boolean'
      ? window.__androidImeOpen
      : null
  );
  const blurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const coarseQuery = window.matchMedia?.('(pointer: coarse)');

    const evaluate = () => {
      const { width, height } = readViewportMetrics();
      const widthChanged = Math.abs(width - lastWidthRef.current) > 2;
      if (widthChanged || baselineHeightRef.current === 0) {
        lastWidthRef.current = width;
        baselineHeightRef.current = height;
        wasShrunkRef.current = false;
      }

      const activeEditable = isElementKeyboardEditable(document.activeElement);
      const shrunkNow = isViewportShrunkForKeyboard(baselineHeightRef.current, height);

      if (!shrunkNow && height > baselineHeightRef.current) {
        baselineHeightRef.current = height;
      }

      // Detect Android Back dismissing the soft keyboard while input retains DOM focus.
      if (wasShrunkRef.current && !shrunkNow && baselineHeightRef.current - height < KEYBOARD_HEIGHT_RESTORE_THRESHOLD_PX) {
        dismissedSinceFocusRef.current = true;
      }
      wasShrunkRef.current = shrunkNow;

      const nextOpen = shouldHideBottomNavForKeyboard({
        viewportWidth: width,
        baselineHeight: baselineHeightRef.current,
        currentHeight: height,
        hasEditableFocus: activeEditable,
        isCoarsePointer: Boolean(coarseQuery?.matches),
        nativeImeOpen: nativeImeRef.current,
        dismissedSinceFocus: dismissedSinceFocusRef.current,
      });

      setKeyboardOpen(nextOpen);
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      if (isElementKeyboardEditable(e.target instanceof Element ? e.target : document.activeElement)) {
        dismissedSinceFocusRef.current = false;
      }
      evaluate();
    };

    const handlePointerTapOnEditable = (e: Event) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target && isElementKeyboardEditable(target) && target === document.activeElement) {
        // Re-tapping an already-focused input brings back the dismissed Android keyboard.
        dismissedSinceFocusRef.current = false;
        evaluate();
      }
    };

    const handleFocusOut = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      // Small debounce prevents bottom nav flashing when moving focus between form fields.
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (!isElementKeyboardEditable(document.activeElement)) {
          dismissedSinceFocusRef.current = false;
        }
        evaluate();
      }, 110);
    };

    const handleAndroidIme = (open: boolean) => {
      const next = Boolean(open);
      nativeImeRef.current = next;
      window.__androidImeOpen = next;
      if (next) {
        dismissedSinceFocusRef.current = false;
      } else {
        dismissedSinceFocusRef.current = true;
      }
      evaluate();
    };

    window.__setAndroidImeOpen = handleAndroidIme;
    evaluate();

    window.addEventListener('resize', evaluate);
    window.visualViewport?.addEventListener('resize', evaluate);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);
    document.addEventListener('pointerup', handlePointerTapOnEditable, true);

    return () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      if (window.__setAndroidImeOpen === handleAndroidIme) {
        delete window.__setAndroidImeOpen;
      }
      window.removeEventListener('resize', evaluate);
      window.visualViewport?.removeEventListener('resize', evaluate);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      document.removeEventListener('pointerup', handlePointerTapOnEditable, true);
    };
  }, []);

  return keyboardOpen;
}
