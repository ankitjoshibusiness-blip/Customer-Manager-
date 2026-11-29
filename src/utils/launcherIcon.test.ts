import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANDROID_LAUNCHER_SPECS,
  buildAndroidPackReadme,
  computeAdaptiveSafeMetrics,
  getMaskBorderRadius,
} from './launcherIcon';

test('ANDROID_LAUNCHER_SPECS covers all 5 Android densities with both square and round icons plus Play Store 512px', () => {
  const densities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
  for (const density of densities) {
    const matches = ANDROID_LAUNCHER_SPECS.filter((s) => s.density === density);
    assert.equal(matches.length, 2, `Expected square + round specs for ${density}`);
    assert.ok(matches.some((s) => s.zipPath.endsWith('ic_launcher.png')));
    assert.ok(matches.some((s) => s.zipPath.endsWith('ic_launcher_round.png')));
  }

  const playStore = ANDROID_LAUNCHER_SPECS.find((s) => s.id === 'playstore-512');
  assert.ok(playStore);
  assert.equal(playStore.size, 512);
  assert.equal(playStore.mask, 'square');

  const uniquePaths = new Set(ANDROID_LAUNCHER_SPECS.map((s) => s.zipPath));
  assert.equal(uniquePaths.size, ANDROID_LAUNCHER_SPECS.length);
});

test('computeAdaptiveSafeMetrics matches Android 66/108 adaptive safe-zone ratio', () => {
  const m = computeAdaptiveSafeMetrics(108);
  assert.equal(m.canvasSize, 108);
  assert.equal(m.safeCircleDiameter, 66);
  assert.equal(m.safeInset, 21);
  assert.ok(m.cornerRadius > 0 && m.cornerRadius < 30);

  const clamped = computeAdaptiveSafeMetrics(4);
  assert.equal(clamped.canvasSize, 16);
});

test('getMaskBorderRadius and README cover all launcher mask variants', () => {
  assert.equal(getMaskBorderRadius('circle'), '50%');
  assert.equal(getMaskBorderRadius('squircle'), '26%');
  assert.equal(getMaskBorderRadius('rounded'), '20%');
  assert.equal(getMaskBorderRadius('teardrop'), '50% 50% 16% 50%');

  const readme = buildAndroidPackReadme();
  assert.match(readme, /mipmap-xxxhdpi/);
  assert.match(readme, /ic_launcher_512\.png/);
});
