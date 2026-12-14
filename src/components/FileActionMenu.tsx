import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  menuTitle?: string;
  testId?: string;
  align?: 'right' | 'left';
}

interface MenuPosition {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  openUpward: boolean;
}

const MENU_WIDTH = 224; // w-56
const VIEWPORT_PADDING = 12;

export const FileActionMenu: React.FC<FileActionMenuProps> = ({
  ariaLabel,
  actions,
  buttonClassName,
  menuTitle,
  testId,
  align = 'right',
}) => {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const computePosition = (): MenuPosition | null => {
    const btn = buttonRef.current;
    if (!btn) return null;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const effectiveWidth = Math.min(MENU_WIDTH, vw - VIEWPORT_PADDING * 2);

    const preferredLeft = align === 'left' ? rect.left : rect.right - effectiveWidth;
    const clampedLeft = Math.max(
      VIEWPORT_PADDING,
      Math.min(preferredLeft, vw - effectiveWidth - VIEWPORT_PADDING)
    );

    const bottomClearance = vw < 768 ? 84 : 20; // keep clear of mobile bottom navigation bar
    const topClearance = 16;
    const estimatedHeight = Math.min(420, actions.length * 44 + (menuTitle ? 38 : 16));
    const spaceBelow = vh - rect.bottom - bottomClearance - 6;
    const spaceAbove = rect.top - topClearance - 6;
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    if (openUpward) {
      return {
        left: clampedLeft,
        bottom: Math.max(bottomClearance, vh - rect.top + 6),
        maxHeight: Math.max(180, Math.min(420, Math.floor(spaceAbove))),
        openUpward: true,
      };
    }
    return {
      left: clampedLeft,
      top: Math.max(topClearance, rect.bottom + 6),
      maxHeight: Math.max(180, Math.min(420, Math.floor(spaceBelow))),
      openUpward: false,
    };
  };

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    setMenuPos(computePosition());
  }, [open, actions.length, menuTitle, align]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (
        buttonRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const handleViewportChange = () => {
      setMenuPos(computePosition());
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    window.addEventListener('keydown', handleEscape);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('keydown', handleEscape);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, actions.length, menuTitle, align]);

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
    setOpen((prev) => !prev);
  };

  const menuPortal =
    open && menuPos && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-no-longpress="true"
            onClick={(event) => event.stopPropagation()}
            style={{
              position: 'fixed',
              left: `${menuPos.left}px`,
              top: menuPos.top !== undefined ? `${menuPos.top}px` : undefined,
              bottom: menuPos.bottom !== undefined ? `${menuPos.bottom}px` : undefined,
              width: `${Math.min(MENU_WIDTH, window.innerWidth - VIEWPORT_PADDING * 2)}px`,
              maxHeight: `${menuPos.maxHeight}px`,
            }}
            className={`z-[94] overflow-y-auto rounded-2xl border border-[#E4E7EC] bg-white p-1.5 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] ring-1 ring-black/[0.04] animate-menu-pop ${
              menuPos.openUpward ? 'origin-bottom' : 'origin-top'
            }`}
          >
            {menuTitle && (
              <div className="px-2.5 pt-1.5 pb-2 mb-1 border-b border-[#F2F4F7]">
                <p className="text-[11px] font-semibold text-[#667085] truncate">{menuTitle}</p>
              </div>
            )}
            {actions.map((action) => (
              <React.Fragment key={action.id}>
                {action.dividerBefore && <div className="my-1.5 border-t border-[#F2F4F7]" />}
                <button
                  type="button"
                  role="menuitem"
                  disabled={action.disabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpen(false);
                    action.onClick();
                  }}
                  className={`w-full min-h-[40px] flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-semibold transition-colors disabled:opacity-40 ${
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
          </div>,
          document.body
        )
      : null;

  return (
    <div
      data-no-longpress="true"
      className="relative shrink-0"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        ref={buttonRef}
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={toggleMenu}
        className={
          buttonClassName ||
          'min-h-[38px] min-w-[38px] p-2 rounded-xl text-[#475467] hover:bg-[#F2F4F7] hover:text-[#0F172A] flex items-center justify-center transition-colors'
        }
      >
        <MoreVertical className="w-4 h-4" />
      </button>
      {menuPortal}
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
