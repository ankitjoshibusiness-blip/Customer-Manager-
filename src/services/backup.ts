import JSZip from 'jszip';
import type { Customer, StoredBackupInfo } from '../types/customer';
import {
  getAllCustomers,
  getAllMediaRecords,
  getBackupDirHandle,
  replaceAllCustomers,
  replaceAllMediaRecords,
  saveLatestBackup,
  type StoredMediaRecord,
} from './db';
import {
  getCanonicalBackupFileName,
  isDailyBackupDue,
  isLegacyDuplicateBackupFile,
  shouldTriggerDownloadOnAutoBackup,
  type BackupFileKind,
} from '../utils/backupHelpers';
import {
  LEGACY_SINGLE_SHOT_MAX_BYTES,
  blobToBase64Safe,
  saveBackupViaAndroidBridge,
  type AndroidBackupBridgeHost,
  type AndroidDownloaderBridge,
} from '../utils/androidBackupBridge';
import { APP_LANGUAGE_STORAGE_KEY } from '../utils/i18n';
import { htmlNotesToPlainText } from '../utils/notesFormatting';
import { TAB_ORDER_STORAGE_KEY, VISIBLE_TABS_STORAGE_KEY } from '../utils/profileTabs';

const MAGIC = 'CMBAK01';
const BACKUP_PREFS_KEY = 'customer_manager_backup_prefs';

export interface BackupPrefs {
  dailyEnabled: boolean;
  lastDailyRunAt: number;
  folderLabel: string;
  customSubfolder?: string;
}

export function loadBackupPrefs(): BackupPrefs {
  try {
    const raw = localStorage.getItem(BACKUP_PREFS_KEY);
    if (!raw) return { dailyEnabled: false, lastDailyRunAt: 0, folderLabel: '', customSubfolder: '' };
    return {
      dailyEnabled: false,
      lastDailyRunAt: 0,
      folderLabel: '',
      customSubfolder: '',
      ...JSON.parse(raw),
    };
  } catch {
    return { dailyEnabled: false, lastDailyRunAt: 0, folderLabel: '', customSubfolder: '' };
  }
}

export function saveBackupPrefs(prefs: BackupPrefs): void {
  localStorage.setItem(BACKUP_PREFS_KEY, JSON.stringify(prefs));
}

async function deriveAesKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: 210_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptBytes(plainBytes: Uint8Array, password: string): Promise<Uint8Array> {
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);
  const key = await deriveAesKey(password, salt);
  const plainBuffer = new ArrayBuffer(plainBytes.byteLength);
  new Uint8Array(plainBuffer).set(plainBytes);
  const ivBuffer = new ArrayBuffer(iv.byteLength);
  new Uint8Array(ivBuffer).set(iv);
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivBuffer }, key, plainBuffer);
  const cipherBytes = new Uint8Array(cipherBuffer);

  const magicBytes = new TextEncoder().encode(MAGIC);
  const out = new Uint8Array(magicBytes.length + salt.length + iv.length + cipherBytes.length);
  out.set(magicBytes, 0);
  out.set(salt, magicBytes.length);
  out.set(iv, magicBytes.length + salt.length);
  out.set(cipherBytes, magicBytes.length + salt.length + iv.length);
  return out;
}

async function decryptBytes(encryptedBytes: Uint8Array, password: string): Promise<Uint8Array> {
  const magicLen = MAGIC.length;
  if (encryptedBytes.length < magicLen + 16 + 12 + 16) {
    throw new Error('Invalid or damaged backup file.');
  }
  const header = new TextDecoder().decode(encryptedBytes.slice(0, magicLen));
  if (header !== MAGIC) {
    throw new Error('Invalid backup file format.');
  }
  const salt = encryptedBytes.slice(magicLen, magicLen + 16);
  const iv = encryptedBytes.slice(magicLen + 16, magicLen + 28);
  const cipher = encryptedBytes.slice(magicLen + 28);
  const key = await deriveAesKey(password, salt);

  const ivBuffer = new ArrayBuffer(iv.byteLength);
  new Uint8Array(ivBuffer).set(iv);
  const cipherBuffer = new ArrayBuffer(cipher.byteLength);
  new Uint8Array(cipherBuffer).set(cipher);

  try {
    const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBuffer }, key, cipherBuffer);
    return new Uint8Array(plainBuffer);
  } catch {
    throw new Error('Incorrect backup password or corrupted backup file.');
  }
}

