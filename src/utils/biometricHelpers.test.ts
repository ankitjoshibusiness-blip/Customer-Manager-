import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBase64Url,
  encodeBase64Url,
  formatBiometricError,
  isExplicitCredentialFallbackError,
  isFingerprintUnlockConfigured,
  resolveBiometricAvailability,
  resolveInitialUnlockView,
  shouldAutoPromptFingerprint,
  shouldFallbackToCredentialAfterBiometricFailure,
  validateBiometricCallback,
} from './biometricHelpers.ts';

test('encodeBase64Url and decodeBase64Url round-trip arbitrary byte arrays cleanly', () => {
  const sample = new Uint8Array([0, 1, 2, 127, 128, 250, 251, 252, 253, 254, 255]);
  const encoded = encodeBase64Url(sample);
  assert.ok(!encoded.includes('+'));
  assert.ok(!encoded.includes('/'));
  assert.ok(!encoded.includes('='));
  const decoded = decodeBase64Url(encoded);
  assert.deepEqual(Array.from(decoded), Array.from(sample));
  assert.equal(decodeBase64Url('').length, 0);
});

test('resolveBiometricAvailability prefers native Android bridge over WebAuthn and explains unavailability', () => {
  const androidRes = resolveBiometricAvailability({
    hasAndroidBridge: true,
    androidAvailable: true,
    isSecureContext: true,
    hasWebAuthnApi: true,
    platformAuthenticatorAvailable: true,
  });
  assert.equal(androidRes.supported, true);
  assert.equal(androidRes.mode, 'android');

  const webRes = resolveBiometricAvailability({
    hasAndroidBridge: false,
    androidAvailable: false,
    isSecureContext: true,
    hasWebAuthnApi: true,
    platformAuthenticatorAvailable: true,
  });
  assert.equal(webRes.supported, true);
  assert.equal(webRes.mode, 'webauthn');

  const insecureRes = resolveBiometricAvailability({
    hasAndroidBridge: false,
    androidAvailable: false,
    isSecureContext: false,
    hasWebAuthnApi: false,
    platformAuthenticatorAvailable: false,
  });
  assert.equal(insecureRes.supported, false);
  assert.equal(insecureRes.mode, 'none');
  assert.match(insecureRes.reason || '', /HTTPS/i);
});

test('validateBiometricCallback rejects forged, mismatched, or missing request nonces and preserves errorCode', () => {
  assert.deepEqual(
    validateBiometricCallback('req-123', { requestId: 'req-999', success: true }),
    { matched: false, ok: false }
  );
  assert.deepEqual(
    validateBiometricCallback(null, { requestId: 'req-123', success: true }),
    { matched: false, ok: false }
  );
  assert.deepEqual(
    validateBiometricCallback('req-123', { requestId: 'req-123', success: true }),
    { matched: true, ok: true }
  );
  const failed = validateBiometricCallback('req-123', {
    requestId: 'req-123',
    success: false,
    errorCode: 13,
    error: 'Use PIN / Pattern',
  });
  assert.equal(failed.matched, true);
  assert.equal(failed.ok, false);
  assert.equal(failed.errorCode, 13);
  assert.equal(failed.error, 'Use PIN / Pattern');
});

test('resolveInitialUnlockView opens directly on fingerprint when configured, otherwise PIN/Pattern', () => {
  assert.equal(
    resolveInitialUnlockView(
      {
        configured: true,
        biometricEnabled: true,
        biometricMode: 'android',
        biometricCredentialId: 'android-native',
        lockUntil: 0,
      },
      1_000
    ),
    'fingerprint'
  );

  assert.equal(
    resolveInitialUnlockView(
      {
        configured: true,
        biometricEnabled: true,
        biometricMode: 'webauthn',
        biometricCredentialId: 'cred-abc',
        lockUntil: 0,
      },
      1_000
    ),
    'fingerprint'
  );

  // Disabled fingerprint -> PIN / Pattern directly
  assert.equal(
    resolveInitialUnlockView(
      {
        configured: true,
        biometricEnabled: false,
        biometricMode: 'none',
        lockUntil: 0,
      },
      1_000
    ),
    'credential'
  );

  // WebAuthn missing credentialId -> not configured -> PIN / Pattern
  assert.equal(
    isFingerprintUnlockConfigured({
      biometricEnabled: true,
      biometricMode: 'webauthn',
      biometricCredentialId: '',
    }),
    false
  );

  // Rate-limited lock -> credential screen shows cooldown timer
  assert.equal(
    resolveInitialUnlockView(
      {
        configured: true,
        biometricEnabled: true,
        biometricMode: 'android',
        lockUntil: 50_000,
      },
      1_000
    ),
    'credential'
  );
});

test('shouldAutoPromptFingerprint triggers only when visible, configured, in fingerprint view, and not already prompted', () => {
  const basePrefs = {
    configured: true,
    biometricEnabled: true,
    biometricMode: 'android' as const,
    biometricAutoPrompt: true,
    lockUntil: 0,
  };

  assert.equal(
    shouldAutoPromptFingerprint({
      setupMode: false,
      showRecovery: false,
      unlockView: 'fingerprint',
      prefs: basePrefs,
      isDocumentVisible: true,
      alreadyPrompted: false,
      nowMs: 1000,
    }),
    true
  );

  // Hidden tab/background should wait until visible
  assert.equal(
    shouldAutoPromptFingerprint({
      setupMode: false,
      showRecovery: false,
      unlockView: 'fingerprint',
      prefs: basePrefs,
      isDocumentVisible: false,
      alreadyPrompted: false,
      nowMs: 1000,
    }),
    false
  );

  // User already switched to PIN/Pattern
  assert.equal(
    shouldAutoPromptFingerprint({
      setupMode: false,
      showRecovery: false,
      unlockView: 'credential',
      prefs: basePrefs,
      isDocumentVisible: true,
      alreadyPrompted: false,
      nowMs: 1000,
    }),
    false
  );

  // Explicit auto-prompt disabled in settings
  assert.equal(
    shouldAutoPromptFingerprint({
      setupMode: false,
      showRecovery: false,
      unlockView: 'fingerprint',
      prefs: { ...basePrefs, biometricAutoPrompt: false },
      isDocumentVisible: true,
      alreadyPrompted: false,
      nowMs: 1000,
    }),
    false
  );
});

test('shouldFallbackToCredentialAfterBiometricFailure switches on negative button or hardware unavailability, not accidental dismiss', () => {
  assert.equal(isExplicitCredentialFallbackError({ errorCode: 13, error: 'Use PIN / Pattern' }), true);
  assert.equal(shouldFallbackToCredentialAfterBiometricFailure({ errorCode: 13 }), true);
  assert.equal(shouldFallbackToCredentialAfterBiometricFailure({ errorCode: 11 }), true);
  assert.equal(
    shouldFallbackToCredentialAfterBiometricFailure({ error: 'Android fingerprint bridge is not available.' }),
    true
  );
  // User simply cancelled (code 10) -> stay on fingerprint screen with 1-tap retry + Use PIN/Pattern option
  assert.equal(
    shouldFallbackToCredentialAfterBiometricFailure({
      errorCode: 10,
      error: 'Fingerprint verification was cancelled or timed out.',
    }),
    false
  );
});

test('formatBiometricError normalizes browser DOMExceptions cleanly', () => {
  assert.match(formatBiometricError({ name: 'NotAllowedError' }), /cancelled or timed out/i);
  assert.match(formatBiometricError({ name: 'SecurityError' }), /not supported/i);
  assert.equal(formatBiometricError({ message: 'Sensor busy' }), 'Sensor busy');
});
