import {
  decodeBase64Url,
  encodeBase64Url,
  formatBiometricError,
  resolveBiometricAvailability,
  validateBiometricCallback,
  type BiometricCallbackPayload,
  type BiometricMode,
  type BiometricSupportInfo,
} from '../utils/biometricHelpers';

declare global {
  interface Window {
    AndroidBiometric?: {
      isAvailable: () => boolean;
      authenticate: (requestId: string, title: string, subtitle: string) => void;
    };
    __cubeBiometricResult?: (payload: BiometricCallbackPayload) => void;
  }
}

export type { BiometricMode, BiometricSupportInfo };

export interface BiometricEnrollResult {
  ok: boolean;
  mode?: BiometricMode;
  credentialId?: string;
  error?: string;
}

export interface BiometricVerifyResult {
  ok: boolean;
  error?: string;
  errorCode?: number;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(length);
  const view = new Uint8Array(buf);
  crypto.getRandomValues(view);
  return view;
}

function randomRequestId(): string {
  return encodeBase64Url(randomBytes(16));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

export async function checkBiometricSupport(): Promise<BiometricSupportInfo> {
  const hasAndroidBridge =
    typeof window !== 'undefined' &&
    typeof window.AndroidBiometric?.isAvailable === 'function' &&
    typeof window.AndroidBiometric?.authenticate === 'function';

  let androidAvailable = false;
  if (hasAndroidBridge) {
    try {
      androidAvailable = Boolean(window.AndroidBiometric?.isAvailable());
    } catch {
      androidAvailable = false;
    }
  }

  const isSecureContext = typeof window !== 'undefined' && Boolean(window.isSecureContext);
  const hasWebAuthnApi =
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials?.create === 'function' &&
    typeof navigator.credentials?.get === 'function';

  let platformAuthenticatorAvailable = false;
  if (isSecureContext && hasWebAuthnApi) {
    try {
      if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
        platformAuthenticatorAvailable =
          await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      }
    } catch {
      platformAuthenticatorAvailable = false;
    }
  }

  return resolveBiometricAvailability({
    hasAndroidBridge,
    androidAvailable,
    isSecureContext,
    hasWebAuthnApi,
    platformAuthenticatorAvailable,
  });
}

function invokeAndroidBiometricPrompt(title: string, subtitle: string): Promise<BiometricVerifyResult> {
  return new Promise((resolve) => {
    if (!window.AndroidBiometric?.authenticate) {
      resolve({ ok: false, error: 'Android fingerprint bridge is not available.' });
      return;
    }

    const requestId = randomRequestId();
    let settled = false;

    const cleanup = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      if (window.__cubeBiometricResult === handler) {
        delete window.__cubeBiometricResult;
      }
    };

    const handler = (payload: BiometricCallbackPayload) => {
      if (settled) return;
      const check = validateBiometricCallback(requestId, payload);
      if (!check.matched) return;
      settled = true;
      cleanup();
      resolve({ ok: check.ok, error: check.error, errorCode: check.errorCode });
    };

    const timerId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ ok: false, error: 'Fingerprint prompt timed out. Please try again.' });
    }, 65_000);

    window.__cubeBiometricResult = handler;

    try {
      window.AndroidBiometric.authenticate(requestId, title, subtitle);
    } catch (err) {
      settled = true;
      cleanup();
      resolve({ ok: false, error: formatBiometricError(err) });
    }
  });
}

export async function enrollFingerprint(): Promise<BiometricEnrollResult> {
  const support = await checkBiometricSupport();
  if (!support.supported || support.mode === 'none') {
    return {
      ok: false,
      error: support.reason || 'Fingerprint unlock is not available on this device.',
    };
  }

  if (support.mode === 'android') {
    const res = await invokeAndroidBiometricPrompt(
      'Enable Fingerprint Unlock',
      'Scan your fingerprint to unlock CUBE'
    );
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, mode: 'android', credentialId: 'android-native' };
  }

  try {
    const challenge = randomBytes(32);
    const userId = randomBytes(16);
    const rpId = window.location.hostname || undefined;

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge: toArrayBuffer(challenge),
        rp: rpId ? { name: 'CUBE', id: rpId } : { name: 'CUBE' },
        user: {
          id: toArrayBuffer(userId),
          name: 'cube-owner',
          displayName: 'CUBE Owner',
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60_000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!credential || !credential.rawId) {
      return { ok: false, error: 'Could not register device fingerprint.' };
    }

    const credentialId = encodeBase64Url(new Uint8Array(credential.rawId));
    return { ok: true, mode: 'webauthn', credentialId };
  } catch (err) {
    return { ok: false, error: formatBiometricError(err) };
  }
}

export async function verifyFingerprint(
  credentialId: string,
  mode: BiometricMode
): Promise<BiometricVerifyResult> {
  if (mode === 'android') {
    if (!window.AndroidBiometric?.authenticate) {
      return {
        ok: false,
        errorCode: 12,
        error: 'Android fingerprint bridge is not available.',
      };
    }
    try {
      if (typeof window.AndroidBiometric.isAvailable === 'function' && !window.AndroidBiometric.isAvailable()) {
        return {
          ok: false,
          errorCode: 11,
          error: 'No fingerprint enrolled on this device. Unlock with PIN or Pattern.',
        };
      }
    } catch {
      return {
        ok: false,
        errorCode: 1,
        error: 'Fingerprint sensor is currently unavailable. Unlock with PIN or Pattern.',
      };
    }
    return invokeAndroidBiometricPrompt('Unlock CUBE', 'Verify with your fingerprint');
  }

  if (mode !== 'webauthn' || !credentialId) {
    return { ok: false, error: 'Fingerprint unlock is not configured yet.' };
  }

  if (!window.PublicKeyCredential || !navigator.credentials?.get) {
    return { ok: false, error: 'Fingerprint authentication is unavailable in this browser.' };
  }

  try {
    const rawId = decodeBase64Url(credentialId);
    if (rawId.length === 0) {
      return { ok: false, error: 'Saved fingerprint credential is invalid. Re-enable it in Security settings.' };
    }
    const challenge = randomBytes(32);
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: toArrayBuffer(challenge),
        allowCredentials: [
          {
            id: toArrayBuffer(rawId),
            type: 'public-key',
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion || !assertion.rawId) {
      return { ok: false, error: 'Fingerprint verification failed.' };
    }
    const returnedId = encodeBase64Url(new Uint8Array(assertion.rawId));
    if (returnedId !== credentialId) {
      return { ok: false, error: 'Fingerprint credential mismatch. Please unlock with PIN or Pattern.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatBiometricError(err) };
  }
}