export async function createEncryptedBackup(password: string): Promise<StoredBackupInfo> {
  if (password.length < 8) {
    throw new Error('Backup password must contain at least 8 characters.');
  }
  const customers = await getAllCustomers();
  const media = await getAllMediaRecords();

  const zip = new JSZip();
  zip.file('customers.json', JSON.stringify(customers));

  const mediaIndex: Array<{ id: string; mimeType: string; name: string; createdAt: number; entry: string }> = [];
  for (const item of media) {
    const entry = `attachments/${item.id}`;
    const buf = await item.blob.arrayBuffer();
    zip.file(entry, buf);
    mediaIndex.push({
      id: item.id,
      mimeType: item.mimeType,
      name: item.name,
      createdAt: item.createdAt,
      entry,
    });
  }
  zip.file('media_index.json', JSON.stringify(mediaIndex));

  const uiPrefs = {
    visible_profile_tabs: localStorage.getItem(VISIBLE_TABS_STORAGE_KEY),
    profile_tab_order: localStorage.getItem(TAB_ORDER_STORAGE_KEY),
    extra_docs_v1: localStorage.getItem('customer_manager_extra_docs_v1'),
    app_language: localStorage.getItem(APP_LANGUAGE_STORAGE_KEY),
  };
  zip.file('ui_preferences.json', JSON.stringify(uiPrefs));

  const now = Date.now();
  zip.file(
    'backup_info.txt',
    `CUBE backup\nFormat: 2\nCreated: ${now}\nCustomers: ${customers.length}\nMedia: ${media.length}\n`
  );

  const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const encryptedBytes = await encryptBytes(zipBytes, password);

  // Verify round-trip decryption before committing rolling copy
  const verified = await decryptBytes(encryptedBytes, password);
  if (verified.length === 0) {
    throw new Error('Backup verification failed.');
  }

  const blobBuffer = new ArrayBuffer(encryptedBytes.byteLength);
  new Uint8Array(blobBuffer).set(encryptedBytes);
  const blob = new Blob([blobBuffer], { type: 'application/octet-stream' });

  const saved = await saveLatestBackup({
    fileName: getCanonicalBackupFileName('encrypted'),
    size: blob.size,
    createdAt: now,
    blob,
  });

  return saved;
}

export async function restoreEncryptedBackup(file: File, password: string): Promise<number> {
  if (password.length < 8) {
    throw new Error('Backup password must contain at least 8 characters.');
  }
  const rawBuffer = await file.arrayBuffer();
  const plainBytes = await decryptBytes(new Uint8Array(rawBuffer), password);
  const zip = await JSZip.loadAsync(plainBytes);

  const infoFile = zip.file('backup_info.txt');
  const customersFile = zip.file('customers.json');
  if (!infoFile || !customersFile) {
    throw new Error('Backup is incomplete or unsupported.');
  }

  const customersJson = await customersFile.async('string');
  const customers = JSON.parse(customersJson) as Customer[];
  if (!Array.isArray(customers)) {
    throw new Error('Invalid customer database inside backup.');
  }

  const mediaRecords: StoredMediaRecord[] = [];
  const mediaIndexFile = zip.file('media_index.json');
  if (mediaIndexFile) {
    const parsedIndex = JSON.parse(await mediaIndexFile.async('string')) as unknown;
    const indexList = Array.isArray(parsedIndex)
      ? (parsedIndex as Array<{
          id?: unknown;
          mimeType?: unknown;
          name?: unknown;
          createdAt?: unknown;
          entry?: unknown;
        }>)
      : [];
    for (const meta of indexList) {
      if (
        !meta ||
        typeof meta.id !== 'string' ||
        typeof meta.entry !== 'string' ||
        !meta.entry.startsWith('attachments/') ||
        meta.entry.includes('..')
      ) {
        continue;
      }
      const entryFile = zip.file(meta.entry);
      if (!entryFile) continue;
      const bytes = await entryFile.async('uint8array');
      const buf = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buf).set(bytes);
      const mimeType = typeof meta.mimeType === 'string' && meta.mimeType ? meta.mimeType : 'application/octet-stream';
      mediaRecords.push({
        id: meta.id,
        mimeType,
        name: typeof meta.name === 'string' && meta.name ? meta.name : meta.id,
        createdAt: typeof meta.createdAt === 'number' && Number.isFinite(meta.createdAt) ? meta.createdAt : Date.now(),
        blob: new Blob([buf], { type: mimeType }),
      });
    }
  }

  // Keep a verified safety backup of the current state before replacing
  await createEncryptedBackup(password);

  await replaceAllMediaRecords(mediaRecords);
  await replaceAllCustomers(customers);

  const uiFile = zip.file('ui_preferences.json');
  if (uiFile) {
    try {
      const uiPrefs = JSON.parse(await uiFile.async('string')) as {
        visible_profile_tabs?: string | null;
        profile_tab_order?: string | null;
        extra_docs_v1?: string | null;
        app_language?: string | null;
      };
      if (uiPrefs.visible_profile_tabs) {
        localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, uiPrefs.visible_profile_tabs);
      }
      if (uiPrefs.profile_tab_order) {
        localStorage.setItem(TAB_ORDER_STORAGE_KEY, uiPrefs.profile_tab_order);
      }
      if (uiPrefs.extra_docs_v1) {
        localStorage.setItem('customer_manager_extra_docs_v1', uiPrefs.extra_docs_v1);
      }
      if (uiPrefs.app_language) {
        localStorage.setItem(APP_LANGUAGE_STORAGE_KEY, uiPrefs.app_language);
      }
    } catch {
      // Ignore invalid UI prefs
    }
  }

  return customers.length;
}

