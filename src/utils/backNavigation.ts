import { useEffect, useRef } from 'react';

export const BACK_PRIORITY = {
  APP: 10,
  SCREEN: 20,
  SUBSCREEN: 30,
  DROPDOWN: 40,
  MODAL: 50,
  SHEET: 60,
  VIEWER: 70,
  VIEWER_SHEET: 80,
  SECURITY_GATE: 100,
} as const;

export type BackHandler = () => boolean;

interface StackEntry {
  id: number;
  priority: number;
  seq: number;
  handler: BackHandler;
}

/**
 * Pure priority + LIFO back navigation stack.
 * Highest priority runs first; within the same priority, the most recently
 * registered layer runs first. Stops as soon as a handler returns `true`.
 */
export class BackNavigationStack {
  private entries: StackEntry[] = [];
  private nextId = 1;
  private nextSeq = 1;
  private lastDispatchAt = 0;
  private readonly dedupWindowMs: number;

  constructor(dedupWindowMs = 120) {
    this.dedupWindowMs = dedupWindowMs;
  }

  register(priority: number, handler: BackHandler): () => void {
    const id = this.nextId++;
    const seq = this.nextSeq++;
    this.entries.push({ id, priority, seq, handler });
    return () => {
      this.entries = this.entries.filter((entry) => entry.id !== id);
    };
  }

  size(): number {
    return this.entries.length;
  }

  /**
   * Dispatch a single Back press to the highest-priority / newest layer.
   * Optional `nowMs` + `source` allow deduplicating duplicate events fired by
   * hybrid Android WebViews (e.g. `androidback` + `popstate` for one tap).
   */
  dispatch(nowMs?: number, allowDedup = false): boolean {
    const now = nowMs ?? Date.now();
    if (allowDedup && this.lastDispatchAt > 0 && now - this.lastDispatchAt < this.dedupWindowMs) {
      return true;
    }

    const ordered = [...this.entries].sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.seq - a.seq;
    });

    for (const entry of ordered) {
      try {
        if (entry.handler()) {
          this.lastDispatchAt = now;
          return true;
        }
      } catch {
        // Ignore handler error and continue down the stack
      }
    }
    return false;
  }

  resetDedup(): void {
    this.lastDispatchAt = 0;
  }
}

export const globalBackStack = new BackNavigationStack(120);

const GUARD_STATE_KEY = '__cubeBackGuard';
const BASE_STATE_KEY = '__cubeBackBase';

let bridgeInstalled = false;

function hasGuardState(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as Record<string, unknown>)[GUARD_STATE_KEY] === true);
}

function pushBackGuard(): void {
  if (typeof window === 'undefined' || !window.history?.pushState) return;
  try {
    if (!hasGuardState(window.history.state)) {
      window.history.pushState({ [GUARD_STATE_KEY]: true }, '', window.location.href);
    }
  } catch {
    // Ignore restricted history environments (e.g. opaque origins)
  }
}

/**
 * Installs a single app-wide listener bridging:
 * 1) Custom `androidback` events (native Android WebView APK)
 * 2) Cordova/Capacitor `backbutton` events
 * 3) Browser / PWA / Mobile Chrome hardware & edge-swipe Back (`popstate`)
 */
export function installGlobalBackBridge(): () => void {
  if (typeof window === 'undefined' || bridgeInstalled) {
    return () => {};
  }
  bridgeInstalled = true;

  // Seed a base + guard entry so the browser/device Back button triggers popstate
  // inside the SPA rather than immediately leaving or reloading to the homepage.
  try {
    if (!hasGuardState(window.history.state)) {
      window.history.replaceState({ [BASE_STATE_KEY]: true }, '', window.location.href);
      window.history.pushState({ [GUARD_STATE_KEY]: true }, '', window.location.href);
    }
  } catch {
    // Ignore restricted history environments
  }

  const handleNativeBackEvent = (event: Event) => {
    const handled = globalBackStack.dispatch(Date.now(), true);
    if (handled) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  const handlePopState = () => {
    // User pressed hardware/browser/gesture Back and popped our guard entry.
    // Re-push the guard immediately so the next Back press is also intercepted,
    // then run the unified Back stack (deduped if androidback just fired).
    pushBackGuard();
    globalBackStack.dispatch(Date.now(), true);
  };

  window.addEventListener('androidback', handleNativeBackEvent, true);
  document.addEventListener('backbutton', handleNativeBackEvent, true);
  window.addEventListener('popstate', handlePopState);

  return () => {
    bridgeInstalled = false;
    window.removeEventListener('androidback', handleNativeBackEvent, true);
    document.removeEventListener('backbutton', handleNativeBackEvent, true);
    window.removeEventListener('popstate', handlePopState);
  };
}

/**
 * Registers a component layer on the unified device Back stack.
 * Handler should return `true` if it consumed the Back press, or `false` to pass through.
 */
export function useBackHandler(priority: number, handler: BackHandler, enabled = true): void {
  const handlerRef = useRef<BackHandler>(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return globalBackStack.register(priority, () => handlerRef.current());
  }, [priority, enabled]);
}
