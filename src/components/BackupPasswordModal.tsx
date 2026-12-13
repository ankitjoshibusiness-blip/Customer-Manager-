import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, Lock, RotateCcw, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';

export type BackupPasswordModalMode = 'restore' | 'backup' | 'daily';

interface BackupPasswordModalProps {
  mode: BackupPasswordModalMode;
  initialPassword?: string;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (password: string) => void;
}

export const BackupPasswordModal: React.FC<BackupPasswordModalProps> = ({
  mode,
  initialPassword = '',
  busy = false,
  onClose,
  onSubmit,
}) => {
  const { t } = useLanguage();
  const [password, setPassword] = useState(initialPassword);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isRestore = mode === 'restore';
  const isValid = password.length >= 8;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useBackHandler(BACK_PRIORITY.SHEET, () => {
    if (!busy) onClose();
    return true;
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, onClose]);

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!isValid) {
      setError('Password must be at least 8 characters.');
      inputRef.current?.focus();
      return;
    }
    setError(null);
    onSubmit(password);
  };

  const title = isRestore
    ? t('backup.restoreTitle')
    : mode === 'daily'
    ? t('backup.runDailyNow')
    : t('backup.encryptedTitle');

  const submitLabel = isRestore
    ? t('backup.chooseFile')
    : busy
    ? t('backup.encrypting')
    : mode === 'daily'
    ? t('backup.runDailyNow')
    : t('backup.backupNow');

  return (
    <div
      data-testid={isRestore ? 'restore-password-modal' : 'backup-password-modal'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-password-modal-title"
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="bg-white rounded-t-3xl sm:rounded-2xl border border-[#E4E7EC] shadow-2xl max-w-md w-full overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4 border-b border-[#F2F4F7]">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isRestore
                  ? 'bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]'
                  : 'bg-[#F0FDFA] text-[#0F766E] border border-[#CCFBF1]'
              }`}
            >
              {isRestore ? <RotateCcw className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <div>
              <h3
                id="backup-password-modal-title"
                className="text-base font-bold tracking-tight text-[#0F172A]"
              >
                {title}
              </h3>
              <p className="text-xs text-[#667085] mt-0.5">
                {t('backup.encryptedTitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label={t('dash.cancel')}
            disabled={busy}
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#667085] hover:text-[#0F172A] hover:bg-[#F2F4F7] transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleFormSubmit} className="p-6 space-y-4">
          {isRestore ? (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs leading-relaxed text-[#92400E]">
              <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
              <span>{t('backup.restoreDesc')}</span>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-[#475467]">
              {t('backup.encryptedDesc')}
            </p>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="backup-modal-password-input"
                className="text-xs font-semibold text-[#344054]"
              >
                {t('backup.passwordPlaceholder')}
              </label>
              <span
                className={`text-[11px] font-mono-nums font-semibold ${
                  isValid ? 'text-[#0F766E]' : 'text-[#667085]'
                }`}
              >
                {password.length}/8+
              </span>
            </div>

            <div className="relative">
              <input
                ref={inputRef}
                id="backup-modal-password-input"
                data-testid={isRestore ? 'restore-password-input' : 'backup-password-input'}
                type={showPassword ? 'text' : 'password'}
                value={password}
                autoComplete="current-password"
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error && e.target.value.length >= 8) {
                    setError(null);
                  }
                }}
                placeholder={t('backup.passwordPlaceholder')}
                className={`w-full pl-3.5 pr-11 py-3 rounded-xl border text-sm text-[#0F172A] bg-[#F8FAFC] focus:bg-white focus:outline-none transition-colors ${
                  error
                    ? 'border-[#F04438] focus:border-[#D92D20]'
                    : 'border-[#D0D5DD] focus:border-[#0F766E]'
                }`}
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center text-[#667085] hover:text-[#0F172A] hover:bg-[#ECEFF3] transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {error && (
              <p
                role="alert"
                data-testid="backup-password-error"
                className="text-xs font-medium text-[#D92D20]"
              >
                {error}
              </p>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E4E7EC] bg-white hover:bg-[#F8FAFC] text-sm font-semibold text-[#344054] transition-colors disabled:opacity-50"
            >
              {t('dash.cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {isRestore ? <RotateCcw className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
