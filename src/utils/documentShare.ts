import JSZip from 'jszip';
import { getBackupDirHandle } from '../services/db';
import {
  buildBrowserFallbackFileName,
  buildCustomerFolderSegments,
  buildOrganizedZipEntryPath,
  buildOrganizedZipFileName,
  buildRelativeFolderPath,
  sanitizeDownloadFileName,
  type DownloadFolderContext,
} from './customerFolderPath';

export type ShareOrDownloadResult = 'shared' | 'downloaded' | 'cancelled';
export type DownloadDestination = 'android' | 'directory' | 'browser';

export interface DownloadResult {
  destination: DownloadDestination;
  folderPath: string;
  fileName: string;
}

export interface ShareableMediaItem {
  blob: Blob;
  fileName: string;
  mimeType?: string;
}

export interface OrganizedMediaItem extends ShareableMediaItem {
  folderContext?: DownloadFolderContext;
}

interface PermissionCapableDirHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

declare global {
  interface Window {
    AndroidFileDownloader?: {
      saveBase64File: (base64: string, fileName: string, mimeType: string) => boolean;
      saveBase64FileInFolder?: (
        base64: string,
        fileName: string,
        mimeType: string,
        relativeSubfolder: string
      ) => boolean;
      shareBase64File?: (base64: string, fileName: string, mimeType: string) => boolean;
      shareMultipleBase64Files?: (filesJson: string) => boolean;
    };
    AndroidDownloader?: {
      saveBase64File?: (fileName: string, mimeType: string, base64Data: string) => void;
    };
  }
}

function inferMimeType(blob: Blob, fileName: string, mimeType?: string): string {
  if (mimeType) return mimeType;
  if (blob.type) return blob.type;
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  return 'application/octet-stream';
}

function blobToBase64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return window.btoa(binary);
  });
}

async function getWritableBrowserRootDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const dirHandle = (await getBackupDirHandle()) as PermissionCapableDirHandle | null;
    if (!dirHandle || typeof dirHandle.getDirectoryHandle !== 'function') return null;
    if (typeof dirHandle.queryPermission === 'function') {
      const state = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (state !== 'granted') return null;
    }
    return dirHandle;
  } catch {
    return null;
  }
}

async function writeBlobToNestedDirectory(
  rootDir: FileSystemDirectoryHandle,
  segments: string[],
  fileName: string,
  blob: Blob
): Promise<void> {
  let currentDir = rootDir;
  for (const segment of segments) {
    currentDir = await currentDir.getDirectoryHandle(segment, { create: true });
  }
  const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable({ keepExistingData: false });
  await writable.write(blob);
  await writable.close();
}

function triggerBrowserAnchorDownload(blob: Blob, downloadName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = downloadName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}

/**
 * Downloads a single document, photo, or video into the customer's organized folder:
 * - On Android APK: creates `Downloads/CUBE/<Customer>/<Category>/...` via MediaStore RELATIVE_PATH.
 * - On desktop browsers with a connected File System folder: creates the exact nested subfolders directly.
 * - On standard browsers without a connected folder: downloads with customer-grouped filename.
 */
export async function downloadDocumentBlob(
  blob: Blob,
  fileName: string,
  mimeType?: string,
  folderContext?: DownloadFolderContext
): Promise<DownloadResult> {
  const safeName = sanitizeDownloadFileName(fileName);
  const resolvedMime = inferMimeType(blob, safeName, mimeType);
  const folderSegments = buildCustomerFolderSegments(folderContext);
  const folderPath = buildRelativeFolderPath(folderContext);

  // 1. Native Android APK organized folder bridge (Downloads/CUBE/<Customer>/...)
  if (window.AndroidFileDownloader?.saveBase64FileInFolder) {
    const base64 = await blobToBase64(blob);
    const saved = window.AndroidFileDownloader.saveBase64FileInFolder(
      base64,
      safeName,
      resolvedMime,
      folderPath
    );
    if (!saved) {
      throw new Error('Android could not save this file. Please try again.');
    }
    return { destination: 'android', folderPath, fileName: safeName };
  }

  // 2. Connected browser File System Access directory handle (writes real nested customer folders)
  const rootDir = await getWritableBrowserRootDir();
  if (rootDir) {
    try {
      await writeBlobToNestedDirectory(rootDir, folderSegments, safeName, blob);
      return { destination: 'directory', folderPath, fileName: safeName };
    } catch {
      // Fall through cleanly if folder handle was revoked or moved
    }
  }

  // 3. Legacy Android APK fallback (flat Downloads folder -> group via customer-prefixed filename)
  const groupedFileName = buildBrowserFallbackFileName(safeName, folderContext);
  if (window.AndroidFileDownloader?.saveBase64File) {
    const base64 = await blobToBase64(blob);
    const saved = window.AndroidFileDownloader.saveBase64File(base64, groupedFileName, resolvedMime);
    if (!saved) {
      throw new Error('Android could not save this file. Please try again.');
    }
    return { destination: 'android', folderPath, fileName: groupedFileName };
  }

  if (window.AndroidDownloader?.saveBase64File) {
    const base64 = await blobToBase64(blob);
    window.AndroidDownloader.saveBase64File(groupedFileName, resolvedMime, base64);
    return { destination: 'android', folderPath, fileName: groupedFileName };
  }

  // 4. Standard web browser download
  triggerBrowserAnchorDownload(blob, groupedFileName);
  return { destination: 'browser', folderPath, fileName: groupedFileName };
}

/**
 * Downloads multiple customer files (e.g. selected Photos, Videos, or Documents) into organized customer folders:
 * - On Android APK with folder bridge or connected browser folder: writes each file directly into its nested customer folder.
 * - On standard browsers: creates an organized ZIP containing the exact `CUBE/<Customer>/<Category>/...` folder tree.
 */
