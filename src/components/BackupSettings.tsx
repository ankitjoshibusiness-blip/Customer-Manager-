import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  CloudUpload,
  Download,
  FolderArchive,
  FolderOpen,
  HardDrive,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { StoredBackupInfo } from '../types/customer';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
import {
  clearBackupDirHandle,
  getBackupDirHandle,
  getLatestBackup,
  saveBackupDirHandle,
} from '../services/db';
import {
  clearAndroidBackupFolder,
  createEncryptedBackup,
  exportAllDataAsZip,
  getAndroidBackupFolderLabel,
  hasAndroidBackupFolderBridge,
  loadBackupPrefs,
  pickAndroidBackupFolder,
  restoreAutoBackupZip,
  restoreEncryptedBackup,
  runDailyAutoBackupIfDue,
  saveBackupPrefs,
  setAndroidBackupSubfolder,
  triggerBackupReplaceDownload,
  writeOrReplaceInDirectory,
} from '../services/backup';
import { isAutoBackupZipFileName, isDailyBackupDue } from '../utils/backupHelpers';
import { useLanguage } from '../contexts/LanguageContext';
import {
  BackupPasswordModal,
  type BackupPasswordModalMode,
} from './BackupPasswordModal';

interface BackupSettingsProps {
  onBack: () => void;
  onRestored: () => Promise<void>;
}

