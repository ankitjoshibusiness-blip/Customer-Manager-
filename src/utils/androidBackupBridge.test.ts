import test from 'node:test';
import assert from 'node:assert/strict';
import {
  saveBackupViaAndroidBridge,
  uint8ArrayToBase64,
  type AndroidBackupBridgeHost,
} from './androidBackupBridge.ts';

function decodeBase64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

test('streams multi-chunk backup via beginReplaceFile/appendFileChunk/finishReplaceFile with byte accuracy', async () => {
  const original = new Uint8Array(10_500);
  for (let i = 0; i < original.length; i += 1) {
    original[i] = (i * 31 + 7) & 0xff;
  }
  const blob = new Blob([original], { type: 'application/octet-stream' });

  const sessions = new Map<string, { name: string; mime: string; chunks: Uint8Array[]; finished: boolean }>();
  let chunkCount = 0;

  const host: AndroidBackupBridgeHost = {
    AndroidFileDownloader: {
      beginReplaceFile(requestedName, requestedMime) {
        const token = 'tok_1';
        sessions.set(token, { name: requestedName, mime: requestedMime, chunks: [], finished: false });
        return token;
      },
      appendFileChunk(token, base64Chunk) {
        const session = sessions.get(token);
        if (!session) return false;
        chunkCount += 1;
        session.chunks.push(decodeBase64ToBytes(base64Chunk));
        return true;
      },
      finishReplaceFile(token) {
        const session = sessions.get(token);
        if (!session) return false;
        session.finished = true;
        return true;
      },
      abortReplaceFile() {
        assert.fail('abortReplaceFile should not be called on success');
      },
      replaceBase64File() {
        assert.fail('legacy replaceBase64File should not be called when chunked streaming succeeds');
      },
    },
  };

  const result = await saveBackupViaAndroidBridge(blob, 'CustomerManager_Backup.cmbak', host, {
    chunkBytes: 3 * 1024,
  });

  assert.equal(result.handled, true);
  assert.equal(result.outcome, 'android-replaced');
  assert.equal(result.method, 'chunked-replace');
  assert.equal(chunkCount, 4); // ceil(10500 / 3072)

  const session = sessions.get('tok_1')!;
  assert.equal(session.finished, true);
  assert.equal(session.name, 'CustomerManager_Backup.cmbak');
  const combined = Buffer.concat(session.chunks.map((c) => Buffer.from(c)));
  assert.deepEqual(new Uint8Array(combined), original);
});

test('aborts chunked upload and falls back safely if appendFileChunk throws a Java exception', async () => {
  const blob = new Blob(['backup-payload-test'], { type: 'application/octet-stream' });
  let abortedToken = '';
  let legacyCalled = false;

  const host: AndroidBackupBridgeHost = {
    AndroidFileDownloader: {
      beginReplaceFile: () => 'tok_err',
      appendFileChunk: () => {
        throw new Error('Error invoking appendFileChunk: Java exception was raised during method invocation');
      },
      finishReplaceFile: () => true,
      abortReplaceFile: (token) => {
        abortedToken = token;
      },
      replaceBase64File: () => {
        legacyCalled = true;
        return true;
      },
    },
  };

  const result = await saveBackupViaAndroidBridge(blob, 'CustomerManager_Backup.cmbak', host);

  assert.equal(abortedToken, 'tok_err');
  assert.equal(legacyCalled, true);
  assert.equal(result.handled, true);
  assert.equal(result.outcome, 'android-replaced');
  assert.equal(result.method, 'legacy-replace');
});

test('catches replaceBase64File Java exception on older APKs without throwing and falls back cleanly', async () => {
  const blob = new Blob(['encrypted-backup-data'], { type: 'application/octet-stream' });
  let fallbackSaved = false;

  const host: AndroidBackupBridgeHost = {
    AndroidFileDownloader: {
      replaceBase64File: () => {
        throw new Error('Error invoking replaceBase64File: Java exception was raised during method invocation');
      },
      saveBase64File: () => {
        fallbackSaved = true;
        return true;
      },
    },
  };

  const result = await saveBackupViaAndroidBridge(blob, 'CustomerManager_Backup.cmbak', host);
  assert.equal(fallbackSaved, true);
  assert.equal(result.handled, true);
  assert.equal(result.outcome, 'downloaded');
  assert.equal(result.method, 'legacy-file-downloader');
});

test('returns browser fallback when all legacy Android bridge methods throw Java exceptions', async () => {
  const blob = new Blob(['encrypted-backup-data'], { type: 'application/octet-stream' });

  const host: AndroidBackupBridgeHost = {
    AndroidFileDownloader: {
      replaceBase64File: () => {
        throw new Error('Error invoking replaceBase64File: Java exception was raised during method invocation');
      },
      saveBase64File: () => {
        throw new Error('Error invoking saveBase64File: Java exception was raised during method invocation');
      },
    },
    AndroidDownloader: {
      saveBase64File: () => {
        throw new Error('Error invoking saveBase64File: Java exception was raised during method invocation');
      },
    },
  };

  const result = await saveBackupViaAndroidBridge(blob, 'CustomerManager_Backup.cmbak', host);
  assert.equal(result.handled, false);
  assert.equal(result.outcome, 'downloaded');
  assert.equal(result.method, 'fallback');
});

test('skips single-shot Base64 bridge calls on legacy APKs when backup exceeds safe size ceiling', async () => {
  const blob = new Blob([new Uint8Array(2048)], { type: 'application/octet-stream' });
  let calledAnySingleShot = false;

  const host: AndroidBackupBridgeHost = {
    AndroidFileDownloader: {
      replaceBase64File: () => {
        calledAnySingleShot = true;
        return true;
      },
      saveBase64File: () => {
        calledAnySingleShot = true;
        return true;
      },
    },
    AndroidDownloader: {
      saveBase64File: () => {
        calledAnySingleShot = true;
      },
    },
  };

  const result = await saveBackupViaAndroidBridge(blob, 'CustomerManager_Backup.cmbak', host, {
    maxSingleShotBytes: 1024,
  });
  assert.equal(calledAnySingleShot, false);
  assert.equal(result.handled, false);
  assert.equal(result.method, 'fallback');
});

test('handles empty blobs cleanly in uint8ArrayToBase64 and chunked streaming', async () => {
  assert.equal(uint8ArrayToBase64(new Uint8Array(0)), '');
  const emptyBlob = new Blob([], { type: 'application/octet-stream' });
  let finished = false;
  const host: AndroidBackupBridgeHost = {
    AndroidFileDownloader: {
      beginReplaceFile: () => 'tok_empty',
      appendFileChunk: () => true,
      finishReplaceFile: () => {
        finished = true;
        return true;
      },
    },
  };
  const result = await saveBackupViaAndroidBridge(emptyBlob, 'empty.cmbak', host);
  assert.equal(finished, true);
  assert.equal(result.handled, true);
  assert.equal(result.outcome, 'android-replaced');
});
