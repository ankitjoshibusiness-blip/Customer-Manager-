import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPhoneCallHref,
  formatNameWithSalutation,
  GENDER_OPTIONS,
  getDefaultGenderForSalutation,
  getRelationshipGroupLabel,
  hasCoApplicantContent,
  isEmbeddedInIframe,
  isLegacyAndroidWebViewWithoutDialer,
  isMarriedStatus,
  MARITAL_STATUS_OPTIONS,
  normalizeDialablePhone,
  normalizeMaritalStatus,
  normalizeSpouseName,
  RELATIONSHIP_GROUPS,
  RELATIONSHIP_OPTIONS,
  SALUTATION_OPTIONS,
  tryNativeDialerBridge,
} from './customerFormHelpers';

test('isMarriedStatus returns true only when marital status is Married', () => {
  assert.equal(isMarriedStatus('Married'), true);
  assert.equal(isMarriedStatus(' married '), true);
  assert.equal(isMarriedStatus('Unmarried'), false);
  assert.equal(isMarriedStatus('Widow'), false);
  assert.equal(isMarriedStatus('Widowed'), false);
  assert.equal(isMarriedStatus(''), false);
  assert.equal(isMarriedStatus(undefined), false);
});

test('normalizeSpouseName retains spouse name only when married and clears it otherwise', () => {
  assert.equal(normalizeSpouseName('Married', '  Meera Patel  '), 'Meera Patel');
  assert.equal(normalizeSpouseName('Unmarried', 'Meera Patel'), '');
  assert.equal(normalizeSpouseName('Widow', 'Meera Patel'), '');
  assert.equal(normalizeSpouseName('', 'Meera Patel'), '');
});

test('SALUTATION_OPTIONS, GENDER_OPTIONS, and MARITAL_STATUS_OPTIONS contain required selections', () => {
  assert.deepEqual([...SALUTATION_OPTIONS], ['Mr.', 'Miss', 'Mrs.']);
  assert.deepEqual([...GENDER_OPTIONS], ['Male', 'Female']);
  assert.deepEqual([...MARITAL_STATUS_OPTIONS], ['Married', 'Unmarried', 'Widow']);
  assert.equal(normalizeMaritalStatus('Widowed'), 'Widow');
  assert.equal(normalizeMaritalStatus('Single'), 'Unmarried');
  assert.equal(normalizeMaritalStatus('Married'), 'Married');
});

test('RELATIONSHIP_OPTIONS includes Son, Sister, Daughter, Aunt, Grand Mother, Grand Father in clean groups', () => {
  const required = ['Self', 'Husband', 'Wife', 'Father', 'Mother', 'Son', 'Daughter', 'Brother', 'Sister', 'Grand Father', 'Grand Mother', 'Uncle', 'Aunt', 'Cousin', 'Friend', 'Other'];
  for (const rel of required) {
    assert.ok(RELATIONSHIP_OPTIONS.includes(rel), `Missing relationship: ${rel}`);
  }
  assert.equal(RELATIONSHIP_GROUPS.length, 4);
  assert.equal(getRelationshipGroupLabel('Son'), 'Parents & Children');
  assert.equal(getRelationshipGroupLabel('Grand Mother'), 'Siblings & Grandparents');
  assert.equal(getRelationshipGroupLabel('Aunt'), 'Extended Family & Other');
});

test('salutation helpers map default gender and avoid duplicate name prefixes', () => {
  assert.equal(getDefaultGenderForSalutation('Mr.'), 'Male');
  assert.equal(getDefaultGenderForSalutation('Miss'), 'Female');
  assert.equal(getDefaultGenderForSalutation('Mrs.'), 'Female');
  assert.equal(getDefaultGenderForSalutation(''), '');
  assert.equal(formatNameWithSalutation('Aarav Mehta', 'Mr.'), 'Mr. Aarav Mehta');
  assert.equal(formatNameWithSalutation('Mr. Aarav Mehta', 'Mr.'), 'Mr. Aarav Mehta');
  assert.equal(formatNameWithSalutation('Meera Shah', ''), 'Meera Shah');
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

test('buildPhoneCallHref and normalizeDialablePhone sanitize phone numbers cleanly', () => {
  assert.equal(buildPhoneCallHref('9876543210'), 'tel:9876543210');
  assert.equal(buildPhoneCallHref('+91 98765-43210'), 'tel:+919876543210');
  assert.equal(buildPhoneCallHref('(0261) 245-6789'), 'tel:02612456789');
  assert.equal(buildPhoneCallHref('9876543210 / 9811122233'), 'tel:9876543210');
  assert.equal(normalizeDialablePhone('+91 98765 43210, 9123456789'), '+919876543210');
  assert.equal(buildPhoneCallHref(''), null);
  assert.equal(buildPhoneCallHref('   '), null);
  assert.equal(buildPhoneCallHref('N/A'), null);
  assert.equal(buildPhoneCallHref('12'), null);
  assert.equal(buildPhoneCallHref(undefined), null);
});

test('tryNativeDialerBridge invokes Android bridge when available and falls back otherwise', () => {
  let dialed: string | null = null;
  const handled = tryNativeDialerBridge('+91 98765-43210', {
    AndroidDialer: {
      openDialer: (phone) => {
        dialed = phone;
        return true;
      },
    },
  });
  assert.equal(handled, true);
  assert.equal(dialed, '+919876543210');

  assert.equal(tryNativeDialerBridge('9876543210', {}), false);
  assert.equal(tryNativeDialerBridge('', { AndroidDialer: { openDialer: () => true } }), false);
});

test('isEmbeddedInIframe and isLegacyAndroidWebViewWithoutDialer classify runtime accurately', () => {
  const sameWin = {};
  assert.equal(isEmbeddedInIframe({ self: sameWin, top: sameWin }), false);
  assert.equal(isEmbeddedInIframe({ self: {}, top: {} }), true);

  assert.equal(isLegacyAndroidWebViewWithoutDialer({}), false);
  assert.equal(isLegacyAndroidWebViewWithoutDialer({ AndroidDownloader: {} }), true);
  assert.equal(
    isLegacyAndroidWebViewWithoutDialer({
      AndroidDownloader: {},
      AndroidDialer: { openDialer: () => true },
    }),
    false
  );
});
