import test from 'node:test';
import assert from 'node:assert/strict';
import { isMaskedAadhaarFile, partitionAadhaarFiles } from './aadhaarMaskFiles';

test('isMaskedAadhaarFile detects Masked Aadhaar source and masked filenames', () => {
  assert.equal(
    isMaskedAadhaarFile({ name: 'aadhaar_front_Masked.pdf', source: 'Masked Aadhaar' }),
    true
  );
  assert.equal(
    isMaskedAadhaarFile({ name: 'doc_masked.pdf', source: 'Imported' }),
    true
  );
  assert.equal(
    isMaskedAadhaarFile({ name: 'aadhaar_front.jpg', source: 'Imported' }),
    false
  );
});

test('partitionAadhaarFiles returns latest masked copy and preserves primary original', () => {
  const files = [
    { uri: 'media:1', name: 'aadhaar_front.jpg', source: 'Imported' },
    { uri: 'media:2', name: 'aadhaar_front_Masked.pdf', source: 'Masked Aadhaar' },
    { uri: 'media:3', name: 'aadhaar_front_v2_Masked.pdf', source: 'Masked Aadhaar' },
  ];

  const result = partitionAadhaarFiles(files);
  assert.equal(result.originals.length, 1);
  assert.equal(result.masked.length, 2);
  assert.equal(result.primaryOriginal?.uri, 'media:1');
  assert.equal(result.latestMasked?.uri, 'media:3');
});

test('partitionAadhaarFiles handles list with only original files', () => {
  const files = [{ uri: 'media:1', name: 'aadhaar.pdf', source: 'Google Scanner' }];
  const result = partitionAadhaarFiles(files);
  assert.equal(result.latestMasked, null);
  assert.equal(result.primaryOriginal?.uri, 'media:1');
});
