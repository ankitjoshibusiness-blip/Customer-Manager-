import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Fingerprint, History, Lock, RefreshCw, Shield, Unlock, X } from 'lucide-react';
import { APP_TAGLINE, AnimatedCubeLogo, CubeLogo } from './CubeLogo';
import {
  checkBiometricSupport,
  enrollFingerprint,
  verifyFingerprint,
  type BiometricSupportInfo,
} from '../services/biometric';
import {
  isExplicitCredentialFallbackError,
  isFingerprintUnlockConfigured,
  resolveInitialUnlockView,
  shouldAutoPromptFingerprint,
  shouldFallbackToCredentialAfterBiometricFailure,
  type UnlockScreenView,
} from '../utils/biometricHelpers';
import {
  appendSecurityLog,
  generateRecoveryCode,
  generateSaltHex,
  hashCredential,
  loadSecurityPrefs,
  saveSecurityPrefs,
  type SecurityMethod,
  type SecurityPrefs,
} from '../services/security';
import { useLanguage } from '../contexts/LanguageContext';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';

interface PatternDotsProps {
  value: string;
  onChange: (next: string) => void;
}

export const PatternDots: React.FC<PatternDotsProps> = ({ value, onChange }) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const pathRef = useRef(value);

  useEffect(() => {
    pathRef.current = value;
  }, [value]);

  const active = value
    .split('')
    .map((ch) => parseInt(ch, 10))
    .filter((n) => n >= 1 && n <= 9);

  const centerForDot = (dot: number, width: number, height: number) => {
    const cellX = width / 3;
    const cellY = height / 3;
    const col = (dot - 1) % 3;
    const row = Math.floor((dot - 1) / 3);
    return { x: (col + 0.5) * cellX, y: (row + 0.5) * cellY };
  };

  const nearestDot = (clientX: number, clientY: number): number | null => {
    const el = boxRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
    const cellX = rect.width / 3;
    const cellY = rect.height / 3;
    const col = Math.min(2, Math.max(0, Math.floor(x / cellX)));
    const row = Math.min(2, Math.max(0, Math.floor(y / cellY)));
    const cx = (col + 0.5) * cellX;
    const cy = (row + 0.5) * cellY;
    const dist = Math.hypot(x - cx, y - cy);
    return dist <= Math.min(cellX, cellY) * 0.48 ? row * 3 + col + 1 : null;
  };

  const addDot = (path: string, dot: number): string => {
    if (path.includes(String(dot))) return path;
    if (!path) return String(dot);
    const last = parseInt(path[path.length - 1], 10);
    const dx = ((dot - 1) % 3) - ((last - 1) % 3);
    const dy = Math.floor((dot - 1) / 3) - Math.floor((last - 1) / 3);
    const midX = ((last - 1) % 3) + Math.trunc(dx / 2);
    const midY = Math.floor((last - 1) / 3) + Math.trunc(dy / 2);
    const midpoint = midY * 3 + midX + 1;
    if (
      (Math.abs(dx) === 2 || Math.abs(dy) === 2) &&
      (dx % 2 === 0 && dy % 2 === 0) &&
      midpoint >= 1 &&
      midpoint <= 9 &&
      !path.includes(String(midpoint))
    ) {
      return `${path}${midpoint}${dot}`;
    }
    return `${path}${dot}`;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    const dot = nearestDot(e.clientX, e.clientY);
    const next = dot ? String(dot) : '';
    pathRef.current = next;
    onChange(next);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const dot = nearestDot(e.clientX, e.clientY);
    if (dot) {
      const updated = addDot(pathRef.current, dot);
      if (updated !== pathRef.current) {
        pathRef.current = updated;
        onChange(updated);
      }
    }
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const size = 252;

  return (
    <div className="flex flex-col items-center gap-2 select-none">
      <div
        ref={boxRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative w-[252px] h-[252px] touch-none cursor-crosshair rounded-2xl bg-[#F8FAFC] border border-[#E4E7EC]"
      >
        <svg viewBox={`0 0 ${size} ${size}`} className="w-full h-full">
          {active.slice(0, -1).map((fromDot, idx) => {
            const toDot = active[idx + 1];
            const a = centerForDot(fromDot, size, size);
            const b = centerForDot(toDot, size, size);
            return (
              <line
                key={`${fromDot}-${toDot}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="#0F766E"
                strokeWidth="7"
                strokeLinecap="round"
                opacity="0.88"
              />
            );
          })}
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((dot) => {
            const c = centerForDot(dot, size, size);
            const selected = active.includes(dot);
            return (
              <g key={dot}>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={selected ? 16 : 11}
                  fill={selected ? '#0F766E' : '#CBD5E1'}
                />
                {selected && <circle cx={c.x} cy={c.y} r={5} fill="#FFFFFF" />}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="text-xs text-[#667085] text-center">
        Draw across 4 or more dots. Release when finished.
      </p>
      <button
        type="button"
        onClick={() => onChange('')}
        className="text-xs font-semibold text-[#0F766E] hover:underline px-2 py-1"
      >
        Clear pattern
      </button>
    </div>
  );
};

interface SecurityGateProps {
  onUnlocked: () => void;
}

type FingerprintPopupState = 'ready' | 'scanning' | 'success' | 'error';

export const SecurityGate: React.FC<SecurityGateProps> = ({ onUnlocked }) => {
  const [prefs, setPrefs] = useState<SecurityPrefs>(() => loadSecurityPrefs());
  const [setupMode, setSetupMode] = useState<boolean>(() => !loadSecurityPrefs().configured);
  const [revealCode, setRevealCode] = useState<string | null>(null);
  const [method, setMethod] = useState<SecurityMethod>(() => loadSecurityPrefs().method || 'PIN');
  const [credential, setCredential] = useState('');
  const [confirm, setConfirm] = useState('');
  const [patternStep, setPatternStep] = useState(0);
  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [biometricInfo, setBiometricInfo] = useState<BiometricSupportInfo | null>(null);
  const [biometricSetupDone, setBiometricSetupDone] = useState(false);
  const [unlockView, setUnlockView] = useState<UnlockScreenView>(() =>
    resolveInitialUnlockView(loadSecurityPrefs())
  );
  const [fpPopupOpen, setFpPopupOpen] = useState(false);
  const [fpPopupState, setFpPopupState] = useState<FingerprintPopupState>('ready');
  const [fpPopupError, setFpPopupError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const autoPromptTriggeredRef = useRef(false);
  const fpAttemptRef = useRef(0);
  const fpSuccessTimerRef = useRef<number | null>(null);
  const onUnlockedRef = useRef(onUnlocked);
  useEffect(() => {
    onUnlockedRef.current = onUnlocked;
  }, [onUnlocked]);
  useEffect(() => {
    return () => {
      if (fpSuccessTimerRef.current !== null) {
        window.clearTimeout(fpSuccessTimerRef.current);
      }
    };
  }, []);
  const hasFingerprint = isFingerprintUnlockConfigured(prefs);

  useEffect(() => {
    let active = true;
    void checkBiometricSupport().then((info) => {
      if (active) setBiometricInfo(info);
    });
    return () => {
      active = false;
    };
  }, []);

  const closeFingerprintPopup = useCallback(() => {
    fpAttemptRef.current += 1;
    if (fpSuccessTimerRef.current !== null) {
      window.clearTimeout(fpSuccessTimerRef.current);
      fpSuccessTimerRef.current = null;
    }
    setFpPopupOpen(false);
    setFpPopupState('ready');
    setFpPopupError('');
    setBiometricBusy(false);
  }, []);

  useBackHandler(BACK_PRIORITY.SECURITY_GATE, () => {
    if (fpPopupOpen) {
      closeFingerprintPopup();
      return true;
    }
    if (showRecovery) {
      setShowRecovery(false);
      setRecoveryInput('');
      setError('');
      return true;
    }
    if (setupMode && patternStep > 0) {
      setPatternStep(0);
      setConfirm('');
      setError('');
      return true;
    }
    // Consume Back while locked so underlying screens cannot be navigated behind the lock screen
    return true;
  });

  useEffect(() => {
    if (prefs.lockUntil <= Date.now()) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [prefs.lockUntil]);

  const handleBiometricUnlock = useCallback(async () => {
    const latest = loadSecurityPrefs();
    const now = Date.now();
    if (now < latest.lockUntil) {
      const secs = Math.ceil((latest.lockUntil - now) / 1000);
      closeFingerprintPopup();
      setUnlockView('credential');
      setError(`Too many failed attempts. Try again in ${secs}s.`);
      return;
    }
    if (!isFingerprintUnlockConfigured(latest)) {
      closeFingerprintPopup();
      setUnlockView('credential');
      setError('Fingerprint unlock is not enabled.');
      return;
    }

    const attemptId = fpAttemptRef.current + 1;
    fpAttemptRef.current = attemptId;
    setBiometricBusy(true);
    setError('');
    setFpPopupError('');
    setFpPopupOpen(true);
    setFpPopupState('scanning');

    try {
      const result = await verifyFingerprint(latest.biometricCredentialId, latest.biometricMode);
      if (fpAttemptRef.current !== attemptId) return;

      if (result.ok) {
        const next: SecurityPrefs = {
          ...latest,
          failedAttempts: 0,
          lockUntil: 0,
        };
        saveSecurityPrefs(next);
        appendSecurityLog('Unlocked with fingerprint');
        setError('');
        setFpPopupError('');
        setFpPopupState('success');
        if (fpSuccessTimerRef.current !== null) {
          window.clearTimeout(fpSuccessTimerRef.current);
        }
        fpSuccessTimerRef.current = window.setTimeout(() => {
          setFpPopupOpen(false);
          onUnlockedRef.current();
        }, 420);
      } else if (shouldFallbackToCredentialAfterBiometricFailure(result)) {
        closeFingerprintPopup();
        setUnlockView('credential');
        setError(
          isExplicitCredentialFallbackError(result)
            ? ''
            : result.error || 'Use your PIN or Pattern to unlock.'
        );
      } else {
        const msg =
          result.error || 'Fingerprint verification failed. Try again or use PIN / Pattern.';
        setFpPopupState('error');
        setFpPopupError(msg);
      }
    } finally {
      if (fpAttemptRef.current === attemptId) {
        setBiometricBusy(false);
      }
    }
  }, [closeFingerprintPopup]);

  const handleSetupBiometricEnroll = async () => {
    setBiometricBusy(true);
    setError('');
    try {
      const res = await enrollFingerprint();
      if (res.ok && res.mode && res.credentialId) {
        const currentPrefs = loadSecurityPrefs();
        const next: SecurityPrefs = {
          ...currentPrefs,
          biometricEnabled: true,
          biometricCredentialId: res.credentialId,
          biometricMode: res.mode,
          biometricAutoPrompt: true,
        };
        saveSecurityPrefs(next);
        setPrefs(appendSecurityLog('Fingerprint unlock enabled'));
        setBiometricSetupDone(true);
        setError('');
      } else {
        setError(res.error || 'Could not enable fingerprint unlock.');
      }
    } finally {
      setBiometricBusy(false);
    }
  };

  useEffect(() => {
    let timerId: number | null = null;

    const scheduleAutoPrompt = () => {
      const latest = loadSecurityPrefs();
      const eligible = shouldAutoPromptFingerprint({
        setupMode,
        showRecovery,
        unlockView,
        prefs: latest,
        isDocumentVisible: typeof document === 'undefined' || document.visibilityState === 'visible',
        alreadyPrompted: autoPromptTriggeredRef.current,
      });
      if (!eligible) return;

      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        if (autoPromptTriggeredRef.current) return;
        autoPromptTriggeredRef.current = true;
        void handleBiometricUnlock();
      }, 260);
    };

    scheduleAutoPrompt();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        scheduleAutoPrompt();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    setupMode,
    showRecovery,
    unlockView,
    prefs.biometricEnabled,
    prefs.biometricAutoPrompt,
    prefs.biometricMode,
    prefs.lockUntil,
    handleBiometricUnlock,
  ]);

  const handleSetupSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const valid =
      method === 'PIN'
        ? credential.length >= 4 && credential.length <= 8 && credential === confirm
        : credential.length >= 4 &&
          confirm.length >= 4 &&
          credential === confirm &&
          /^[1-9]+$/.test(credential);

    if (!valid) {
      setError(
        method === 'PIN'
          ? 'PINs must match and contain 4–8 digits.'
          : 'Patterns do not match. Draw the same pattern again.'
      );
      return;
    }

    setBusy(true);
    try {
      const salt = generateSaltHex();
      const recovery = generateRecoveryCode();
      const recoverySalt = generateSaltHex();
      const [hash, recoveryHash] = await Promise.all([
        hashCredential(credential, salt),
        hashCredential(recovery, recoverySalt),
      ]);
      const next: SecurityPrefs = {
        ...prefs,
        configured: true,
        method,
        salt,
        hash,
        recoverySalt,
        recoveryHash,
        failedAttempts: 0,
        lockUntil: 0,
      };
      saveSecurityPrefs(next);
      setPrefs(appendSecurityLog(`Security configured (${method})`));
      setRevealCode(recovery);
      setError('');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const now = Date.now();
    if (now < prefs.lockUntil) {
      const secs = Math.ceil((prefs.lockUntil - now) / 1000);
      setError(`Too many failed attempts. Try again in ${secs}s.`);
      return;
    }
    if (!credential) {
      setError(method === 'PIN' ? 'Enter your PIN.' : 'Draw your unlock pattern.');
      return;
    }

    setBusy(true);
    try {
      const computed = await hashCredential(credential, prefs.salt);
      if (prefs.salt && computed === prefs.hash) {
        const next: SecurityPrefs = {
          ...prefs,
          failedAttempts: 0,
          lockUntil: 0,
        };
        saveSecurityPrefs(next);
        appendSecurityLog('Successful unlock');
        setError('');
        onUnlocked();
      } else {
        const attempts = prefs.failedAttempts + 1;
        const limit = prefs.failedAttemptLimit || 5;
        const nextLock = attempts >= limit ? Date.now() + 30_000 : 0;
        const next: SecurityPrefs = {
          ...prefs,
          failedAttempts: nextLock > 0 ? 0 : attempts,
          lockUntil: nextLock,
        };
        saveSecurityPrefs(next);
        setPrefs(appendSecurityLog('Failed unlock attempt'));
        setError(
          nextLock > 0
            ? 'Too many failed attempts. Locked for 30 seconds.'
            : 'Incorrect PIN or Pattern.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const computed = await hashCredential(recoveryInput.trim().toUpperCase(), prefs.recoverySalt);
      if (prefs.recoverySalt && computed === prefs.recoveryHash) {
        const next: SecurityPrefs = {
          ...prefs,
          configured: false,
          biometricEnabled: false,
          biometricCredentialId: '',
          biometricMode: 'none',
        };
        saveSecurityPrefs(next);
        setPrefs(next);
        setShowRecovery(false);
        setSetupMode(true);
        setBiometricSetupDone(false);
        setCredential('');
        setConfirm('');
        setPatternStep(0);
        setRevealCode(null);
        setError('Recovery verified. Create a new PIN or Pattern and save the new recovery code.');
      } else {
        setError('Invalid recovery code.');
      }
    } finally {
      setBusy(false);
    }
  };

  const remainingLockSeconds = prefs.lockUntil > nowMs ? Math.ceil((prefs.lockUntil - nowMs) / 1000) : 0;

  return (
    <div
      data-testid="security-gate-screen"
      className="fixed inset-0 z-50 bg-[#F7F8FA] overflow-y-auto flex items-center justify-center p-4 sm:p-6"
    >
      {/* Subtle ambient radial brand glow behind login card */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(15,118,110,0.11)_0%,rgba(247,248,250,0)_58%)]"
      />

      <div className="relative z-10 w-full max-w-[400px] bg-white rounded-[26px] border border-[#E4E7EC] shadow-[0_24px_60px_-24px_rgba(15,23,42,0.14)] px-6 py-7 sm:p-7">
        {/* Redesigned Brand Header with Animated Logo & Tagline */}
        <div className="flex flex-col items-center text-center mb-5 pb-5 border-b border-[#F2F4F7]">
          <AnimatedCubeLogo size={74} className="mb-3.5" />
          <p className="font-display text-[22px] font-extrabold tracking-[0.16em] text-[#0F172A] leading-none animate-splash-title">
            CUBE
          </p>
          <p
            data-testid="login-tagline"
            className="mt-1.5 text-[12px] font-semibold tracking-[0.02em] text-[#0F766E] animate-splash-tagline"
          >
            {APP_TAGLINE}
          </p>

          <h1 className="mt-4 text-[17px] font-bold tracking-tight text-[#0F172A]">
            {setupMode ? 'Set up app security' : 'Welcome back'}
          </h1>
          <p className="mt-1 text-xs text-[#667085] leading-relaxed max-w-[290px]">
            {setupMode
              ? 'Choose a PIN or Pattern to protect your customer records.'
              : 'Unlock your workspace to continue.'}
          </p>
        </div>

        {setupMode && revealCode === null && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#ECEFF3] rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setMethod('PIN');
                  setCredential('');
                  setConfirm('');
                  setPatternStep(0);
                  setError('');
                }}
                className={`py-2 px-3 rounded-lg text-sm font-semibold transition-colors ${
                  method === 'PIN' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#667085] hover:text-[#0F172A]'
                }`}
              >
                PIN
              </button>
              <button
                type="button"
                onClick={() => {
                  setMethod('PATTERN');
                  setCredential('');
                  setConfirm('');
                  setPatternStep(0);
                  setError('');
                }}
                className={`py-2 px-3 rounded-lg text-sm font-semibold transition-colors ${
                  method === 'PATTERN' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#667085] hover:text-[#0F172A]'
                }`}
              >
                Pattern
              </button>
            </div>

            {method === 'PIN' ? (
              <form onSubmit={handleSetupSave} className="space-y-3">
                <p className="text-xs text-[#475467] text-center">Create a 4–8 digit PIN</p>
                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">New PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    value={credential}
                    onChange={(e) => setCredential(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="4–8 digits"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">Confirm PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="Re-enter PIN"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm transition-colors disabled:opacity-60"
                >
                  Save security & generate recovery code
                </button>
              </form>
            ) : (
              <div className="space-y-3">
                {patternStep === 0 ? (
                  <>
                    <p className="text-sm font-medium text-[#475467] text-center">Draw your pattern</p>
                    <PatternDots
                      value={credential}
                      onChange={(v) => {
                        setCredential(v);
                        setError('');
                      }}
                    />
                    <button
                      type="button"
                      disabled={credential.length < 4}
                      onClick={() => {
                        if (credential.length >= 4) {
                          setConfirm('');
                          setPatternStep(1);
                          setError('');
                        } else {
                          setError('Connect at least 4 dots to continue.');
                        }
                      }}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm transition-colors disabled:opacity-40"
                    >
                      Next
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-[#475467] text-center">
                      Confirm your pattern (draw the same pattern again)
                    </p>
                    <PatternDots
                      value={confirm}
                      onChange={(v) => {
                        setConfirm(v);
                        setError('');
                      }}
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSetupSave()}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm transition-colors"
                      >
                        Save security & generate code
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {setupMode && revealCode !== null && (
          <div className="space-y-4 text-center">
            <p className="text-sm font-semibold text-[#0F172A]">Your recovery code</p>
            <div className="py-3.5 px-4 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0]">
              <p className="text-2xl font-bold font-mono-nums tracking-widest text-[#047857]">{revealCode}</p>
            </div>
            <p className="text-xs text-[#0F766E]">
              Write this code down and keep it private. It is shown only once.
            </p>
            {biometricInfo?.supported && (
              <div className="pt-1">
                {biometricSetupDone ? (
                  <div className="py-2.5 px-3.5 rounded-xl bg-[#F0FDFA] border border-[#CCFBF1] text-[#0F766E] text-xs font-semibold flex items-center justify-center gap-2">
                    <Check className="w-4 h-4" />
                    Fingerprint unlock enabled
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={biometricBusy}
                    onClick={handleSetupBiometricEnroll}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-[#0F766E]/30 bg-[#F0FDFA] hover:bg-[#CCFBF1]/60 text-[#0F766E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    <Fingerprint className="w-4 h-4" />
                    {biometricBusy ? 'Verifying fingerprint…' : 'Enable Fingerprint Unlock'}
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setSetupMode(false);
                onUnlocked();
              }}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm transition-colors"
            >
              I saved my code — Continue
            </button>
          </div>
        )}

        {!setupMode && !showRecovery && unlockView === 'fingerprint' && hasFingerprint && (
          <div data-testid="fingerprint-unlock-view" className="space-y-4">
            <div className="flex flex-col items-center text-center py-3 space-y-3">
              <button
                type="button"
                aria-label="Scan fingerprint to unlock"
                disabled={busy || biometricBusy || remainingLockSeconds > 0}
                onClick={() => void handleBiometricUnlock()}
                className={`w-20 h-20 rounded-2xl border flex items-center justify-center transition-all disabled:opacity-60 ${
                  biometricBusy
                    ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E] ring-4 ring-[#0F766E]/15'
                    : 'bg-[#F0FDFA] border-[#CCFBF1] text-[#0F766E] hover:bg-[#CCFBF1]/70'
                }`}
              >
                <Fingerprint className={`w-10 h-10 ${biometricBusy ? 'animate-pulse' : ''}`} />
              </button>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#0F172A]">
                  {biometricBusy ? 'Scanning fingerprint…' : 'Touch fingerprint sensor'}
                </p>
                <p className="text-xs text-[#667085]">
                  Verify your fingerprint to unlock CUBE
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="fingerprint-scan-btn"
              disabled={busy || biometricBusy || remainingLockSeconds > 0}
              onClick={() => void handleBiometricUnlock()}
              className="w-full min-h-[46px] py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Fingerprint className="w-5 h-5" />
              {biometricBusy ? 'Scanning fingerprint…' : 'Scan Fingerprint'}
            </button>

            <button
              type="button"
              data-testid="use-credential-btn"
              onClick={() => {
                setUnlockView('credential');
                setError('');
              }}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-[#E4E7EC] bg-white hover:bg-[#F8FAFC] text-[#0F172A] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <Lock className="w-4 h-4 text-[#475467]" />
              {method === 'PIN' ? 'Use PIN instead' : 'Use Pattern instead'}
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setShowRecovery(true);
                  setRecoveryInput('');
                  setError('');
                }}
                className="text-xs font-semibold text-[#0F766E] hover:underline"
              >
                Forgot PIN / Pattern?
              </button>
            </div>
          </div>
        )}

        {!setupMode && !showRecovery && (unlockView === 'credential' || !hasFingerprint) && (
          <form data-testid="credential-unlock-view" onSubmit={handleUnlock} className="space-y-4">
            {method === 'PIN' ? (
              <div>
                <label className="block text-xs font-semibold text-[#475467] mb-1">Enter PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  autoFocus
                  value={credential}
                  onChange={(e) => {
                    setCredential(e.target.value.replace(/\D/g, '').slice(0, 8));
                    setError('');
                  }}
                  placeholder="Enter your PIN"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
                />
              </div>
            ) : (
              <div>
                <p className="text-xs font-medium text-[#475467] text-center mb-2">Draw your unlock pattern</p>
                <PatternDots
                  value={credential}
                  onChange={(v) => {
                    setCredential(v);
                    setError('');
                  }}
                />
              </div>
            )}
            <button
              type="submit"
              disabled={busy || biometricBusy || remainingLockSeconds > 0}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Unlock className="w-4 h-4" />
              {remainingLockSeconds > 0 ? `Locked (${remainingLockSeconds}s)` : 'Unlock'}
            </button>
            {hasFingerprint && (
              <button
                type="button"
                data-testid="use-fingerprint-btn"
                disabled={busy || biometricBusy || remainingLockSeconds > 0}
                onClick={() => {
                  setUnlockView('fingerprint');
                  setError('');
                  void handleBiometricUnlock();
                }}
                className="w-full min-h-[48px] py-2.5 px-4 rounded-xl border border-[#0F766E]/35 bg-[#F0FDFA] hover:bg-[#CCFBF1]/60 text-[#0F766E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <Fingerprint className="w-5 h-5" />
                {biometricBusy ? 'Scanning fingerprint…' : 'Unlock with Fingerprint'}
              </button>
            )}
            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setShowRecovery(true);
                  setRecoveryInput('');
                  setError('');
                }}
                className="text-xs font-semibold text-[#0F766E] hover:underline"
              >
                Forgot PIN / Pattern?
              </button>
            </div>
          </form>
        )}

        {!setupMode && showRecovery && (
          <form onSubmit={handleVerifyRecovery} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#475467] mb-1">
                10-character recovery code
              </label>
              <input
                type="text"
                maxLength={10}
                value={recoveryInput}
                onChange={(e) =>
                  setRecoveryInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))
                }
                placeholder="e.g. A7K9M2P4Q8"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] font-mono-nums uppercase text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm transition-colors"
            >
              Verify recovery code
            </button>
            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setShowRecovery(false);
                  setRecoveryInput('');
                  setError('');
                }}
                className="text-xs font-semibold text-[#667085] hover:text-[#0F172A]"
              >
                Back to unlock
              </button>
            </div>
          </form>
        )}

        {error && <p className="mt-4 text-xs font-medium text-[#B91C1C] text-center">{error}</p>}
      </div>

      {/* Custom Branded Fingerprint Verification Popup */}
      {fpPopupOpen && (
        <div
          data-testid="fingerprint-custom-popup"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fp-popup-title"
          className="fixed inset-0 z-[70] bg-slate-950/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-4 animate-modal-backdrop"
          onClick={closeFingerprintPopup}
        >
          <div
            className="relative w-full max-w-[360px] rounded-[28px] bg-white border border-[#E4E7EC] shadow-[0_28px_70px_-18px_rgba(15,23,42,0.34)] p-6 text-center animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Close fingerprint popup"
              onClick={closeFingerprintPopup}
              className="absolute right-4 top-4 w-8 h-8 rounded-full flex items-center justify-center text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center justify-center gap-2 mb-5">
              <CubeLogo size={24} roundedClass="rounded-lg" alt="CUBE" />
              <span className="font-display text-xs font-extrabold tracking-[0.14em] text-[#0F172A]">
                CUBE
              </span>
            </div>

            {/* Animated Sonar Ripple Fingerprint Scanner */}
            <div className="relative mx-auto w-28 h-28 flex items-center justify-center mb-5">
              {fpPopupState === 'scanning' && (
                <>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-2 rounded-full border-2 border-[#0F766E]/45 animate-fp-ripple-1"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-2 rounded-full border-2 border-[#2DD4BF]/55 animate-fp-ripple-2"
                  />
                </>
              )}

              <div
                className={`relative w-[84px] h-[84px] rounded-full border-2 flex items-center justify-center overflow-hidden transition-colors duration-200 ${
                  fpPopupState === 'success'
                    ? 'bg-[#ECFDF5] border-[#10B981] text-[#059669]'
                    : fpPopupState === 'error'
                      ? 'bg-[#FEF2F2] border-[#EF4444] text-[#DC2626]'
                      : fpPopupState === 'scanning'
                        ? 'bg-[#F0FDFA] border-[#0F766E] text-[#0F766E]'
                        : 'bg-[#F0FDFA] border-[#CCFBF1] text-[#0F766E]'
                }`}
              >
                {fpPopupState === 'success' ? (
                  <Check className="w-10 h-10 animate-fp-success-pop" strokeWidth={3} />
                ) : (
                  <>
                    <Fingerprint
                      className={`w-11 h-11 transition-transform ${
                        fpPopupState === 'scanning' ? 'scale-105' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                    {fpPopupState === 'scanning' && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-3 h-[2.5px] rounded-full bg-[#0F766E] shadow-[0_0_10px_rgba(15,118,110,0.75)] animate-fp-scan-line"
                      />
                    )}
                  </>
                )}
              </div>
            </div>

            <h2
              id="fp-popup-title"
              className="text-lg font-bold tracking-tight text-[#0F172A]"
            >
              {fpPopupState === 'success'
                ? 'Unlocked'
                : fpPopupState === 'error'
                  ? 'Fingerprint not recognized'
                  : fpPopupState === 'scanning'
                    ? 'Scanning fingerprint…'
                    : 'Verify fingerprint'}
            </h2>
            <p
              className={`mt-1.5 text-xs leading-relaxed ${
                fpPopupState === 'error' ? 'text-[#B91C1C] font-medium' : 'text-[#667085]'
              }`}
            >
              {fpPopupState === 'success'
                ? 'Opening your CUBE workspace…'
                : fpPopupState === 'error'
                  ? fpPopupError || 'Please try again or use your PIN / Pattern.'
                  : 'Touch your device fingerprint sensor to verify your identity.'}
            </p>

            <div className="mt-6 space-y-2.5">
              {fpPopupState === 'error' && (
                <button
                  type="button"
                  data-testid="fp-popup-retry-btn"
                  disabled={biometricBusy}
                  onClick={() => void handleBiometricUnlock()}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                  Try Again
                </button>
              )}

              {fpPopupState !== 'success' && (
                <button
                  type="button"
                  data-testid="fp-popup-use-pin-btn"
                  onClick={() => {
                    closeFingerprintPopup();
                    setUnlockView('credential');
                    setError('');
                  }}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] hover:bg-[#F2F4F7] text-[#0F172A] text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Lock className="w-4 h-4 text-[#475467]" />
                  {method === 'PIN' ? 'Use PIN instead' : 'Use Pattern instead'}
                </button>
              )}

              {fpPopupState !== 'success' && (
                <button
                  type="button"
                  data-testid="fp-popup-cancel-btn"
                  onClick={closeFingerprintPopup}
                  className="w-full py-2 text-xs font-semibold text-[#667085] hover:text-[#0F172A] transition-colors"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface SecuritySettingsScreenProps {
  onBack: () => void;
  onLockNow: () => void;
}

export const SecuritySettingsScreen: React.FC<SecuritySettingsScreenProps> = ({ onBack, onLockNow }) => {
  const { t } = useLanguage();
  const [prefs, setPrefs] = useState<SecurityPrefs>(() => loadSecurityPrefs());
  const [verified, setVerified] = useState(false);
  const [current, setCurrent] = useState('');
  const [currentPattern, setCurrentPattern] = useState('');
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const [showChange, setShowChange] = useState(false);
  const [newMethod, setNewMethod] = useState<SecurityMethod>(prefs.method);
  const [newCredential, setNewCredential] = useState('');
  const [confirmCredential, setConfirmCredential] = useState('');
  const [patternConfirm, setPatternConfirm] = useState('');
  const [patternStep, setPatternStep] = useState(0);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [biometricInfo, setBiometricInfo] = useState<BiometricSupportInfo | null>(null);
  const [biometricBusy, setBiometricBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void checkBiometricSupport().then((info) => {
      if (active) setBiometricInfo(info);
    });
    return () => {
      active = false;
    };
  }, []);

  useBackHandler(BACK_PRIORITY.SCREEN, () => {
    if (showChange && patternStep > 0) {
      setPatternStep(0);
      setNewCredential('');
      setConfirmCredential('');
      setPatternConfirm('');
      setError('');
      return true;
    }
    if (showChange) {
      setShowChange(false);
      setError('');
      return true;
    }
    if (verified) {
      setVerified(false);
      setCurrent('');
      setCurrentPattern('');
      setError('');
      return true;
    }
    onBack();
    return true;
  });



  const verifyCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = prefs.method === 'PIN' ? current : currentPattern;
    if (!prefs.salt || !candidate) {
      setError('Incorrect current PIN or Pattern.');
      return;
    }
    const hashed = await hashCredential(candidate, prefs.salt);
    if (hashed === prefs.hash) {
      setVerified(true);
      setError('');
      setPrefs(appendSecurityLog('Security settings opened'));
    } else {
      setError('Incorrect current PIN or Pattern.');
    }
  };

  const saveNewSecurityMethod = async () => {
    const candidate = newMethod === 'PIN' ? newCredential : patternConfirm;
    const valid =
      newMethod === 'PIN'
        ? newCredential.length >= 4 && newCredential.length <= 8 && newCredential === confirmCredential
        : newCredential.length >= 4 && candidate === newCredential;
    if (!valid) {
      setError('New credentials do not match.');
      return;
    }
    const salt = generateSaltHex();
    const hash = await hashCredential(candidate, salt);
    const updated: SecurityPrefs = { ...prefs, method: newMethod, salt, hash };
    saveSecurityPrefs(updated);
    setPrefs(appendSecurityLog(`Changed security type to ${newMethod}`));
    setShowChange(false);
    setCurrent('');
    setCurrentPattern('');
    setError('');
    setStatusMsg('Security method updated.');
  };

  const updateSetting = (patch: Partial<SecurityPrefs>, logText: string) => {
    const next = { ...prefs, ...patch };
    saveSecurityPrefs(next);
    setPrefs(appendSecurityLog(logText));
  };

  const handleRegenerateRecovery = async () => {
    const code = generateRecoveryCode();
    const salt = generateSaltHex();
    const recoveryHash = await hashCredential(code, salt);
    const next = { ...prefs, recoverySalt: salt, recoveryHash };
    saveSecurityPrefs(next);
    setPrefs(appendSecurityLog('Recovery code regenerated'));
    setRecoveryCode(code);
  };

  const handleEnableFingerprint = async () => {
    setBiometricBusy(true);
    setError('');
    setStatusMsg('');
    try {
      const res = await enrollFingerprint();
      if (res.ok && res.mode && res.credentialId) {
        updateSetting(
          {
            biometricEnabled: true,
            biometricCredentialId: res.credentialId,
            biometricMode: res.mode,
            biometricAutoPrompt: true,
          },
          'Fingerprint unlock enabled'
        );
        setStatusMsg('Fingerprint unlock is now enabled.');
      } else {
        setError(res.error || 'Could not enable fingerprint unlock.');
      }
    } finally {
      setBiometricBusy(false);
    }
  };

  const handleDisableFingerprint = () => {
    updateSetting(
      {
        biometricEnabled: false,
        biometricCredentialId: '',
        biometricMode: 'none',
      },
      'Fingerprint unlock disabled'
    );
    setError('');
    setStatusMsg('Fingerprint unlock disabled.');
  };

  const handleVerifyWithFingerprint = async () => {
    if (!prefs.biometricEnabled || prefs.biometricMode === 'none') return;
    setBiometricBusy(true);
    setError('');
    try {
      const res = await verifyFingerprint(prefs.biometricCredentialId, prefs.biometricMode);
      if (res.ok) {
        setVerified(true);
        setError('');
        setPrefs(appendSecurityLog('Security settings opened via fingerprint'));
      } else {
        setError(res.error || 'Fingerprint verification failed.');
      }
    } finally {
      setBiometricBusy(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <CubeLogo
            alt="CUBE logo"
            roundedClass="rounded-xl"
            className="w-10 h-10 ring-1 ring-[#0F766E]/20"
          />
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">
              {t('settings.securityPrivacy')}
            </h2>
            <p className="text-xs text-[#667085]">{t('settings.manageProtection')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLockNow}
          className="px-4 py-2 rounded-xl bg-white border border-[#E4E7EC] text-[#0F172A] text-xs font-semibold hover:bg-[#F8FAFC] flex items-center gap-1.5 whitespace-nowrap transition-colors"
        >
          <Lock className="w-3.5 h-3.5 text-[#0F766E]" />
          {t('settings.lockAppNow')}
        </button>
      </div>

      {!verified ? (
        <form
          onSubmit={verifyCurrent}
          className="bg-white rounded-2xl border border-[#E4E7EC] p-6 space-y-4 max-w-md"
        >
          <div className="flex items-center gap-2.5 text-[#0F172A] font-bold">
            <Shield className="w-5 h-5 text-[#0F766E]" />
            <span>Verify your current {prefs.method}</span>
          </div>
          {prefs.method === 'PIN' ? (
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={current}
              onChange={(e) => setCurrent(e.target.value.replace(/\D/g, '').slice(0, 8))}
              placeholder="Current PIN"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
            />
          ) : (
            <PatternDots value={currentPattern} onChange={setCurrentPattern} />
          )}
          <button
            type="submit"
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold text-sm transition-colors"
          >
            Verify & Continue
          </button>
          {prefs.biometricEnabled && prefs.biometricMode !== 'none' && (
            <button
              type="button"
              disabled={biometricBusy}
              onClick={() => void handleVerifyWithFingerprint()}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-[#0F766E]/35 bg-[#F0FDFA] hover:bg-[#CCFBF1]/60 text-[#0F766E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <Fingerprint className="w-4 h-4" />
              {biometricBusy ? 'Scanning fingerprint…' : 'Verify with Fingerprint'}
            </button>
          )}
          {error && <p className="text-xs font-medium text-[#B91C1C]">{error}</p>}
        </form>
      ) : (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F766E]">Authentication</h3>
            <p className="text-sm text-[#0F172A]">
              Current method: <span className="font-semibold">{prefs.method}</span>
            </p>
            <button
              type="button"
              onClick={() => {
                setShowChange(!showChange);
                setNewMethod(prefs.method);
                setNewCredential('');
                setConfirmCredential('');
                setPatternConfirm('');
                setPatternStep(0);
                setError('');
              }}
              className="px-4 py-2 rounded-xl border border-[#E4E7EC] text-[#0F172A] text-sm font-semibold hover:bg-[#F8FAFC] transition-colors"
            >
              Change PIN / Pattern or Security Type
            </button>

            {showChange && (
              <div className="pt-3 border-t border-[#E4E7EC] space-y-3">
                <div className="flex gap-2">
                  {(['PIN', 'PATTERN'] as SecurityMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setNewMethod(m);
                        setNewCredential('');
                        setConfirmCredential('');
                        setPatternConfirm('');
                        setPatternStep(0);
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        newMethod === m
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white text-[#475467] border-[#E4E7EC]'
                      }`}
                    >
                      {m === 'PIN' ? 'PIN' : 'Pattern'}
                    </button>
                  ))}
                </div>
                {newMethod === 'PIN' ? (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={newCredential}
                      onChange={(e) => setNewCredential(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      placeholder="New 4–8 digit PIN"
                      className="px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={confirmCredential}
                      onChange={(e) => setConfirmCredential(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      placeholder="Confirm new PIN"
                      className="px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white"
                    />
                  </div>
                ) : patternStep === 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs text-[#475467]">Draw new pattern (at least 4 dots)</p>
                    <PatternDots value={newCredential} onChange={setNewCredential} />
                    <button
                      type="button"
                      onClick={() => {
                        if (newCredential.length >= 4) setPatternStep(1);
                        else setError('Use at least 4 dots.');
                      }}
                      className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold"
                    >
                      Next
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-[#475467]">Draw the same pattern again</p>
                    <PatternDots value={patternConfirm} onChange={setPatternConfirm} />
                  </div>
                )}
                {(newMethod === 'PIN' || patternStep === 1) && (
                  <button
                    type="button"
                    onClick={saveNewSecurityMethod}
                    className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold"
                  >
                    Save new security method
                  </button>
                )}
              </div>
            )}
            {statusMsg && <p className="text-xs font-medium text-[#047857]">{statusMsg}</p>}
            {error && <p className="text-xs font-medium text-[#B91C1C]">{error}</p>}
          </div>

          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F766E] flex items-center gap-1.5">
                  <Fingerprint className="w-4 h-4" />
                  Fingerprint Unlock
                </h3>
                <p className="text-sm font-medium text-[#0F172A]">
                  {prefs.biometricEnabled
                    ? 'Fingerprint unlock is active on this device'
                    : 'Unlock CUBE faster with your fingerprint'}
                </p>
                <p className="text-xs text-[#667085]">
                  {biometricInfo === null
                    ? 'Checking device fingerprint sensor…'
                    : biometricInfo.supported
                      ? `Uses ${biometricInfo.label}. Your ${prefs.method} remains available anytime as backup.`
                      : biometricInfo.reason}
                </p>
              </div>
              {prefs.biometricEnabled ? (
                <button
                  type="button"
                  onClick={handleDisableFingerprint}
                  className="px-3.5 py-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  Disable
                </button>
              ) : (
                <button
                  type="button"
                  disabled={biometricBusy || !biometricInfo?.supported}
                  onClick={() => void handleEnableFingerprint()}
                  className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-45"
                >
                  <Fingerprint className="w-3.5 h-3.5" />
                  {biometricBusy ? 'Scanning…' : 'Enable'}
                </button>
              )}
            </div>

            {prefs.biometricEnabled && (
              <label className="flex items-center justify-between gap-4 pt-3 border-t border-[#E4E7EC] cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-[#0F172A]">Prompt fingerprint automatically</p>
                  <p className="text-xs text-[#667085]">Show the fingerprint scanner immediately when CUBE locks</p>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.biometricAutoPrompt}
                  onChange={(e) =>
                    updateSetting(
                      { biometricAutoPrompt: e.target.checked },
                      `Fingerprint auto-prompt ${e.target.checked ? 'enabled' : 'disabled'}`
                    )
                  }
                  className="w-4 h-4 accent-[#0F766E]"
                />
              </label>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F766E]">Automatic Lock</h3>
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#0F172A]">Lock when tab goes to background</p>
                <p className="text-xs text-[#667085]">Require authentication when switching back</p>
              </div>
              <input
                type="checkbox"
                checked={prefs.backgroundLock}
                onChange={(e) =>
                  updateSetting(
                    { backgroundLock: e.target.checked },
                    `Background lock ${e.target.checked ? 'enabled' : 'disabled'}`
                  )
                }
                className="w-4 h-4 accent-[#0F766E]"
              />
            </label>

            <div>
              <p className="text-sm font-medium text-[#0F172A] mb-2">Auto-lock after inactivity</p>
              <div className="flex flex-wrap gap-2">
                {[0, 1, 5, 10, 30].map((min) => (
                  <button
                    key={min}
                    type="button"
                    onClick={() =>
                      updateSetting({ autoLockMinutes: min }, `Auto-lock set to ${min} minutes`)
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      prefs.autoLockMinutes === min
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-[#F8FAFC] text-[#475467] border-[#E4E7EC] hover:border-[#CBD5E1]'
                    }`}
                  >
                    {min === 0 ? 'Off' : `${min}m`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium text-[#0F172A] mb-2">Failed unlock protection</p>
              <div className="flex flex-wrap gap-2">
                {[3, 5, 10].map((limit) => (
                  <button
                    key={limit}
                    type="button"
                    onClick={() =>
                      updateSetting(
                        { failedAttemptLimit: limit },
                        `Failed attempt limit set to ${limit}`
                      )
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      prefs.failedAttemptLimit === limit
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-[#F8FAFC] text-[#475467] border-[#E4E7EC] hover:border-[#CBD5E1]'
                    }`}
                  >
                    {limit} attempts
                  </button>
                ))}
              </div>
              <p className="text-xs text-[#667085] mt-1.5">
                After the selected number of failures, unlock is paused for 30 seconds.
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F766E]">Recovery Code</h3>
            <p className="text-xs text-[#667085]">
              Regenerate a recovery code. The old code will stop working.
            </p>
            <button
              type="button"
              onClick={handleRegenerateRecovery}
              className="px-4 py-2 rounded-xl bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#115E59] transition-colors"
            >
              Regenerate recovery code
            </button>
            {recoveryCode && (
              <p className="text-sm font-bold font-mono-nums text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 rounded-xl">
                Save this new code securely: {recoveryCode}
              </p>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#0F766E] font-bold text-xs uppercase tracking-wider">
                <History className="w-4 h-4" />
                <span>Security Activity Log</span>
              </div>
              <button
                type="button"
                onClick={() => setPrefs(loadSecurityPrefs())}
                className="p-1.5 rounded-lg text-[#475467] hover:bg-[#F2F4F7] hover:text-[#0F172A]"
                title="Refresh log"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
            {prefs.securityLog.length === 0 ? (
              <p className="text-xs text-[#667085]">No security activity recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#E4E7EC] max-h-60 overflow-y-auto">
                {prefs.securityLog.slice(0, 20).map((entry, idx) => (
                  <div key={`${entry.timestamp}-${idx}`} className="py-2 text-xs text-[#475467] flex items-center justify-between gap-4">
                    <span className="font-medium text-[#0F172A]">{entry.event}</span>
                    <span className="font-mono-nums text-[#667085] shrink-0">
                      {new Date(entry.timestamp).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