async function buildBackupZipArchive(encrypted: boolean): Promise<{
  zipBytes: Uint8Array;
  createdAt: number;
  customerCount: number;
  mediaCount: number;
}> {
  const customers = await getAllCustomers();
  const media = await getAllMediaRecords();

  const zip = new JSZip();
  zip.file('customers.json', JSON.stringify(customers));

  const mediaIndex: Array<{ id: string; mimeType: string; name: string; createdAt: number; entry: string }> = [];
  for (const item of media) {
    const entry = `attachments/${item.id}`;
    const buf = await item.blob.arrayBuffer();
    zip.file(entry, buf);
    mediaIndex.push({
      id: item.id,
      mimeType: item.mimeType,
      name: item.name,
      createdAt: item.createdAt,
      entry,
    });
  }
  zip.file('media_index.json', JSON.stringify(mediaIndex));

  const uiPrefs = {
    visible_profile_tabs: localStorage.getItem(VISIBLE_TABS_STORAGE_KEY),
    profile_tab_order: localStorage.getItem(TAB_ORDER_STORAGE_KEY),
    extra_docs_v1: localStorage.getItem('customer_manager_extra_docs_v1'),
    app_language: localStorage.getItem(APP_LANGUAGE_STORAGE_KEY),
  };
  zip.file('ui_preferences.json', JSON.stringify(uiPrefs));

  const now = Date.now();
  zip.file(
    'backup_info.txt',
    `CUBE backup\nFormat: 2\nEncrypted: ${encrypted ? 'true' : 'false'}\nKind: ${encrypted ? 'manual-encrypted' : 'daily-auto'}\nCreated: ${now}\nCustomers: ${customers.length}\nMedia: ${media.length}\n`
  );

  const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { zipBytes, createdAt: now, customerCount: customers.length, mediaCount: media.length };
}

/**
 * Creates a passwordless rolling daily auto-backup (.zip) in IndexedDB so automatic
 * daily backups continue running reliably without prompting the user for a password.
 */
export async function createDailyAutoBackup(): Promise<StoredBackupInfo> {
  const { zipBytes, createdAt } = await buildBackupZipArchive(false);
  const blobBuffer = new ArrayBuffer(zipBytes.byteLength);
  new Uint8Array(blobBuffer).set(zipBytes);
  const blob = new Blob([blobBuffer], { type: 'application/zip' });

  const saved = await saveLatestBackup({
    fileName: getCanonicalBackupFileName('zip'),
    size: blob.size,
    createdAt,
    blob,
  });

  return saved;
}

/**
 * Restores a passwordless daily auto-backup (.zip) archive created by createDailyAutoBackup().
 */
export async function restoreAutoBackupZip(file: Blob | File): Promise<number> {
  const rawBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(new Uint8Array(rawBuffer));

  const infoFile = zip.file('backup_info.txt');
  const customersFile = zip.file('customers.json');
  if (!infoFile || !customersFile) {
    throw new Error('This ZIP is not a restorable CUBE auto-backup file.');
  }

  const customersJson = await customersFile.async('string');
  const customers = JSON.parse(customersJson) as Customer[];
  if (!Array.isArray(customers)) {
    throw new Error('Invalid customer database inside auto-backup.');
  }

  const mediaRecords: StoredMediaRecord[] = [];
  const mediaIndexFile = zip.file('media_index.json');
  if (mediaIndexFile) {
    const parsedIndex = JSON.parse(await mediaIndexFile.async('string')) as unknown;
    const indexList = Array.isArray(parsedIndex)
      ? (parsedIndex as Array<{
          id?: unknown;
          mimeType?: unknown;
          name?: unknown;
          createdAt?: unknown;
          entry?: unknown;
        }>)
      : [];
    for (const meta of indexList) {
      if (
        !meta ||
        typeof meta.id !== 'string' ||
        typeof meta.entry !== 'string' ||
        !meta.entry.startsWith('attachments/') ||
        meta.entry.includes('..')
      ) {
        continue;
      }
      const entryFile = zip.file(meta.entry);
      if (!entryFile) continue;
      const bytes = await entryFile.async('uint8array');
      const buf = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buf).set(bytes);
      const mimeType = typeof meta.mimeType === 'string' && meta.mimeType ? meta.mimeType : 'application/octet-stream';
      mediaRecords.push({
        id: meta.id,
        mimeType,
        name: typeof meta.name === 'string' && meta.name ? meta.name : meta.id,
        createdAt: typeof meta.createdAt === 'number' && Number.isFinite(meta.createdAt) ? meta.createdAt : Date.now(),
        blob: new Blob([buf], { type: mimeType }),
      });
    }
  }

  await replaceAllMediaRecords(mediaRecords);
  await replaceAllCustomers(customers);

  const uiFile = zip.file('ui_preferences.json');
  if (uiFile) {
    try {
      const uiPrefs = JSON.parse(await uiFile.async('string')) as {
        visible_profile_tabs?: string | null;
        profile_tab_order?: string | null;
        extra_docs_v1?: string | null;
        app_language?: string | null;
      };
      if (uiPrefs.visible_profile_tabs) {
        localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, uiPrefs.visible_profile_tabs);
      }
      if (uiPrefs.profile_tab_order) {
        localStorage.setItem(TAB_ORDER_STORAGE_KEY, uiPrefs.profile_tab_order);
      }
      if (uiPrefs.extra_docs_v1) {
        localStorage.setItem('customer_manager_extra_docs_v1', uiPrefs.extra_docs_v1);
      }
      if (uiPrefs.app_language) {
        localStorage.setItem(APP_LANGUAGE_STORAGE_KEY, uiPrefs.app_language);
      }
    } catch {
      // Ignore invalid UI prefs
    }
  }

  return customers.length;
}

