import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNotesStats,
  htmlNotesToPlainText,
  isEmptyRichNotes,
  isRichNotesHtml,
  normalizeNotesForEditor,
  plainTextNotesToHtml,
  sanitizeNotesForStorage,
  sanitizeNotesHtml,
} from './notesFormatting';

test('sanitizeNotesHtml preserves formatting tags and safe inline styles while stripping XSS vectors', () => {
  const dirty =
    '<p style="text-align: center; color: #0F766E; background-color: #FEF08A; position: fixed;" onclick="alert(1)">' +
    '<strong>Approved</strong> <em>Customer</em> <u>Note</u> ' +
    '<script>evil()</script><img src="x" onerror="hack()" />' +
    '<span style="background-image: url(javascript:alert(1)); font-size: 18px; font-weight: bold; font-style: italic;">Safe</span>' +
    '</p>';

  const clean = sanitizeNotesHtml(dirty);
  assert.doesNotMatch(clean, /script|onclick|onerror|img|position|javascript/i);
  assert.match(clean, /<strong>Approved<\/strong>/);
  assert.match(clean, /<em>Customer<\/em>/);
  assert.match(clean, /<u>Note<\/u>/);
  assert.match(clean, /text-align: center/);
  assert.match(clean, /color: #0F766E/);
  assert.match(clean, /background-color: #FEF08A/);
  assert.match(clean, /font-size: 18px/);
  assert.match(clean, /font-weight: bold/);
  assert.match(clean, /font-style: italic/);
});

test('sanitizeNotesHtml converts legacy browser <font> tags to clean <span> styles', () => {
  const legacy = '<font color="#B91C1C" size="5">Urgent Follow-up</font>';
  const clean = sanitizeNotesHtml(legacy);
  assert.equal(
    clean,
    '<span style="color: #B91C1C; font-size: 18px">Urgent Follow-up</span>'
  );
});

test('plainTextNotesToHtml and normalizeNotesForEditor preserve line breaks for legacy plain text notes', () => {
  const plain = 'Line one & <details>\nLine two\n\nSecond paragraph';
  assert.equal(isRichNotesHtml(plain), false);

  const html = plainTextNotesToHtml(plain);
  assert.equal(
    html,
    '<p>Line one &amp; &lt;details&gt;<br>Line two</p><p>Second paragraph</p>'
  );

  assert.equal(normalizeNotesForEditor(plain), html);
  assert.equal(normalizeNotesForEditor('   '), '');
});

test('htmlNotesToPlainText cleanly formats headings, alignment blocks, bullet lists, numbered lists, and checklists', () => {
  const rich = [
    '<h2>Loan Follow-up</h2>',
    '<p style="text-align: center"><strong>Verified</strong> shop address &amp; docs.</p>',
    '<ul><li>PAN copy checked</li><li>Bank statement ok</li></ul>',
    '<ol><li>Call guarantor</li><li>Collect signed ECS</li></ol>',
    '<ul data-checklist="true"><li><label><input type="checkbox" checked> <span>KYC Complete</span></label></li><li><label><input type="checkbox"> <span>Site Photo</span></label></li></ul>',
    '<hr>',
  ].join('');

  const text = htmlNotesToPlainText(rich);
  assert.equal(
    text,
    [
      'Loan Follow-up',
      '',
      'Verified shop address & docs.',
      '',
      '• PAN copy checked',
      '• Bank statement ok',
      '',
      '1. Call guarantor',
      '2. Collect signed ECS',
      '',
      '[x] KYC Complete',
      '[ ] Site Photo',
      '',
      '---',
    ].join('\n')
  );
});

test('isEmptyRichNotes and sanitizeNotesForStorage treat empty markup as empty string while preserving non-empty divider or text', () => {
  assert.equal(isEmptyRichNotes('<p><br></p><div>  &nbsp; </div>'), true);
  assert.equal(sanitizeNotesForStorage('<p><br></p>'), '');
  assert.equal(isEmptyRichNotes('<hr>'), false);
  assert.equal(isEmptyRichNotes('<p><strong>Call back</strong></p>'), false);
});

test('getNotesStats counts words and characters accurately from rich HTML notes', () => {
  const stats = getNotesStats('<p><strong>Customer</strong> called today.<br>Approved <em>4,50,000</em>.</p>');
  assert.equal(stats.words, 5);
  assert.equal(stats.chars, 'Customer called today.\nApproved 4,50,000.'.length);
});
