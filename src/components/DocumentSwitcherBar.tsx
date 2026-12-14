import React, { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, FileText, Image as ImageIcon } from 'lucide-react';
import {
  canStepDocument,
  formatCompactDocTabLabel,
  getAdjacentDocumentIndex,
  type SiblingDocumentItem,
} from '../utils/multiDocumentNav';
import { isPdfFile } from '../utils/pdfEditorHelpers';

interface DocumentSwitcherBarProps {
  docTitle?: string;
  files: SiblingDocumentItem[];
  activeIndex: number;
  loading?: boolean;
  onSelectIndex: (index: number) => void;
}

export const DocumentSwitcherBar: React.FC<DocumentSwitcherBarProps> = ({
  docTitle,
  files,
  activeIndex,
  loading = false,
  onSelectIndex,
}) => {
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeBtnRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [activeIndex]);

  if (files.length <= 1) return null;

  const canPrev = canStepDocument(activeIndex, files.length, 'prev');
  const canNext = canStepDocument(activeIndex, files.length, 'next');

  return (
    <div
      data-testid="doc-switcher-bar"
      aria-label={docTitle ? `Switch ${docTitle} files` : 'Switch uploaded files'}
      className="shrink-0 bg-[#111827] border-b border-white/10 text-white px-2.5 sm:px-4 py-1.5 flex items-center gap-2"
    >
      {/* Compact Prev / Counter / Next cluster */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          data-testid="doc-switcher-prev"
          disabled={!canPrev || loading}
          onClick={() => onSelectIndex(getAdjacentDocumentIndex(activeIndex, files.length, 'prev'))}
          aria-label="Previous document"
          title="Previous document"
          className="min-h-[36px] min-w-[36px] rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 flex items-center justify-center transition-colors shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span
          data-testid="doc-switcher-counter"
          className="text-xs font-mono-nums font-semibold text-white/85 px-1.5 whitespace-nowrap shrink-0"
        >
          {activeIndex + 1} / {files.length}
        </span>
        <button
          type="button"
          data-testid="doc-switcher-next"
          disabled={!canNext || loading}
          onClick={() => onSelectIndex(getAdjacentDocumentIndex(activeIndex, files.length, 'next'))}
          aria-label="Next document"
          title="Next document"
          className="min-h-[36px] min-w-[36px] rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 flex items-center justify-center transition-colors shrink-0"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      <span aria-hidden="true" className="h-5 w-px bg-white/15 shrink-0" />

      {/* Scrollable direct-jump file tabs */}
      <div
        role="tablist"
        aria-label="Uploaded files in this slot"
        className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
      >
        {files.map((file, idx) => {
          const isActive = idx === activeIndex;
          const pdf = isPdfFile(file.name);
          const shortLabel = formatCompactDocTabLabel(file.name, idx);
          return (
            <button
              key={`${file.uri}-${idx}`}
              ref={isActive ? activeBtnRef : null}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`doc-switcher-tab-${idx}`}
              disabled={loading}
              onClick={() => {
                if (!isActive) onSelectIndex(idx);
              }}
              title={file.name}
              className={`min-h-[36px] max-w-[180px] px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'bg-white/8 text-white/75 hover:bg-white/15 hover:text-white'
              }`}
            >
              {pdf ? (
                <FileText className="w-3.5 h-3.5 shrink-0 opacity-90" />
              ) : (
                <ImageIcon className="w-3.5 h-3.5 shrink-0 opacity-90" />
              )}
              <span className="font-mono-nums opacity-70">{idx + 1}.</span>
              <span className="truncate">{shortLabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