export interface DailyAutoBackupRunResult {
  ran: boolean;
  saved?: StoredBackupInfo;
  prefs?: BackupPrefs;
  outcome?: 'dir-replaced' | 'dir-saved' | 'android-replaced' | 'downloaded' | 'vault-only';
  message?: string;
  error?: string;
}

let activeDailyAutoBackupPromise: Promise<DailyAutoBackupRunResult> | null = null;

/**
 * Runs a passwordless automatic daily backup when enabled and due (or when forced manually).
 * Deduplicates concurrent callers so App unlock + BackupSettings never double-run.
 */
export function runDailyAutoBackupIfDue(options?: {
  force?: boolean;
  interactiveSave?: boolean;
  dirHandle?: FileSystemDirectoryHandle | null;
}): Promise<DailyAutoBackupRunResult> {
  if (activeDailyAutoBackupPromise) {
    return activeDailyAutoBackupPromise;
  }

  const task = (async (): Promise<DailyAutoBackupRunResult> => {
    const prefs = loadBackupPrefs();
    const force = Boolean(options?.force);
    const interactiveSave = Boolean(options?.interactiveSave);

    if (!force && (!prefs.dailyEnabled || !isDailyBackupDue(prefs))) {
      return { ran: false, prefs };
    }

    try {
      const saved = await createDailyAutoBackup();
      let outcome: DailyAutoBackupRunResult['outcome'] = 'vault-only';
      let message = `Daily auto-backup updated in local vault (${saved.fileName}) without password.`;

      const effectiveHandle =
        options?.dirHandle !== undefined
          ? options.dirHandle
          : await getBackupDirHandle().catch(() => undefined);

      if (effectiveHandle) {
        try {
          const writeResult = await writeOrReplaceInDirectory(
            effectiveHandle,
            saved.blob,
            'zip',
            interactiveSave
          );
          const cleanupNote =
            writeResult.removedDuplicates > 0
              ? ` (${writeResult.removedDuplicates} old duplicate removed)`
              : '';
          outcome = writeResult.replacedExisting ? 'dir-replaced' : 'dir-saved';
          message = writeResult.replacedExisting
            ? `Daily auto-backup replaced "${writeResult.fileName}" in "${effectiveHandle.name}" & vault${cleanupNote}.`
            : `Daily auto-backup saved to "${effectiveHandle.name}" & vault (${writeResult.fileName})${cleanupNote}.`;
        } catch {
          if (
            shouldTriggerDownloadOnAutoBackup({
              hasAndroidBridge: hasAndroidBackupFolderBridge(),
              interactiveSave,
            })
          ) {
            const dlOutcome = await triggerBackupReplaceDownload(saved.blob, saved.fileName);
            outcome = dlOutcome;
            message =
              dlOutcome === 'android-replaced'
                ? `Daily auto-backup replaced "${saved.fileName}" in Downloads/Customer Manager & vault.`
                : `Daily auto-backup saved to vault & downloaded "${saved.fileName}".`;
          }
        }
      } else if (
        shouldTriggerDownloadOnAutoBackup({
          hasAndroidBridge: hasAndroidBackupFolderBridge(),
          interactiveSave,
        })
      ) {
        const dlOutcome = await triggerBackupReplaceDownload(saved.blob, saved.fileName);
        outcome = dlOutcome;
        message =
          dlOutcome === 'android-replaced'
            ? `Daily auto-backup replaced "${saved.fileName}" in Downloads/Customer Manager & vault.`
            : `Daily auto-backup saved to vault & downloaded "${saved.fileName}".`;
      }

      const nextPrefs: BackupPrefs = { ...loadBackupPrefs(), lastDailyRunAt: saved.createdAt };
      saveBackupPrefs(nextPrefs);

      return { ran: true, saved, prefs: nextPrefs, outcome, message };
    } catch (err) {
      return {
        ran: false,
        prefs: loadBackupPrefs(),
        error: err instanceof Error ? err.message : 'Automatic daily backup failed.',
      };
    }
  })();

  activeDailyAutoBackupPromise = task.finally(() => {
    activeDailyAutoBackupPromise = null;
  });

  return activeDailyAutoBackupPromise;
}

interface AndroidBackupFolderBridge {
  pickFolder?: () => void;
  getSavedFolderLabel?: () => string;
  clearSavedFolder?: () => boolean;
  setSubfolderName?: (name: string) => boolean;
}

export interface AndroidFolderPickResult {
  success: boolean;
  cancelled?: boolean;
  label?: string;
  uri?: string;
  error?: string;
}

export function hasAndroidBackupFolderBridge(): boolean {
  const bridge = (window as unknown as { AndroidBackupFolder?: AndroidBackupFolderBridge })
    .AndroidBackupFolder;
  return Boolean(bridge && typeof bridge.pickFolder === 'function');
}

export function getAndroidBackupFolderLabel(): string {
  const bridge = (window as unknown as { AndroidBackupFolder?: AndroidBackupFolderBridge })
    .AndroidBackupFolder;
  try {
    return bridge?.getSavedFolderLabel?.()?.trim() || '';
  } catch {
    return '';
  }
}

export function clearAndroidBackupFolder(): void {
  const bridge = (window as unknown as { AndroidBackupFolder?: AndroidBackupFolderBridge })
    .AndroidBackupFolder;
  try {
    bridge?.clearSavedFolder?.();
  } catch {
    // Ignore when bridge unavailable
  }
}

