import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PDF_PASSWORD_REASON,
  buildDownloadPdfFileName,
  buildEditedPdfFileName,
  computePdfPageRotation,
  computeRelativeRotationDegrees,
  cssToPdfRotationDegrees,
  getPdfPasswordPromptMessage,
  hasPdfEditorChanges,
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

test('hasPdfEditorChanges detects edits across annotations, rotations, deletions, and reordering', () => {
  const clean = {
    strokeCount: 0,
    textCount: 0,
    imageCount: 0,
    deletedPages: [] as number[],
    rotation: {} as Record<number, number>,
    pageOrder: [1, 2, 3],
  };
  assert.equal(hasPdfEditorChanges(clean), false);
  assert.equal(hasPdfEditorChanges({ ...clean, rotation: { 1: 360 } }), false);
  assert.equal(hasPdfEditorChanges({ ...clean, strokeCount: 1 }), true);
  assert.equal(hasPdfEditorChanges({ ...clean, textCount: 1 }), true);
  assert.equal(hasPdfEditorChanges({ ...clean, imageCount: 1 }), true);
  assert.equal(hasPdfEditorChanges({ ...clean, deletedPages: [2] }), true);
  assert.equal(hasPdfEditorChanges({ ...clean, rotation: { 1: 90 } }), true);
  assert.equal(hasPdfEditorChanges({ ...clean, pageOrder: [2, 1, 3] }), true);
});

test('buildDownloadPdfFileName preserves clean .pdf name when unedited and marks edited files', () => {
  assert.equal(buildDownloadPdfFileName('Aadhaar.pdf', false), 'Aadhaar.pdf');
  assert.equal(buildDownloadPdfFileName('Aadhaar', false), 'Aadhaar.pdf');
  assert.equal(buildDownloadPdfFileName('Aadhaar.pdf', true), 'Aadhaar (Edited).pdf');
  assert.equal(buildDownloadPdfFileName('', false), 'Document.pdf');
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

test('computeRelativeRotationDegrees rotates smoothly from top-right corner without initial jump', () => {
  // Center at (100, 100), top-right handle at (150, 50)
  // No pointer movement => stays at exact origin rotation (0 deg, no 45 deg jump)
  assert.equal(computeRelativeRotationDegrees(0, 100, 100, 150, 50, 150, 50), 0);
  assert.equal(computeRelativeRotationDegrees(30, 100, 100, 150, 50, 150, 50), 30);

  // Dragging 90 deg clockwise from top-right (150, 50) to bottom-right (150, 150)
  assert.equal(computeRelativeRotationDegrees(0, 100, 100, 150, 50, 150, 150), 90);
  assert.equal(computeRelativeRotationDegrees(15, 100, 100, 150, 50, 150, 150), 105);

  // Dragging 90 deg counter-clockwise from top-right (150, 50) to top-left (50, 50)
  assert.equal(computeRelativeRotationDegrees(0, 100, 100, 150, 50, 50, 50), 270);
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
