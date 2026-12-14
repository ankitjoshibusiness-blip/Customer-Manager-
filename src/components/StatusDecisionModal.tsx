import React, { useEffect, useState } from 'react';
import { CheckCircle2, IndianRupee, X, XCircle } from 'lucide-react';
import type { Customer } from '../types/customer';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
import { formatLoanAmountDisplay } from '../utils/customerFilter';
import {
  QUICK_REJECTION_REASONS,
  formatIndianDigits,
  parsePositiveRupeeAmount,
  parseStatusDecisionMeta,
} from '../utils/statusDecision';

export interface StatusDecisionRequest {
  customer: Customer;
  targetStatus: 'Approved' | 'Reject';
}

interface StatusDecisionModalProps {
  request: StatusDecisionRequest | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirmApprove: (customer: Customer, approvedAmount: string) => Promise<void> | void;
  onConfirmReject: (customer: Customer, reason: string) => Promise<void> | void;
}

export const StatusDecisionModal: React.FC<StatusDecisionModalProps> = ({
  request,
  busy = false,
  onCancel,
  onConfirmApprove,
  onConfirmReject,
}) => {
  const [amountInput, setAmountInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!request) return;
    const meta = parseStatusDecisionMeta(request.customer.applicationDetails);
    setError('');
    if (request.targetStatus === 'Approved') {
      const initialDigits = meta.approvedLoanAmount
        ? String(parsePositiveRupeeAmount(meta.approvedLoanAmount) || '')
        : '';
      setAmountInput(initialDigits);
      setReasonInput('');
    } else {
      setReasonInput(meta.rejectionReason || '');
      setAmountInput('');
    }
  }, [request]);

  useBackHandler(
    BACK_PRIORITY.MODAL,
    () => {
      if (!request) return false;
      if (!busy) onCancel();
      return true;
    },
    Boolean(request)
  );

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [request, busy, onCancel]);

  if (!request) return null;

  const { customer, targetStatus } = request;
  const isApprove = targetStatus === 'Approved';
  const requestedAmountNum = parsePositiveRupeeAmount(customer.loanAmount);
  const formattedPreview = formatIndianDigits(amountInput);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    if (isApprove) {
      const numeric = parsePositiveRupeeAmount(amountInput);
      if (numeric <= 0) {
        setError('Please enter the approved loan amount in ₹.');
        return;
      }
      setError('');
      await onConfirmApprove(customer, String(numeric));
      return;
    }

    const cleanReason = reasonInput.trim();
    if (!cleanReason) {
      setError('Please enter a reason for rejecting this file.');
      return;
    }
    setError('');
    await onConfirmReject(customer, cleanReason);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        data-testid={isApprove ? 'approve-loan-modal' : 'reject-reason-modal'}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl border border-[#E4E7EC] shadow-2xl overflow-hidden animate-modal-pop"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E4E7EC] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isApprove
                  ? 'bg-[#ECFDF5] text-[#047857]'
                  : 'bg-[#FEF2F2] text-[#B91C1C]'
              }`}
            >
              {isApprove ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <XCircle className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#0F172A] leading-snug">
                {isApprove ? 'Approve Loan File' : 'Reject Loan File'}
              </h3>
              <p className="text-xs text-[#667085] truncate mt-0.5">
                {customer.name}
                {customer.loanType ? ` · ${customer.loanType}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close status popup"
            className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {isApprove ? (
            <>
              {requestedAmountNum > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-[#667085]">Requested Loan Amount</p>
                    <p className="text-sm font-bold font-mono-nums text-[#0F172A]">
                      {formatLoanAmountDisplay(customer.loanAmount)}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="use-requested-amount-btn"
                    onClick={() => {
                      setAmountInput(String(requestedAmountNum));
                      setError('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white hover:border-[#0F766E] hover:text-[#0F766E] text-xs font-semibold text-[#344054] transition-colors whitespace-nowrap shrink-0"
                  >
                    Use same
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="approved-loan-amount-field"
                  className="block text-xs font-semibold text-[#344054]"
                >
                  Approved Loan Amount (₹)
                </label>
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#0F766E]"
                  >
                    <IndianRupee className="w-4 h-4" />
                  </span>
                  <input
                    id="approved-loan-amount-field"
                    data-testid="approved-amount-input"
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value.replace(/[^\d]/g, ''));
                      if (error) setError('');
                    }}
                    placeholder="Enter approved amount (e.g. 500000)"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-white text-sm font-semibold font-mono-nums text-[#0F172A] placeholder:font-sans placeholder:font-normal placeholder:text-[#98A2B3] focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15"
                  />
                </div>
                {formattedPreview && (
                  <p className="text-xs font-semibold font-mono-nums text-[#047857]">
                    Approved Amount: ₹{formattedPreview}
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#344054]">Quick Reasons</p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REJECTION_REASONS.map((preset) => {
                    const active = reasonInput.trim().toLowerCase() === preset.toLowerCase();
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setReasonInput(preset);
                          if (error) setError('');
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                          active
                            ? 'border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]'
                            : 'border-[#E4E7EC] bg-[#F8FAFC] text-[#475467] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reject-reason-field"
                  className="block text-xs font-semibold text-[#344054]"
                >
                  Rejection Reason
                </label>
                <textarea
                  id="reject-reason-field"
                  data-testid="reject-reason-input"
                  rows={3}
                  autoFocus
                  value={reasonInput}
                  onChange={(e) => {
                    setReasonInput(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Write the reason why this file is rejected…"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#B91C1C] focus:ring-2 focus:ring-[#B91C1C]/15 resize-none"
                />
                <p className="text-[11px] text-[#667085]">
                  This reason will be saved on the customer tile and added to Customer Notes.
                </p>
              </div>
            </>
          )}

          {error && (
            <p
              role="alert"
              className="text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2"
            >
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#E4E7EC] bg-[#FAFBFC] flex items-center justify-end gap-2.5 pb-safe">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#344054] transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="status-modal-save"
            disabled={busy}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold text-white transition-colors disabled:opacity-50 ${
              isApprove
                ? 'bg-[#0F766E] hover:bg-[#115E59]'
                : 'bg-[#B91C1C] hover:bg-[#991B1B]'
            }`}
          >
            {busy ? 'Saving…' : isApprove ? 'Save Approval' : 'Save Rejection'}
          </button>
        </div>
      </form>
    </div>
  );
};
