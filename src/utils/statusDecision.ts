import type { ApplicationDetails, Customer } from '../types/customer';
import { escapeHtml, htmlNotesToPlainText, isRichNotesHtml } from './notesFormatting';

export interface StatusDecisionMeta {
  approvedLoanAmount: string;
  rejectionReason: string;
  approvedAt?: number;
  rejectedAt?: number;
}

export const QUICK_REJECTION_REASONS: string[] = [
  'Low CIBIL Score',
  'Incomplete Documents',
  'Income Not Eligible',
  'Negative Verification',
  'Property Issue',
];

export function parseApplicationDetailsSafe(raw: string | undefined): ApplicationDetails {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ApplicationDetails) : {};
  } catch {
    return {};
  }
}

export function parseStatusDecisionMeta(applicationDetails: string | undefined): StatusDecisionMeta {
  const details = parseApplicationDetailsSafe(applicationDetails);
  return {
    approvedLoanAmount:
      typeof details.approvedLoanAmount === 'string' ? details.approvedLoanAmount.trim() : '',
    rejectionReason:
      typeof details.rejectionReason === 'string' ? details.rejectionReason.trim() : '',
    approvedAt: typeof details.approvedAt === 'number' ? details.approvedAt : undefined,
    rejectedAt: typeof details.rejectedAt === 'number' ? details.rejectedAt : undefined,
  };
}

export function parsePositiveRupeeAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const num = Number(digits);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num);
}

export function formatIndianDigits(raw: string | undefined): string {
  const amount = parsePositiveRupeeAmount(raw);
  if (amount <= 0) return '';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(amount);
}

export function formatDecisionDateLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function appendRejectionReasonToNotes(
  existingNotes: string | undefined,
  reason: string,
  timestamp = Date.now()
): string {
  const cleanReason = reason.trim();
  const base = (existingNotes || '').trim();
  if (!cleanReason) return base;

  const dateLabel = formatDecisionDateLabel(timestamp);
  const entry = `[Rejected — ${dateLabel}]: ${cleanReason}`;
  if (!base) return entry;

  // Avoid duplicating the exact same trailing rejection entry if saved repeatedly
  const plain = htmlNotesToPlainText(base);
  const lines = plain.split(/\r?\n/);
  const lastNonEmpty = [...lines].reverse().find((line) => line.trim().length > 0)?.trim() || '';
  if (lastNonEmpty === entry || lastNonEmpty.endsWith(`]: ${cleanReason}`)) {
    return base;
  }

  if (isRichNotesHtml(base)) {
    return `${base}<p><strong>[Rejected — ${escapeHtml(dateLabel)}]:</strong> ${escapeHtml(cleanReason)}</p>`;
  }

  return `${base}\n\n${entry}`;
}

export function buildApprovedCustomerUpdate(
  customer: Customer,
  rawApprovedAmount: string,
  now = Date.now()
): Customer {
  const formatted = formatIndianDigits(rawApprovedAmount);
  if (!formatted) {
    throw new Error('Please enter a valid approved loan amount.');
  }

  const details = parseApplicationDetailsSafe(customer.applicationDetails);
  const nextDetails: ApplicationDetails = {
    ...details,
    approvedLoanAmount: formatted,
    approvedAt: now,
  };
  delete nextDetails.rejectionReason;
  delete nextDetails.rejectedAt;

  return {
    ...customer,
    status: 'Approved',
    applicationDetails: JSON.stringify(nextDetails),
  };
}

export function buildRejectedCustomerUpdate(
  customer: Customer,
  rawReason: string,
  now = Date.now()
): Customer {
  const cleanReason = rawReason.trim();
  if (!cleanReason) {
    throw new Error('Please enter a rejection reason.');
  }

  const details = parseApplicationDetailsSafe(customer.applicationDetails);
  const nextDetails: ApplicationDetails = {
    ...details,
    rejectionReason: cleanReason,
    rejectedAt: now,
  };
  delete nextDetails.approvedLoanAmount;
  delete nextDetails.approvedAt;

  return {
    ...customer,
    status: 'Reject',
    applicationDetails: JSON.stringify(nextDetails),
    notes: appendRejectionReasonToNotes(customer.notes, cleanReason, now),
  };
}

export function buildPendingCustomerUpdate(customer: Customer): Customer {
  return {
    ...customer,
    status: 'Pending',
  };
}
