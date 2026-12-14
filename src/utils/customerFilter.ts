import type { Customer, CustomerStatus } from '../types/customer';
import { getTaggedApplicantSummary } from './swapApplicant';

export type CustomerStatusFilter = 'All' | CustomerStatus;

export const DEFAULT_STATUS_FILTER: CustomerStatusFilter = 'Pending';

export const STATUS_FILTER_TABS: CustomerStatusFilter[] = [
  'Pending',
  'Approved',
  'Reject',
  'All',
];

export function normalizeCustomerStatus(status: string | undefined): CustomerStatus {
  const s = (status || '').trim().toLowerCase();
  if (s === 'approved') return 'Approved';
  if (s === 'reject' || s === 'rejected') return 'Reject';
  return 'Pending';
}

export function filterCustomers(
  customers: Customer[],
  search: string,
  statusFilter: CustomerStatusFilter
): Customer[] {
  const q = search.trim().toLowerCase();
  return customers.filter((c) => {
    if (statusFilter !== 'All' && normalizeCustomerStatus(c.status) !== statusFilter) {
      return false;
    }
    if (!q) return true;
    const tagged = getTaggedApplicantSummary(c);
    return (
      c.name.toLowerCase().includes(q) ||
      c.mobile.toLowerCase().includes(q) ||
      tagged.name.toLowerCase().includes(q) ||
      tagged.mobile.toLowerCase().includes(q) ||
      (c.loanType || '').toLowerCase().includes(q)
    );
  });
}

export function getCustomerInitials(name: string): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatLoanAmountDisplay(raw: string | undefined): string {
  const cleaned = (raw || '').replace(/[^\d.]/g, '');
  if (!cleaned) return 'Amount not set';
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return `₹${raw?.trim()}`;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(num));
}
