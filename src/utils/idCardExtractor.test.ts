import test from 'node:test';
import assert from 'node:assert/strict';
import {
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

test('parseAadhaarDetailsFromText extracts name, father name, Aadhaar number, and structured address', () => {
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

  assert.equal(parsed.name, 'KISHORBHAI HARIBHAI MEHTA');
  assert.equal(parsed.fatherName, 'Haribhai Mehta');
  assert.equal(parsed.aadhaarNumber, validAadhaar);
  assert.equal(parsed.mobile, '9825011223');
  assert.equal(parsed.address?.houseNo, '14');
  assert.equal(parsed.address?.street, 'Shastri Nagar, Station Road');
  assert.equal(parsed.address?.villageCity, 'Rajula');
  assert.equal(parsed.address?.district, 'Amreli');
  assert.equal(parsed.address?.state, 'Gujarat');
  assert.equal(parsed.address?.pinCode, '365560');
});

test('parseAadhaarDetailsFromText extracts spouse name for W/O and labeled district/taluka', () => {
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

  assert.equal(parsed.name, 'SEETABEN PATEL');
  assert.equal(parsed.spouseName, 'Rameshbhai Patel');
  assert.equal(parsed.aadhaarNumber, validAadhaar);
  assert.equal(parsed.address?.houseNo, 'Plot No 22');
  assert.equal(parsed.address?.street, 'Patel Chowk');
  assert.equal(parsed.address?.villageCity, 'Mahuva');
  assert.equal(parsed.address?.taluka, 'Mahuva');
  assert.equal(parsed.address?.district, 'Bhavnagar');
  assert.equal(parsed.address?.state, 'Gujarat');
  assert.equal(parsed.address?.pinCode, '364290');
});

test('parsePanDetailsFromText extracts PAN number, name, and father name', () => {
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
  assert.equal(parsedLabeled.panNumber, 'ABCPP1234F');
  assert.equal(parsedLabeled.name, 'RAMESHBHAI PATEL');
  assert.equal(parsedLabeled.fatherName, 'HARIBHAI PATEL');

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
  assert.equal(parsedClassic.panNumber, 'FGHPS5678K');
  assert.equal(parsedClassic.name, 'SEETABEN PATEL');
  assert.equal(parsedClassic.fatherName, 'NARANBHAI DESAI');
});