export function setAndroidBackupSubfolder(folderName: string): void {
  const bridge = (window as unknown as { AndroidBackupFolder?: AndroidBackupFolderBridge })
    .AndroidBackupFolder;
  try {
    bridge?.setSubfolderName?.(folderName);
  } catch {
    // Ignore when bridge unavailable
  }
}

export function pickAndroidBackupFolder(): Promise<AndroidFolderPickResult> {
  const win = window as unknown as {
    AndroidBackupFolder?: AndroidBackupFolderBridge;
    __cubeBackupFolderPicked?: (result: AndroidFolderPickResult) => void;
  };
  const bridge = win.AndroidBackupFolder;
  if (!bridge?.pickFolder) {
    return Promise.resolve({ success: false, error: 'Android folder picker unavailable' });
  }

  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      delete win.__cubeBackupFolderPicked;
      resolve({ success: false, cancelled: true });
    }, 120_000);

    win.__cubeBackupFolderPicked = (result: AndroidFolderPickResult) => {
      window.clearTimeout(timer);
      delete win.__cubeBackupFolderPicked;
      resolve(result || { success: false, cancelled: true });
    };

    try {
      bridge.pickFolder?.();
    } catch (err) {
      window.clearTimeout(timer);
      delete win.__cubeBackupFolderPicked;
      resolve({
        success: false,
        error: err instanceof Error ? err.message : 'Could not open Android folder picker',
      });
    }
  });
}

interface PermissionCapableDirHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
}

/**
 * Overwrites the single canonical backup file in a chosen folder (truncating the old file in-place)
 * and cleans up any legacy numbered/dated duplicate backup files in the same folder.
 */
export async function writeOrReplaceInDirectory(
  dirHandle: FileSystemDirectoryHandle,
  blob: Blob,
  kind: BackupFileKind,
  requestInteractivePermission = true
): Promise<{ replacedExisting: boolean; removedDuplicates: number; fileName: string }> {
  const handle = dirHandle as PermissionCapableDirHandle;
  if (handle.queryPermission) {
    let state = await handle.queryPermission({ mode: 'readwrite' });
    if (state !== 'granted' && requestInteractivePermission && handle.requestPermission) {
      state = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (state !== 'granted') {
      throw new Error('Folder write permission not granted.');
    }
  }

  const fileName = getCanonicalBackupFileName(kind);
  let replacedExisting = false;
  try {
    await dirHandle.getFileHandle(fileName, { create: false });
    replacedExisting = true;
  } catch {
    replacedExisting = false;
  }

  const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable({ keepExistingData: false });
  await writable.write(blob);
  await writable.close();

  // Remove any stale duplicate backup files (e.g. "CustomerManager_Backup (1).cmbak")
  let removedDuplicates = 0;
  if (typeof handle.entries === 'function') {
    try {
      for await (const [entryName, entryHandle] of handle.entries()) {
        if (entryHandle.kind === 'file' && isLegacyDuplicateBackupFile(entryName, kind)) {
          await dirHandle.removeEntry(entryName);
          removedDuplicates += 1;
        }
      }
    } catch {
      // Non-fatal if cleanup isn't permitted
    }
  }

  return { replacedExisting, removedDuplicates, fileName };
}

function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Saves a backup file by streaming chunks to the Android APK native bridge (avoiding WebView
 * JavaBridge OOM / replaceBase64File Java exceptions), falling back cleanly to guarded legacy
 * bridges or standard browser download.
 */
export async function triggerBackupReplaceDownload(
  blob: Blob,
  fileName: string
): Promise<'android-replaced' | 'downloaded'> {
  const host = window as unknown as AndroidBackupBridgeHost;
  const bridgeResult = await saveBackupViaAndroidBridge(blob, fileName, host);
  if (bridgeResult.handled) {
    return bridgeResult.outcome;
  }
  triggerBrowserBlobDownload(blob, fileName);
  return 'downloaded';
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const bridge = (window as unknown as { AndroidDownloader?: AndroidDownloaderBridge })
    .AndroidDownloader;
  if (bridge?.saveBase64File && blob.size <= LEGACY_SINGLE_SHOT_MAX_BYTES) {
    void blobToBase64Safe(blob)
      .then((base64) => {
        try {
          bridge.saveBase64File?.(fileName, blob.type || 'application/octet-stream', base64);
        } catch {
          triggerBrowserBlobDownload(blob, fileName);
        }
      })
      .catch(() => {
        triggerBrowserBlobDownload(blob, fileName);
      });
    return;
  }

  triggerBrowserBlobDownload(blob, fileName);
}

export interface FullZipExportResult {
  blob: Blob;
  fileName: string;
  customerCount: number;
  fileCount: number;
}

function sanitizePathSegment(raw: string, fallback = 'Item'): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/g, '');
  return (cleaned || fallback).slice(0, 80);
}

function extensionFromMime(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('pdf')) return '.pdf';
  if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
  if (lower.includes('png')) return '.png';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('mp4')) return '.mp4';
  if (lower.includes('webm')) return '.webm';
  if (lower.includes('quicktime')) return '.mov';
  if (lower.includes('plain')) return '.txt';
  return '';
}

