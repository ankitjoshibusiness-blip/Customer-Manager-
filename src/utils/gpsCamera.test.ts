import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCameraConstraintLadder,
  computeRecordingDimensions,
  formatRecordingDuration,
  selectVideoRecorderMimeType,
} from './gpsCamera';

test('buildCameraConstraintLadder for video starts with HD+audio and falls back to video-only', () => {
  const ladder = buildCameraConstraintLadder(true, 'environment');
  assert.ok(ladder.length >= 4);
  assert.equal(ladder[0].constraints.audio, true);
  assert.equal(ladder[0].videoOnlyFallback, false);
  const last = ladder[ladder.length - 1];
  assert.equal(last.constraints.audio, false);
  assert.equal(last.videoOnlyFallback, true);
});

test('buildCameraConstraintLadder for photo never requests audio', () => {
  const ladder = buildCameraConstraintLadder(false, 'user');
  assert.ok(ladder.length >= 2);
  assert.ok(ladder.every((step) => step.constraints.audio === false));
});

test('selectVideoRecorderMimeType avoids opus codec when no audio track is present', () => {
  const supported = new Set([
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm',
  ]);
  const isSup = (m: string) => supported.has(m);

  assert.equal(selectVideoRecorderMimeType(true, isSup), 'video/webm;codecs=vp8,opus');
  assert.equal(selectVideoRecorderMimeType(false, isSup), 'video/webm;codecs=vp8');
  assert.equal(selectVideoRecorderMimeType(true, () => false), '');
});

test('computeRecordingDimensions caps long edge and enforces even dimensions for hardware encoders', () => {
  const scaled = computeRecordingDimensions(3840, 2160, 1280);
  assert.equal(scaled.width, 1280);
  assert.equal(scaled.height, 720);
  assert.equal(scaled.width % 2, 0);
  assert.equal(scaled.height % 2, 0);

  const odd = computeRecordingDimensions(721, 1281, 1280);
  assert.equal(odd.width % 2, 0);
  assert.equal(odd.height % 2, 0);
  assert.ok(Math.max(odd.width, odd.height) <= 1280);
});

test('formatRecordingDuration formats mm:ss cleanly', () => {
  assert.equal(formatRecordingDuration(0), '00:00');
  assert.equal(formatRecordingDuration(9), '00:09');
  assert.equal(formatRecordingDuration(125), '02:05');
});
