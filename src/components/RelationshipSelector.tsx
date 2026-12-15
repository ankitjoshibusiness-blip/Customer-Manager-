import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Users, X } from 'lucide-react';
import {
  getRelationshipGroupLabel,
  RELATIONSHIP_GROUPS,
} from '../utils/customerFormHelpers';

interface RelationshipSelectorProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  testId?: string;
}

export const RelationshipSelector: React.FC<RelationshipSelectorProps> = ({
  id,
  value,
  onChange,
  testId = 'relationship-selector',
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const groupLabel = getRelationshipGroupLabel(value);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [open]);

  return (
    <div ref={containerRef} data-testid={testId} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="block text-xs font-semibold text-[#475467]"
        >
          Relationship
        </label>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#667085] hover:text-[#0F172A] transition-colors"
          >
            <X className="w-3 h-3" />
            Clear
          </button>
        )}
      </div>

      {/* Trigger Row */}
      <button
        id={id}
        type="button"
        data-testid={`${testId}-trigger`}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full min-h-[44px] px-3 py-2 rounded-xl border bg-white text-left flex items-center justify-between gap-3 transition-all ${
          open
            ? 'border-[#0F766E] ring-2 ring-[#0F766E]/15'
            : value
              ? 'border-[#99F6E4] bg-[#F0FDFA]/40 hover:border-[#0F766E]/60'
              : 'border-[#D0D5DD] hover:border-[#98A2B3]'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
              value
                ? 'bg-[#0F766E] text-white'
                : 'bg-[#F2F4F7] text-[#667085]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <p
              className={`text-sm font-semibold truncate ${
                value ? 'text-[#0F172A]' : 'text-[#667085] font-normal'
              }`}
            >
              {value || 'Select relationship'}
            </p>
            {groupLabel && (
              <p className="text-[11px] text-[#0F766E] font-medium leading-tight truncate">
                {groupLabel}
              </p>
            )}
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#667085] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#0F766E]' : ''
          }`}
        />
      </button>

      {/* Categorized Relationship Grid Panel */}
      {open && (
        <div
          data-testid={`${testId}-panel`}
          className="rounded-xl border border-[#E4E7EC] bg-white p-3.5 shadow-md space-y-3.5 animate-switch-pop"
        >
          {RELATIONSHIP_GROUPS.map((group) => (
            <div key={group.id} className="space-y-1.5">
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#667085]">
                {group.label}
              </p>
              <div
                className={`grid gap-1.5 ${
                  group.options.length === 3
                    ? 'grid-cols-3'
                    : 'grid-cols-2 sm:grid-cols-4'
                }`}
              >
                {group.options.map((option) => {
                  const active = value === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      data-testid={`${testId}-option-${option.toLowerCase().replace(/\s+/g, '-')}`}
                      aria-pressed={active}
                      onClick={() => {
                        onChange(option);
                        setOpen(false);
                      }}
                      className={`min-h-[38px] px-2.5 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between gap-1.5 text-left transition-all ${
                        active
                          ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] shadow-xs'
                          : 'border-[#E4E7EC] bg-[#FAFBFC] text-[#344054] hover:border-[#0F766E]/45 hover:bg-white hover:text-[#0F172A]'
                      }`}
                    >
                      <span className="truncate">{option}</span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0 text-[#0F766E]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface SegmentedSelectorProps {
  label: string;
  options: readonly string[];
  value: string;
  onChange: (next: string) => void;
  testId?: string;
  allowToggleOff?: boolean;
}

export const SegmentedSelector: React.FC<SegmentedSelectorProps> = ({
  label,
  options,
  value,
  onChange,
  testId,
  allowToggleOff = false,
}) => {
  return (
    <div data-testid={testId}>
      <span className="block text-xs font-semibold text-[#475467] mb-1">
        {label}
      </span>
      <div
        role="group"
        aria-label={label}
        className="grid gap-1 rounded-xl border border-[#D0D5DD] bg-[#F2F4F7] p-1"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((option) => {
          const active = value === option;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(allowToggleOff && active ? '' : option)}
              className={`min-h-[36px] px-2 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                active
                  ? 'bg-white text-[#0F766E] shadow-xs ring-1 ring-[#0F766E]/25'
                  : 'text-[#475467] hover:text-[#0F172A]'
              }`}
            >
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
};