function ensureFileName(rawName: string, mimeType: string, fallbackBase: string): string {
  const safe = sanitizePathSegment(rawName || '', fallbackBase);
  if (/\.[a-zA-Z0-9]{2,5}$/.test(safe)) return safe;
  const ext = extensionFromMime(mimeType);
  return `${safe}${ext}`;
}

function uniqueEntryPath(used: Set<string>, dir: string, fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  let candidate = `${dir}/${fileName}`;
  let idx = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${dir}/${base}_${idx}${ext}`;
    idx += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmed = raw.trimStart();
  const isPureNumber = /^[+-]?\d+(\.\d+)?$/.test(trimmed);
  const str = !isPureNumber && /^[=+\-@\t\r]/.test(trimmed) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatReadableDocLabel(key: string): string {
  if (key.startsWith('cat_')) {
    const rest = key.replace(/^cat_\d+_/, '');
    return sanitizePathSegment(rest, 'Document');
  }
  if (key.startsWith('custom_')) {
    const rest = key.replace(/^custom_\d+_/, '');
    return sanitizePathSegment(rest, 'Custom_Document');
  }
  if (key.startsWith('prop_')) {
    return sanitizePathSegment(key.slice('prop_'.length), 'Property_Document');
  }
  if (key.startsWith('other_')) {
    return sanitizePathSegment(key.slice('other_'.length), 'Other_Document');
  }
  return sanitizePathSegment(key, 'Document');
}

function buildCustomerProfileText(
  customer: Customer,
  details: Record<string, unknown>,
  coApplicants: Array<Record<string, unknown>>
): string {
  const lines: string[] = [
    `CUSTOMER PROFILE`,
    `================`,
    `ID: ${customer.id}`,
    `Name: ${customer.name}`,
    `Status: ${customer.status}`,
  ];
  const customerId = typeof details.customerId === 'string' ? details.customerId.trim() : '';
  const loanId = typeof details.loanId === 'string' ? details.loanId.trim() : '';
  if (customerId) lines.push(`Customer ID: ${customerId}`);
  if (loanId) lines.push(`Loan ID: ${loanId}`);
  lines.push(
    `Mobile: ${customer.mobile}`,
    `Loan Type: ${customer.loanType}`,
    `Loan Amount: ${customer.loanAmount}`,
    `Current Address: ${customer.address}`,
    `Created At: ${new Date(customer.createdAt).toLocaleString()}`,
    ''
  );

  const detailFields: Array<[string, string]> = [
    ['Title', 'salutation'],
    ['Gender', 'gender'],
    ['Relationship', 'relationship'],
    ["Father's Name", 'fatherName'],
    ["Mother's Name", 'motherName'],
    ['Marital Status', 'maritalStatus'],
    ["Spouse's Name", 'spouseName'],
    ['Aadhaar Card Number', 'aadhaarNumber'],
    ['PAN Card Number', 'panNumber'],
    ['Work Status', 'workStatus'],
    ['Business Name', 'businessName'],
    ['Business Address', 'businessAddress'],
    ['Business Description', 'business'],
    ['Salary / Income', 'salary'],
    ['Salary Mode', 'salaryMode'],
    ['Email', 'email'],
    ['Total Family Members', 'totalMembers'],
    ['ITR Status', 'itrStatus'],
    ['House / Flat No.', 'addressHouseNo'],
    ['Street / Area', 'addressStreet'],
    ['Village / City', 'villageCity'],
    ['Taluka', 'addressTaluka'],
    ['District', 'addressDistrict'],
    ['State', 'addressState'],
    ['PIN Code', 'addressPinCode'],
    ['Property Address', 'propertyAddress'],
    ['Bank Name', 'bankName'],
    ['Account Holder Name', 'accountHolderName'],
    ['Bank Account Number', 'bankAccountNumber'],
    ['IFSC Code', 'ifsc'],
    ['Bank Branch', 'bankBranch'],
    ['Cheque Available', 'checkAvailable'],
  ];

  const nonEmptyDetails = detailFields
    .map(([label, key]) => [label, String(details[key] ?? '').trim()] as const)
    .filter(([, val]) => val.length > 0);

  if (nonEmptyDetails.length > 0) {
    lines.push('APPLICATION DETAILS', '-------------------');
    for (const [label, val] of nonEmptyDetails) {
      lines.push(`${label}: ${val}`);
    }
    lines.push('');
  }

  if (coApplicants.length > 0) {
    lines.push('CO-APPLICANTS', '-------------');
    coApplicants.forEach((co, index) => {
      lines.push(`Co-Applicant ${index + 1}: ${String(co.name ?? '').trim() || 'Unnamed'}`);
      const coFields: Array<[string, string]> = [
        ['Title', 'salutation'],
        ['Gender', 'gender'],
        ['Relationship', 'relationship'],
        ["Father's Name", 'fatherName'],
        ["Mother's Name", 'motherName'],
        ['Marital Status', 'maritalStatus'],
        ["Spouse's Name", 'spouseName'],
        ['Aadhaar Card Number', 'aadhaarNumber'],
        ['PAN Card Number', 'panNumber'],
        ['Mobile', 'mobile'],
        ['Current Address', 'address'],
        ['Work Status', 'workStatus'],
        ['Business Name', 'businessName'],
        ['Business Address', 'businessAddress'],
        ['Business Description', 'business'],
        ['Salary', 'salary'],
        ['Email', 'email'],
        ['Bank Name', 'bankName'],
        ['Account Number', 'bankAccountNumber'],
        ['IFSC', 'ifsc'],
      ];
      for (const [label, key] of coFields) {
        const val = String(co[key] ?? '').trim();
        if (val) lines.push(`  ${label}: ${val}`);
      }
      lines.push('');
    });
  }

  const plainNotes = htmlNotesToPlainText(customer.notes);
  if (plainNotes) {
    lines.push('NOTES', '-----', plainNotes, '');
  }

  return lines.join('\n');
}

export async function exportAllDataAsZip(): Promise<FullZipExportResult> {
  const customers = await getAllCustomers();
  const mediaList = await getAllMediaRecords();
  const mediaById = new Map<string, StoredMediaRecord>();
  for (const rec of mediaList) {
    mediaById.set(rec.id, rec);
  }

  const exportedMediaIds = new Set<string>();
  const usedPaths = new Set<string>();
  const zip = new JSZip();

  const dateStamp = new Date().toISOString().slice(0, 10);
  const rootFolder = `CustomerManager_Data_${dateStamp}`;
  let fileCount = 0;

  const addMediaUriToFolder = async (
    uri: string,
    targetDir: string,
    preferredName?: string,
    fallbackBase = 'file'
  ): Promise<boolean> => {
    if (!uri || !uri.startsWith('idb://')) return false;
    const id = uri.slice('idb://'.length);
    const rec = mediaById.get(id);
    if (!rec) return false;
    const fileName = ensureFileName(preferredName || rec.name, rec.mimeType, fallbackBase);
    const entryPath = uniqueEntryPath(usedPaths, targetDir, fileName);
    const buf = await rec.blob.arrayBuffer();
    zip.file(entryPath, buf);
    exportedMediaIds.add(id);
    fileCount += 1;
    return true;
  };

  const csvRows: string[] = [
    [
      'ID',
      'Name',
      'Status',
      'Customer ID',
      'Loan ID',
      'Mobile',
      "Father's Name",
      "Mother's Name",
      'Marital Status',
      "Spouse's Name",
      'Aadhaar Card Number',
      'PAN Card Number',
      'Loan Type',
      'Loan Amount',
      'Village/City',
      'Current Address',
      'Property Address',
      'Work Status',
      'Business Name',
      'Business Address',
      'Business Description',
      'Salary',
      'Email',
      'Created At',
      'Notes',
    ]
      .map(csvCell)
      .join(','),
  ];

  const allCustomersStructured: Array<Record<string, unknown>> = [];

  for (const customer of customers) {
    let details: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(customer.applicationDetails || '{}');
      if (parsed && typeof parsed === 'object') details = parsed as Record<string, unknown>;
    } catch {
      details = {};
    }

    let coApplicants: Array<Record<string, unknown>> = [];
    try {
      const parsed = JSON.parse(customer.coApplicantsJson || '[]');
      if (Array.isArray(parsed)) coApplicants = parsed as Array<Record<string, unknown>>;
    } catch {
      coApplicants = [];
    }

    const safeCustomerName = sanitizePathSegment(customer.name || `Customer_${customer.id}`, `Customer_${customer.id}`);
    const customerDir = `${rootFolder}/Customers/${customer.id}_${safeCustomerName}`;

    const structuredRecord = {
      ...customer,
      parsedApplicationDetails: details,
      parsedCoApplicants: coApplicants,
    };
    allCustomersStructured.push(structuredRecord);

    // 1. Customer JSON & readable TXT profile
    zip.file(`${customerDir}/profile.json`, JSON.stringify(structuredRecord, null, 2));
    fileCount += 1;
    zip.file(`${customerDir}/profile.txt`, buildCustomerProfileText(customer, details, coApplicants));
    fileCount += 1;

    const plainCustomerNotes = htmlNotesToPlainText(customer.notes);
    if (plainCustomerNotes) {
      zip.file(`${customerDir}/notes.txt`, plainCustomerNotes);
      fileCount += 1;
    }

    // 2. Profile Photos (Applicant + Co-applicants)
    if (customer.photoUri) {
      await addMediaUriToFolder(customer.photoUri, `${customerDir}/Profile_Photo`, undefined, 'profile_photo');
    }
    try {
      const coList = JSON.parse(customer.coApplicantsJson || '[]');
      if (Array.isArray(coList)) {
        for (let i = 0; i < coList.length; i++) {
          const coPhotoUri = typeof coList[i]?.photoUri === 'string' ? coList[i].photoUri : '';
          if (coPhotoUri) {
            await addMediaUriToFolder(
              coPhotoUri,
              `${customerDir}/Profile_Photo`,
              undefined,
              `co_applicant_${i + 1}_photo`
            );
          }
        }
      }
    } catch {
      // ignore invalid coApplicantsJson
    }

    // 3. Photos folder
    const photoUris = (customer.photos || '').split('|').filter(Boolean);
    for (let i = 0; i < photoUris.length; i++) {
      await addMediaUriToFolder(photoUris[i], `${customerDir}/Photos`, undefined, `photo_${i + 1}`);
    }

    // 4. Videos folder
    const videoUris = (customer.videos || '').split('|').filter(Boolean);
    for (let i = 0; i < videoUris.length; i++) {
      await addMediaUriToFolder(videoUris[i], `${customerDir}/Videos`, undefined, `video_${i + 1}`);
    }

    // 5. Extra documents (if any)
    const extraDocUris = (customer.documents || '').split('|').filter(Boolean);
    for (let i = 0; i < extraDocUris.length; i++) {
      await addMediaUriToFolder(extraDocUris[i], `${customerDir}/Other_Attachments`, undefined, `attachment_${i + 1}`);
    }

    // 6. Checklist Documents organized by Person / Property / Other -> Document Type
    const checklist = details.documentChecklist as Record<string, Record<string, unknown>> | undefined;
    if (checklist && typeof checklist === 'object') {
      for (const [bucketKey, bucket] of Object.entries(checklist)) {
        if (!bucket || typeof bucket !== 'object') continue;
        let bucketFolder = sanitizePathSegment(bucketKey, 'Documents');
        if (bucketKey === 'propertyDocuments') {
          bucketFolder = 'Property_Documents';
        } else if (bucketKey === 'otherDocuments') {
          bucketFolder = 'Other_Documents';
        } else if (bucketKey.startsWith('person_')) {
          const idx = Number(bucketKey.slice('person_'.length));
          if (idx === 0) {
            bucketFolder = sanitizePathSegment(`${customer.name || 'Applicant'} (Applicant)`, 'Applicant');
          } else {
            const coName = String(coApplicants[idx - 1]?.name ?? '').trim() || `Co-Applicant ${idx}`;
            bucketFolder = sanitizePathSegment(`${coName} (Co-Applicant ${idx})`, `Co-Applicant_${idx}`);
          }
        }

        for (const [entryKey, entryVal] of Object.entries(bucket)) {
          if (!entryKey.startsWith('files_') || !Array.isArray(entryVal)) continue;
          const docKey = entryKey.slice('files_'.length);
          const docFolder = formatReadableDocLabel(docKey);
          for (let i = 0; i < entryVal.length; i++) {
            const item = entryVal[i] as { uri?: string; name?: string } | undefined;
            if (!item?.uri) continue;
            await addMediaUriToFolder(
              item.uri,
              `${customerDir}/Documents/${bucketFolder}/${docFolder}`,
              item.name,
              `${docFolder}_${i + 1}`
            );
          }
        }
      }
    }

    // CSV Summary row
    csvRows.push(
      [
        customer.id,
        customer.name,
        customer.status,
        details.customerId ?? '',
        details.loanId ?? '',
        customer.mobile,
        details.fatherName ?? '',
        details.motherName ?? '',
        details.maritalStatus ?? '',
        details.spouseName ?? '',
        details.aadhaarNumber ?? '',
        details.panNumber ?? '',
        customer.loanType,
        customer.loanAmount,
        details.villageCity ?? '',
        customer.address,
        details.propertyAddress ?? '',
        details.workStatus ?? '',
        details.businessName ?? '',
        details.businessAddress ?? '',
        details.business ?? '',
        details.salary ?? '',
        details.email ?? '',
        new Date(customer.createdAt).toLocaleString(),
        plainCustomerNotes,
      ]
        .map(csvCell)
        .join(',')
    );
  }

  // Export any media records not linked to a customer so zero data is missed
  for (const rec of mediaList) {
    if (exportedMediaIds.has(rec.id)) continue;
    const fileName = ensureFileName(rec.name, rec.mimeType, rec.id);
    const entryPath = uniqueEntryPath(usedPaths, `${rootFolder}/Unassigned_Media`, fileName);
    const buf = await rec.blob.arrayBuffer();
    zip.file(entryPath, buf);
    fileCount += 1;
  }

  // Root summary files
  zip.file(`${rootFolder}/customers_summary.csv`, `\uFEFF${csvRows.join('\r\n')}`);
  fileCount += 1;
  zip.file(`${rootFolder}/all_customers.json`, JSON.stringify(allCustomersStructured, null, 2));
  fileCount += 1;
  zip.file(
    `${rootFolder}/app_settings.json`,
    JSON.stringify(
      {
        visibleProfileTabs: localStorage.getItem(VISIBLE_TABS_STORAGE_KEY),
        profileTabOrder: localStorage.getItem(TAB_ORDER_STORAGE_KEY),
        backupPrefs: loadBackupPrefs(),
        exportedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
  fileCount += 1;
  zip.file(
    `${rootFolder}/README.txt`,
    [
      `CUBE - Full Data Export`,
      `Exported At: ${new Date().toLocaleString()}`,
      `Total Customers: ${customers.length}`,
      `Total Media Files Exported: ${exportedMediaIds.size} linked / ${mediaList.length} total`,
      ``,
      `Folder Structure:`,
      `- customers_summary.csv      -> Open in Excel / Google Sheets`,
      `- all_customers.json         -> Complete JSON database`,
      `- app_settings.json          -> App UI preferences`,
      `- Customers/<ID>_<Name>/     -> Individual customer folder`,
      `    - profile.txt / profile.json / notes.txt`,
      `    - Profile_Photo/`,
      `    - Photos/`,
      `    - Videos/`,
      `    - Documents/<Person or Property or Other>/<DocumentType>/`,
      `- Unassigned_Media/          -> Any other saved files`,
    ].join('\n')
  );
  fileCount += 1;

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  return {
    blob,
    fileName: getCanonicalBackupFileName('zip'),
    customerCount: customers.length,
    fileCount,
  };
}

