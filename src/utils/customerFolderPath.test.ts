import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBrowserFallbackFileName,
  buildCustomerFolderSegments,
  buildOrganizedZipEntryPath,
  buildOrganizedZipFileName,
  buildRelativeFolderPath,
  formatSavedFolderMessage,
  sanitizeFolderSegment,
} from './customerFolderPath.ts';

test('sanitizeFolderSegment strips illegal filesystem chars and traversal sequences', () => {
  assert.equal(sanitizeFolderSegment('../Ramesh:Patel*<>?'), 'Ramesh Patel');
  assert.equal(sanitizeFolderSegment('  ...  '), '');
  assert.equal(sanitizeFolderSegment('   ', 'Fallback'), 'Fallback');
});

test('buildCustomerFolderSegments creates clean organized hierarchy for Documents, Photos, and Videos', () => {
  assert.deepEqual(
    buildCustomerFolderSegments({
      customerName: 'Nagariya Kadarbhai',
      category: 'Documents',
      personOrSection: 'Applicant - Nagariya Kadarbhai',
      documentTitle: 'Aadhaar Card',
    }),
    ['CUBE', 'Nagariya Kadarbhai', 'Documents', 'Applicant - Nagariya Kadarbhai', 'Aadhaar Card']
  );

  assert.deepEqual(
    buildCustomerFolderSegments({
      customerName: 'Nagariya Kadarbhai',
      category: 'Photos',
    }),
    ['CUBE', 'Nagariya Kadarbhai', 'Photos']
  );

  assert.deepEqual(
    buildCustomerFolderSegments({
      customerName: 'Nagariya Kadarbhai',
      category: 'Videos',
    }),
    ['CUBE', 'Nagariya Kadarbhai', 'Videos']
  );

  assert.deepEqual(
    buildCustomerFolderSegments({
      category: 'Extra Docs',
      documentTitle: 'Loan Forms',
    }),
    ['CUBE', 'Extra Docs', 'Loan Forms']
  );
});

test('buildRelativeFolderPath deduplicates redundant person/customer names', () => {
  assert.equal(
    buildRelativeFolderPath({
      customerName: 'Ramesh Patel',
      category: 'Documents',
      personOrSection: 'Ramesh Patel',
      documentTitle: 'PAN Card',
    }),
    'CUBE/Ramesh Patel/Documents/PAN Card'
  );
});

test('buildOrganizedZipEntryPath generates unique nested paths inside customer folder', () => {
  const used = new Set<string>();
  const ctx = { customerName: 'Ramesh Patel', category: 'Photos' as const };
  assert.equal(buildOrganizedZipEntryPath('photo.jpg', ctx, used), 'CUBE/Ramesh Patel/Photos/photo.jpg');
  assert.equal(buildOrganizedZipEntryPath('photo.jpg', ctx, used), 'CUBE/Ramesh Patel/Photos/photo_2.jpg');
});

test('buildBrowserFallbackFileName prefixes customer and doc/category without duplication', () => {
  assert.equal(
    buildBrowserFallbackFileName('scan.pdf', {
      customerName: 'Ramesh Patel',
      category: 'Documents',
      documentTitle: 'Aadhaar Card',
    }),
    'Ramesh Patel - Aadhaar Card - scan.pdf'
  );
  assert.equal(
    buildBrowserFallbackFileName('Ramesh Patel - Photo1.jpg', {
      customerName: 'Ramesh Patel',
      category: 'Photos',
    }),
    'Photos - Ramesh Patel - Photo1.jpg'
  );
});

test('buildOrganizedZipFileName and formatSavedFolderMessage produce readable labels', () => {
  assert.equal(
    buildOrganizedZipFileName({ customerName: 'Ramesh Patel', category: 'Videos' }),
    'Ramesh_Patel_Videos.zip'
  );
  assert.equal(
    formatSavedFolderMessage('android', 'CUBE/Ramesh Patel/Photos', 1),
    'Saved to Downloads/CUBE/Ramesh Patel/Photos'
  );
  assert.equal(
    formatSavedFolderMessage('android', 'CUBE/Ramesh Patel/Photos', 3),
    'Saved 3 files to Downloads/CUBE/Ramesh Patel/Photos'
  );
});