export async function downloadMultipleOrganizedBlobs(
  items: OrganizedMediaItem[],
  defaultContext?: DownloadFolderContext
): Promise<DownloadResult & { count: number }> {
  if (items.length === 0) {
    return {
      destination: 'browser',
      folderPath: buildRelativeFolderPath(defaultContext),
      fileName: '',
      count: 0,
    };
  }

  if (items.length === 1) {
    const one = items[0];
    const res = await downloadDocumentBlob(
      one.blob,
      one.fileName,
      one.mimeType,
      one.folderContext ?? defaultContext
    );
    return { ...res, count: 1 };
  }

  const folderPath = buildRelativeFolderPath(defaultContext);

  // 1. Native Android APK with organized folder bridge: save each file directly into the customer folder
  if (window.AndroidFileDownloader?.saveBase64FileInFolder) {
    let savedCount = 0;
    for (const item of items) {
      const ctx = item.folderContext ?? defaultContext;
      const safeName = sanitizeDownloadFileName(item.fileName, `File_${savedCount + 1}`);
      const resolvedMime = inferMimeType(item.blob, safeName, item.mimeType);
      const itemFolder = buildRelativeFolderPath(ctx);
      const base64 = await blobToBase64(item.blob);
      const ok = window.AndroidFileDownloader.saveBase64FileInFolder(
        base64,
        safeName,
        resolvedMime,
        itemFolder
      );
      if (ok) savedCount += 1;
    }
    if (savedCount === 0) {
      throw new Error('Android could not save the selected files. Please try again.');
    }
    return {
      destination: 'android',
      folderPath,
      fileName: `${savedCount} files`,
      count: savedCount,
    };
  }

  // 2. Connected browser directory handle: write each file directly into nested folders
  const rootDir = await getWritableBrowserRootDir();
  if (rootDir) {
    try {
      let savedCount = 0;
      for (const item of items) {
        const ctx = item.folderContext ?? defaultContext;
        const segments = buildCustomerFolderSegments(ctx);
        const safeName = sanitizeDownloadFileName(item.fileName, `File_${savedCount + 1}`);
        await writeBlobToNestedDirectory(rootDir, segments, safeName, item.blob);
        savedCount += 1;
      }
      return {
        destination: 'directory',
        folderPath,
        fileName: `${savedCount} files`,
        count: savedCount,
      };
    } catch {
      // Fall through to organized ZIP download
    }
  }

  // 3. Standard browser / legacy fallback: organized ZIP with CUBE/<Customer>/<Category>/... structure
  const zip = new JSZip();
  const usedPaths = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const entryPath = buildOrganizedZipEntryPath(
      item.fileName || `File_${i + 1}`,
      item.folderContext ?? defaultContext,
      usedPaths
    );
    zip.file(entryPath, item.blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const zipName = buildOrganizedZipFileName(defaultContext);
  const res = await downloadDocumentBlob(zipBlob, zipName, 'application/zip', defaultContext);
  return { ...res, count: items.length };
}

export async function shareDocumentBlob(
  blob: Blob,
  fileName: string,
  mimeType?: string,
  folderContext?: DownloadFolderContext
): Promise<ShareOrDownloadResult> {
  return shareMultipleMediaBlobs([{ blob, fileName, mimeType }], undefined, folderContext);
}

export async function shareMultipleMediaBlobs(
  items: ShareableMediaItem[],
  shareTitle?: string,
  folderContext?: DownloadFolderContext
): Promise<ShareOrDownloadResult> {
  if (items.length === 0) return 'cancelled';

  const normalized = items.map((item, idx) => {
    const safeName = sanitizeDownloadFileName(item.fileName, `File_${idx + 1}`);
    const resolvedMime = inferMimeType(item.blob, safeName, item.mimeType);
    return { blob: item.blob, safeName, resolvedMime };
  });

  // 1. Native Android Share Sheet (WhatsApp, Gmail, Drive, Telegram, Bluetooth, all installed apps)
  if (normalized.length === 1 && window.AndroidFileDownloader?.shareBase64File) {
    const one = normalized[0];
    const base64 = await blobToBase64(one.blob);
    const shared = window.AndroidFileDownloader.shareBase64File(
      base64,
      one.safeName,
      one.resolvedMime
    );
    if (shared) return 'shared';
  } else if (normalized.length > 1 && window.AndroidFileDownloader?.shareMultipleBase64Files) {
    const payload = await Promise.all(
      normalized.map(async (item) => ({
        base64: await blobToBase64(item.blob),
        name: item.safeName,
        mime: item.resolvedMime,
      }))
    );
    const shared = window.AndroidFileDownloader.shareMultipleBase64Files(JSON.stringify(payload));
    if (shared) return 'shared';
  }

  // 2. Web Share API with files (opens native OS Share Sheet with WhatsApp & installed apps on mobile browsers)
  if (
    typeof File !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      const files = normalized.map(
        (item) => new File([item.blob], item.safeName, { type: item.resolvedMime })
      );
      const canShareFiles =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files });
      if (canShareFiles) {
        await navigator.share({
          files,
          title: shareTitle || (files.length === 1 ? files[0].name : `${files.length} files`),
        });
        return 'shared';
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to download fallback
    }
  }

  // 3. Fallback download into customer-organized folder
  await downloadMultipleOrganizedBlobs(
    normalized.map((item) => ({
      blob: item.blob,
      fileName: item.safeName,
      mimeType: item.resolvedMime,
      folderContext,
    })),
    folderContext
  );
  return 'downloaded';
}
