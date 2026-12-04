import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PDF_PASSWORD_REASON,
  buildEditedPdfFileName,
  computePdfPageRotation,
  cssToPdfRotationDegrees,
  getPdfPasswordPromptMessage,
  isEncryptedPdfLibError,
  isPdfFile,
  isPdfPasswordError,
  needsUnicodeRasterization,
  stripPdfExtension,
} from './pdfEditorHelpers';

test('stripPdfExtension removes trailing .pdf case-insensitively without double-escape bugs', () => {
  assert.equal(stripPdfExtension('PAN_Card.pdf'), 'PAN_Card');
  assert.equal(stripPdfExtension('Aadhaar.PDF'), 'Aadhaar');
  assert.equal(stripPdfExtension('NoExtension'), 'NoExtension');
  assert.equal(stripPdfExtension('   '), 'Document');
});

test('buildEditedPdfFileName avoids double .pdf and duplicate suffixes', () => {
  assert.equal(buildEditedPdfFileName('LoanForm.pdf', 'edited'), 'LoanForm (Edited).pdf');
  assert.equal(buildEditedPdfFileName('LoanForm (Edited).pdf', 'edited'), 'LoanForm (Edited).pdf');
  assert.equal(buildEditedPdfFileName('Statement.PDF', 'extracted'), 'Statement_extracted.pdf');
  assert.equal(buildEditedPdfFileName('Statement_extracted.pdf', 'extracted'), 'Statement_extracted.pdf');
  assert.equal(buildEditedPdfFileName('KYC.pdf', 'merged'), 'KYC_merged.pdf');
});

test('isPdfFile detects PDFs by mime type or extension', () => {
  assert.equal(isPdfFile('doc.pdf'), true);
  assert.equal(isPdfFile('DOC.PDF'), true);
  assert.equal(isPdfFile('scan_file', 'application/pdf'), true);
  assert.equal(isPdfFile('photo.jpg', 'image/jpeg'), false);
});

test('cssToPdfRotationDegrees converts clockwise CSS angles to counter-clockwise pdf-lib angles', () => {
  assert.equal(cssToPdfRotationDegrees(0), 0);
  assert.equal(cssToPdfRotationDegrees(90), 270);
  assert.equal(cssToPdfRotationDegrees(30), 330);
  assert.equal(cssToPdfRotationDegrees(-45), 45);
});

test('computePdfPageRotation preserves intrinsic PDF page rotation when adding turns', () => {
  assert.equal(computePdfPageRotation(90, 90), 180);
  assert.equal(computePdfPageRotation(270, 90), 0);
  assert.equal(computePdfPageRotation(0, 90), 90);
});

test('needsUnicodeRasterization flags Gujarati/Hindi/emoji text so pdf-lib never crashes on WinAnsi', () => {
  assert.equal(needsUnicodeRasterization('Approved 123\nSigned'), false);
  assert.equal(needsUnicodeRasterization('મંજૂર - લોન ફોર્મ'), true);
  assert.equal(needsUnicodeRasterization('अनुमोदित'), true);
  assert.equal(needsUnicodeRasterization('₹ 1,00,000'), true);
});

test('getPdfPasswordPromptMessage distinguishes initial prompt from incorrect password retry', () => {
  assert.equal(getPdfPasswordPromptMessage(PDF_PASSWORD_REASON.NEED_PASSWORD), '');
  assert.match(getPdfPasswordPromptMessage(PDF_PASSWORD_REASON.INCORRECT_PASSWORD), /incorrect password/i);
});

test('isPdfPasswordError and isEncryptedPdfLibError detect password/encryption failures cleanly', () => {
  assert.equal(isPdfPasswordError({ name: 'PasswordException', code: 1, message: 'No password given' }), true);
  assert.equal(isPdfPasswordError({ name: 'PasswordException', code: 2, message: 'Incorrect Password' }), true);
  assert.equal(isPdfPasswordError(new Error('Invalid PDF structure')), false);
  assert.equal(
    isEncryptedPdfLibError(new Error('Input document to `PDFDocument.load` is encrypted.')),
    true
  );
  assert.equal(isEncryptedPdfLibError(new Error('Network failure')), false);
});
