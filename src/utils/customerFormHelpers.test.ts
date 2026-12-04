import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasCoApplicantContent,
  isMarriedStatus,
  MARITAL_STATUS_OPTIONS,
  normalizeSpouseName,
} from './customerFormHelpers';

test('isMarriedStatus returns true only when marital status is Married', () => {
  assert.equal(isMarriedStatus('Married'), true);
  assert.equal(isMarriedStatus(' married '), true);
  assert.equal(isMarriedStatus('Unmarried'), false);
  assert.equal(isMarriedStatus('Divorced'), false);
  assert.equal(isMarriedStatus('Widowed'), false);
  assert.equal(isMarriedStatus(''), false);
  assert.equal(isMarriedStatus(undefined), false);
});

test('normalizeSpouseName retains spouse name only when married and clears it otherwise', () => {
  assert.equal(normalizeSpouseName('Married', '  Meera Patel  '), 'Meera Patel');
  assert.equal(normalizeSpouseName('Unmarried', 'Meera Patel'), '');
  assert.equal(normalizeSpouseName('Divorced', 'Meera Patel'), '');
  assert.equal(normalizeSpouseName('', 'Meera Patel'), '');
});

test('MARITAL_STATUS_OPTIONS includes Married and Unmarried choices', () => {
  assert.ok(MARITAL_STATUS_OPTIONS.includes('Married'));
  assert.ok(MARITAL_STATUS_OPTIONS.includes('Unmarried'));
});

test('hasCoApplicantContent detects co-applicants with family or business fields filled', () => {
  assert.equal(
    hasCoApplicantContent({
      name: '',
      mobile: '',
      formattedAddress: '',
      email: '',
      fatherName: '',
      motherName: '',
      spouseName: '',
      businessName: '',
      businessAddress: '',
    }),
    false
  );
  assert.equal(
    hasCoApplicantContent({
      name: '',
      mobile: '',
      formattedAddress: '',
      email: '',
      motherName: 'Kanta Ben',
    }),
    true
  );
  assert.equal(
    hasCoApplicantContent({
      name: '',
      mobile: '',
      formattedAddress: '',
      email: '',
      businessName: 'Patel Traders',
    }),
    true
  );
});
