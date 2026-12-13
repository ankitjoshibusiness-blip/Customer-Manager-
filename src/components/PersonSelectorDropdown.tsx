import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { getCustomerInitials } from '../utils/customerFilter';

export interface PersonSelectorOption {
  value: number;
  roleLabel: string;
  nameLabel: string | null;
  isPrimary: boolean;
  subtitle?: string;
  photoUrl?: string;
}

interface PersonSelectorDropdownProps {
  options: PersonSelectorOption[];
  value: number;
  onChange: (slotIdx: number) => void;
  testId: string;
  ariaLabel?: string;
  className?: string;
}

export const PersonSelectorDropdown: React.FC<PersonSelectorDropdownProps> = ({
  options,
  value,
  onChange,
  testId,
  ariaLabel = 'Select Applicant or Co-applicant',
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );
  const selectedOption = options[selectedIndex] ?? options[0];

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleAndroidBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('androidback', handleAndroidBack, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('androidback', handleAndroidBack, true);
    };
  }, [open]);

  if (!selectedOption) return null;

  const selectOption = (opt: PersonSelectorOption) => {
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIdx((selectedIndex + 1) % options.length);
      } else {
        setHighlightedIdx((prev) => (prev < 0 ? 0 : (prev + 1) % options.length));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIdx((selectedIndex - 1 + options.length) % options.length);
      } else {
        setHighlightedIdx((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setHighlightedIdx(0);
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setHighlightedIdx(options.length - 1);
    } else if ((event.key === 'Enter' || event.key === ' ') && open && highlightedIdx >= 0) {
      event.preventDefault();
      const target = options[highlightedIdx];
      if (target) selectOption(target);
    }
  };

  const renderAvatar = (opt: PersonSelectorOption) => {
    const labelForInitials = opt.nameLabel || opt.roleLabel;
    if (opt.photoUrl) {
      return (
        <span className="w-9 h-9 rounded-full shrink-0 overflow-hidden bg-[#F1F5F9] ring-1 ring-[#E2E8F0]">
          <img
            src={opt.photoUrl}
            alt={labelForInitials}
            className="w-full h-full object-cover"
          />
        </span>
      );
    }
    return (
      <span
        className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center text-xs font-bold tracking-tight ${
          opt.isPrimary
            ? 'bg-[#0F766E] text-white'
            : 'bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]'
        }`}
      >
        {getCustomerInitials(labelForInitials)}
      </span>
    );
  };

  const primaryTitle = selectedOption.nameLabel || selectedOption.roleLabel;

  return (
    <div
      ref={rootRef}
      className={`relative w-full sm:w-auto sm:min-w-[290px] sm:max-w-sm ${className}`}
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) setHighlightedIdx(selectedIndex);
            return next;
          });
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`w-full min-h-[56px] rounded-2xl border bg-white px-3.5 py-2.5 flex items-center gap-3 text-left transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:border-[#0F766E] focus-visible:ring-4 focus-visible:ring-[#0F766E]/12 ${
          open
            ? 'border-[#0F766E] ring-4 ring-[#0F766E]/10 shadow-[0_4px_14px_rgba(15,23,42,0.07)]'
            : 'border-[#E4E7EC] shadow-[0_1px_2px_rgba(15,23,42,0.05)] hover:border-[#CBD5E1] hover:bg-[#FCFDFE]'
        }`}
      >
        {renderAvatar(selectedOption)}

        <span className="min-w-0 flex-1 flex flex-col">
          <span className="text-sm font-semibold text-[#0F172A] truncate leading-snug">
            {primaryTitle}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs leading-tight min-w-0">
            <span
              className={`font-medium shrink-0 ${
                selectedOption.isPrimary ? 'text-[#0F766E]' : 'text-[#475467]'
              }`}
            >
              {selectedOption.roleLabel}
            </span>
            {selectedOption.subtitle && (
              <>
                <span aria-hidden="true" className="text-[#CBD5E1] shrink-0">
                  ·
                </span>
                <span className="text-[#667085] truncate">{selectedOption.subtitle}</span>
              </>
            )}
            {options.length > 1 && (
              <>
                <span aria-hidden="true" className="text-[#CBD5E1] shrink-0">
                  ·
                </span>
                <span className="text-[#94A3B8] tabular-nums shrink-0">
                  {selectedIndex + 1}/{options.length}
                </span>
              </>
            )}
          </span>
        </span>

        <span
          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-150 ${
            open ? 'bg-[#F0FDFA] text-[#0F766E]' : 'bg-[#F8FAFC] text-[#667085]'
          }`}
        >
          <ChevronDown
            className={`w-4 h-4 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          data-testid={`${testId}-menu`}
          className="absolute left-0 right-0 mt-2 z-30 rounded-2xl border border-[#E4E7EC] bg-white shadow-[0_16px_36px_-6px_rgba(15,23,42,0.14),0_4px_12px_-2px_rgba(15,23,42,0.06)] overflow-hidden animate-menu-pop origin-top"
        >
          <div className="px-3.5 py-2 bg-[#F8FAFC] border-b border-[#EEF2F6] flex items-center justify-between">
            <span className="text-xs font-medium text-[#475467]">Switch member</span>
            <span className="text-xs text-[#667085] tabular-nums">
              {options.length} {options.length === 1 ? 'member' : 'members'}
            </span>
          </div>

          <div className="p-1.5 max-h-64 overflow-y-auto space-y-0.5">
            {options.map((opt, idx) => {
              const isSelected = opt.value === selectedOption.value;
              const isHighlighted = idx === highlightedIdx;
              const optionTitle = opt.nameLabel || opt.roleLabel;
              return (
                <button
                  key={`${testId}-opt-${opt.value}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`${testId}-option-${opt.value}`}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => selectOption(opt)}
                  className={`w-full min-h-[52px] px-2.5 py-2 rounded-xl flex items-center gap-3 text-left transition-colors duration-150 cursor-pointer ${
                    isSelected
                      ? 'bg-[#F0FDFA] text-[#0F172A]'
                      : isHighlighted
                        ? 'bg-[#F8FAFC] text-[#0F172A]'
                        : 'text-[#0F172A] hover:bg-[#F8FAFC]'
                  }`}
                >
                  {renderAvatar(opt)}

                  <span className="min-w-0 flex-1 flex flex-col">
                    <span className="text-sm font-semibold text-[#0F172A] truncate leading-snug">
                      {optionTitle}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs leading-tight min-w-0">
                      <span
                        className={`font-medium shrink-0 ${
                          opt.isPrimary ? 'text-[#0F766E]' : 'text-[#667085]'
                        }`}
                      >
                        {opt.roleLabel}
                      </span>
                      {opt.subtitle && (
                        <>
                          <span aria-hidden="true" className="text-[#CBD5E1] shrink-0">
                            ·
                          </span>
                          <span className="text-[#667085] truncate">{opt.subtitle}</span>
                        </>
                      )}
                    </span>
                  </span>

                  {isSelected && (
                    <span className="w-6 h-6 rounded-full bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
