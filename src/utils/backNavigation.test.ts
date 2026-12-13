import test from 'node:test';
import assert from 'node:assert/strict';
import { BACK_PRIORITY, BackNavigationStack } from './backNavigation.ts';

test('PDF viewer (VIEWER priority) handles Back before Checklist (SUBSCREEN), Profile (SCREEN), and App (APP)', () => {
  const stack = new BackNavigationStack(0);
  const events: string[] = [];

  // Register in realistic mount order: App -> Profile -> Checklist -> PdfViewer
  stack.register(BACK_PRIORITY.APP, () => {
    events.push('app-home');
    return true;
  });
  stack.register(BACK_PRIORITY.SCREEN, () => {
    events.push('profile');
    return true;
  });
  stack.register(BACK_PRIORITY.SUBSCREEN, () => {
    events.push('checklist');
    return true;
  });

  let pdfOpen = true;
  const unregisterPdf = stack.register(BACK_PRIORITY.VIEWER, () => {
    if (!pdfOpen) return false;
    pdfOpen = false;
    events.push('pdf-closed');
    return true;
  });

  // Back #1: closes ONLY PDF viewer, NOT checklist or homepage
  assert.equal(stack.dispatch(1000), true);
  assert.deepEqual(events, ['pdf-closed']);
  unregisterPdf();

  // Back #2: now Checklist handles Back
  assert.equal(stack.dispatch(2000), true);
  assert.deepEqual(events, ['pdf-closed', 'checklist']);
});

test('strict LIFO ordering within the same priority closes newest overlay first', () => {
  const stack = new BackNavigationStack(0);
  const closed: string[] = [];

  stack.register(BACK_PRIORITY.MODAL, () => {
    closed.push('outer-modal');
    return true;
  });
  const unregInner = stack.register(BACK_PRIORITY.MODAL, () => {
    closed.push('inner-modal');
    return true;
  });

  assert.equal(stack.dispatch(1000), true);
  assert.deepEqual(closed, ['inner-modal']);

  unregInner();
  assert.equal(stack.dispatch(2000), true);
  assert.deepEqual(closed, ['inner-modal', 'outer-modal']);
});

test('falls through cleanly when a higher-priority handler returns false', () => {
  const stack = new BackNavigationStack(0);
  const handled: string[] = [];

  stack.register(BACK_PRIORITY.APP, () => {
    handled.push('app');
    return true;
  });
  stack.register(BACK_PRIORITY.SCREEN, () => {
    handled.push('profile-pass');
    return false;
  });
  stack.register(BACK_PRIORITY.SUBSCREEN, () => {
    handled.push('checklist-pass');
    return false;
  });

  assert.equal(stack.dispatch(1000), true);
  assert.deepEqual(handled, ['checklist-pass', 'profile-pass', 'app']);
});

test('deduplicates duplicate back events fired within 120ms window (androidback + popstate)', () => {
  const stack = new BackNavigationStack(120);
  let count = 0;

  stack.register(BACK_PRIORITY.VIEWER, () => {
    count += 1;
    return true;
  });

  // First event runs
  assert.equal(stack.dispatch(1000, true), true);
  assert.equal(count, 1);

  // Duplicate event 40ms later is ignored (does NOT double-close!)
  assert.equal(stack.dispatch(1040, true), true);
  assert.equal(count, 1);

  // Legitimate next Back tap 250ms later runs normally
  assert.equal(stack.dispatch(1250, true), true);
  assert.equal(count, 2);
});

test('PDF inner tool sheet (VIEWER_SHEET) closes before PDF viewer itself', () => {
  const stack = new BackNavigationStack(0);
  const steps: string[] = [];

  stack.register(BACK_PRIORITY.VIEWER, () => {
    steps.push('pdf-viewer');
    return true;
  });
  const unregSheet = stack.register(BACK_PRIORITY.VIEWER_SHEET, () => {
    steps.push('pdf-tools-sheet');
    return true;
  });

  stack.dispatch(1000);
  unregSheet();
  stack.dispatch(2000);

  assert.deepEqual(steps, ['pdf-tools-sheet', 'pdf-viewer']);
});
