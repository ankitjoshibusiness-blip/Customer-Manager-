import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_DRAWER_STATE,
  closeDrawerState,
  getDrawerSubtitle,
  getDrawerToggleAriaLabel,
  toggleDrawerState,
} from './rightDrawerState';

test('right-side drawer starts collapsed by default and toggles open/closed cleanly', () => {
  assert.equal(INITIAL_DRAWER_STATE.open, false);
  const opened = toggleDrawerState(INITIAL_DRAWER_STATE);
  assert.equal(opened.open, true);
  const closed = toggleDrawerState(opened);
  assert.equal(closed.open, false);
  assert.equal(closeDrawerState().open, false);
});

test('getDrawerToggleAriaLabel reflects open/closed state and selection count', () => {
  assert.equal(getDrawerToggleAriaLabel(false, 'Document Actions', 0), 'Open Document Actions');
  assert.equal(
    getDrawerToggleAriaLabel(false, 'Document Actions', 2),
    'Open Document Actions (2 selected)'
  );
  assert.equal(getDrawerToggleAriaLabel(true, 'Document Actions', 2), 'Collapse Document Actions');
});

test('getDrawerSubtitle shows selection summary or fallback hint', () => {
  assert.equal(getDrawerSubtitle(0, 'Hold any tile to select'), 'Hold any tile to select');
  assert.equal(getDrawerSubtitle(1, 'Hold any tile to select'), '1 item selected');
  assert.equal(getDrawerSubtitle(3, 'Hold any tile to select'), '3 items selected');
});
