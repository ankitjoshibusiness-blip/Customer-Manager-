import React, { useRef } from 'react';
import { Camera, CheckCircle2, CreditCard, FileText, Loader2, Upload, X } from 'lucide-react';

export type QuickIdDocType = 'aadhaar' | 'pan';

export interface QuickIdUploadStatus {
  kind: 'success' | 'info' | 'error';
  message: string;
}

export interface QuickIdUploadPanelProps {
  /** Role label shown in panel header, e.g. "Applicant" or "Co-applicant 1" */
  roleLabel: string;
  /** Number of Aadhaar files already saved for this person slot */
  aadhaarUploadedCount: number;
  /** Number of PAN files already saved for this person slot */
  panUploadedCount: number;
  /** Active scanning/uploading document type, or null if idle */
  busyDoc: QuickIdDocType | null;
  /** Latest OCR/upload status banner */
  status: QuickIdUploadStatus | null;
  onDismissStatus: () => void;
  onOpenScanner: (docType: QuickIdDocType) => void;
  onFilesSelected: (docType: QuickIdDocType, files: FileList | null) => Promise<void>;
}

export const QuickIdUploadPanel: React.FC<QuickIdUploadPanelProps> = ({
  roleLabel,
  aadhaarUploadedCount,
  panUploadedCount,
  busyDoc,
  status,
  onDismissStatus,
  onOpenScanner,
  onFilesSelected,
}) => {
  const aadhaarInputRef = useRef<HTMLInputElement>(null);
  const panInputRef = useRef<HTMLInputElement>(null);

  const isBusy = busyDoc !== null;

  return (
    <section
      data-testid="form-id-upload-bar"
      aria-label="Quick ID Scan and Auto-Fill"
      className="rounded-2xl border border-[#E4E7EC] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5"
    >
      {/* Hidden File Inputs */}
      <input
        ref={aadhaarInputRef}
        type="file"
        accept="image/*,application/pdf"
        multiple
        data-testid="form-upload-aadhaar-input"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files;
          void onFilesSelected('aadhaar', files).finally(() => {
            e.target.value = '';
          });
        }}
      />
      <input
        ref={panInputRef}
        type="file"
        accept="image/*,application/pdf"
        data-testid="form-upload-pan-input"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files;
          void onFilesSelected('pan', files).finally(() => {
            e.target.value = '';
          });
        }}
      />

      {/* Clean Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-[#0F172A] leading-tight">
            Quick ID Upload &amp; Auto-Fill
          </h3>
          <p className="text-xs text-[#667085] mt-0.5 leading-snug">
            Scan or upload front &amp; back together (PDF or images)
          </p>
        </div>
        <span className="text-xs font-semibold text-[#0F766E] shrink-0 pt-0.5">
          {roleLabel}
        </span>
      </div>

      {/* Unified Aadhaar Card + PAN Card Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Merged Aadhaar Card (Front & Back) */}
        <div
          data-testid="form-id-row-aadhaar"
          className="rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] p-3.5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
                aadhaarUploadedCount > 0 || busyDoc === 'aadhaar'
                  ? 'bg-[#F0FDFA] border-[#0F766E]/20 text-[#0F766E]'
                  : 'bg-white border-[#E4E7EC] text-[#0F766E]'
              }`}
            >
              {busyDoc === 'aadhaar' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : aadhaarUploadedCount > 0 ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <CreditCard className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-[#0F172A] leading-tight">Aadhaar Card</p>
              <p className="text-xs text-[#667085] mt-1 leading-snug">
                {busyDoc === 'aadhaar' ? (
                  <span className="font-semibold text-[#0F766E]">
                    Scanning Name, Aadhaar No. &amp; PIN…
                  </span>
                ) : aadhaarUploadedCount > 0 ? (
                  <>
                    <span className="font-semibold text-[#0F766E]">
                      {aadhaarUploadedCount} {aadhaarUploadedCount === 1 ? 'file' : 'files'} saved
                    </span>
                    <span aria-hidden="true" className="mx-1.5 text-[#CBD5E1]">
                      ·
                    </span>
                    <span>Front &amp; Back</span>
                  </>
                ) : (
                  <>
                    <span>Front &amp; Back</span>
                    <span aria-hidden="true" className="mx-1.5 text-[#CBD5E1]">
                      ·
                    </span>
                    <span>Name, Aadhaar No. &amp; PIN</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="form-scan-aadhaar-btn"
              disabled={isBusy}
              onClick={() => onOpenScanner('aadhaar')}
              aria-label="Scan Aadhaar Card"
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#0F766E]/25 bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 text-xs font-semibold text-[#0F766E] whitespace-nowrap transition-colors duration-150 disabled:opacity-55"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>Scanner</span>
            </button>
            <button
              type="button"
              data-testid="form-upload-aadhaar-btn"
              disabled={isBusy}
              onClick={() => aadhaarInputRef.current?.click()}
              aria-label="Upload Aadhaar Card file"
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F8FAFC] hover:border-[#0F766E]/40 text-xs font-semibold text-[#0F172A] whitespace-nowrap transition-colors duration-150 disabled:opacity-55"
            >
              <Upload className="w-4 h-4 shrink-0 text-[#475467]" />
              <span>Upload</span>
            </button>
          </div>
        </div>

        {/* PAN Card */}
        <div
          data-testid="form-id-row-pan"
          className="rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] p-3.5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
                panUploadedCount > 0 || busyDoc === 'pan'
                  ? 'bg-[#F0FDFA] border-[#0F766E]/20 text-[#0F766E]'
                  : 'bg-white border-[#E4E7EC] text-[#334155]'
              }`}
            >
              {busyDoc === 'pan' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : panUploadedCount > 0 ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-[#0F172A] leading-tight">PAN Card</p>
              <p className="text-xs text-[#667085] mt-1 leading-snug">
                {busyDoc === 'pan' ? (
                  <span className="font-semibold text-[#0F766E]">
                    Fetching Father&apos;s Name…
                  </span>
                ) : panUploadedCount > 0 ? (
                  <>
                    <span className="font-semibold text-[#0F766E]">
                      {panUploadedCount} {panUploadedCount === 1 ? 'file' : 'files'} saved
                    </span>
                    <span aria-hidden="true" className="mx-1.5 text-[#CBD5E1]">
                      ·
                    </span>
                    <span>Father&apos;s Name</span>
                  </>
                ) : (
                  <span>Auto-fills Father&apos;s Name</span>
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="form-scan-pan-btn"
              disabled={isBusy}
              onClick={() => onOpenScanner('pan')}
              aria-label="Scan PAN Card"
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#0F766E]/25 bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 text-xs font-semibold text-[#0F766E] whitespace-nowrap transition-colors duration-150 disabled:opacity-55"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>Scanner</span>
            </button>
            <button
              type="button"
              data-testid="form-upload-pan-btn"
              disabled={isBusy}
              onClick={() => panInputRef.current?.click()}
              aria-label="Upload PAN Card file"
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F8FAFC] hover:border-[#0F766E]/40 text-xs font-semibold text-[#0F172A] whitespace-nowrap transition-colors duration-150 disabled:opacity-55"
            >
              <Upload className="w-4 h-4 shrink-0 text-[#475467]" />
              <span>Upload</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline OCR Feedback Banner */}
      {status && (
        <div
          data-testid="form-id-upload-status"
          className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-xs font-medium ${
            status.kind === 'success'
              ? 'bg-[#F0FDFA] border border-[#99F6E4] text-[#115E59]'
              : status.kind === 'error'
                ? 'bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]'
                : 'bg-[#F8FAFC] border border-[#E2E8F0] text-[#475467]'
          }`}
        >
          <span>{status.message}</span>
          <button
            type="button"
            onClick={onDismissStatus}
            className="p-1 rounded-lg opacity-75 hover:opacity-100 shrink-0"
            aria-label="Dismiss status"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </section>
  );
};
