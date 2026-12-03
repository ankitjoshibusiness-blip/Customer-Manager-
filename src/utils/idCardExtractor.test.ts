import { describe, expect, it } from 'vitest';
import {
  collectIdentityDocUrisForPerson,
  extractAadhaarNumber,
  extractPanNumber,
  formatAadhaarNumber,
  formatPanNumber,
  isValidVerhoeff,
} from './idCardExtractor';

describe('idCardExtractor', () => {
  it('validates UIDAI Verhoeff checksums accurately', () => {
    expect(isValidVerhoeff('234123412346')).toBe(true);
    expect(isValidVerhoeff('234123412345')).toBe(false);
    expect(isValidVerhoeff('')).toBe(false);
  });

  it('extracts a checksum-valid Aadhaar and ignores VID and enrolment IDs', () => {
    const sample = `
      Government of India
      Enrollment No: 1234/56789/12345
      VID : 9123 4567 8901 2345
      Your Aadhaar No. : 2341 2341 2346
      Mobile: 9876543210
    `;
    expect(extractAadhaarNumber(sample)).toBe('2341 2341 2346');
  });

  it('rejects checksum-invalid 12-digit numbers even near Aadhaar text', () => {
    expect(extractAadhaarNumber('Aadhaar Number: 2341 2341 2345')).toBeNull();
  });

  it('normalizes Gujarati and Devanagari numerals before Aadhaar validation', () => {
    const gujarati = '૨૩૪૧ ૨૩૪૧ ૨૩૪૬';
    const devanagari = '२३४१ २३४१ २३४६';
    expect(extractAadhaarNumber(`આધાર નંબર: ${gujarati}`)).toBe('2341 2341 2346');
    expect(extractAadhaarNumber(`आधार संख्या: ${devanagari}`)).toBe('2341 2341 2346');
  });

  it('preserves masked Aadhaar when only masked digits are present', () => {
    expect(extractAadhaarNumber('Aadhaar Number: XXXX XXXX 4821')).toBe('XXXX XXXX 4821');
  });

  it('extracts PAN with a recognized entity code', () => {
    expect(extractPanNumber('INCOME TAX DEPARTMENT\\nPAN: ABCPP1234F')).toBe('ABCPP1234F');
  });

  it('rejects PAN candidates with an unrecognized entity code', () => {
    expect(extractPanNumber('PAN: ABCXQ1234F')).toBeNull();
  });

  it('extracts PAN numbers with OCR spaces', () => {
    expect(extractPanNumber('Permanent Account Number: BXZPK 7821 M')).toBe('BXZPK7821M');
  });

  it('formats Aadhaar and PAN values', () => {
    expect(formatAadhaarNumber('234123412346')).toBe('2341 2341 2346');
    expect(formatAadhaarNumber('xxxx-xxxx-9876')).toBe('XXXX XXXX 9876');
    expect(formatPanNumber(' abcpp-1234f ')).toBe('ABCPP1234F');
  });

  it('collects identity document URIs separately for each applicant', () => {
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
    expect(collectIdentityDocUrisForPerson(checklist, 0).aadhaarUris).toEqual(['idb://orig1', 'idb://masked1']);
    expect(collectIdentityDocUrisForPerson(checklist, 0).panUris).toEqual(['idb://pan1']);
    expect(collectIdentityDocUrisForPerson(checklist, 1).panUris).toEqual(['idb://co_pan']);
  });
});
