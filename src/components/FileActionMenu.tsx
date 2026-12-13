import React, { useEffect, useRef, useState } from 'react';
import { MoreVertical, X } from 'lucide-react';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';

export interface FileMenuAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
}

interface FileActionMenuProps {
  ariaLabel: string;
  actions: FileMenuAction[];
  buttonClassName?: string;
}

export const FileActionMenu: React.FC<FileActionMenuProps> = ({
  ariaLabel,
  actions,
  buttonClassName,
}) => {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  useBackHandler(
    BACK_PRIORITY.DROPDOWN,
    () => {
      setOpen(false);
      return true;
    },
    open
  );

  const toggleMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!open && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const estimatedMenuHeight = Math.min(300, actions.length * 36 + 24);
      const safeBottomSpace = window.innerHeight - rect.bottom - 72; // leave clearance above mobile bottom nav
      setOpenUpward(safeBottomSpace < estimatedMenuHeight && rect.top > estimatedMenuHeight);
    }
    setOpen((prev) => !prev);
  };

  return (
    <div
      ref={containerRef}
      data-no-longpress="true"
      className="relative shrink-0"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={toggleMenu}
        className={
          buttonClassName ||
          'p-1.5 rounded-lg text-[#475467] hover:bg-[#F2F4F7] hover:text-[#0F172A] transition-colors'
        }
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute right-0 z-[85] w-48 max-h-72 overflow-y-auto rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-xl animate-menu-pop ${
            openUpward ? 'bottom-full mb-1.5 origin-bottom-right' : 'top-full mt-1.5 origin-top-right'
          }`}
        >
          {actions.map((action) => (
            <React.Fragment key={action.id}>
              {action.dividerBefore && <div className="my-1 border-t border-[#F2F4F7]" />}
              <button
                type="button"
                role="menuitem"
                disabled={action.disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  setOpen(false);
                  action.onClick();
                }}
                className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors disabled:opacity-40 ${
                  action.danger
                    ? 'text-[#B91C1C] hover:bg-[#FEF2F2]'
                    : 'text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                <span className={action.danger ? 'text-[#B91C1C]' : 'text-[#0F766E]'}>
                  {action.icon}
                </span>
                <span className="truncate">{action.label}</span>
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};

interface RenameModalProps {
  title?: string;
  currentName: string;
  busy?: boolean;
  onCancel: () => void;
  onSave: (newName: string) => void | Promise<void>;
}

export const RenameModal: React.FC<RenameModalProps> = ({
  title = 'Rename file',
  currentName,
  busy = false,
  onCancel,
  onSave,
}) => {
  const [value, setValue] = useState(currentName);

  useEffect(() => {
    setValue(currentName);
  }, [currentName]);

  useBackHandler(BACK_PRIORITY.SHEET, () => {
    if (!busy) onCancel();
    return true;
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!value.trim() || busy) return;
    void onSave(value.trim());
  };

  return (
    <div
      data-no-longpress="true"
      className="fixed inset-0 z-[98] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 animate-modal-backdrop"
      onClick={onCancel}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-xl space-y-4 animate-modal-pop"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#0F172A]">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close rename dialog"
            className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#475467] mb-1.5">New name</label>
          <input
            type="text"
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="Enter new file name"
            className="w-full rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl px-3.5 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!value.trim() || busy}
            className="rounded-xl bg-[#0F766E] hover:bg-[#115E59] px-4 py-2 text-xs font-bold text-white disabled:opacity-50 transition-colors"
          >
            {busy ? 'Saving…' : 'Rename'}
          </button>
        </div>
      </form>
    </div>
  );
};
