import test from 'node:test';
import assert from 'node:assert/strict';
import type { Customer } from '../types/customer';
import {
  DEFAULT_STATUS_FILTER,
  STATUS_FILTER_TABS,
  filterCustomers,
  formatLoanAmountDisplay,
  getCustomerInitials,
  normalizeCustomerStatus,
} from './customerFilter';

const sampleCustomers: Customer[] = [
  {
    id: 1,
    name: 'Rajesh Patel',
    mobile: '9825044120',
    address: 'Surat',
    loanType: 'Home Loan',
    loanAmount: '450000',
    photoUri: '',
    photos: '',
    documents: '',
    videos: '',
    notes: '',
    createdAt: 1,
    applicationDetails: '{}',
    coApplicantsJson: '[]',
    status: 'Approved',
  },
  {
    id: 2,
    name: 'Meera Shah',
    mobile: '9898112233',
    address: 'Vadodara',
    loanType: 'Business Loan',
    loanAmount: '250000',
    photoUri: '',
    photos: '',
    documents: '',
    videos: '',
    notes: '',
    createdAt: 2,
    applicationDetails: '{}',
    coApplicantsJson: '[]',
    status: 'Pending',
  },
  {
    id: 3,
    name: 'Vikram Desai',
    mobile: '9724001122',
    address: 'Rajkot',
    loanType: 'Vehicle Loan',
    loanAmount: '180000',
    photoUri: '',
    photos: '',
    documents: '',
    videos: '',
    notes: '',
    createdAt: 3,
    applicationDetails: '{}',
    coApplicantsJson: '[]',
    status: 'Reject',
  },
];

test('normalizeCustomerStatus maps variants cleanly', () => {
  assert.equal(normalizeCustomerStatus('Approved'), 'Approved');
  assert.equal(normalizeCustomerStatus('rejected'), 'Reject');
  assert.equal(normalizeCustomerStatus('Reject'), 'Reject');
  assert.equal(normalizeCustomerStatus(''), 'Pending');
});

test('filterCustomers filters by status and search query', () => {
  assert.equal(filterCustomers(sampleCustomers, '', 'All').length, 3);
  assert.equal(filterCustomers(sampleCustomers, '', 'Approved').length, 1);
  assert.equal(filterCustomers(sampleCustomers, '', 'Pending')[0].name, 'Meera Shah');
  assert.equal(filterCustomers(sampleCustomers, '9724', 'All')[0].name, 'Vikram Desai');
  assert.equal(filterCustomers(sampleCustomers, 'home', 'Approved').length, 1);
  assert.equal(filterCustomers(sampleCustomers, 'home', 'Pending').length, 0);
});

test('getCustomerInitials handles full, single, and empty names', () => {
  assert.equal(getCustomerInitials('Rajesh Patel'), 'RP');
  assert.equal(getCustomerInitials('Meera'), 'ME');
  assert.equal(getCustomerInitials('   '), 'CM');
});

test('formatLoanAmountDisplay formats INR cleanly and handles empty input', () => {
  assert.equal(formatLoanAmountDisplay('450000'), '₹4,50,000');
  assert.equal(formatLoanAmountDisplay('12,00,000'), '₹12,00,000');
  assert.equal(formatLoanAmountDisplay(''), 'Amount not set');
});

test('STATUS_FILTER_TABS orders Pending first, Approved second, Reject second-last, All last, with Pending default', () => {
  assert.deepEqual(STATUS_FILTER_TABS, ['Pending', 'Approved', 'Reject', 'All']);
  assert.equal(DEFAULT_STATUS_FILTER, 'Pending');
});
