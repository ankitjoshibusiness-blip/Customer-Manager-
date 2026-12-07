import test from 'node:test';
import assert from 'node:assert/strict';
import type { Customer } from '../types/customer';
import {
  computeMonthlyOverview,
  formatCompactInr,
  formatExactInr,
  parseLoanAmount,
  shiftMonth,
} from './monthlyOverview';

function makeCustomer(overrides: Partial<Customer>): Customer {
  return {
    id: 1,
    name: 'Test Customer',
    mobile: '9876543210',
    address: 'Rajula',
    loanType: 'Home Loan',
    loanAmount: '0',
    photoUri: '',
    photos: '[]',
    documents: '[]',
    videos: '[]',
    notes: '',
    createdAt: new Date(2026, 11, 5).getTime(), // Dec 5, 2026
    applicationDetails: '{}',
    coApplicantsJson: '[]',
    status: 'Pending',
    ...overrides,
  };
}

test('parseLoanAmount parses Indian formatted currency strings cleanly', () => {
  assert.equal(parseLoanAmount('16,50,000'), 1650000);
  assert.equal(parseLoanAmount('₹20,00,000'), 2000000);
  assert.equal(parseLoanAmount('450000'), 450000);
  assert.equal(parseLoanAmount(''), 0);
  assert.equal(parseLoanAmount('N/A'), 0);
});

test('formatCompactInr and formatExactInr format Indian currency accurately', () => {
  assert.equal(formatCompactInr(0), '₹0');
  assert.equal(formatCompactInr(8500), '₹8,500');
  assert.equal(formatCompactInr(45000), '₹45K');
  assert.equal(formatCompactInr(1650000), '₹16.5L');
  assert.equal(formatCompactInr(2000000), '₹20L');
  assert.equal(formatCompactInr(12500000), '₹1.25Cr');
  assert.equal(formatExactInr(3650000), '₹36,50,000');
});

test('shiftMonth handles year rollovers in both directions', () => {
  assert.deepEqual(shiftMonth(2026, 0, -1), { year: 2025, monthIndex: 11 });
  assert.deepEqual(shiftMonth(2026, 11, 1), { year: 2027, monthIndex: 0 });
  assert.deepEqual(shiftMonth(2026, 5, -1), { year: 2026, monthIndex: 4 });
});

test('computeMonthlyOverview aggregates disbursed, pending, and rejected amounts strictly for selected month', () => {
  const customers: Customer[] = [
    makeCustomer({ id: 1, loanAmount: '16,50,000', status: 'Approved', createdAt: new Date(2026, 11, 2).getTime() }),
    makeCustomer({ id: 2, loanAmount: '8,50,000', status: 'Pending', createdAt: new Date(2026, 11, 4).getTime() }),
    makeCustomer({ id: 3, loanAmount: '20,00,000', status: 'Reject', createdAt: new Date(2026, 11, 6).getTime() }),
    // Previous month customer should not be counted in December
    makeCustomer({ id: 4, loanAmount: '12,00,000', status: 'Approved', createdAt: new Date(2026, 10, 20).getTime() }),
  ];

  const dec = computeMonthlyOverview(customers, 2026, 11);
  assert.equal(dec.totalFiles, 3);
  assert.equal(dec.overallCustomerCount, 4);
  assert.equal(dec.totalAmount, 4500000);
  assert.equal(dec.disbursedAmount, 1650000);
  assert.equal(dec.disbursedCount, 1);
  assert.equal(dec.pendingAmount, 850000);
  assert.equal(dec.pendingCount, 1);
  assert.equal(dec.rejectedAmount, 2000000);
  assert.equal(dec.rejectedCount, 1);
  assert.ok(Math.abs(dec.disbursedPct + dec.pendingPct + dec.rejectedPct - 100) < 0.001);

  const nov = computeMonthlyOverview(customers, 2026, 10);
  assert.equal(nov.totalFiles, 1);
  assert.equal(nov.disbursedAmount, 1200000);
  assert.equal(nov.pendingAmount, 0);
  assert.equal(nov.rejectedAmount, 0);
});
