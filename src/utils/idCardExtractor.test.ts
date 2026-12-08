import { describe, expect, it } from 'vitest';
import {
  collectIdentityDocUrisForPerson,
  extractAadhaarNumber,
  extractPanNumber,
  formatAadhaarNumber,
  formatPanNumber,
  isValidVerhoeff,
  parseAadhaarDetailsFromText,
  parsePanDetailsFromText,
} from './idCardExtractor';

// Helper to find a deterministic Verhoeff-valid 12-digit Aadhaar number for fixtures
function makeValidAadhaar(prefix11: string): string {
  for (let d = 0; d <= 9; d++) {
    const candidate = `${prefix11}${d}`;
    if (isValidVerhoeff(candidate)) {
      return `${candidate.slice(0, 4)} ${candidate.slice(4, 8)} ${candidate.slice(8, 12)}`;
    }
  }
  throw new Error('Could not build valid Aadhaar fixture');
}

describe('idCardExtractor', () => {
  it('formats Aadhaar and PAN numbers consistently', () => {
    expect(formatAadhaarNumber('234567891238')).toBe('2345 6789 1238');
    expect(formatAadhaarNumber('xxxx-xxxx-1234')).toBe('XXXX XXXX 1234');
    expect(formatPanNumber('abcpp 1234f')).toBe('ABCPP1234F');
  });

  it('extracts valid Aadhaar and PAN numbers while ignoring invalid candidates', () => {
    const validAadhaar = makeValidAadhaar('23456789123');
    expect(extractAadhaarNumber(`VID: 9123 4567 8901 2345\nYour Aadhaar: ${validAadhaar}`)).toBe(
      validAadhaar
    );
    expect(extractAadhaarNumber('Masked copy XXXX XXXX 4321')).toBe('XXXX XXXX 4321');
    expect(extractPanNumber('Income Tax Department\nABCPP1234F')).toBe('ABCPP1234F');
    expect(extractPanNumber('Not a valid entity code: ABCDE1234F')).toBeNull();
  });

  it('prioritizes unmasked Aadhaar files before masked copies for a person', () => {
    const docs = collectIdentityDocUrisForPerson(
      {
        person_0: {
          'files_Aadhaar Card': [
            { uri: 'media:masked', name: 'aadhaar_Masked.pdf', source: 'Masked Aadhaar' },
            { uri: 'media:orig', name: 'aadhaar_front.jpg', source: 'Imported' },
          ],
          'files_PAN Card': [{ uri: 'media:pan', name: 'pan.jpg', source: 'Imported' }],
        },
      },
      0
    );

    expect(docs.aadhaarUris).toEqual(['media:orig', 'media:masked']);
    expect(docs.panUris).toEqual(['media:pan']);
  });

  it('parseAadhaarDetailsFromText extracts name, father name, Aadhaar number, and structured address', () => {
    const validAadhaar = makeValidAadhaar('23456789123');
    const sampleText = `
      Government of India
      Unique Identification Authority of India
      KISHORBHAI HARIBHAI MEHTA
      DOB: 12/05/1988
      MALE
      ${validAadhaar}
      Address:
      S/O: Haribhai Mehta,
      14, Shastri Nagar, Station Road,
      Rajula, Amreli,
      Gujarat - 365560
      Mobile: 9825011223
    `;

    const parsed = parseAadhaarDetailsFromText(sampleText);

    expect(parsed.name).toBe('KISHORBHAI HARIBHAI MEHTA');
    expect(parsed.fatherName).toBe('Haribhai Mehta');
    expect(parsed.aadhaarNumber).toBe(validAadhaar);
    expect(parsed.mobile).toBe('9825011223');
    expect(parsed.address?.houseNo).toBe('14');
    expect(parsed.address?.street).toBe('Shastri Nagar, Station Road');
    expect(parsed.address?.villageCity).toBe('Rajula');
    expect(parsed.address?.district).toBe('Amreli');
    expect(parsed.address?.state).toBe('Gujarat');
    expect(parsed.address?.pinCode).toBe('365560');
  });

  it('parseAadhaarDetailsFromText extracts spouse name for W/O and labeled district/taluka', () => {
    const validAadhaar = makeValidAadhaar('54321678901');
    const sampleText = `
      To
      SEETABEN PATEL
      W/O Rameshbhai Patel
      Plot No 22, Patel Chowk
      VTC: Mahuva
      Taluka: Mahuva
      District: Bhavnagar
      Gujarat 364290
      ${validAadhaar}
    `;

    const parsed = parseAadhaarDetailsFromText(sampleText);

    expect(parsed.name).toBe('SEETABEN PATEL');
    expect(parsed.spouseName).toBe('Rameshbhai Patel');
    expect(parsed.aadhaarNumber).toBe(validAadhaar);
    expect(parsed.address?.houseNo).toBe('Plot No 22');
    expect(parsed.address?.street).toBe('Patel Chowk');
    expect(parsed.address?.villageCity).toBe('Mahuva');
    expect(parsed.address?.taluka).toBe('Mahuva');
    expect(parsed.address?.district).toBe('Bhavnagar');
    expect(parsed.address?.state).toBe('Gujarat');
    expect(parsed.address?.pinCode).toBe('364290');
  });

  it('parsePanDetailsFromText extracts PAN number, name, and father name', () => {
    const labeledPan = `
      INCOME TAX DEPARTMENT
      GOVT. OF INDIA
      Permanent Account Number Card
      ABCPP1234F
      Name
      RAMESHBHAI PATEL
      Father's Name
      HARIBHAI PATEL
      15/08/1985
    `;

    const parsedLabeled = parsePanDetailsFromText(labeledPan);
    expect(parsedLabeled.panNumber).toBe('ABCPP1234F');
    expect(parsedLabeled.name).toBe('RAMESHBHAI PATEL');
    expect(parsedLabeled.fatherName).toBe('HARIBHAI PATEL');

    const classicPan = `
      INCOME TAX DEPARTMENT
      GOVT. OF INDIA
      SEETABEN PATEL
      NARANBHAI DESAI
      01/03/1990
      Permanent Account Number
      FGHPS5678K
    `;

    const parsedClassic = parsePanDetailsFromText(classicPan);
    expect(parsedClassic.panNumber).toBe('FGHPS5678K');
    expect(parsedClassic.name).toBe('SEETABEN PATEL');
    expect(parsedClassic.fatherName).toBe('NARANBHAI DESAI');
  });
});
