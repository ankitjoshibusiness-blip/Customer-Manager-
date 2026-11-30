export type ShareOrDownloadResult = 'shared' | 'downloaded' | 'cancelled';

function sanitizeDocumentFileName(name: string, fallback = 'Document.pdf'): string {
  const cleaned = (name || fallback).replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned || fallback;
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
): Promise<void> {
  const safeName = sanitizeDocumentFileName(fileName);
  const resolvedMime =
    mimeType || blob.type || (safeName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

  if (window.AndroidFileDownloader?.saveBase64File) {
    const base64 = await blobToBase64(blob);
    const saved = window.AndroidFileDownloader.saveBase64File(base64, safeName, resolvedMime);
    if (!saved) {
      throw new Error('Android could not save this file. Please try again.');
    }
    return;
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
}

export async function shareDocumentBlob(
  blob: Blob,
  fileName: string,
  mimeType?: string
): Promise<ShareOrDownloadResult> {
  const safeName = sanitizeDocumentFileName(fileName);
  const resolvedMime =
    mimeType || blob.type || (safeName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

  if (window.AndroidFileDownloader?.shareBase64File) {
    const base64 = await blobToBase64(blob);
    const shared = window.AndroidFileDownloader.shareBase64File(base64, safeName, resolvedMime);
    if (shared) return 'shared';
  }

  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], safeName, { type: resolvedMime });
      const canShareFiles =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: safeName,
        });
        return 'shared';
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to native/browser download so the user can share the saved file
    }
  }

  await downloadDocumentBlob(blob, safeName, resolvedMime);
  return 'downloaded';
}
