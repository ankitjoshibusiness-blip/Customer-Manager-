import type { Customer } from '../types/customer';
import { normalizeCustomerStatus } from './customerFilter';
import { parseStatusDecisionMeta } from './statusDecision';

export interface MonthlyOverviewMetrics {
  year: number;
  monthIndex: number; // 0-11
  totalAmount: number;
  totalFiles: number;
  disbursedAmount: number;
  disbursedCount: number;
  pendingAmount: number;
  pendingCount: number;
  rejectedAmount: number;
  rejectedCount: number;
  overallCustomerCount: number;
  disbursedPct: number;
  pendingPct: number;
  rejectedPct: number;
}

export function parseLoanAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^\d.]/g, '');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num);
}

export function formatExactInr(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
}

function formatCompactDecimal(value: number, maxDecimals: number): string {
  const fixed = value.toFixed(maxDecimals);
  return fixed.replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
}

/**
 * Formats INR in compact Indian notation (K / L / Cr) so 3-column mobile metric
 * tiles stay crisp on a single line without wrapping or truncation.
 */
export function formatCompactInr(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  if (safe === 0) return '₹0';
  if (safe >= 10_000_000) {
    return `₹${formatCompactDecimal(safe / 10_000_000, 2)}Cr`;
  }
  if (safe >= 100_000) {
    return `₹${formatCompactDecimal(safe / 100_000, 2)}L`;
  }
  if (safe >= 10_000) {
    return `₹${formatCompactDecimal(safe / 1_000, 1)}K`;
  }
  return formatExactInr(safe);
}

export function shiftMonth(
  year: number,
  monthIndex: number,
  delta: number
): { year: number; monthIndex: number } {
  const totalMonths = year * 12 + monthIndex + delta;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonthIndex = ((totalMonths % 12) + 12) % 12;
  return { year: nextYear, monthIndex: nextMonthIndex };
}

export function formatMonthLabel(year: number, monthIndex: number, locale = 'en-IN'): string {
  const d = new Date(year, monthIndex, 1);
  return new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' }).format(d);
}

export function computeMonthlyOverview(
  customers: Customer[],
  year: number,
  monthIndex: number
): MonthlyOverviewMetrics {
  let disbursedAmount = 0;
  let disbursedCount = 0;
  let pendingAmount = 0;
  let pendingCount = 0;
  let rejectedAmount = 0;
  let rejectedCount = 0;

  for (const customer of customers) {
    if (!customer.createdAt) continue;
    const dt = new Date(customer.createdAt);
    if (dt.getFullYear() !== year || dt.getMonth() !== monthIndex) continue;

    const status = normalizeCustomerStatus(customer.status);
    const decisionMeta = parseStatusDecisionMeta(customer.applicationDetails);
    const amount =
      status === 'Approved' && decisionMeta.approvedLoanAmount
        ? parseLoanAmount(decisionMeta.approvedLoanAmount) || parseLoanAmount(customer.loanAmount)
        : parseLoanAmount(customer.loanAmount);

    if (status === 'Approved') {
      disbursedAmount += amount;
      disbursedCount += 1;
    } else if (status === 'Reject') {
      rejectedAmount += amount;
      rejectedCount += 1;
    } else {
      pendingAmount += amount;
      pendingCount += 1;
    }
  }

  const totalAmount = disbursedAmount + pendingAmount + rejectedAmount;
  const totalFiles = disbursedCount + pendingCount + rejectedCount;

  let disbursedPct = 0;
  let pendingPct = 0;
  let rejectedPct = 0;

  if (totalAmount > 0) {
    disbursedPct = (disbursedAmount / totalAmount) * 100;
    pendingPct = (pendingAmount / totalAmount) * 100;
    rejectedPct = (rejectedAmount / totalAmount) * 100;
  } else if (totalFiles > 0) {
    disbursedPct = (disbursedCount / totalFiles) * 100;
    pendingPct = (pendingCount / totalFiles) * 100;
    rejectedPct = (rejectedCount / totalFiles) * 100;
  }

  return {
    year,
    monthIndex,
    totalAmount,
    totalFiles,
    disbursedAmount,
    disbursedCount,
    pendingAmount,
    pendingCount,
    rejectedAmount,
    rejectedCount,
    overallCustomerCount: customers.length,
    disbursedPct,
    pendingPct,
    rejectedPct,
  };
}
