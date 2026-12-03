import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectIdentityDocUrisForPerson,
  extractAadhaarNumber,
  extractPanNumber,
  formatAadhaarNumber,
  formatPanNumber,
  isValidVerhoeff,
} from './idCardExtractor.ts';

describe('idCardExtractor', () => {
  it('validates UIDAI Verhoeff checksums accurately', () => {
    // 234123412346 is a known Verhoeff-valid 12-digit sequence
    assert.equal(isValidVerhoeff('234123412346'), true);
    assert.equal(isValidVerhoeff('234123412345'), false);
    assert.equal(isValidVerhoeff(''), false);
  });

  it('extracts Verhoeff-valid Aadhaar numbers and ignores 16-digit VIDs and enrollment IDs', () => {
    const sample = `
      Government of India
      Enrollment No: 1234/56789/12345
      VID : 9123 4567 8901 2345
      Your Aadhaar No. : 2341 2341 2346
      Mobile: 9876543210
    `;
    assert.equal(extractAadhaarNumber(sample), '2341 2341 2346');
  });

  it('ignores 12-digit bank account numbers that fail Verhoeff when not near Aadhaar text', () => {
    const sample = `
      Bank Statement
      Account Number: 501001234561
      IFSC: HDFC0001234
    `;
    assert.equal(extractAadhaarNumber(sample), null);
  });

  it('falls back to masked Aadhaar when only a masked card is available', () => {
    const sample = `
      Unique Identification Authority of India
      Aadhaar Number: XXXX XXXX 4821
    `;
    assert.equal(extractAadhaarNumber(sample), 'XXXX XXXX 4821');
  });

  it('extracts valid Indian PAN numbers and prioritizes individual PANs near keywords', () => {
    const sample = `
      INCOME TAX DEPARTMENT
      GOVT. OF INDIA
      Permanent Account Number Card
      ABCDE1234F
      Name: RAJESH PATEL
    `;
    assert.equal(extractPanNumber(sample), 'ABCDE1234F');
  });

  it('extracts PAN numbers even with OCR spaces between groups', () => {
    const sample = `
      INCOME TAX DEPARTMENT
      Permanent Account Number
      BXZPK 7821 M
    `;
    assert.equal(extractPanNumber(sample), 'BXZPK7821M');
  });

  it('formats Aadhaar and PAN inputs cleanly', () => {
    assert.equal(formatAadhaarNumber('234123412346'), '2341 2341 2346');
    assert.equal(formatAadhaarNumber('xxxx-xxxx-9876'), 'XXXX XXXX 9876');
    assert.equal(formatPanNumber(' abcpk-1234f '), 'ABCPK1234F');
  });

  it('collects Aadhaar and PAN URIs per person and puts unmasked Aadhaar before masked Aadhaar', () => {
    const checklist = {
      person_0: {
        'files_cat_0_Aadhaar Card': [
          { uri: 'idb://masked1', name: 'Aadhaar_Masked.pdf', source: 'Aadhaar Masking' },
          { uri: 'idb://orig1', name: 'Aadhaar_Original.pdf', source: 'Imported' },
        ],
        'files_cat_0_PAN Card': [
          { uri: 'idb://pan1', name: 'PAN.pdf', source: 'Imported' },
        ],
      },
      person_1: {
        'files_cat_0_PAN Card': [
          { uri: 'idb://co_pan', name: 'CoApplicant_PAN.jpg', source: 'Imported' },
        ],
      },
    };

    const applicant = collectIdentityDocUrisForPerson(checklist, 0);
    assert.deepEqual(applicant.aadhaarUris, ['idb://orig1', 'idb://masked1']);
    assert.deepEqual(applicant.panUris, ['idb://pan1']);

    const coApplicant = collectIdentityDocUrisForPerson(checklist, 1);
    assert.deepEqual(coApplicant.aadhaarUris, []);
    assert.deepEqual(coApplicant.panUris, ['idb://co_pan']);
  });
});
