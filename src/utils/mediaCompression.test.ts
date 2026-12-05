import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompressedFileName,
  computePdfCompressionPercent,
  computeScaledDimensions,
  computeSizeReductionStats,
  formatFileSize,
  parseTargetSizeKb,
  PDF_COMPRESSION_PRESETS,
  PHOTO_COMPRESSION_PRESETS,
} from './mediaCompression';

test('formatFileSize formats bytes, KB, MB, and GB cleanly', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(-10), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(248 * 1024), '248 KB');
  assert.equal(formatFileSize(1.45 * 1024 * 1024), '1.45 MB');
  assert.equal(formatFileSize(12.3 * 1024 * 1024), '12.3 MB');
});

test('computeSizeReductionStats calculates saved bytes and percentage accurately', () => {
  const reduced = computeSizeReductionStats(500_000, 125_000);
  assert.equal(reduced.isSmaller, true);
  assert.equal(reduced.savedBytes, 375_000);
  assert.equal(reduced.savedPercent, 75);

  const notSmaller = computeSizeReductionStats(100_000, 120_000);
  assert.equal(notSmaller.isSmaller, false);
  assert.equal(notSmaller.savedBytes, 0);
  assert.equal(notSmaller.savedPercent, 0);

  const extreme = computeSizeReductionStats(3_700_000, 14_000);
  assert.equal(extreme.isSmaller, true);
  assert.equal(extreme.savedPercent, 99);
});

test('computeScaledDimensions preserves aspect ratio and never upscales', () => {
  assert.deepEqual(computeScaledDimensions(4000, 3000, 1200), { width: 1200, height: 900 });
  assert.deepEqual(computeScaledDimensions(1500, 3000, 1000), { width: 500, height: 1000 });
  assert.deepEqual(computeScaledDimensions(800, 600, 1280), { width: 800, height: 600 });
});

test('buildCompressedFileName avoids double suffixes and enforces target extension', () => {
  assert.equal(buildCompressedFileName('Bank Statement.PDF', 'pdf'), 'Bank Statement (Compressed).pdf');
  assert.equal(
    buildCompressedFileName('Bank Statement (Compressed).pdf', 'pdf'),
    'Bank Statement (Compressed).pdf'
  );
  assert.equal(buildCompressedFileName('IMG_1024.png', 'jpg'), 'IMG_1024 (Compressed).jpg');
  assert.equal(buildCompressedFileName('  ', 'pdf'), 'Document (Compressed).pdf');
});

test('parseTargetSizeKb validates realistic KB ranges and rejects invalid input', () => {
  assert.equal(parseTargetSizeKb('200'), 200);
  assert.equal(parseTargetSizeKb(' 150.4 '), 150);
  assert.equal(parseTargetSizeKb(''), null);
  assert.equal(parseTargetSizeKb('5'), null);
  assert.equal(parseTargetSizeKb('abc'), null);
  assert.equal(parseTargetSizeKb('-100'), null);
});

test('compression presets decrease quality monotonically from light to strong', () => {
  assert.equal(PDF_COMPRESSION_PRESETS.length, 3);
  assert.ok(PDF_COMPRESSION_PRESETS[0].jpegQuality > PDF_COMPRESSION_PRESETS[1].jpegQuality);
  assert.ok(PDF_COMPRESSION_PRESETS[1].jpegQuality > PDF_COMPRESSION_PRESETS[2].jpegQuality);

  assert.equal(PHOTO_COMPRESSION_PRESETS.length, 3);
  assert.ok(PHOTO_COMPRESSION_PRESETS[0].jpegQuality > PHOTO_COMPRESSION_PRESETS[1].jpegQuality);
  assert.ok(PHOTO_COMPRESSION_PRESETS[1].jpegQuality > PHOTO_COMPRESSION_PRESETS[2].jpegQuality);
});

test('computePdfCompressionPercent increases monotonically from 5% to 100% in single and multi-pass modes', () => {
  // Single pass across 4 pages
  const p0 = computePdfCompressionPercent({ completedPagesInPass: 0, totalPages: 4, passIndex: 1, totalPasses: 1, phase: 'rendering' });
  const p1 = computePdfCompressionPercent({ completedPagesInPass: 1, totalPages: 4, passIndex: 1, totalPasses: 1, phase: 'rendering' });
  const p2 = computePdfCompressionPercent({ completedPagesInPass: 2, totalPages: 4, passIndex: 1, totalPasses: 1, phase: 'rendering' });
  const p4 = computePdfCompressionPercent({ completedPagesInPass: 4, totalPages: 4, passIndex: 1, totalPasses: 1, phase: 'rendering' });
  const pFin = computePdfCompressionPercent({ completedPagesInPass: 4, totalPages: 4, passIndex: 1, totalPasses: 1, phase: 'finalizing' });
  const pDone = computePdfCompressionPercent({ completedPagesInPass: 4, totalPages: 4, passIndex: 1, totalPasses: 1, phase: 'done' });

  assert.equal(p0, 5);
  assert.ok(p1 > p0 && p2 > p1 && p4 > p2);
  assert.equal(pFin, 95);
  assert.equal(pDone, 100);

  // Multi-pass target KB mode across 5 passes
  const pass1End = computePdfCompressionPercent({ completedPagesInPass: 2, totalPages: 2, passIndex: 1, totalPasses: 5, phase: 'finalizing' });
  const pass3Mid = computePdfCompressionPercent({ completedPagesInPass: 1, totalPages: 2, passIndex: 3, totalPasses: 5, phase: 'rendering' });
  const pass5Fin = computePdfCompressionPercent({ completedPagesInPass: 2, totalPages: 2, passIndex: 5, totalPasses: 5, phase: 'finalizing' });
  assert.ok(pass1End > 5 && pass3Mid > pass1End && pass5Fin > pass3Mid && pass5Fin <= 98);
});
