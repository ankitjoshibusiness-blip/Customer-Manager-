export const CANONICAL_ENCRYPTED_BACKUP_FILE = 'CustomerManager_Backup.cmbak';
export const CANONICAL_ZIP_BACKUP_FILE = 'CustomerManager_AllData.zip';

export type BackupFileKind = 'encrypted' | 'zip';

export function getCanonicalBackupFileName(kind: BackupFileKind): string {
  return kind === 'encrypted' ? CANONICAL_ENCRYPTED_BACKUP_FILE : CANONICAL_ZIP_BACKUP_FILE;
}

export interface DailyBackupScheduleInput {
  dailyEnabled: boolean;
  lastDailyRunAt: number;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns true when daily auto-backup is enabled and has not yet run today
 * (or at least 24 hours have passed since the last run).
 */
export function isDailyBackupDue(
  prefs: DailyBackupScheduleInput,
  nowMs: number = Date.now()
): boolean {
  if (!prefs.dailyEnabled) return false;
  if (!prefs.lastDailyRunAt || prefs.lastDailyRunAt <= 0) return true;
  if (nowMs - prefs.lastDailyRunAt >= ONE_DAY_MS) return true;

  const last = new Date(prefs.lastDailyRunAt);
  const now = new Date(nowMs);
  return (
    last.getFullYear() !== now.getFullYear() ||
    last.getMonth() !== now.getMonth() ||
    last.getDate() !== now.getDate()
  );
}

/**
 * Identifies stale numbered duplicates (e.g. "CustomerManager_Backup (1).cmbak")
 * or legacy dated ZIP backups (e.g. "CustomerManager_AllData_2026-12-04.zip")
 * inside a selected backup folder so they can be cleaned up when replacing the canonical file.
 */
export function isLegacyDuplicateBackupFile(fileName: string, kind: BackupFileKind): boolean {
  const trimmed = fileName.trim();
  const canonical = getCanonicalBackupFileName(kind);
  if (!trimmed || trimmed.toLowerCase() === canonical.toLowerCase()) {
    return false;
  }
  if (kind === 'encrypted') {
    return /^CustomerManager_Backup(?:[\s_-]+\(\d+\)|[\s_-]+\d+|_\d{4}-\d{2}-\d{2})\.cmbak$/i.test(
      trimmed
    );
  }
  return /^CustomerManager_AllData(?:[\s_-]+\(\d+\)|[\s_-]+\d+|_\d{4}-\d{2}-\d{2})\.zip$/i.test(
    trimmed
  );
}

export function isAutoBackupZipFileName(fileName: string): boolean {
  return fileName.trim().toLowerCase().endsWith('.zip');
}

export function isEncryptedBackupFileName(fileName: string): boolean {
  return fileName.trim().toLowerCase().endsWith('.cmbak');
}

/**
 * Decides whether a daily auto-backup run should invoke download/bridge save.
 * On Android APK with SAF bridge, silent in-place overwrite is safe in the background.
 * On web browsers without a directory handle, background runs stay inside IndexedDB vault
 * to avoid unsolicited browser download prompts; explicit user clicks always save/download.
 */
export function shouldTriggerDownloadOnAutoBackup(params: {
  hasAndroidBridge: boolean;
  interactiveSave: boolean;
}): boolean {
  return params.interactiveSave || params.hasAndroidBridge;
}

