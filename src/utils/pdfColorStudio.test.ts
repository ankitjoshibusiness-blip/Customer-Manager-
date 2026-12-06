import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PDF_GRADIENT_PRESETS,
  buildCssLinearGradient,
  clampOpacity,
  effectiveStrokeOpacity,
  gradientAngleToUnitLine,
  hexToHsv,
  hexToRgb,
  hsvToHex,
  interpolateHexColor,
  normalizeHex,
  pointToWheelHsv,
  wheelHsvToPoint,
} from './pdfColorStudio';

test('normalizeHex expands 3-digit hex and falls back safely', () => {
  assert.equal(normalizeHex('#0fa'), '#00FFAA');
  assert.equal(normalizeHex('2563eb'), '#2563EB');
  assert.equal(normalizeHex('not-a-color', '#112233'), '#112233');
});

test('hsvToHex and hexToHsv round-trip primary and custom colors', () => {
  const samples = ['#FF0000', '#00FF00', '#0000FF', '#0F766E', '#F59E0B', '#FFFFFF', '#000000'];
  for (const hex of samples) {
    const hsv = hexToHsv(hex);
    const roundTripped = hsvToHex(hsv.h, hsv.s, hsv.v);
    const origRgb = hexToRgb(hex);
    const nextRgb = hexToRgb(roundTripped);
    assert.ok(Math.abs(origRgb.r - nextRgb.r) <= 2, `red mismatch for ${hex}: ${roundTripped}`);
    assert.ok(Math.abs(origRgb.g - nextRgb.g) <= 2, `green mismatch for ${hex}: ${roundTripped}`);
    assert.ok(Math.abs(origRgb.b - nextRgb.b) <= 2, `blue mismatch for ${hex}: ${roundTripped}`);
  }
});

test('pointToWheelHsv and wheelHsvToPoint map wheel positions and clamp outside rim', () => {
  const radius = 80;
  // Center -> zero saturation
  const center = pointToWheelHsv(0, 0, radius, 1);
  assert.equal(center.s, 0);

  // Far beyond right edge -> hue 0, clamped saturation 1
  const rightRim = pointToWheelHsv(200, 0, radius, 0.9);
  assert.equal(Math.round(rightRim.h), 0);
  assert.equal(rightRim.s, 1);
  assert.equal(rightRim.v, 0.9);

  // Round-trip at 120 deg, 0.5 saturation
  const pt = wheelHsvToPoint(120, 0.5, radius);
  const back = pointToWheelHsv(pt.x - radius, pt.y - radius, radius, 1);
  assert.ok(Math.abs(back.h - 120) < 0.01);
  assert.ok(Math.abs(back.s - 0.5) < 0.01);
});

test('interpolateHexColor blends linearly between endpoints', () => {
  assert.equal(interpolateHexColor('#000000', '#FFFFFF', 0), '#000000');
  assert.equal(interpolateHexColor('#000000', '#FFFFFF', 1), '#FFFFFF');
  assert.equal(interpolateHexColor('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(interpolateHexColor('#FF0000', '#0000FF', 0.5), '#800080');
});

test('buildCssLinearGradient and gradientAngleToUnitLine produce valid CSS and vector lines', () => {
  const preset = PDF_GRADIENT_PRESETS[0];
  const css = buildCssLinearGradient(preset);
  assert.equal(css, `linear-gradient(${preset.angle}deg, ${preset.from}, ${preset.to})`);

  // 90deg = left to right
  const lr = gradientAngleToUnitLine(90);
  assert.ok(Math.abs(lr.x1 - 0) < 1e-6);
  assert.ok(Math.abs(lr.x2 - 1) < 1e-6);
  assert.ok(Math.abs(lr.y1 - 0.5) < 1e-6);
  assert.ok(Math.abs(lr.y2 - 0.5) < 1e-6);
});

test('clampOpacity and effectiveStrokeOpacity enforce safe ranges', () => {
  assert.equal(clampOpacity(0), 0.1);
  assert.equal(clampOpacity(-0.5), 0.1);
  assert.equal(clampOpacity(1.4), 1);
  assert.equal(clampOpacity(0.654), 0.65);

  assert.equal(effectiveStrokeOpacity('pen', 0.6), 0.6);
  assert.equal(effectiveStrokeOpacity('highlight', 1), 0.32);
  assert.equal(effectiveStrokeOpacity('highlight', 0.5), 0.16);
});
