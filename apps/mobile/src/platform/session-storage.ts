import type { Session } from "../shell/state";

export type SessionListener = (session: Session | null) => void;

export interface SessionStorage {
  load(): Session | null;
  save(session: Session | null): void;
  /** Optional async hydration for native encrypted keychains (e.g. SecureStore). */
  hydrate?(): Promise<Session | null>;
  /** Subscribes to external session updates (e.g. 401 token refresh or forced sign-out). */
  subscribe?(listener: SessionListener): () => void;
}

export interface SecureKeyValueBackend {
  getItem?(key: string): string | null;
  setItem?(key: string, value: string): void;
  removeItem?(key: string): void;
  getItemAsync?(key: string): Promise<string | null>;
  setItemAsync?(key: string, value: string): Promise<void>;
  deleteItemAsync?(key: string): Promise<void>;
}

const KEY = "serendipity.session.v1";

export function isSession(value: unknown): value is Session {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const userId = record["userId"];
  if (typeof userId !== "string" || userId.trim() === "" || userId.length > 256) return false;
  const tokens = record["tokens"];
  if (tokens === undefined) return true;
  if (typeof tokens !== "object" || tokens === null || Array.isArray(tokens)) return false;
  const tok = tokens as Record<string, unknown>;
  const access = tok["accessToken"];
  const refresh = tok["refreshToken"];
  return (
    typeof access === "string" &&
    access.trim() !== "" &&
    access.length <= 4096 &&
    typeof refresh === "string" &&
    refresh.trim() !== "" &&
    refresh.length <= 4096
  );
}

function sameSession(a: Session | null, b: Session | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.userId === b.userId &&
    a.tokens?.accessToken === b.tokens?.accessToken &&
    a.tokens?.refreshToken === b.tokens?.refreshToken
  );
}

function webStorages(): Storage[] {
  const found: Storage[] = [];
  const globals = globalThis as { localStorage?: Storage; sessionStorage?: Storage };
  try {
    if (globals.localStorage !== undefined) found.push(globals.localStorage);
  } catch {
    // Blocked in strict privacy / sandboxed iframe contexts.
  }
  try {
    if (globals.sessionStorage !== undefined) found.push(globals.sessionStorage);
  } catch {
    // Blocked in strict privacy contexts.
  }
  return found;
}

function parseRawSession(raw: string | null): { valid: boolean; session: Session | null } {
  if (raw === null) return { valid: true, session: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    return isSession(parsed) ? { valid: true, session: parsed } : { valid: false, session: null };
  } catch {
    return { valid: false, session: null };
  }
}

/**
 * Resilient session store supporting an optional native SecureStore-compatible
 * backend, cascading through browser `localStorage` -> `sessionStorage` ->
 * memory fallback when storage is unavailable or quota-limited, and self-healing
 * corrupted entries.
 */
export function createSecureSessionStorage(backend?: SecureKeyValueBackend): SessionStorage {
  let memoryFallback: Session | null = null;
  let saveVersion = 0;
  const listeners = new Set<SessionListener>();

  const notify = (next: Session | null) => {
    for (const listener of listeners) {
      listener(next);
    }
  };

  const purgeCorruptedSync = () => {
    try {
      backend?.removeItem?.(KEY);
    } catch {
      // Ignore remove errors.
    }
    if (backend?.deleteItemAsync !== undefined) {
      void backend.deleteItemAsync(KEY).catch(() => undefined);
    }
    for (const store of webStorages()) {
      try {
        store.removeItem(KEY);
      } catch {
        // Ignore remove errors.
      }
    }
  };

  return {
    load() {
      if (backend?.getItem !== undefined) {
        try {
          const raw = backend.getItem(KEY);
          const parsed = parseRawSession(raw);
          if (!parsed.valid) {
            purgeCorruptedSync();
            return null;
          }
          if (parsed.session !== null) {
            memoryFallback = parsed.session;
            return parsed.session;
          }
        } catch {
          // Fall through to secondary stores.
        }
      }

      for (const store of webStorages()) {
        try {
          const raw = store.getItem(KEY);
          const parsed = parseRawSession(raw);
          if (!parsed.valid) {
            purgeCorruptedSync();
            return null;
          }
          if (parsed.session !== null) {
            memoryFallback = parsed.session;
            return parsed.session;
          }
        } catch {
          // Try next storage tier.
        }
      }

      return memoryFallback;
    },

    save(session) {
      const changed = !sameSession(memoryFallback, session);
      memoryFallback = session;
      saveVersion += 1;
      const serialized = session === null ? null : JSON.stringify(session);

      if (backend !== undefined) {
        try {
          if (serialized === null) backend.removeItem?.(KEY);
          else backend.setItem?.(KEY, serialized);
        } catch {
          // Ignore sync backend errors and continue to async/fallback stores.
        }
        if (serialized === null && backend.deleteItemAsync !== undefined) {
          void backend.deleteItemAsync(KEY).catch(() => undefined);
        } else if (serialized !== null && backend.setItemAsync !== undefined) {
          void backend.setItemAsync(KEY, serialized).catch(() => undefined);
        }
      }

      let persistedToWeb = false;
      for (const store of webStorages()) {
        try {
          if (serialized === null) {
            store.removeItem(KEY);
          } else if (!persistedToWeb) {
            store.setItem(KEY, serialized);
            persistedToWeb = true;
          } else {
            // Keep secondary web store clear once primary web store succeeds.
            store.removeItem(KEY);
          }
        } catch {
          // Quota or private-mode error on primary store: fall back to next store.
        }
      }

      if (changed) notify(session);
    },

    async hydrate() {
      if (backend?.getItemAsync === undefined) {
        return this.load();
      }
      const versionAtStart = saveVersion;
      try {
        const raw = await backend.getItemAsync(KEY);
        // Never overwrite a newer synchronous sign-in or sign-out that occurred while hydrating.
        if (saveVersion !== versionAtStart) return memoryFallback;
        const parsed = parseRawSession(raw);
        if (!parsed.valid) {
          purgeCorruptedSync();
          return null;
        }
        if (!sameSession(memoryFallback, parsed.session)) {
          memoryFallback = parsed.session;
          notify(parsed.session);
        }
        return parsed.session;
      } catch {
        return memoryFallback;
      }
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Persistent storage backed by browser storage on Web; falls back safely to memory. */
export function createBrowserSessionStorage(): SessionStorage {
  return createSecureSessionStorage();
}

export function createMemorySessionStorage(initial: Session | null = null): SessionStorage {
  let current: Session | null = initial;
  const listeners = new Set<SessionListener>();
  return {
    load: () => current,
    save(session) {
      const changed = !sameSession(current, session);
      current = session;
      if (changed) {
        for (const listener of listeners) listener(session);
      }
    },
    hydrate: () => Promise.resolve(current),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
