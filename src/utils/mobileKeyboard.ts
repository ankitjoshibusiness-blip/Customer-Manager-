export const MOBILE_BREAKPOINT_PX = 768;
export const KEYBOARD_HEIGHT_SHRINK_THRESHOLD_PX = 110;
export const KEYBOARD_HEIGHT_RESTORE_THRESHOLD_PX = 40;

const NON_KEYBOARD_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export interface EditableTargetDescriptor {
  tagName?: string | null;
  type?: string | null;
  isContentEditable?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  inputMode?: string | null;
}

export interface MobileKeyboardVisibilityInput {
  viewportWidth: number;
  baselineHeight: number;
  currentHeight: number;
  hasEditableFocus: boolean;
  isCoarsePointer: boolean;
  nativeImeOpen?: boolean | null;
  dismissedSinceFocus?: boolean;
}

/**
 * Pure check for whether a DOM target descriptor invokes a soft keyboard on mobile.
 */
export function isEditableKeyboardTarget(target: EditableTargetDescriptor | null | undefined): boolean {
  if (!target) return false;
  if (target.disabled || target.readOnly) return false;
  if (target.inputMode?.toLowerCase() === 'none') return false;

  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const inputType = (target.type ?? 'text').toLowerCase();
    return !NON_KEYBOARD_INPUT_TYPES.has(inputType);
  }
  return Boolean(target.isContentEditable);
}

/**
 * Returns true when the viewport height shrank enough relative to its orientation baseline
 * to indicate a docked soft keyboard is visible.
 */
export function isViewportShrunkForKeyboard(baselineHeight: number, currentHeight: number): boolean {
  if (baselineHeight <= 0 || currentHeight <= 0) return false;
  return baselineHeight - currentHeight >= KEYBOARD_HEIGHT_SHRINK_THRESHOLD_PX;
}

/**
 * Determines whether the mobile bottom navigation bar should hide so it stays anchored
 * behind/below the virtual keyboard instead of sliding upward into the typing area.
 */
export function shouldHideBottomNavForKeyboard(input: MobileKeyboardVisibilityInput): boolean {
  if (input.viewportWidth >= MOBILE_BREAKPOINT_PX) {
    return false;
  }

  // Native Android APK bridge (WindowInsets / DecorView GlobalLayout) gives authoritative IME state.
  if (typeof input.nativeImeOpen === 'boolean') {
    if (input.nativeImeOpen) return true;
    // Even if native bridge is temporarily behind, viewport shrink still signals a keyboard.
    return isViewportShrunkForKeyboard(input.baselineHeight, input.currentHeight);
  }

  if (isViewportShrunkForKeyboard(input.baselineHeight, input.currentHeight)) {
    return true;
  }

  if (input.isCoarsePointer && input.hasEditableFocus && !input.dismissedSinceFocus) {
    return true;
  }

  return false;
}