export const BackupSettings: React.FC<BackupSettingsProps> = ({ onBack, onRestored }) => {
  const { t } = useLanguage();
  const [sessionPassword, setSessionPassword] = useState('');
  const [prefs, setPrefs] = useState(() => loadBackupPrefs());
  const [latestBackup, setLatestBackup] = useState<StoredBackupInfo | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [passwordModalMode, setPasswordModalMode] = useState<BackupPasswordModalMode | null>(null);
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [customFolderInput, setCustomFolderInput] = useState('');
  const [folderNote, setFolderNote] = useState('');

  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const webkitFolderInputRef = useRef<HTMLInputElement | null>(null);
  const pendingRestorePasswordRef = useRef<string>('');
  const dailyAutoRanRef = useRef(false);

  useEffect(() => {
    getLatestBackup().then(setLatestBackup).catch(() => {});
    getBackupDirHandle()
      .then((handle) => {
        if (handle) setDirHandle(handle);
      })
      .catch(() => {});

    // Sync persisted Android SAF folder label when running inside the Android APK
    const androidLabel = getAndroidBackupFolderLabel();
    if (androidLabel) {
      setPrefs((prev) => {
        if (prev.folderLabel === androidLabel) return prev;
        const next = { ...prev, folderLabel: androidLabel };
        saveBackupPrefs(next);
        return next;
      });
    }
  }, []);

  useBackHandler(BACK_PRIORITY.SCREEN, () => {
    if (passwordModalMode) {
      setPasswordModalMode(null);
      return true;
    }
    if (folderModalOpen) {
      setFolderModalOpen(false);
      return true;
    }
    onBack();
    return true;
  });

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const runBackupAndReplace = useCallback(
    async (isDaily: boolean, explicitPassword?: string) => {
      const effectivePassword = explicitPassword ?? sessionPassword;
      if (effectivePassword.length < 8) return;
      setBusy(true);
      setMessage(null);
      try {
        const saved = await createEncryptedBackup(effectivePassword);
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
    [sessionPassword, dirHandle, prefs]
  );

  const runPasswordlessDailyBackup = useCallback(
    async (options: { force: boolean; interactiveSave: boolean }) => {
      if (busy) return;
      setBusy(true);
      setMessage(null);
      try {
        const res = await runDailyAutoBackupIfDue({
          force: options.force,
          interactiveSave: options.interactiveSave,
          dirHandle,
        });
        if (res.saved) {
          setLatestBackup(res.saved);
        }
        if (res.prefs) {
          setPrefs(res.prefs);
        }
        if (res.error) {
          setMessage({ type: 'err', text: res.error });
        } else if (res.ran && res.message) {
          setMessage({ type: 'ok', text: res.message });
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, dirHandle]
  );

  // Auto-run passwordless daily backup whenever enabled and due (no password required!)
  useEffect(() => {
    if (!prefs.dailyEnabled || busy) return;
    if (!isDailyBackupDue(prefs)) {
      dailyAutoRanRef.current = false;
      return;
    }
    if (dailyAutoRanRef.current) return;
    dailyAutoRanRef.current = true;
    void runPasswordlessDailyBackup({ force: false, interactiveSave: false });
  }, [prefs, busy, runPasswordlessDailyBackup]);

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

  const applyNamedBackupFolder = async (folderName: string, fullLabel?: string) => {
    const cleaned = folderName
      .replace(/[<>:"\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return;
    const label = fullLabel || cleaned;
    setDirHandle(null);
    await clearBackupDirHandle().catch(() => {});
    setAndroidBackupSubfolder(cleaned);
    const next = { ...prefs, folderLabel: label, customSubfolder: cleaned };
    setPrefs(next);
    saveBackupPrefs(next);
    setFolderModalOpen(false);
    setFolderNote(`Active folder: ${label}`);
    setMessage({
      type: 'ok',
      text: `Backup folder updated to "${label}". Future backups will save here automatically.`,
    });
  };

  const handleResetBackupFolder = async () => {
    setDirHandle(null);
    await clearBackupDirHandle().catch(() => {});
    clearAndroidBackupFolder();
    const next = { ...prefs, folderLabel: '', customSubfolder: '' };
    setPrefs(next);
    saveBackupPrefs(next);
    setFolderModalOpen(false);
    setFolderNote('Reset to default folder');
    setMessage({
      type: 'ok',
      text: 'Backup folder reset to default (Downloads/Customer Manager).',
    });
  };

  const handleWebkitFolderPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    const firstFile = files && files.length > 0 ? files[0] : null;
    e.target.value = '';
    const relPath =
      firstFile && 'webkitRelativePath' in firstFile
        ? String((firstFile as File & { webkitRelativePath?: string }).webkitRelativePath || '')
        : '';
    const pickedName = relPath.includes('/') ? relPath.split('/')[0].trim() : '';
    if (!pickedName) return;
    await applyNamedBackupFolder(pickedName, pickedName);
  };

  const handleChooseFolder = async () => {
    setFolderNote('');

    // 1. Android APK: open the real native Android system folder picker (ACTION_OPEN_DOCUMENT_TREE)
    if (hasAndroidBackupFolderBridge()) {
      const picked = await pickAndroidBackupFolder();
      if (picked.success && picked.label) {
        setDirHandle(null);
        await clearBackupDirHandle().catch(() => {});
        const next = { ...prefs, folderLabel: picked.label, customSubfolder: '' };
        setPrefs(next);
        saveBackupPrefs(next);
        setFolderNote(`Active folder: ${picked.label}`);
        setMessage({
          type: 'ok',
          text: `Backup folder selected: ${picked.label} (future backups will overwrite the previous file here).`,
        });
        return;
      }
      if (picked.cancelled) return;
      // If Android picker returned an error, fall through to our Backup Folder modal
    }

    // 2. Standalone Chromium desktop: try File System Access API
    const picker = (
      window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> }
    ).showDirectoryPicker;
    if (picker) {
      try {
        const handle = await picker();
        setDirHandle(handle);
        await saveBackupDirHandle(handle).catch(() => {});
        const label = handle.name || 'Selected folder';
        const next = { ...prefs, folderLabel: label, customSubfolder: '' };
        setPrefs(next);
        saveBackupPrefs(next);
        setFolderNote(`Active folder: ${label}`);
        setMessage({
          type: 'ok',
          text: `Backup folder selected: ${label} (future backups will overwrite old file here).`,
        });
        return;
      } catch (err) {
        const errName = err instanceof DOMException || err instanceof Error ? err.name : '';
        if (errName === 'AbortError') {
          // User explicitly dismissed the OS directory picker
          return;
        }
        // SecurityError (e.g. iframe preview) or unsupported context -> fall through to folder modal
      }
    }

    // 3. Mobile browsers / Safari / Firefox / embedded preview: open dedicated Backup Folder modal
    setCustomFolderInput(prefs.customSubfolder || prefs.folderLabel || '');
    setFolderModalOpen(true);
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const restorePassword = pendingRestorePasswordRef.current;
    pendingRestorePasswordRef.current = '';
    if (!file || restorePassword.length < 8) return;

    setBusy(true);
    setMessage(null);
    try {
      const count = await restoreEncryptedBackup(file, restorePassword);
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

  const handlePasswordModalSubmit = (enteredPassword: string) => {
    const activeMode = passwordModalMode;
    setPasswordModalMode(null);

    if (activeMode === 'restore') {
      pendingRestorePasswordRef.current = enteredPassword;
      restoreInputRef.current?.click();
      return;
    }

    setSessionPassword(enteredPassword);
    void runBackupAndReplace(activeMode === 'daily', enteredPassword);
  };

  const handleRestoreLatestAutoBackup = async () => {
    if (!latestBackup || !isAutoBackupZipFileName(latestBackup.fileName)) return;
    setBusy(true);
    setMessage(null);
    try {
      const count = await restoreAutoBackupZip(latestBackup.blob);
      await onRestored();
      setMessage({
        type: 'ok',
        text: `Auto-backup restored successfully without password (${count} customer record(s)).`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Auto-backup restore failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDaily = () => {
    const nextEnabled = !prefs.dailyEnabled;
    const next = { ...prefs, dailyEnabled: nextEnabled };
    if (nextEnabled) {
      dailyAutoRanRef.current = false;
    }
    setPrefs(next);
    saveBackupPrefs(next);
    if (nextEnabled && isDailyBackupDue(next)) {
      dailyAutoRanRef.current = true;
      void runPasswordlessDailyBackup({ force: true, interactiveSave: false });
    } else if (nextEnabled) {
      setMessage({
        type: 'ok',
        text: 'Automatic daily backup is ON (runs automatically without password).',
      });
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Page Title */}
      <div>
        <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">
          {t('settings.backupRestore')}
        </h2>
        <p className="text-xs text-[#667085] mt-0.5">{t('backup.subtitle')}</p>
      </div>

      {/* Section 1: Encrypted Vault Hero & Primary Backup/Restore Actions */}
      <section
        aria-label={t('backup.encryptedTitle')}
        className="rounded-2xl bg-[#0F172A] text-white p-5 sm:p-6 space-y-5 shadow-sm"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/10 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-[#2DD4BF]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold tracking-tight text-white">
              {t('backup.encryptedTitle')}
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              {latestBackup ? t('backup.oneRollingCopy') : t('backup.notCreated')}
            </p>
          </div>
        </div>

        {/* Latest Rolling Backup Metadata */}
        <div className="rounded-xl bg-white/[0.06] border border-white/10 px-4 py-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {t('backup.latestTitle')}
            </span>
            {latestBackup && (
              <span className="text-[11px] font-mono-nums font-semibold text-[#2DD4BF]">
                {formatSize(latestBackup.size)}
              </span>
            )}
          </div>
          {latestBackup ? (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-semibold text-white flex items-center gap-1.5 min-w-0">
                  {isAutoBackupZipFileName(latestBackup.fileName) ? (
                    <FolderArchive className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                  )}
                  <span className="truncate">{latestBackup.fileName}</span>
                </p>
                <p className="text-xs text-slate-300 font-mono-nums">
                  {new Date(latestBackup.createdAt).toLocaleString()}
                  {isAutoBackupZipFileName(latestBackup.fileName) ? (
                    <span className="font-sans text-[#5EEAD4]"> · Auto (No password)</span>
                  ) : null}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isAutoBackupZipFileName(latestBackup.fileName) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRestoreLatestAutoBackup()}
                    className="flex-1 sm:flex-none min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-xs font-semibold text-white flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void triggerBackupReplaceDownload(latestBackup.blob, latestBackup.fileName)
                  }
                  className="flex-1 sm:flex-none min-h-[38px] px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#2DD4BF]" />
                  {t('backup.download')}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-300 leading-relaxed">
              {t('backup.latestHint')}
            </p>
          )}
        </div>

        {/* Primary Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => setPasswordModalMode('backup')}
            className="min-h-[46px] py-3 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
          >
            <CloudUpload className="w-4 h-4 shrink-0" />
            <span>{busy ? t('backup.encrypting') : t('backup.backupNow')}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => setPasswordModalMode('restore')}
            className="min-h-[46px] py-3 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
          >
            <RotateCcw className="w-4 h-4 text-[#2DD4BF] shrink-0" />
            <span>{t('backup.restoreBtn')}</span>
          </button>
        </div>

        {/* Subtle Replace-Mode Status Line */}
        <div
          data-testid="backup-replace-notice"
          className="pt-3 border-t border-white/10 flex items-start gap-2 text-[11px] leading-relaxed text-slate-300"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0 mt-0.5" />
          <span>{t('backup.overwriteBadge')}</span>
        </div>
      </section>

      {/* Inline Feedback Banner */}
      {message && (
        <div
          data-testid="backup-status-message"
          role="status"
          className={`flex items-start justify-between gap-3 px-4 py-3.5 rounded-2xl text-xs font-medium border ${
            message.type === 'ok'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {message.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{message.text}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setMessage(null)}
            className="p-1 rounded-lg hover:bg-black/5 shrink-0 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Section 2: Folder-wise ZIP Data Export */}
      <section
        aria-label={t('backup.exportZipTitle')}
        className="bg-white rounded-2xl border border-[#E4E7EC] p-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#F0FDFA] border border-[#CCFBF1] flex items-center justify-center shrink-0">
              <FolderArchive className="w-5 h-5 text-[#0F766E]" />
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A]">
                {t('backup.exportZipTitle')}
              </h3>
              <p className="text-xs text-[#475467] leading-relaxed">
                {t('backup.exportZipDesc')}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={zipBusy || busy}
            onClick={handleExportFolderZip}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
          >
            <Download className="w-4 h-4" />
            {zipBusy ? t('backup.preparingZip') : t('backup.downloadZip')}
          </button>
        </div>
      </section>

      {/* Section 3: Unified Storage & Automation Settings */}
      <section
        aria-label={t('backup.locationsTitle')}
        className="bg-white rounded-2xl border border-[#E4E7EC] overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[#F2F4F7] bg-[#F8FAFC]">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#667085]">
            {t('backup.locationsTitle')}
          </h3>
        </div>

        <div className="divide-y divide-[#F2F4F7]">
          {/* Row 1: Local Vault */}
          <div className="px-5 py-4 flex items-start gap-3.5">
            <div className="w-9 h-9 rounded-xl bg-[#F2F4F7] flex items-center justify-center shrink-0 mt-0.5">
              <HardDrive className="w-4 h-4 text-[#0F766E]" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#0F172A]">
                {t('backup.localVault')}
              </p>
              <p className="text-xs text-[#667085] mt-0.5 leading-relaxed">
                {t('backup.localVaultDesc')}
              </p>
            </div>
          </div>

          {/* Row 2: Device / Cloud Folder */}
          <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#F2F4F7] flex items-center justify-center shrink-0 mt-0.5">
                <FolderOpen className="w-4 h-4 text-[#0F766E]" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#0F172A]">
                  {t('backup.folderTitle')}
                </p>
                <p
                  data-testid="backup-folder-label"
                  className="text-xs text-[#667085] mt-0.5 leading-relaxed break-words"
                >
                  {prefs.folderLabel || t('backup.folderDefault')}
                </p>
                {folderNote && (
                  <p className="text-[11px] font-semibold text-[#0F766E] mt-1">{folderNote}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              data-testid="backup-choose-folder-btn"
              onClick={handleChooseFolder}
              className="min-h-[40px] ml-[50px] sm:ml-0 px-3.5 py-2 rounded-xl border border-[#E4E7EC] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 self-start sm:self-center transition-colors"
            >
              {prefs.folderLabel ? t('backup.changeFolder') : t('backup.chooseFolder')}
            </button>
          </div>

          {/* Row 3: Automatic Daily Backup */}
          <div className="px-5 py-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#F2F4F7] flex items-center justify-center shrink-0 mt-0.5">
                  <CalendarClock className="w-4 h-4 text-[#0F766E]" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0F172A]">
                    {t('backup.dailyTitle')}
                  </p>
                  <p className="text-xs text-[#667085] mt-0.5 leading-relaxed">
                    {t('backup.dailyDesc')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={prefs.dailyEnabled}
                aria-label={t('backup.dailyTitle')}
                onClick={handleToggleDaily}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2 ${
                  prefs.dailyEnabled ? 'bg-[#0F766E]' : 'bg-[#D0D5DD]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    prefs.dailyEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {(prefs.dailyEnabled || prefs.lastDailyRunAt > 0) && (
              <div className="pl-12 pt-1 flex flex-wrap items-center justify-between gap-2.5">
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
                    data-testid="run-daily-backup-now-btn"
                    disabled={busy}
                    onClick={() =>
                      void runPasswordlessDailyBackup({ force: true, interactiveSave: true })
                    }
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#0F766E]/30 bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 text-[#0F766E] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                    {busy ? 'Running…' : t('backup.runDailyNow')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      <input
        ref={restoreInputRef}
        type="file"
        accept=".cmbak,*/*"
        onChange={handleRestoreFile}
        className="hidden"
      />

      <input
        ref={webkitFolderInputRef}
        type="file"
        data-testid="backup-webkit-folder-input"
        webkitdirectory=""
        onChange={handleWebkitFolderPicked}
        className="hidden"
      />

      {folderModalOpen && (
        <div
          data-testid="backup-folder-modal"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-[#E4E7EC] w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E4E7EC] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#F0FDFA] border border-[#CCFBF1] flex items-center justify-center shrink-0">
                  <FolderOpen className="w-4 h-4 text-[#0F766E]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#0F172A] truncate">
                    {t('backup.chooseFolder')}
                  </h3>
                  <p className="text-[11px] text-[#667085] truncate">
                    Select where backup files are saved
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close folder picker"
                onClick={() => setFolderModalOpen(false)}
                className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#667085]">
                  Quick folders
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {[
                    { name: 'Customer Manager', label: 'Downloads / Customer Manager' },
                    { name: 'CUBE Backups', label: 'Downloads / CUBE Backups' },
                    { name: 'Documents/CUBE Backups', label: 'Documents / CUBE Backups' },
                  ].map((preset) => {
                    const active = prefs.folderLabel === preset.label;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => void applyNamedBackupFolder(preset.name, preset.label)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? 'border-[#0F766E] bg-[#F0FDFA] text-[#115E59]'
                            : 'border-[#E4E7EC] bg-[#F8FAFC] hover:bg-[#F0FDFA]/60 text-[#0F172A]'
                        }`}
                      >
                        <span className="text-xs font-semibold truncate">{preset.label}</span>
                        {active && <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="backup-custom-folder-input"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#667085]"
                >
                  Custom folder name
                </label>
                <div className="flex gap-2">
                  <input
                    id="backup-custom-folder-input"
                    data-testid="backup-custom-folder-input"
                    type="text"
                    value={customFolderInput}
                    onChange={(e) => setCustomFolderInput(e.target.value)}
                    placeholder="e.g. Office Backups"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-xs text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  />
                  <button
                    type="button"
                    data-testid="backup-save-folder-btn"
                    disabled={!customFolderInput.trim()}
                    onClick={() =>
                      void applyNamedBackupFolder(
                        customFolderInput.trim(),
                        `Downloads / ${customFolderInput.trim()}`
                      )
                    }
                    className="px-3.5 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold disabled:opacity-50 shrink-0 transition-colors"
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-[#F2F4F7] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => webkitFolderInputRef.current?.click()}
                  className="px-3 py-2 rounded-xl border border-[#E4E7EC] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] flex items-center gap-1.5 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#0F766E]" />
                  Browse device folder
                </button>
                {prefs.folderLabel && (
                  <button
                    type="button"
                    data-testid="backup-reset-folder-btn"
                    onClick={() => void handleResetBackupFolder()}
                    className="px-3 py-2 rounded-xl text-xs font-semibold text-[#667085] hover:text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors"
                  >
                    Reset default
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {passwordModalMode && (
        <BackupPasswordModal
          mode={passwordModalMode}
          initialPassword={passwordModalMode === 'restore' ? '' : sessionPassword}
          busy={busy}
          onClose={() => setPasswordModalMode(null)}
          onSubmit={handlePasswordModalSubmit}
        />
      )}
    </div>
  );
};
