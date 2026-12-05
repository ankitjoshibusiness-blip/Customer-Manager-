import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  Download,
  Folder,
  FolderArchive,
  Lock,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { StoredBackupInfo } from '../types/customer';
import {
  getBackupDirHandle,
  getLatestBackup,
  saveBackupDirHandle,
} from '../services/db';
import {
  createEncryptedBackup,
  exportAllDataAsZip,
  loadBackupPrefs,
  restoreEncryptedBackup,
  saveBackupPrefs,
  triggerBackupReplaceDownload,
  writeOrReplaceInDirectory,
} from '../services/backup';
import { isDailyBackupDue } from '../utils/backupHelpers';
import { useLanguage } from '../contexts/LanguageContext';

interface BackupSettingsProps {
  onBack: () => void;
  onRestored: () => Promise<void>;
}

export const BackupSettings: React.FC<BackupSettingsProps> = ({ onBack, onRestored }) => {
  const { t } = useLanguage();
  const [password, setPassword] = useState('');
  const [prefs, setPrefs] = useState(() => loadBackupPrefs());
  const [latestBackup, setLatestBackup] = useState<StoredBackupInfo | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const dailyAutoRanRef = useRef(false);

  useEffect(() => {
    getLatestBackup().then(setLatestBackup).catch(() => {});
    getBackupDirHandle()
      .then((handle) => {
        if (handle) setDirHandle(handle);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (showRestoreConfirm) setShowRestoreConfirm(false);
      else onBack();
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [showRestoreConfirm, onBack]);

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const runBackupAndReplace = useCallback(
    async (isDaily: boolean) => {
      if (password.length < 8) return;
      setBusy(true);
      setMessage(null);
      try {
        const saved = await createEncryptedBackup(password);
        setLatestBackup(saved);

        const now = Date.now();
        let statusText = '';

        if (dirHandle) {
          try {
            const writeResult = await writeOrReplaceInDirectory(
              dirHandle,
              saved.blob,
              'encrypted',
              !isDaily
            );
            const cleanupNote =
              writeResult.removedDuplicates > 0
                ? ` (${writeResult.removedDuplicates} old duplicate removed)`
                : '';
            statusText = writeResult.replacedExisting
              ? `${isDaily ? 'Daily' : 'Manual'} backup replaced old "${writeResult.fileName}" in "${dirHandle.name}" & local vault${cleanupNote}.`
              : `${isDaily ? 'Daily' : 'Manual'} backup saved to "${dirHandle.name}" & local vault (${writeResult.fileName})${cleanupNote}.`;
          } catch {
            const outcome = await triggerBackupReplaceDownload(saved.blob, saved.fileName);
            statusText =
              outcome === 'android-replaced'
                ? `${isDaily ? 'Daily' : 'Manual'} backup replaced old "${saved.fileName}" in Downloads/Customer Manager & vault.`
                : `${isDaily ? 'Daily' : 'Manual'} backup replaced vault copy & saved "${saved.fileName}".`;
          }
        } else {
          const outcome = await triggerBackupReplaceDownload(saved.blob, saved.fileName);
          statusText =
            outcome === 'android-replaced'
              ? `${isDaily ? 'Daily' : 'Manual'} backup replaced old "${saved.fileName}" in Downloads/Customer Manager & vault.`
              : `${isDaily ? 'Daily' : 'Manual'} backup replaced vault copy & saved "${saved.fileName}".`;
        }

        if (isDaily || prefs.dailyEnabled) {
          const next = { ...prefs, lastDailyRunAt: now };
          setPrefs(next);
          saveBackupPrefs(next);
        }

        setMessage({ type: 'ok', text: statusText });
      } catch (err) {
        setMessage({
          type: 'err',
          text: err instanceof Error ? err.message : 'Backup failed.',
        });
      } finally {
        setBusy(false);
      }
    },
    [password, dirHandle, prefs]
  );

  // Auto-run daily backup when enabled, password is provided, and 24h cycle is due
  useEffect(() => {
    if (!prefs.dailyEnabled || password.length < 8 || busy) return;
    if (!isDailyBackupDue(prefs)) {
      dailyAutoRanRef.current = false;
      return;
    }
    if (dailyAutoRanRef.current) return;
    dailyAutoRanRef.current = true;
    void runBackupAndReplace(true);
  }, [prefs, password, busy, runBackupAndReplace]);

  const handleExportFolderZip = async () => {
    setZipBusy(true);
    setMessage(null);
    try {
      const result = await exportAllDataAsZip();
      if (dirHandle) {
        try {
          const writeResult = await writeOrReplaceInDirectory(dirHandle, result.blob, 'zip', true);
          const cleanupNote =
            writeResult.removedDuplicates > 0
              ? ` (${writeResult.removedDuplicates} old duplicate removed)`
              : '';
          setMessage({
            type: 'ok',
            text: writeResult.replacedExisting
              ? `Replaced old "${writeResult.fileName}" in "${dirHandle.name}" (${result.customerCount} customers, ${result.fileCount} files)${cleanupNote}.`
              : `ZIP saved to "${dirHandle.name}": ${writeResult.fileName} (${result.customerCount} customers, ${result.fileCount} files)${cleanupNote}.`,
          });
          return;
        } catch {
          // fallback to replace download
        }
      }
      const outcome = await triggerBackupReplaceDownload(result.blob, result.fileName);
      setMessage({
        type: 'ok',
        text:
          outcome === 'android-replaced'
            ? `Replaced old "${result.fileName}" in Downloads/Customer Manager (${result.customerCount} customers, ${result.fileCount} files).`
            : `Saved ${result.fileName} (${result.customerCount} customers, ${result.fileCount} files organized in folders).`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'ZIP export failed.',
      });
    } finally {
      setZipBusy(false);
    }
  };

  const handleChooseFolder = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> })
      .showDirectoryPicker;
    if (!picker) {
      setMessage({
        type: 'ok',
        text: 'Device Downloads folder will replace the previous backup file automatically.',
      });
      return;
    }
    try {
      const handle = await picker();
      setDirHandle(handle);
      await saveBackupDirHandle(handle).catch(() => {});
      const next = { ...prefs, folderLabel: handle.name || 'Selected folder' };
      setPrefs(next);
      saveBackupPrefs(next);
      setMessage({
        type: 'ok',
        text: `Backup folder selected: ${handle.name} (future backups will overwrite old file here).`,
      });
    } catch {
      // User cancelled
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const count = await restoreEncryptedBackup(file, password);
      const latest = await getLatestBackup();
      setLatestBackup(latest);
      await onRestored();
      setMessage({
        type: 'ok',
        text: `Backup restored successfully (${count} customer record(s)).`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Restore failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">
            {t('settings.backupRestore')}
          </h2>
          <p className="text-xs text-[#667085]">{t('backup.subtitle')}</p>
        </div>
      </div>

      {/* Overwrite / Replace Mode Notice */}
      <div
        data-testid="backup-replace-notice"
        className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-[#F0FDFA] border border-[#99F6E4] text-xs font-medium text-[#115E59]"
      >
        <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
        <span>{t('backup.overwriteBadge')}</span>
      </div>

      {/* Full Data & Folders ZIP Export */}
      <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#0F172A] font-bold">
              <FolderArchive className="w-5 h-5 text-[#0F766E]" />
              <span>{t('backup.exportZipTitle')}</span>
            </div>
            <p className="text-xs text-[#475467]">{t('backup.exportZipDesc')}</p>
          </div>
          <button
            type="button"
            disabled={zipBusy || busy}
            onClick={handleExportFolderZip}
            className="px-4 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
          >
            <Download className="w-4 h-4" />
            {zipBusy ? t('backup.preparingZip') : t('backup.downloadZip')}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3">
        <div className="flex items-center gap-2 text-[#0F172A] font-bold">
          <Lock className="w-5 h-5 text-[#0F766E]" />
          <span>{t('backup.encryptedTitle')}</span>
        </div>
        <p className="text-xs text-[#475467]">{t('backup.encryptedDesc')}</p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('backup.passwordPlaceholder')}
          className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
        />
      </div>

      <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3">
        <h3 className="text-sm font-bold text-[#0F172A]">{t('backup.locationsTitle')}</h3>
        <div className="flex items-center gap-3">
          <Folder className="w-5 h-5 text-[#0F766E] shrink-0" />
          <div>
            <p className="text-sm font-medium text-[#0F172A]">{t('backup.localVault')}</p>
            <p className="text-xs text-[#667085]">{t('backup.localVaultDesc')}</p>
          </div>
        </div>
        <div className="border-t border-[#E4E7EC] pt-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <CloudUpload className="w-5 h-5 text-[#0F766E] shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#0F172A]">{t('backup.folderTitle')}</p>
              <p className="text-xs text-[#667085] truncate">
                {prefs.folderLabel || t('backup.folderDefault')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleChooseFolder}
            className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 transition-colors"
          >
            {prefs.folderLabel ? t('backup.changeFolder') : t('backup.chooseFolder')}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-[#0F172A]">{t('backup.dailyTitle')}</p>
            <p className="text-xs text-[#667085]">{t('backup.dailyDesc')}</p>
          </div>
          <input
            type="checkbox"
            aria-label={t('backup.dailyTitle')}
            disabled={password.length < 8}
            checked={prefs.dailyEnabled}
            onChange={(e) => {
              const checked = e.target.checked;
              const next = { ...prefs, dailyEnabled: checked };
              if (checked) {
                dailyAutoRanRef.current = false;
              }
              setPrefs(next);
              saveBackupPrefs(next);
            }}
            className="w-4 h-4 accent-[#0F766E] shrink-0"
          />
        </div>
        {(prefs.dailyEnabled || prefs.lastDailyRunAt > 0) && (
          <div className="border-t border-[#F2F4F7] pt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#667085]">
              {t('backup.lastDailyRun')}:{' '}
              <span className="font-mono-nums font-semibold text-[#0F172A]">
                {prefs.lastDailyRunAt > 0
                  ? new Date(prefs.lastDailyRunAt).toLocaleString()
                  : t('backup.notCreated')}
              </span>
            </span>
            {prefs.dailyEnabled && (
              <button
                type="button"
                disabled={busy || password.length < 8}
                onClick={() => void runBackupAndReplace(true)}
                className="px-3 py-1.5 rounded-lg border border-[#0F766E]/30 bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 text-[#0F766E] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t('backup.runDailyNow')}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#0F172A]">{t('backup.latestTitle')}</h3>
          <span className="text-xs font-semibold text-[#0F766E]">
            {latestBackup ? t('backup.oneRollingCopy') : t('backup.notCreated')}
          </span>
        </div>
        {!latestBackup ? (
          <p className="text-xs text-[#667085]">{t('backup.latestHint')}</p>
        ) : (
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <Lock className="w-4 h-4 text-[#0F766E] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#0F172A] truncate">{latestBackup.fileName}</p>
                <p className="text-xs text-[#667085] font-mono-nums">
                  {formatSize(latestBackup.size)} · {new Date(latestBackup.createdAt).toLocaleString()}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void triggerBackupReplaceDownload(latestBackup.blob, latestBackup.fileName)}
              className="px-3 py-1.5 rounded-lg border border-[#E4E7EC] text-xs font-semibold text-[#0F766E] hover:bg-[#F0FDFA] flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {t('backup.download')}
            </button>
          </div>
        )}
      </div>

      {message && (
        <div
          data-testid="backup-status-message"
          className={`px-4 py-3 rounded-xl text-xs font-medium border ${
            message.type === 'ok'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          disabled={busy || password.length < 8}
          onClick={() => void runBackupAndReplace(false)}
          className="flex-1 py-3 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
        >
          <CloudUpload className="w-4 h-4" />
          {busy ? t('backup.encrypting') : t('backup.backupNow')}
        </button>
        <button
          type="button"
          disabled={busy || password.length < 8}
          onClick={() => setShowRestoreConfirm(true)}
          className="flex-1 py-3 px-4 rounded-xl bg-white border border-[#E4E7EC] text-[#0F172A] hover:bg-[#F8FAFC] font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
        >
          <RotateCcw className="w-4 h-4 text-[#0F766E]" />
          {t('backup.restoreBtn')}
        </button>
      </div>

      <input
        ref={restoreInputRef}
        type="file"
        accept=".cmbak,*/*"
        onChange={handleRestoreFile}
        className="hidden"
      />

      {showRestoreConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-[#0F172A]">{t('backup.restoreTitle')}</h3>
            <p className="text-sm text-[#475467]">{t('backup.restoreDesc')}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRestoreConfirm(false)}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-[#475467] hover:bg-[#F8FAFC]"
              >
                {t('dash.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowRestoreConfirm(false);
                  restoreInputRef.current?.click();
                }}
                className="px-4 py-2 rounded-xl bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#115E59]"
              >
                {t('backup.chooseFile')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
