import test from 'node:test';
import assert from 'node:assert/strict';
import type { Customer } from '../types/customer';
import {
  appendRejectionReasonToNotes,
  buildApprovedCustomerUpdate,
  buildRejectedCustomerUpdate,
  formatIndianDigits,
  parsePositiveRupeeAmount,
  parseStatusDecisionMeta,
} from './statusDecision';

function makeCustomer(overrides: Partial<Customer> = {}): Customer {
  return {
    id: 1,
    name: 'Demo Customer',
    mobile: '9999999999',
    address: 'Ahmedabad',
    loanType: 'Personal Loan',
    loanAmount: '5,00,000',
    photoUri: '',
    photos: '',
    documents: '',
    videos: '',
    notes: '',
    createdAt: 1700000000000,
    applicationDetails: JSON.stringify({ customerId: 'C-101' }),
    coApplicantsJson: '[]',
    status: 'Pending',
    ...overrides,
  };
}

test('formatIndianDigits and parsePositiveRupeeAmount sanitize and format rupee values cleanly', () => {
  assert.equal(parsePositiveRupeeAmount('₹ 8,50,000'), 850000);
  assert.equal(formatIndianDigits('850000'), '8,50,000');
  assert.equal(formatIndianDigits('0'), '');
  assert.equal(formatIndianDigits('abc'), '');
});

test('buildApprovedCustomerUpdate stores formatted approvedLoanAmount, sets Approved status, and clears stale rejectionReason', () => {
  const rejected = makeCustomer({
    status: 'Reject',
    applicationDetails: JSON.stringify({
      customerId: 'C-101',
      rejectionReason: 'Low CIBIL Score',
      rejectedAt: 1700000000100,
    }),
  });

  const approved = buildApprovedCustomerUpdate(rejected, '450000', 1700000000500);
  assert.equal(approved.status, 'Approved');

  const meta = parseStatusDecisionMeta(approved.applicationDetails);
  assert.equal(meta.approvedLoanAmount, '4,50,000');
  assert.equal(meta.approvedAt, 1700000000500);
  assert.equal(meta.rejectionReason, '');
  assert.equal(meta.rejectedAt, undefined);

  // Preserves other applicationDetails fields
  const raw = JSON.parse(approved.applicationDetails);
  assert.equal(raw.customerId, 'C-101');
});

test('buildApprovedCustomerUpdate rejects empty or zero amounts', () => {
  assert.throws(() => buildApprovedCustomerUpdate(makeCustomer(), ''), /valid approved loan amount/i);
  assert.throws(() => buildApprovedCustomerUpdate(makeCustomer(), '0'), /valid approved loan amount/i);
});

test('buildRejectedCustomerUpdate stores rejectionReason, appends to notes, and clears stale approvedLoanAmount', () => {
  const existing = makeCustomer({
    status: 'Approved',
    notes: 'Visited customer shop on Monday.',
    applicationDetails: JSON.stringify({
      approvedLoanAmount: '4,50,000',
      approvedAt: 1700000000500,
    }),
  });

  const rejected = buildRejectedCustomerUpdate(
    existing,
    '  Low CIBIL Score (590)  ',
    Date.UTC(2026, 11, 14)
  );
  assert.equal(rejected.status, 'Reject');

  const meta = parseStatusDecisionMeta(rejected.applicationDetails);
  assert.equal(meta.rejectionReason, 'Low CIBIL Score (590)');
  assert.equal(meta.approvedLoanAmount, '');

  assert.match(rejected.notes, /Visited customer shop on Monday\./);
  assert.match(rejected.notes, /\[Rejected — .*2026\]: Low CIBIL Score \(590\)/);
});

test('appendRejectionReasonToNotes does not duplicate identical trailing rejection reason', () => {
  const ts = Date.UTC(2026, 11, 14);
  const once = appendRejectionReasonToNotes('', 'Incomplete Documents', ts);
  const twice = appendRejectionReasonToNotes(once, 'Incomplete Documents', ts);
  assert.equal(once, twice);
});

test('appendRejectionReasonToNotes appends formatted paragraph to rich HTML notes without duplication', () => {
  const ts = Date.UTC(2026, 11, 14);
  const html = '<p><strong>Visited</strong> office.</p>';
  const once = appendRejectionReasonToNotes(html, 'Negative Verification', ts);
  assert.match(once, /^<p><strong>Visited<\/strong> office\.<\/p><p><strong>\[Rejected — .*2026\]:<\/strong> Negative Verification<\/p>$/);
  const twice = appendRejectionReasonToNotes(once, 'Negative Verification', ts);
  assert.equal(once, twice);
});
