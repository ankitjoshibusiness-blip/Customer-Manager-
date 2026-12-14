import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
import type { FileMenuAction } from './FileActionMenu';
import {
  getDrawerSubtitle,
  getDrawerToggleAriaLabel,
} from '../utils/rightDrawerState';

interface RightSideActionDrawerProps {
  title: string;
  defaultHint?: string;
  selectedCount?: number;
  actions: FileMenuAction[];
  secondaryActions?: FileMenuAction[];
  secondaryLabel?: string;
}

export const RightSideActionDrawer: React.FC<RightSideActionDrawerProps> = ({
  title,
  defaultHint = 'Quick actions',
  selectedCount = 0,
  actions,
  secondaryActions = [],
  secondaryLabel,
}) => {
  // Always collapsed by default
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  useBackHandler(
    BACK_PRIORITY.DROPDOWN,
    () => {
      setOpen(false);
      return true;
    },
    open
  );

  const visibleActions = actions.filter(Boolean);
  const visibleSecondary = secondaryActions.filter(Boolean);
  if (visibleActions.length === 0 && visibleSecondary.length === 0) return null;

  const hasSelection = selectedCount > 0;
  const toggleAriaLabel = getDrawerToggleAriaLabel(open, title, selectedCount);
  const subtitle = getDrawerSubtitle(selectedCount, defaultHint);

  const handleRunAction = (action: FileMenuAction) => {
    if (action.disabled) return;
    setOpen(false);
    action.onClick();
  };

  return (
    <>
      {/* Subtle click-away backdrop when expanded */}
      {open && (
        <div
          aria-hidden="true"
          data-no-longpress="true"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[80] bg-slate-900/20 backdrop-blur-[1px] transition-opacity duration-200"
        />
      )}

      {/* Docked Right-Side Collapsible Navigation Rail + Drawer */}
      <aside
        data-no-longpress="true"
        data-testid="right-side-nav-drawer"
        data-open={open ? 'true' : 'false'}
        aria-label={title}
        className="fixed right-0 top-1/2 -translate-y-1/2 z-[84] flex items-center pointer-events-none"
      >
        {/* Persistent Arrow Handle Button — Opens when closed, Collapses when open */}
        <button
          type="button"
          data-testid="right-drawer-toggle"
          aria-label={toggleAriaLabel}
          aria-expanded={open}
          aria-controls="cube-right-side-nav-panel"
          onClick={() => setOpen((prev) => !prev)}
          className={`pointer-events-auto min-h-[60px] min-w-[34px] px-1.5 py-2.5 rounded-l-2xl border border-r-0 flex flex-col items-center justify-center gap-1 transition-all duration-200 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] ${
            open
              ? 'bg-white border-[#D0D5DD] text-[#0F766E] shadow-[-6px_6px_18px_-6px_rgba(15,23,42,0.18)] hover:bg-[#F0FDFA]'
              : hasSelection
                ? 'bg-[#0F766E] border-[#0F766E] text-white shadow-[-6px_10px_22px_-6px_rgba(15,118,110,0.45)] hover:bg-[#115E59]'
                : 'bg-white/95 backdrop-blur-md border-[#CBD5E1] text-[#0F766E] shadow-[-6px_10px_24px_-8px_rgba(15,23,42,0.22)] hover:bg-[#F0FDFA] hover:border-[#0F766E]/50'
          }`}
        >
          {open ? (
            <ChevronRight className="w-4 h-4 stroke-[2.5]" />
          ) : (
            <ChevronLeft className="w-4 h-4 stroke-[2.5]" />
          )}
          {!open && hasSelection && (
            <span className="text-[11px] font-bold font-mono-nums leading-none">
              {selectedCount}
            </span>
          )}
        </button>

        {/* Collapsible Right-Side Navigation Panel */}
        <div
          id="cube-right-side-nav-panel"
          data-testid="right-drawer-panel"
          aria-hidden={!open}
          className={`pointer-events-auto overflow-hidden transition-all duration-200 ease-out ${
            open
              ? 'w-[244px] max-w-[78vw] opacity-100 translate-x-0'
              : 'w-0 opacity-0 translate-x-4 pointer-events-none'
          }`}
        >
          {open && (
            <nav
              aria-label={`${title} navigation`}
              className="w-[244px] max-w-[78vw] max-h-[76dvh] flex flex-col rounded-l-2xl border border-r-0 border-[#E4E7EC] bg-white shadow-[-14px_20px_44px_-12px_rgba(15,23,42,0.26)] overflow-hidden"
            >
              {/* Header */}
              <div className="px-4 py-3 border-b border-[#F2F4F7] bg-[#FAFBFC] flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0F172A] truncate leading-snug">
                    {title}
                  </p>
                  <p className="text-[11px] text-[#667085] truncate leading-snug">
                    {subtitle}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="right-drawer-header-collapse"
                  onClick={() => setOpen(false)}
                  aria-label={`Close ${title}`}
                  className="min-h-[34px] min-w-[34px] rounded-xl text-[#475467] hover:bg-[#EEF2F6] hover:text-[#0F172A] flex items-center justify-center shrink-0 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Navigation Actions List */}
              <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
                {visibleActions.map((action) => (
                  <React.Fragment key={action.id}>
                    {action.dividerBefore && (
                      <div className="my-1.5 border-t border-[#F2F4F7]" />
                    )}
                    <button
                      type="button"
                      disabled={action.disabled}
                      onClick={() => handleRunAction(action)}
                      className={`w-full min-h-[42px] flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-semibold transition-colors disabled:opacity-40 ${
                        action.danger
                          ? 'text-[#B91C1C] hover:bg-[#FEF2F2]'
                          : 'text-[#0F172A] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          action.danger
                            ? 'bg-[#FEF2F2] text-[#B91C1C]'
                            : 'bg-[#F0FDFA] text-[#0F766E]'
                        }`}
                      >
                        {action.icon}
                      </span>
                      <span className="truncate">{action.label}</span>
                    </button>
                  </React.Fragment>
                ))}

                {visibleSecondary.length > 0 && (
                  <>
                    <div className="my-2 border-t border-[#E4E7EC]" />
                    {secondaryLabel && (
                      <p className="px-2.5 pt-0.5 pb-1 text-[11px] font-semibold text-[#667085] truncate">
                        {secondaryLabel}
                      </p>
                    )}
                    {visibleSecondary.map((action) => (
                      <React.Fragment key={action.id}>
                        {action.dividerBefore && (
                          <div className="my-1.5 border-t border-[#F2F4F7]" />
                        )}
                        <button
                          type="button"
                          disabled={action.disabled}
                          onClick={() => handleRunAction(action)}
                          className={`w-full min-h-[42px] flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-semibold transition-colors disabled:opacity-40 ${
                            action.danger
                              ? 'text-[#B91C1C] hover:bg-[#FEF2F2]'
                              : 'text-[#0F172A] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                              action.danger
                                ? 'bg-[#FEF2F2] text-[#B91C1C]'
                                : 'bg-[#F0FDFA] text-[#0F766E]'
                            }`}
                          >
                            {action.icon}
                          </span>
                          <span className="truncate">{action.label}</span>
                        </button>
                      </React.Fragment>
                    ))}
                  </>
                )}
              </div>
            </nav>
          )}
        </div>
      </aside>
    </>
  );
};
