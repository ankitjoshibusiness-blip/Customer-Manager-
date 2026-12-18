import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isEditableKeyboardTarget,
  isViewportShrunkForKeyboard,
  shouldHideBottomNavForKeyboard,
} from './mobileKeyboard';

test('isEditableKeyboardTarget identifies text inputs, textareas, and contentEditable nodes', () => {
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'search' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'tel' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'number' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: '' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true }), true);
});

test('isEditableKeyboardTarget ignores non-keyboard inputs, readonly, disabled, and select controls', () => {
  assert.equal(isEditableKeyboardTarget({ tagName: 'SELECT' }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'radio' }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'file' }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'button' }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'text', readOnly: true }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'TEXTAREA', disabled: true }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT', type: 'text', inputMode: 'none' }), false);
  assert.equal(isEditableKeyboardTarget(null), false);
});

test('isViewportShrunkForKeyboard detects significant mobile height reduction', () => {
  assert.equal(isViewportShrunkForKeyboard(844, 480), true);
  assert.equal(isViewportShrunkForKeyboard(844, 734), true);
  assert.equal(isViewportShrunkForKeyboard(844, 810), false);
  assert.equal(isViewportShrunkForKeyboard(0, 480), false);
});

test('shouldHideBottomNavForKeyboard stays false on desktop widths', () => {
  assert.equal(
    shouldHideBottomNavForKeyboard({
      viewportWidth: 1024,
      baselineHeight: 900,
      currentHeight: 500,
      hasEditableFocus: true,
      isCoarsePointer: true,
      nativeImeOpen: true,
    }),
    false
  );
});

test('shouldHideBottomNavForKeyboard hides nav when mobile viewport shrinks or native IME opens', () => {
  assert.equal(
    shouldHideBottomNavForKeyboard({
      viewportWidth: 390,
      baselineHeight: 844,
      currentHeight: 490,
      hasEditableFocus: true,
      isCoarsePointer: true,
      nativeImeOpen: null,
    }),
    true
  );

  assert.equal(
    shouldHideBottomNavForKeyboard({
      viewportWidth: 390,
      baselineHeight: 844,
      currentHeight: 844,
      hasEditableFocus: true,
      isCoarsePointer: true,
      nativeImeOpen: true,
    }),
    true
  );
});

test('shouldHideBottomNavForKeyboard restores nav when native IME closes or Back dismisses keyboard while input remains focused', () => {
  // Native Android bridge says IME closed even though input stayed focused
  assert.equal(
    shouldHideBottomNavForKeyboard({
      viewportWidth: 390,
      baselineHeight: 844,
      currentHeight: 844,
      hasEditableFocus: true,
      isCoarsePointer: true,
      nativeImeOpen: false,
    }),
    false
  );

  // Mobile browser Back button dismissed keyboard without blurring input
  assert.equal(
    shouldHideBottomNavForKeyboard({
      viewportWidth: 390,
      baselineHeight: 844,
      currentHeight: 844,
      hasEditableFocus: true,
      isCoarsePointer: true,
      nativeImeOpen: null,
      dismissedSinceFocus: true,
    }),
    false
  );
});

test('shouldHideBottomNavForKeyboard handles coarse-pointer focus without resize and keeps desktop pointer visible unless shrunk', () => {
  // Touch phone with floating keyboard or adjustPan where innerHeight stays unchanged
  assert.equal(
    shouldHideBottomNavForKeyboard({
      viewportWidth: 390,
      baselineHeight: 844,
      currentHeight: 844,
      hasEditableFocus: true,
      isCoarsePointer: true,
      nativeImeOpen: null,
      dismissedSinceFocus: false,
    }),
    true
  );

  // Narrow desktop window with focused input and full height keeps nav visible unless resized down
  assert.equal(
    shouldHideBottomNavForKeyboard({
      viewportWidth: 390,
      baselineHeight: 844,
      currentHeight: 844,
      hasEditableFocus: true,
      isCoarsePointer: false,
      nativeImeOpen: null,
    }),
    false
  );
});
