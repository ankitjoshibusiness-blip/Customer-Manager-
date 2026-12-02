import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBase64Url,
  encodeBase64Url,
  formatBiometricError,
  resolveBiometricAvailability,
  validateBiometricCallback,
} from './biometricHelpers';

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

test('validateBiometricCallback rejects forged, mismatched, or missing request nonces', () => {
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
    error: 'Fingerprint not recognized',
  });
  assert.equal(failed.matched, true);
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'Fingerprint not recognized');
});

test('formatBiometricError normalizes browser DOMExceptions cleanly', () => {
  assert.match(formatBiometricError({ name: 'NotAllowedError' }), /cancelled or timed out/i);
  assert.match(formatBiometricError({ name: 'SecurityError' }), /not supported/i);
  assert.equal(formatBiometricError({ message: 'Sensor busy' }), 'Sensor busy');
});
