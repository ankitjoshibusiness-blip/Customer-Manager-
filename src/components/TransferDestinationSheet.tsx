import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  Copy,
  Folder,
  FolderOpen,
  Move,
  Search,
  User,
  X,
} from 'lucide-react';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
import {
  buildTransferCtaLabel,
  filterTransferDestinations,
  groupTransferDestinations,
  type TransferDestinationKind,
  type TransferDestinationOption,
  type TransferMode,
  type TransferScopeTab,
} from '../utils/transferDestinationHelper';

interface TransferDestinationSheetProps {
  open: boolean;
  mode: TransferMode;
  onModeChange: (mode: TransferMode) => void;
  itemCount: number;
  itemNounSingular: string;
  itemNounPlural: string;
  sourceLabel?: string;
  options: TransferDestinationOption[];
  scopes?: TransferScopeTab[];
  excludedValue?: string;
  selectedValue: string;
  onSelectValue: (value: string) => void;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

const renderKindIcon = (kind: TransferDestinationKind, selected: boolean) => {
  const cls = `w-4 h-4 ${selected ? 'text-white' : 'text-[#0F766E]'}`;
  switch (kind) {
    case 'person_doc':
    case 'customer_media':
      return <User className={cls} />;
    case 'property_doc':
      return <Building2 className={cls} />;
    case 'extra_doc':
      return <FolderOpen className={cls} />;
    case 'other_doc':
    default:
      return <Folder className={cls} />;
  }
};

export const TransferDestinationSheet: React.FC<TransferDestinationSheetProps> = ({
  open,
  mode,
  onModeChange,
  itemCount,
  itemNounSingular,
  itemNounPlural,
  sourceLabel,
  options,
  scopes = [],
  excludedValue,
  selectedValue,
  onSelectValue,
  busy = false,
  onCancel,
  onConfirm,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeScope, setActiveScope] = useState('all');

  useEffect(() => {
    if (open) {
      setSearchQuery('');
      setActiveScope('all');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  useBackHandler(
    BACK_PRIORITY.SHEET,
    () => {
      if (!busy) onCancel();
      return true;
    },
    open
  );

  const filteredOptions = useMemo(
    () => filterTransferDestinations(options, searchQuery, activeScope, excludedValue),
    [options, searchQuery, activeScope, excludedValue]
  );

  const groupedOptions = useMemo(
    () => groupTransferDestinations(filteredOptions),
    [filteredOptions]
  );

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === selectedValue) || null,
    [options, selectedValue]
  );

  if (!open) return null;

  const count = Math.max(1, itemCount);
  const noun = count === 1 ? itemNounSingular : itemNounPlural;
  const heading =
    mode === 'copy'
      ? count > 1
        ? `Copy ${count} ${noun}`
        : `Copy ${noun}`
      : count > 1
        ? `Move ${count} ${noun}`
        : `Move ${noun}`;

  const ctaLabel = buildTransferCtaLabel(
    mode,
    count,
    itemNounSingular,
    itemNounPlural,
    selectedOption
  );

  return (
    <div
      data-no-longpress="true"
      data-testid="transfer-destination-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      onClick={() => {
        if (!busy) onCancel();
      }}
      className="fixed inset-0 z-[96] bg-slate-900/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4 animate-modal-backdrop"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full sm:max-w-md max-h-[86dvh] sm:max-h-[82vh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[#E4E7EC] bg-white shadow-2xl animate-modal-pop"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-[#CBD5E1]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 pt-3 sm:pt-4 pb-3 border-b border-[#F2F4F7] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#F0FDFA] border border-[#CCFBF1] text-[#0F766E] flex items-center justify-center shrink-0">
              {mode === 'copy' ? <Copy className="w-5 h-5" /> : <Move className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#0F172A] truncate leading-snug">
                {heading}
              </h3>
              <p className="text-xs text-[#667085] truncate">
                {sourceLabel
                  ? `From ${sourceLabel} · ${count} ${count === 1 ? 'item' : 'items'}`
                  : 'Choose a destination folder below'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close copy and move menu"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A] flex items-center justify-center shrink-0 transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls: Segmented Mode Toggle + Search + Scope Tabs */}
        <div className="px-4 sm:px-5 pt-3 pb-3 space-y-2.5 border-b border-[#F2F4F7] bg-[#FAFBFC] shrink-0">
          <div
            role="tablist"
            aria-label="Transfer action mode"
            data-testid="transfer-mode-toggle"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EEF2F6]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'copy'}
              onClick={() => onModeChange('copy')}
              className={`min-h-[42px] rounded-lg px-3 py-1.5 flex items-center justify-center gap-2 text-xs font-semibold transition-all ${
                mode === 'copy'
                  ? 'bg-white text-[#0F766E] shadow-xs ring-1 ring-[#E4E7EC]'
                  : 'text-[#475467] hover:text-[#0F172A]'
              }`}
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">Copy</span>
              <span className="hidden xs:inline text-[10px] font-medium text-[#667085]">
                · Keep original
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'move'}
              onClick={() => onModeChange('move')}
              className={`min-h-[42px] rounded-lg px-3 py-1.5 flex items-center justify-center gap-2 text-xs font-semibold transition-all ${
                mode === 'move'
                  ? 'bg-white text-[#0F766E] shadow-xs ring-1 ring-[#E4E7EC]'
                  : 'text-[#475467] hover:text-[#0F172A]'
              }`}
            >
              <Move className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">Move</span>
              <span className="hidden xs:inline text-[10px] font-medium text-[#667085]">
                · Relocate
              </span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[#98A2B3] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search destination folder or customer…"
              aria-label="Search destination"
              data-testid="transfer-search-input"
              className="w-full min-h-[42px] rounded-xl border border-[#D0D5DD] bg-white pl-9 pr-9 py-2 text-sm text-[#0F172A] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/15 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-[#667085] hover:bg-[#F2F4F7] flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {scopes.length > 1 && (
            <div
              role="tablist"
              aria-label="Destination category filter"
              className="flex items-center gap-1 overflow-x-auto pb-0.5"
            >
              {scopes.map((scope) => {
                const active = activeScope === scope.id;
                return (
                  <button
                    key={scope.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveScope(scope.id)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#0F766E] text-white'
                        : 'bg-white border border-[#E4E7EC] text-[#475467] hover:bg-[#F2F4F7] hover:text-[#0F172A]'
                    }`}
                  >
                    {scope.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Scrollable Destination List */}
        <div
          data-testid="transfer-destination-list"
          className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-4 bg-white"
        >
          {groupedOptions.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-sm font-semibold text-[#344054]">No matching destinations</p>
              <p className="text-xs text-[#667085]">
                Try another search term or switch the category filter.
              </p>
              {(searchQuery || activeScope !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveScope('all');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:underline pt-1"
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            groupedOptions.map((group) => (
              <div key={group.groupId} className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <p className="text-xs font-semibold text-[#475467] truncate">
                    {group.groupLabel}
                  </p>
                  <span className="text-[11px] font-medium font-mono-nums text-[#98A2B3] shrink-0">
                    {group.items.length}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {group.items.map((opt) => {
                    const selected = opt.value === selectedValue;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        data-testid={`transfer-option-${opt.value}`}
                        onClick={() => onSelectValue(opt.value)}
                        className={`w-full min-h-[52px] rounded-xl border px-3 py-2.5 flex items-center gap-3 text-left transition-all ${
                          selected
                            ? 'border-[#0F766E] bg-[#F0FDFA] shadow-[0_1px_2px_rgba(15,118,110,0.08)]'
                            : 'border-[#E4E7EC] bg-white hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                            selected ? 'bg-[#0F766E]' : 'bg-[#F0FDFA]'
                          }`}
                        >
                          {renderKindIcon(opt.kind, selected)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#0F172A] truncate leading-snug">
                            {opt.title}
                          </p>
                          {opt.subtitle && (
                            <p className="text-xs text-[#667085] truncate leading-snug">
                              {opt.subtitle}
                            </p>
                          )}
                        </div>
                        <span
                          aria-hidden="true"
                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                            selected
                              ? 'bg-[#0F766E] text-white'
                              : 'border border-[#CBD5E1] bg-white'
                          }`}
                        >
                          {selected && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Sticky Bottom CTA Footer */}
        <div className="px-4 sm:px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+14px)] sm:pb-4 border-t border-[#E4E7EC] bg-[#FAFBFC] space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs min-h-[18px]">
            {selectedOption ? (
              <p className="text-[#344054] truncate">
                <span className="text-[#667085]">Destination: </span>
                <span className="font-semibold text-[#0F172A]">{selectedOption.title}</span>
                {selectedOption.subtitle ? (
                  <span className="text-[#667085]"> · {selectedOption.subtitle}</span>
                ) : null}
              </p>
            ) : (
              <p className="text-[#667085]">Tap any folder above to choose destination</p>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F2F4F7] text-xs font-semibold text-[#344054] transition-colors shrink-0 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="transfer-confirm-btn"
              disabled={!selectedValue || busy}
              onClick={() => void onConfirm()}
              className="min-h-[44px] flex-1 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-xs disabled:opacity-45 transition-all active:scale-[0.99] whitespace-nowrap overflow-hidden"
            >
              <span className="truncate">{busy ? 'Working…' : ctaLabel}</span>
              {!busy && <ArrowRight className="w-4 h-4 shrink-0" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
