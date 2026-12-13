import React from 'react';
import { Camera, Trash2, Upload, UserRound } from 'lucide-react';
import { getCustomerInitials } from '../utils/customerFilter';

export interface PersonPhotoUploadCardProps {
  /** Role title, e.g. "Applicant Photo" or "Co-applicant 1 Photo" */
  title: string;
  /** Whether this slot is currently the primary Applicant */
  isPrimary: boolean;
  /** Person's typed name (used for crisp initials fallback & alt text) */
  personName?: string;
  /** Stored media URI for the photo (empty string if none) */
  photoUri: string;
  /** Resolved blob/object URL for previewing the photo */
  photoUrl?: string;
  /** Open the upload/crop modal (default gallery/dropzone mode) */
  onUploadClick: () => void;
  /** Open the upload/crop modal directly in live camera mode */
  onCameraClick: () => void;
  /** Remove the currently uploaded photo */
  onRemoveClick: () => void;
}

export const PersonPhotoUploadCard: React.FC<PersonPhotoUploadCardProps> = ({
  title,
  isPrimary,
  personName,
  photoUri,
  photoUrl,
  onUploadClick,
  onCameraClick,
  onRemoveClick,
}) => {
  const hasPhoto = Boolean(photoUri);
  const trimmedName = (personName || '').trim();
  const initials = trimmedName ? getCustomerInitials(trimmedName) : '';

  return (
    <div
      data-testid="form-person-photo-card"
      data-photo-uri={photoUri}
      className="rounded-2xl border border-[#E4E7EC] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="flex items-center gap-3.5 min-w-0">
        {/* Interactive Circular Portrait Preview */}
        <button
          type="button"
          onClick={onUploadClick}
          aria-label={hasPhoto ? `Change ${title.toLowerCase()}` : `Upload ${title.toLowerCase()}`}
          className="relative shrink-0 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2 rounded-full"
        >
          <span
            className={`w-16 h-16 sm:w-[68px] sm:h-[68px] rounded-full overflow-hidden flex items-center justify-center transition-all duration-150 ${
              hasPhoto && photoUrl
                ? 'bg-[#0F172A] ring-2 ring-[#0F766E]/25 ring-offset-2 ring-offset-white'
                : 'bg-[#F8FAFC] border-[1.5px] border-dashed border-[#CBD5E1] group-hover:border-[#0F766E] group-hover:bg-[#F0FDFA]/60'
            }`}
          >
            {hasPhoto && photoUrl ? (
              <img
                src={photoUrl}
                alt={trimmedName || title}
                className="w-full h-full object-cover"
              />
            ) : initials ? (
              <span
                className={`text-base font-bold tracking-tight ${
                  isPrimary ? 'text-[#0F766E]' : 'text-[#475467]'
                }`}
              >
                {initials}
              </span>
            ) : (
              <UserRound
                className={`w-7 h-7 transition-colors ${
                  isPrimary
                    ? 'text-[#0F766E]/75 group-hover:text-[#0F766E]'
                    : 'text-[#94A3B8] group-hover:text-[#0F766E]'
                }`}
                strokeWidth={1.75}
              />
            )}

            {/* Subtle hover overlay on desktop */}
            <span className="absolute inset-0 rounded-full bg-[#0F172A]/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity duration-150">
              <Camera className="w-4 h-4 text-white" />
            </span>
          </span>

          {/* Crisp corner camera affordance */}
          <span
            aria-hidden="true"
            className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[#0F766E] text-white border-2 border-white shadow-sm flex items-center justify-center group-hover:bg-[#115E59] transition-colors duration-150"
          >
            <Camera className="w-3 h-3" />
          </span>
        </button>

        {/* Clean Title + Quiet Unboxed Metadata */}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-[#0F172A] leading-tight truncate">{title}</p>
          <p className="text-xs text-[#667085] mt-1 leading-snug">
            {hasPhoto ? (
              <>
                <span className="font-semibold text-[#0F766E]">Photo ready</span>
                <span aria-hidden="true" className="mx-1.5 text-[#CBD5E1]">
                  ·
                </span>
                <span>
                  {isPrimary
                    ? 'Shown on profile & dashboard'
                    : 'Shown on profile & when set as Applicant'}
                </span>
              </>
            ) : (
              <>
                <span>1:1 portrait</span>
                <span aria-hidden="true" className="mx-1.5 text-[#CBD5E1]">
                  ·
                </span>
                <span>
                  {isPrimary
                    ? 'Shown on profile & dashboard'
                    : 'Shown when set as Applicant'}
                </span>
              </>
            )}
          </p>
        </div>
      </div>

      {/* Tactile 44px Touch Action Bar */}
      <div className="mt-3.5 pt-3 border-t border-[#F2F4F7] flex items-center gap-2">
        <button
          type="button"
          data-testid="form-edit-photo-btn"
          onClick={onUploadClick}
          className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors duration-150 ${
            hasPhoto
              ? 'border border-[#D0D5DD] bg-[#F8FAFC] hover:bg-[#F0FDFA] hover:border-[#0F766E]/40 text-[#0F172A]'
              : 'border border-[#0F766E]/25 bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 text-[#0F766E]'
          }`}
        >
          <Upload className="w-4 h-4 shrink-0" />
          <span>{hasPhoto ? 'Change' : 'Upload Photo'}</span>
        </button>

        <button
          type="button"
          data-testid="form-camera-photo-btn"
          onClick={onCameraClick}
          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F8FAFC] hover:border-[#0F766E]/40 text-xs font-semibold text-[#0F172A] whitespace-nowrap transition-colors duration-150"
        >
          <Camera className="w-4 h-4 shrink-0 text-[#0F766E]" />
          <span>Camera</span>
        </button>

        {hasPhoto && (
          <button
            type="button"
            data-testid="form-remove-photo-btn"
            onClick={onRemoveClick}
            aria-label="Remove photo"
            title="Remove photo"
            className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] inline-flex items-center justify-center transition-colors duration-150 shrink-0"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
};
