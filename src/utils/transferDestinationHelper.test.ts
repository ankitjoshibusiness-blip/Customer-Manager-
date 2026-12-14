import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTransferCtaLabel,
  filterTransferDestinations,
  groupTransferDestinations,
  type TransferDestinationOption,
} from './transferDestinationHelper';

const SAMPLE_OPTIONS: TransferDestinationOption[] = [
  {
    value: 'person_0::cat_0_Aadhaar Card',
    title: 'Aadhaar Card',
    subtitle: 'Demo Customer · Identity',
    groupId: 'person_0',
    groupLabel: 'Demo Customer (Applicant)',
    scopeId: 'customer',
    kind: 'person_doc',
  },
  {
    value: 'person_0::cat_0_PAN Card',
    title: 'PAN Card',
    subtitle: 'Demo Customer · Identity',
    groupId: 'person_0',
    groupLabel: 'Demo Customer (Applicant)',
    scopeId: 'customer',
    kind: 'person_doc',
  },
  {
    value: 'propertyDocuments::property_Sale Deed',
    title: 'Sale Deed',
    subtitle: 'Property Documents',
    groupId: 'property',
    groupLabel: 'Property Documents',
    scopeId: 'property',
    kind: 'property_doc',
  },
  {
    value: '__extraDocs::__root__',
    title: 'All Extra Documents',
    subtitle: 'Extra Docs library',
    groupId: 'extra',
    groupLabel: 'Extra Documents',
    scopeId: 'extra',
    kind: 'extra_doc',
  },
];

test('filterTransferDestinations excludes source value and filters by scope and search query', () => {
  const withoutSource = filterTransferDestinations(
    SAMPLE_OPTIONS,
    '',
    'all',
    'person_0::cat_0_Aadhaar Card'
  );
  assert.equal(withoutSource.length, 3);
  assert.ok(withoutSource.every((o) => o.value !== 'person_0::cat_0_Aadhaar Card'));

  const onlyExtra = filterTransferDestinations(SAMPLE_OPTIONS, '', 'extra');
  assert.equal(onlyExtra.length, 1);
  assert.equal(onlyExtra[0].value, '__extraDocs::__root__');

  const panMatch = filterTransferDestinations(SAMPLE_OPTIONS, 'pan', 'all');
  assert.equal(panMatch.length, 1);
  assert.equal(panMatch[0].title, 'PAN Card');

  const subtitleMatch = filterTransferDestinations(SAMPLE_OPTIONS, 'property', 'all');
  assert.equal(subtitleMatch.length, 1);
  assert.equal(subtitleMatch[0].title, 'Sale Deed');
});

test('groupTransferDestinations preserves order and groups items cleanly', () => {
  const groups = groupTransferDestinations(SAMPLE_OPTIONS);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].groupId, 'person_0');
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[1].groupId, 'property');
  assert.equal(groups[2].groupId, 'extra');
});

test('buildTransferCtaLabel produces clear action text for single and multiple items', () => {
  assert.equal(
    buildTransferCtaLabel('copy', 1, 'Document', 'Documents', SAMPLE_OPTIONS[1]),
    'Copy to PAN Card'
  );
  assert.equal(
    buildTransferCtaLabel('move', 3, 'Photo', 'Photos', SAMPLE_OPTIONS[3]),
    'Move 3 to All Extra Documents'
  );
  assert.equal(
    buildTransferCtaLabel('move', 1, 'Video', 'Videos', null),
    'Move Video'
  );
});
