export const BACKUP_BRIDGE_CHUNK_BYTES = 384 * 1024; // 384 KB binary -> 512 KB base64 (divisible by 3)
export const LEGACY_SINGLE_SHOT_MAX_BYTES = 8 * 1024 * 1024; // 8 MB safe ceiling for legacy single-shot bridge

export interface AndroidFileDownloaderBridge {
  saveBase64File?: (base64: string, requestedName: string, requestedMime: string) => boolean;
  replaceBase64File?: (base64: string, requestedName: string, requestedMime: string) => boolean;
  beginReplaceFile?: (requestedName: string, requestedMime: string) => string;
  appendFileChunk?: (token: string, base64Chunk: string) => boolean;
  finishReplaceFile?: (token: string) => boolean;
  abortReplaceFile?: (token: string) => void;
}

export interface AndroidDownloaderBridge {
  saveBase64File?: (fileName: string, mimeType: string, base64Data: string) => void;
}

export interface AndroidBackupBridgeHost {
  AndroidFileDownloader?: AndroidFileDownloaderBridge;
  AndroidDownloader?: AndroidDownloaderBridge;
}

export interface AndroidBackupSaveOptions {
  chunkBytes?: number;
  maxSingleShotBytes?: number;
}

export interface AndroidBackupSaveResult {
  handled: boolean;
  outcome: 'android-replaced' | 'downloaded';
  method:
    | 'chunked-replace'
    | 'legacy-replace'
    | 'legacy-file-downloader'
    | 'legacy-downloader'
    | 'fallback';
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const sliceSize = 0x8000; // 32 KB per fromCharCode call to avoid call stack limits
  let binary = '';
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const end = Math.min(i + sliceSize, bytes.length);
    let part = '';
    for (let j = i; j < end; j += 1) {
      part += String.fromCharCode(bytes[j]);
    }
    binary += part;
  }
  return btoa(binary);
}

export async function blobToBase64Safe(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return uint8ArrayToBase64(new Uint8Array(buffer));
}

function safeAbortUpload(bridge: AndroidFileDownloaderBridge | undefined, token: string): void {
  if (!token || !bridge?.abortReplaceFile) return;
  try {
    bridge.abortReplaceFile(token);
  } catch {
    // Ignore abort cleanup errors from Android WebView bridge
  }
}

/**
 * Transfers a backup Blob to the native Android APK bridge safely without ever letting
 * WebView JavaBridge exceptions (such as OutOfMemoryError in replaceBase64File) crash the backup.
 *
 * Strategy:
 * 1. Prefer chunked streaming (beginReplaceFile / appendFileChunk / finishReplaceFile) so backups
 *    of any size write directly to disk with < 1 MB RAM overhead.
 * 2. Fall back to single-shot replaceBase64File / saveBase64File only when the payload is within
 *    a safe size ceiling, always guarded with try/catch.
 * 3. Return `{ handled: false, method: 'fallback' }` so the caller can trigger a standard browser
 *    blob download instead of failing.
 */
export async function saveBackupViaAndroidBridge(
  blob: Blob,
  fileName: string,
  host: AndroidBackupBridgeHost,
  options: AndroidBackupSaveOptions = {}
): Promise<AndroidBackupSaveResult> {
  const chunkBytes = Math.max(3 * 1024, options.chunkBytes ?? BACKUP_BRIDGE_CHUNK_BYTES);
  const maxSingleShotBytes = options.maxSingleShotBytes ?? LEGACY_SINGLE_SHOT_MAX_BYTES;
  const mime = blob.type || 'application/octet-stream';
  const fileBridge = host.AndroidFileDownloader;

  // 1. Preferred: chunked native streaming (handles large backups cleanly)
  if (
    fileBridge &&
    typeof fileBridge.beginReplaceFile === 'function' &&
    typeof fileBridge.appendFileChunk === 'function' &&
    typeof fileBridge.finishReplaceFile === 'function'
  ) {
    let token = '';
    try {
      token = fileBridge.beginReplaceFile(fileName, mime);
      if (token) {
        let chunksOk = true;
        for (let offset = 0; offset < blob.size; offset += chunkBytes) {
          const chunk = blob.slice(offset, Math.min(offset + chunkBytes, blob.size));
          const base64Chunk = await blobToBase64Safe(chunk);
          const appended = fileBridge.appendFileChunk(token, base64Chunk);
          if (!appended) {
            chunksOk = false;
            break;
          }
        }
        if (chunksOk && fileBridge.finishReplaceFile(token)) {
          return {
            handled: true,
            outcome: 'android-replaced',
            method: 'chunked-replace',
          };
        }
        safeAbortUpload(fileBridge, token);
      }
    } catch {
      safeAbortUpload(fileBridge, token);
    }
  }

  // 2. Legacy single-shot replaceBase64File (guarded against OOM & Java exceptions)
  if (
    fileBridge &&
    typeof fileBridge.replaceBase64File === 'function' &&
    blob.size <= maxSingleShotBytes
  ) {
    try {
      const base64 = await blobToBase64Safe(blob);
      const ok = fileBridge.replaceBase64File(base64, fileName, mime);
      if (ok) {
        return {
          handled: true,
          outcome: 'android-replaced',
          method: 'legacy-replace',
        };
      }
    } catch {
      // Swallow WebView JavaBridge exception and fall through safely
    }
  }

  // 3. Legacy single-shot saveBase64File on AndroidFileDownloader
  if (
    fileBridge &&
    typeof fileBridge.saveBase64File === 'function' &&
    blob.size <= maxSingleShotBytes
  ) {
    try {
      const base64 = await blobToBase64Safe(blob);
      const ok = fileBridge.saveBase64File(base64, fileName, mime);
      if (ok) {
        return {
          handled: true,
          outcome: 'downloaded',
          method: 'legacy-file-downloader',
        };
      }
    } catch {
      // Swallow WebView JavaBridge exception and fall through safely
    }
  }

  // 4. Legacy AndroidDownloader.saveBase64File
  const legacyBridge = host.AndroidDownloader;
  if (
    legacyBridge &&
    typeof legacyBridge.saveBase64File === 'function' &&
    blob.size <= maxSingleShotBytes
  ) {
    try {
      const base64 = await blobToBase64Safe(blob);
      legacyBridge.saveBase64File(fileName, mime, base64);
      return {
        handled: true,
        outcome: 'downloaded',
        method: 'legacy-downloader',
      };
    } catch {
      // Swallow WebView JavaBridge exception and fall through safely
    }
  }

  return {
    handled: false,
    outcome: 'downloaded',
    method: 'fallback',
  };
}
