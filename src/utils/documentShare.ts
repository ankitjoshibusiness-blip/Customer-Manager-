import JSZip from 'jszip';

export type ShareOrDownloadResult = 'shared' | 'downloaded' | 'cancelled';
export type DownloadDestination = 'android' | 'browser';

export interface ShareableMediaItem {
  blob: Blob;
  fileName: string;
  mimeType?: string;
}

declare global {
  interface Window {
    AndroidFileDownloader?: {
      saveBase64File: (base64: string, fileName: string, mimeType: string) => boolean;
      shareBase64File?: (base64: string, fileName: string, mimeType: string) => boolean;
      shareMultipleBase64Files?: (filesJson: string) => boolean;
    };
    AndroidDownloader?: {
      saveBase64File?: (fileName: string, mimeType: string, base64Data: string) => void;
    };
  }
}

function sanitizeDocumentFileName(name: string, fallback = 'Document.pdf'): string {
  const cleaned = (name || fallback).replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned || fallback;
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

export async function downloadDocumentBlob(
  blob: Blob,
  fileName: string,
  mimeType?: string
): Promise<DownloadDestination> {
  const safeName = sanitizeDocumentFileName(fileName);
  const resolvedMime = inferMimeType(blob, safeName, mimeType);

  if (window.AndroidFileDownloader?.saveBase64File) {
    const base64 = await blobToBase64(blob);
    const saved = window.AndroidFileDownloader.saveBase64File(base64, safeName, resolvedMime);
    if (!saved) {
      throw new Error('Android could not save this file. Please try again.');
    }
    return 'android';
  }

  if (window.AndroidDownloader?.saveBase64File) {
    const base64 = await blobToBase64(blob);
    window.AndroidDownloader.saveBase64File(safeName, resolvedMime, base64);
    return 'android';
  }

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = safeName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  return 'browser';
}

export async function shareDocumentBlob(
  blob: Blob,
  fileName: string,
  mimeType?: string
): Promise<ShareOrDownloadResult> {
  return shareMultipleMediaBlobs([{ blob, fileName, mimeType }]);
}

export async function shareMultipleMediaBlobs(
  items: ShareableMediaItem[],
  shareTitle?: string
): Promise<ShareOrDownloadResult> {
  if (items.length === 0) return 'cancelled';

  const normalized = items.map((item, idx) => {
    const safeName = sanitizeDocumentFileName(item.fileName, `File_${idx + 1}`);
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

  // 3. Fallback download (single file directly, or ZIP archive for multiple files)
  if (normalized.length === 1) {
    const one = normalized[0];
    await downloadDocumentBlob(one.blob, one.safeName, one.resolvedMime);
    return 'downloaded';
  }

  const zip = new JSZip();
  normalized.forEach((item, index) => {
    zip.file(`${index + 1}_${item.safeName}`, item.blob);
  });
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  await downloadDocumentBlob(zipBlob, `SharedFiles_${Date.now()}.zip`, 'application/zip');
  return 'downloaded';
}
