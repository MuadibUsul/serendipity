import { describe, expect, it } from "vitest";

import type { Session } from "../shell/state";
import {
  createMemorySessionStorage,
  createSecureSessionStorage,
  isSession,
} from "./session-storage";

describe("session-storage", () => {
  const VALID: Session = {
    userId: "user-42",
    tokens: { accessToken: "sa_live_1", refreshToken: "sr_live_1" },
  };

  it("validates session structure strictly", () => {
    expect(isSession(VALID)).toBe(true);
    expect(isSession({ userId: "user-42" })).toBe(true);
    expect(isSession(null)).toBe(false);
    expect(isSession({ userId: "   " })).toBe(false);
    expect(isSession({ userId: "u", tokens: { accessToken: "", refreshToken: "r" } })).toBe(false);
    expect(isSession({ userId: "u", tokens: "bad" })).toBe(false);
  });

  it("persists, self-heals corrupted JSON, and notifies subscribers on updates", () => {
    const rawStore = new Map<string, string>();
    let removeCount = 0;
    const storage = createSecureSessionStorage({
      getItem: (k) => rawStore.get(k) ?? null,
      setItem: (k, v) => {
        rawStore.set(k, v);
      },
      removeItem: (k) => {
        removeCount += 1;
        rawStore.delete(k);
      },
    });

    const events: (Session | null)[] = [];
    const unsubscribe = storage.subscribe?.((next) => {
      events.push(next);
    });

    storage.save(VALID);
    expect(storage.load()).toEqual(VALID);
    expect(events).toEqual([VALID]);

    // Corrupted JSON in backing store is purged automatically on load.
    rawStore.set("serendipity.session.v1", "{not-json");
    expect(storage.load()).toBeNull();
    expect(removeCount).toBeGreaterThan(0);

    storage.save(null);
    expect(events.at(-1)).toBeNull();
    unsubscribe?.();
  });

  it("falls back to memory when backend throws quota or security errors", () => {
    const brokenBackend = createSecureSessionStorage({
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    });

    brokenBackend.save(VALID);
    expect(brokenBackend.load()).toEqual(VALID);
    brokenBackend.save(null);
    expect(brokenBackend.load()).toBeNull();
  });

  it("hydrates asynchronously from native SecureStore without clobbering newer synchronous saves", async () => {
    let resolveAsync: (val: string | null) => void = () => undefined;
    const storage = createSecureSessionStorage({
      getItemAsync: () =>
        new Promise((resolve) => {
          resolveAsync = resolve;
        }),
    });

    const hydration = storage.hydrate?.();
    const newer: Session = {
      userId: "user-99",
      tokens: { accessToken: "sa_new", refreshToken: "sr_new" },
    };
    storage.save(newer);
    resolveAsync(JSON.stringify(VALID));

    expect(await hydration).toEqual(newer);
    expect(storage.load()).toEqual(newer);
  });

  it("notifies memory storage subscribers only when session actually changes", () => {
    const mem = createMemorySessionStorage(VALID);
    const seen: (Session | null)[] = [];
    mem.subscribe?.((s) => {
      seen.push(s);
    });
    mem.save(VALID);
    expect(seen).toEqual([]);
    mem.save(null);
    expect(seen).toEqual([null]);
  });
});
