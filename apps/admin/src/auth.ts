export type SessionMode = "api_otp" | "api_token" | "dev_preview";

export interface OperatorSession {
  readonly operatorId: string;
  readonly mode: SessionMode;
  readonly accessToken: string | null;
  readonly accessExpiresAtMs: number;
  readonly refreshToken: string | null;
  readonly refreshExpiresAtMs: number;
  readonly authenticatedAtMs: number;
}

export const SESSION_STORAGE_KEY = "serendipity.admin.session.v1";
export const LEGACY_TOKEN_KEYS = [
  "token",
  "access_token",
  "refresh_token",
  "serendipity.admin.token",
] as const;

/** Auto-lock after 15 minutes of operator inactivity. */
export const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
/** Refresh access tokens within 60 seconds of expiry. */
export const REFRESH_WINDOW_MS = 60 * 1000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function maskOperatorId(operatorId: string): string {
  const clean = operatorId.trim();
  if (clean.length <= 8) return clean;
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

export function isSessionExpired(session: OperatorSession, nowMs: number): boolean {
  return session.accessExpiresAtMs <= nowMs;
}

export function shouldRefreshSession(session: OperatorSession, nowMs: number): boolean {
  if (session.refreshToken === null || session.refreshExpiresAtMs <= nowMs) return false;
  return session.accessExpiresAtMs - nowMs <= REFRESH_WINDOW_MS;
}

/**
 * Purges any accidental token artifacts from persistent `localStorage`.
 * Operator credentials live strictly in tab-scoped `sessionStorage`.
 */
export function scrubPersistentStorage(localStore: StorageLike | null): void {
  if (localStore === null) return;
  for (const key of [SESSION_STORAGE_KEY, ...LEGACY_TOKEN_KEYS]) {
    try {
      localStore.removeItem(key);
    } catch {
      // Ignore storage access errors in restricted browsing contexts.
    }
  }
}

export function loadOperatorSession(
  sessionStore: StorageLike | null,
  nowMs: number,
  allowDevPreview: boolean,
): OperatorSession | null {
  if (sessionStore === null) return null;
  let raw: string | null;
  try {
    raw = sessionStore.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null || raw === "") return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      clearOperatorSession(sessionStore);
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    const operatorId = rec["operatorId"];
    const mode = rec["mode"];
    const accessToken = rec["accessToken"];
    const accessExpiresAtMs = rec["accessExpiresAtMs"];
    const refreshToken = rec["refreshToken"];
    const refreshExpiresAtMs = rec["refreshExpiresAtMs"];
    const authenticatedAtMs = rec["authenticatedAtMs"];

    const validMode =
      mode === "api_otp" || mode === "api_token" || (mode === "dev_preview" && allowDevPreview);
    if (
      typeof operatorId !== "string" ||
      operatorId.trim() === "" ||
      !validMode ||
      (accessToken !== null && typeof accessToken !== "string") ||
      typeof accessExpiresAtMs !== "number" ||
      !Number.isFinite(accessExpiresAtMs) ||
      (refreshToken !== null && typeof refreshToken !== "string") ||
      typeof refreshExpiresAtMs !== "number" ||
      !Number.isFinite(refreshExpiresAtMs) ||
      typeof authenticatedAtMs !== "number" ||
      !Number.isFinite(authenticatedAtMs)
    ) {
      clearOperatorSession(sessionStore);
      return null;
    }

    const session: OperatorSession = {
      operatorId: operatorId.trim(),
      mode,
      accessToken,
      accessExpiresAtMs,
      refreshToken,
      refreshExpiresAtMs,
      authenticatedAtMs,
    };

    if (isSessionExpired(session, nowMs) && !shouldRefreshSession(session, nowMs)) {
      clearOperatorSession(sessionStore);
      return null;
    }
    return session;
  } catch {
    clearOperatorSession(sessionStore);
    return null;
  }
}

export function saveOperatorSession(
  sessionStore: StorageLike | null,
  session: OperatorSession,
): void {
  if (sessionStore === null) return;
  try {
    sessionStore.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore quota/private mode errors; session remains in memory for current tab view.
  }
}

export function clearOperatorSession(sessionStore: StorageLike | null): void {
  if (sessionStore === null) return;
  try {
    sessionStore.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export interface IdleWatchHandle {
  touch(): void;
  dispose(): void;
}

export function startIdleWatch(
  target: Pick<Window, "addEventListener" | "removeEventListener">,
  onIdleTimeout: () => void,
  timeoutMs: number = IDLE_TIMEOUT_MS,
): IdleWatchHandle {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const reset = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      onIdleTimeout();
    }, timeoutMs);
  };

  const events = ["pointerdown", "keydown", "focus"] as const;
  for (const eventName of events) {
    target.addEventListener(eventName, reset, { passive: true });
  }
  reset();

  return {
    touch: reset,
    dispose(): void {
      if (timer !== null) clearTimeout(timer);
      for (const eventName of events) {
        target.removeEventListener(eventName, reset);
      }
    },
  };
}
