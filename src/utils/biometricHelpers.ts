export type BiometricMode = 'none' | 'webauthn' | 'android';

export interface BiometricSupportInfo {
  supported: boolean;
  mode: BiometricMode;
  label: string;
  reason?: string;
}

export interface BiometricCallbackPayload {
  requestId: string;
  success: boolean;
  error?: string;
  errorCode?: number;
}

export type UnlockScreenView = 'fingerprint' | 'credential';

export interface BiometricUnlockPrefsSnapshot {
  configured: boolean;
  biometricEnabled: boolean;
  biometricMode: BiometricMode;
  biometricCredentialId?: string;
  biometricAutoPrompt?: boolean;
  lockUntil: number;
}

/**
 * Encodes raw bytes to URL-safe base64 without padding (RFC 4648 §5).
 */
export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Decodes URL-safe base64 back into raw bytes.
 */
export function decodeBase64Url(input: string): Uint8Array {
  const trimmed = input.trim();
  if (!trimmed) return new Uint8Array(0);
  const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Determines which biometric engine to use based on detected runtime capabilities.
 * Native Android BiometricPrompt takes precedence when running inside the Android APK.
 */
export function resolveBiometricAvailability(flags: {
  hasAndroidBridge: boolean;
  androidAvailable: boolean;
  isSecureContext: boolean;
  hasWebAuthnApi: boolean;
  platformAuthenticatorAvailable: boolean;
}): BiometricSupportInfo {
  if (flags.hasAndroidBridge && flags.androidAvailable) {
    return {
      supported: true,
      mode: 'android',
      label: 'Device Fingerprint',
    };
  }
  if (flags.isSecureContext && flags.hasWebAuthnApi && flags.platformAuthenticatorAvailable) {
    return {
      supported: true,
      mode: 'webauthn',
      label: 'Fingerprint / Biometrics',
    };
  }
  if (flags.hasAndroidBridge && !flags.androidAvailable) {
    return {
      supported: false,
      mode: 'none',
      label: 'Fingerprint unavailable',
      reason: 'Set up a fingerprint in Android Settings -> Security to use fingerprint unlock.',
    };
  }
  if (!flags.isSecureContext) {
    return {
      supported: false,
      mode: 'none',
      label: 'Fingerprint unavailable',
      reason: 'Fingerprint unlock requires HTTPS or the installed Android app.',
    };
  }
  return {
    supported: false,
    mode: 'none',
    label: 'Fingerprint unavailable',
    reason: 'No device fingerprint or biometric sensor was detected in this browser.',
  };
}

/**
 * Returns true when fingerprint unlock has been actively set up for the current user.
 */
export function isFingerprintUnlockConfigured(prefs: {
  biometricEnabled: boolean;
  biometricMode: BiometricMode;
  biometricCredentialId?: string;
}): boolean {
  if (!prefs.biometricEnabled || prefs.biometricMode === 'none') {
    return false;
  }
  if (prefs.biometricMode === 'webauthn') {
    return Boolean(prefs.biometricCredentialId && prefs.biometricCredentialId.trim().length > 0);
  }
  return prefs.biometricMode === 'android';
}

/**
 * Picks the initial lock screen view when CUBE opens:
 * - 'fingerprint' directly when fingerprint unlock is set up and not rate-limited
 * - 'credential' (PIN or Pattern) otherwise
 */
export function resolveInitialUnlockView(
  prefs: BiometricUnlockPrefsSnapshot,
  nowMs = Date.now()
): UnlockScreenView {
  if (prefs.configured && isFingerprintUnlockConfigured(prefs) && prefs.lockUntil <= nowMs) {
    return 'fingerprint';
  }
  return 'credential';
}

/**
 * Determines whether the lock screen should automatically invoke the fingerprint prompt right now.
 */
export function shouldAutoPromptFingerprint(params: {
  setupMode: boolean;
  showRecovery: boolean;
  unlockView: UnlockScreenView;
  prefs: BiometricUnlockPrefsSnapshot;
  isDocumentVisible: boolean;
  alreadyPrompted: boolean;
  nowMs?: number;
}): boolean {
  const now = params.nowMs ?? Date.now();
  if (params.setupMode || params.showRecovery) return false;
  if (params.unlockView !== 'fingerprint') return false;
  if (!params.prefs.configured || !isFingerprintUnlockConfigured(params.prefs)) return false;
  if (params.prefs.biometricAutoPrompt === false) return false;
  if (params.prefs.lockUntil > now) return false;
  if (!params.isDocumentVisible || params.alreadyPrompted) return false;
  return true;
}

/**
 * Android BiometricPrompt error codes that indicate the user explicitly requested PIN/Pattern
 * or that biometric hardware/enrollment is unavailable so the UI should switch to PIN/Pattern.
 */
const ANDROID_NEGATIVE_BUTTON_CODE = 13;
const ANDROID_FALLBACK_ERROR_CODES = new Set([
  1, // ERROR_HW_UNAVAILABLE
  7, // ERROR_LOCKOUT
  9, // ERROR_LOCKOUT_PERMANENT
  11, // ERROR_NO_BIOMETRICS
  12, // ERROR_HW_NOT_PRESENT
  ANDROID_NEGATIVE_BUTTON_CODE,
]);

export function isExplicitCredentialFallbackError(payload: {
  errorCode?: number;
  error?: string;
}): boolean {
  if (payload.errorCode === ANDROID_NEGATIVE_BUTTON_CODE) return true;
  return Boolean(payload.error && /use pin|use pattern|pin\s*\/\s*pattern/i.test(payload.error));
}

export function shouldFallbackToCredentialAfterBiometricFailure(payload: {
  errorCode?: number;
  error?: string;
}): boolean {
  if (typeof payload.errorCode === 'number' && ANDROID_FALLBACK_ERROR_CODES.has(payload.errorCode)) {
    return true;
  }
  if (isExplicitCredentialFallbackError(payload)) {
    return true;
  }
  if (
    payload.error &&
    /not available|unavailable|not supported|no fingerprint enrolled|locked out/i.test(payload.error)
  ) {
    return true;
  }
  return false;
}

/**
 * Strictly validates an incoming native Android biometric callback against the active request nonce.
 */
export function validateBiometricCallback(
  pendingRequestId: string | null,
  payload: BiometricCallbackPayload | null | undefined
): { matched: boolean; ok: boolean; error?: string; errorCode?: number } {
  if (!pendingRequestId || !payload || typeof payload.requestId !== 'string') {
    return { matched: false, ok: false };
  }
  if (payload.requestId !== pendingRequestId) {
    return { matched: false, ok: false };
  }
  if (payload.success === true) {
    return { matched: true, ok: true };
  }
  const errorCode = typeof payload.errorCode === 'number' ? payload.errorCode : undefined;
  return {
    matched: true,
    ok: false,
    errorCode,
    error: typeof payload.error === 'string' && payload.error.trim()
      ? payload.error.trim()
      : 'Fingerprint verification was cancelled or did not match.',
  };
}

/**
 * Converts low-level WebAuthn/platform exceptions into clear user-facing messages.
 */
export function formatBiometricError(err: unknown): string {
  if (err && typeof err === 'object') {
    const name = 'name' in err ? String((err as { name?: unknown }).name || '') : '';
    const message = 'message' in err ? String((err as { message?: unknown }).message || '') : '';
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return 'Fingerprint verification was cancelled or timed out. Use your PIN or Pattern, or try again.';
    }
    if (name === 'InvalidStateError') {
      return 'This device fingerprint is already registered.';
    }
    if (name === 'NotSupportedError' || name === 'SecurityError') {
      return 'Fingerprint unlock is not supported in this browser context. Use PIN or Pattern.';
    }
    if (message.trim()) return message.trim();
  }
  return 'Could not verify fingerprint. Please try again or use your PIN / Pattern.';
}
