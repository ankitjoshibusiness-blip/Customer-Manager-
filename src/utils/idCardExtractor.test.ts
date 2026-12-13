import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeAadhaarQrPayload } from './aadhaarQrDecoder';
import {
  collectIdentityDocUrisForPerson,
  extractAadhaarNumber,
  extractIndianPinCode,
  extractPanNumber,
  filterAadhaarDetailsForSide,
  formatAadhaarNumber,
  formatPanNumber,
  isGarbledOcrToken,
  isValidVerhoeff,
  mergeAadhaarDetails,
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

describe('idCardExtractor (redesigned 3-field Aadhaar OCR)', () => {
  it('formats Aadhaar and PAN numbers consistently', () => {
    expect(formatAadhaarNumber('234567891238')).toBe('2345 6789 1238');
    expect(formatAadhaarNumber('xxxx-xxxx-1234')).toBe('XXXX XXXX 1234');
    expect(formatPanNumber('abcpp 1234f')).toBe('ABCPP1234F');
  });

  it('extracts valid Aadhaar and PAN numbers while ignoring VIDs and invalid candidates', () => {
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

  it('parseAadhaarDetailsFromText extracts strictly Name, Aadhaar Number, and PIN Code', () => {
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

    expect(parsed).toEqual({
      name: 'KISHORBHAI HARIBHAI MEHTA',
      aadhaarNumber: validAadhaar,
      pinCode: '365560',
    });
    expect(Object.keys(parsed).sort()).toEqual(['aadhaarNumber', 'name', 'pinCode']);
  });

  it('handles bilingual Gujarati + English single-PDF Aadhaar without leaking regional noise', () => {
    const validAadhaar = makeValidAadhaar('45678912345');
    const bilingualSinglePdf = `
      ભારત સરકાર
      Government of India
      યુનિક આઇડેન્ટિફિકેશન ઓથોરિટી ઓફ ઇન્ડિયા
      Unique Identification Authority of India
      મહેશભાઈ કાનજીભાઈ પટેલ
      MAHESHBHAI KANJIBHAI PATEL
      જન્મ તારીખ / DOB: 18/07/1991
      પુરુષ / MALE
      ${validAadhaar}
      સરનામું:
      ૧૪, શાસ્ત્રી નગર, સ્ટેશન રોડ,
      રાજુલા, અમરેલી,
      ગુજરાત - ૩૬૫૫૬૦
      Address:
      S/O: Kanjibhai Patel,
      14, Shastri Nagar, Station Road,
      Rajula, Amreli,
      Gujarat - 365560
      1947 help@uidai.gov.in
    `;

    const parsed = parseAadhaarDetailsFromText(bilingualSinglePdf);
    expect(parsed).toEqual({
      name: 'MAHESHBHAI KANJIBHAI PATEL',
      aadhaarNumber: validAadhaar,
      pinCode: '365560',
    });
  });

  it('extracts Name with leading photo-border artifacts, dot-separated Aadhaar, and OCR-repaired PIN code', () => {
    const validAadhaar = makeValidAadhaar('34567891234');
    const dotSeparated = validAadhaar.replace(/\s+/g, '.');
    const ocrSample = `
      Government of India
      | Prakashbhai Devjibhai Parmar "aaa aaa
      D08: 12.06.1985
      Ma1e
      ${dotSeparated}

      Address:
      S/O: Devjibhai Parmar
      12, Patel Society, Station Road
      Botad, Gujarat - 364 71O
    `;
    const parsed = parseAadhaarDetailsFromText(ocrSample);
    expect(parsed).toEqual({
      name: 'Prakashbhai Devjibhai Parmar',
      aadhaarNumber: validAadhaar,
      pinCode: '364710',
    });
  });

  it('repairs OCR lookalike digits in Verhoeff-valid Aadhaar numbers and extracts Name above date/gender without DOB label', () => {
    const validAadhaar = makeValidAadhaar('23456789123');
    const noisyNumber = validAadhaar.replace(' ', '  ').replace('1', 'I');
    const ocrFront = `
      Government of India
      Ankitbhai Rameshbhai Joshi
      15/08/1992
      MALE
      ${noisyNumber}
    `;
    const parsed = parseAadhaarDetailsFromText(ocrFront);
    expect(parsed.aadhaarNumber).toBe(validAadhaar);
    expect(parsed.name).toBe('Ankitbhai Rameshbhai Joshi');
    expect(parsed.pinCode).toBeUndefined();
  });

  it('extractIndianPinCode ignores VIDs, Aadhaar numbers, enrollment IDs, and mobile numbers', () => {
    const validAadhaar = makeValidAadhaar('54321678901');
    expect(
      extractIndianPinCode(
        `VID: 9123 4567 8901 2345\nEnrolment: 1234/56789/12345\nMobile: 9825011223\n${validAadhaar}`
      )
    ).toBeNull();
    expect(extractIndianPinCode('Gujarat - 364 71O')).toBe('364710');
    expect(extractIndianPinCode('PIN Code: 380015')).toBe('380015');
    expect(extractIndianPinCode('ગુજરાત - ૩૬૫૫૬૦')).toBe('365560');
  });

  it('rejects garbled OCR tokens and never mistakes back-side street lines for a person name', () => {
    expect(isGarbledOcrToken('r Het]: well ofl etsl')).toBe(true);
    expect(isGarbledOcrToken('Aes rObiv')).toBe(true);
    expect(isGarbledOcrToken('Shastri Nagar')).toBe(false);

    const backOnly = `
      Unique Identification Authority of India
      Address:
      S/O: Haribhai Patel
      14, Shastri Nagar, Station Road
      Botad, Gujarat - 364710
    `;
    const parsed = parseAadhaarDetailsFromText(backOnly);
    expect(parsed.name).toBeUndefined();
    expect(parsed.pinCode).toBe('364710');
  });

  it('decodes legacy XML Aadhaar QR codes into strictly Name, Aadhaar Number, and PIN Code', async () => {
    const validAadhaar = makeValidAadhaar('23456789123');
    const uidDigits = validAadhaar.replace(/\s/g, '');
    const xml = `<PrintLetterBarcodeData uid="${uidDigits}" name="ANKITBHAI JOSHI" gender="M" yob="1992" co="S/O: Rameshbhai Joshi" house="05" street="Paliyad Road" loc="Shastri Nagar" vtc="Botad" po="Botad" dist="Botad" subdist="Botad" state="Gujarat" pc="364710" />`;

    const decoded = await decodeAadhaarQrPayload(xml);
    expect(decoded).toEqual({
      name: 'ANKITBHAI JOSHI',
      aadhaarNumber: validAadhaar,
      pinCode: '364710',
    });
  });

  it('decodes modern GZIP-compressed BigInt UIDAI Secure QR V2 payload and merges full Aadhaar number from OCR', async () => {
    const fields = [
      'V2',
      '0',
      '432120230101120000123',
      'MAHESHBHAI PATEL',
      '18-07-1991',
      'M',
      'S/O Kanjibhai Patel',
      'Botad',
      'Near Bus Stand',
      '05',
      'Station Road',
      '364710',
      'Botad',
      'Gujarat',
      'Shastri Nagar',
      'Botad',
      'Botad',
    ];
    const parts: Buffer[] = [];
    for (const f of fields) {
      parts.push(Buffer.from(f, 'latin1'));
      parts.push(Buffer.from([0xff]));
    }
    const rawStream = Buffer.concat(parts);
    const gzipped = gzipSync(rawStream);
    const bigIntDecimal = BigInt(`0x${gzipped.toString('hex')}`).toString(10);

    const decoded = await decodeAadhaarQrPayload(bigIntDecimal);
    expect(decoded).toEqual({
      name: 'MAHESHBHAI PATEL',
      aadhaarNumber: 'XXXX XXXX 4321',
      pinCode: '364710',
    });

    const fullAadhaar = makeValidAadhaar('23456789432');
    const merged = mergeAadhaarDetails(decoded, {
      name: 'NOISY OCR NAME',
      aadhaarNumber: fullAadhaar,
      pinCode: '364710',
    });
    expect(merged).toEqual({
      name: 'MAHESHBHAI PATEL',
      aadhaarNumber: fullAadhaar,
      pinCode: '364710',
    });
  });

  it('filterAadhaarDetailsForSide strictly returns Name & Aadhaar No. for front, and only PIN Code for back', () => {
    const validAadhaar = makeValidAadhaar('23456789123');
    const full = {
      name: 'RAMESHBHAI PATEL',
      aadhaarNumber: validAadhaar,
      pinCode: '364710',
    };

    expect(filterAadhaarDetailsForSide(full, 'aadhaar_front')).toEqual({
      name: 'RAMESHBHAI PATEL',
      aadhaarNumber: validAadhaar,
    });
    expect(filterAadhaarDetailsForSide(full, 'aadhaar_back')).toEqual({
      pinCode: '364710',
    });
    expect(filterAadhaarDetailsForSide(full, 'aadhaar')).toEqual(full);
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

    const bilingualPan = `
      INCOME TAX DEPARTMENT
      GOVT. OF INDIA
      ABCPP1234F
      नाम / Name
      ANKITBHAI JOSHI
      पिता का नाम / Father's Name
      RAMESHBHAI JOSHI
      12/04/1992
    `;

    const parsedBilingual = parsePanDetailsFromText(bilingualPan);
    expect(parsedBilingual.fatherName).toBe('RAMESHBHAI JOSHI');
  });
});
