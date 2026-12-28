import type { Queryable } from "./queryable.js";

export const PUSH_KINDS = ["invitation", "date_confirmed", "date_cancelled"] as const;
export type PushNotificationKind = (typeof PUSH_KINDS)[number];

export const PUSH_OUTCOMES = ["sent", "skipped_no_token", "noop", "failed"] as const;
export type PushOutcome = (typeof PUSH_OUTCOMES)[number];

export interface RegisteredPushToken {
  readonly userId: string;
  readonly platform: "ios" | "android" | "web";
  readonly token: string;
}

export interface PushTokenLookup {
  readonly tokensForUsers: (userIds: readonly string[]) => Promise<readonly RegisteredPushToken[]>;
  readonly tokensForDate?:
    ((dateId: string) => Promise<readonly RegisteredPushToken[]>) | undefined;
  readonly tokensForProviderOrder?:
    | ((provider: string, providerOrderId: string) => Promise<readonly RegisteredPushToken[]>)
    | undefined;
}

/**
 * Lock-screen-safe generic copy (ARCH-001 §10.2). Push payloads sent outside
 * the platform boundary must never include partner names, user IDs, venue
 * names/addresses, check-in codes, or payment/safety details.
 */
export const PRIVACY_SAFE_PUSH_COPY: Readonly<
  Record<
    PushNotificationKind,
    { readonly title: string; readonly body: string; readonly deepLink: string }
  >
> = {
  invitation: {
    title: "Serendip",
    body: "Serendip: You have a new date update. Tap to view.",
    deepLink: "serendip://home",
  },
  date_confirmed: {
    title: "Serendip",
    body: "Serendip: Your date is arranged. Tap to view.",
    deepLink: "serendip://home",
  },
  date_cancelled: {
    title: "Serendip",
    body: "Serendip: An upcoming date was cancelled.",
    deepLink: "serendip://home",
  },
};

export interface DispatchedPushEnvelope {
  readonly kind: PushNotificationKind;
  readonly platform: "ios" | "android" | "web";
  readonly token: string;
  readonly title: string;
  readonly body: string;
  readonly deep_link: string;
}

export interface PushNotifyResult {
  readonly kind: PushNotificationKind;
  readonly outcome: PushOutcome;
  readonly deliveredCount: number;
}

export interface PushNotifier {
  readonly name: string;
  notifyUsers(userIds: readonly string[], kind: PushNotificationKind): Promise<PushNotifyResult>;
  notifyDate(dateId: string, kind: PushNotificationKind): Promise<PushNotifyResult>;
  notifyProviderOrder(
    provider: string,
    providerOrderId: string,
    kind: PushNotificationKind,
  ): Promise<PushNotifyResult>;
}

export function pgPushTokenLookup(db: Queryable): PushTokenLookup {
  return {
    async tokensForUsers(userIds) {
      const unique = [...new Set(userIds.filter((id) => id !== ""))];
      if (unique.length === 0) return [];
      const { rows } = await db.query<{
        user_id: string;
        platform: "ios" | "android" | "web";
        token: string;
      }>(
        `SELECT user_id, platform, token
         FROM app.push_tokens
         WHERE user_id = ANY($1::uuid[])
         ORDER BY updated_at DESC`,
        [unique],
      );
      return rows.map((row) => ({
        userId: row.user_id,
        platform: row.platform,
        token: row.token,
      }));
    },

    async tokensForDate(dateId) {
      const { rows } = await db.query<{
        user_id: string;
        platform: "ios" | "android" | "web";
        token: string;
      }>(
        `SELECT p.user_id, p.platform, p.token
         FROM app.push_tokens p
         JOIN app.dates d ON (p.user_id = d.user_a OR p.user_id = d.user_b)
         WHERE d.id = $1
         ORDER BY p.updated_at DESC`,
        [dateId],
      );
      return rows.map((row) => ({
        userId: row.user_id,
        platform: row.platform,
        token: row.token,
      }));
    },

    async tokensForProviderOrder(provider, providerOrderId) {
      const { rows } = await db.query<{
        user_id: string;
        platform: "ios" | "android" | "web";
        token: string;
      }>(
        `SELECT DISTINCT p.user_id, p.platform, p.token
         FROM app.payment_orders o
         JOIN app.dates d ON d.id = o.date_id
         JOIN app.push_tokens p ON (p.user_id = d.user_a OR p.user_id = d.user_b)
         WHERE o.provider = $1 AND o.provider_order_id = $2`,
        [provider, providerOrderId],
      );
      return rows.map((row) => ({
        userId: row.user_id,
        platform: row.platform,
        token: row.token,
      }));
    },
  };
}

function buildEnvelopes(
  tokens: readonly RegisteredPushToken[],
  kind: PushNotificationKind,
): readonly DispatchedPushEnvelope[] {
  const copy = PRIVACY_SAFE_PUSH_COPY[kind];
  const seenTokens = new Set<string>();
  const out: DispatchedPushEnvelope[] = [];
  for (const item of tokens) {
    const dedupe = `${item.platform}:${item.token}`;
    if (seenTokens.has(dedupe)) continue;
    seenTokens.add(dedupe);
    out.push({
      kind,
      platform: item.platform,
      token: item.token,
      title: copy.title,
      body: copy.body,
      deep_link: copy.deepLink,
    });
  }
  return out;
}

export interface NoopPushNotifierOptions {
  readonly lookup?: PushTokenLookup | undefined;
  readonly onDispatch?: ((envelope: DispatchedPushEnvelope) => void) | undefined;
  readonly onOutcome?:
    ((kind: PushNotificationKind, outcome: PushOutcome, count: number) => void) | undefined;
}

export function createNoopPushNotifier(options: NoopPushNotifierOptions = {}): PushNotifier {
  const dispatchTokens = (
    tokens: readonly RegisteredPushToken[] | null,
    kind: PushNotificationKind,
  ): PushNotifyResult => {
    if (tokens !== null) {
      const envelopes = buildEnvelopes(tokens, kind);
      if (envelopes.length === 0) {
        options.onOutcome?.(kind, "skipped_no_token", 1);
        return { kind, outcome: "skipped_no_token", deliveredCount: 0 };
      }
      for (const env of envelopes) options.onDispatch?.(env);
      options.onOutcome?.(kind, "noop", envelopes.length);
      return { kind, outcome: "noop", deliveredCount: envelopes.length };
    }
    options.onOutcome?.(kind, "noop", 1);
    return { kind, outcome: "noop", deliveredCount: 0 };
  };

  return {
    name: "noop-push",
    async notifyUsers(userIds, kind) {
      const unique = [...new Set(userIds.filter((id) => id !== ""))];
      if (unique.length === 0) {
        options.onOutcome?.(kind, "skipped_no_token", 1);
        return { kind, outcome: "skipped_no_token", deliveredCount: 0 };
      }
      try {
        const tokens =
          options.lookup === undefined ? null : await options.lookup.tokensForUsers(unique);
        return dispatchTokens(tokens, kind);
      } catch {
        options.onOutcome?.(kind, "failed", 1);
        return { kind, outcome: "failed", deliveredCount: 0 };
      }
    },
    async notifyDate(dateId, kind) {
      if (options.lookup?.tokensForDate === undefined) {
        options.onOutcome?.(kind, "noop", 1);
        return { kind, outcome: "noop", deliveredCount: 0 };
      }
      try {
        const tokens = await options.lookup.tokensForDate(dateId);
        return dispatchTokens(tokens, kind);
      } catch {
        options.onOutcome?.(kind, "failed", 1);
        return { kind, outcome: "failed", deliveredCount: 0 };
      }
    },
    async notifyProviderOrder(provider, providerOrderId, kind) {
      if (options.lookup?.tokensForProviderOrder === undefined) {
        options.onOutcome?.(kind, "noop", 1);
        return { kind, outcome: "noop", deliveredCount: 0 };
      }
      try {
        const tokens = await options.lookup.tokensForProviderOrder(provider, providerOrderId);
        return dispatchTokens(tokens, kind);
      } catch {
        options.onOutcome?.(kind, "failed", 1);
        return { kind, outcome: "failed", deliveredCount: 0 };
      }
    },
  };
}

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_MAX_BATCH_SIZE = 100;

export function isExpoPushEndpoint(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).hostname.toLowerCase() === "exp.host";
  } catch {
    return false;
  }
}

export interface HttpPushNotifierOptions {
  readonly endpoint: string;
  readonly apiKey?: string | undefined;
  readonly lookup: PushTokenLookup;
  readonly timeoutMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly onOutcome?:
    ((kind: PushNotificationKind, outcome: PushOutcome, count: number) => void) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

export function createHttpPushNotifier(options: HttpPushNotifierOptions): PushNotifier {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 4_000;
  const expoMode = isExpoPushEndpoint(options.endpoint);
  const trimmedKey = options.apiKey?.trim() ?? "";

  const send = async (
    loadTokens: () => Promise<readonly RegisteredPushToken[]>,
    kind: PushNotificationKind,
  ): Promise<PushNotifyResult> => {
    try {
      const tokens = await loadTokens();
      const envelopes = buildEnvelopes(tokens, kind);
      if (envelopes.length === 0) {
        options.onOutcome?.(kind, "skipped_no_token", 1);
        return { kind, outcome: "skipped_no_token", deliveredCount: 0 };
      }
      if (expoMode) {
        const headers: Record<string, string> = {
          accept: "application/json",
          "content-type": "application/json; charset=utf-8",
          ...(trimmedKey !== "" ? { authorization: `Bearer ${trimmedKey}` } : {}),
        };
        for (let i = 0; i < envelopes.length; i += EXPO_MAX_BATCH_SIZE) {
          const chunk = envelopes.slice(i, i + EXPO_MAX_BATCH_SIZE);
          const payload = chunk.map((e) => ({
            to: e.token,
            title: e.title,
            body: e.body,
            sound: "default",
            data: { url: e.deep_link, kind: e.kind },
          }));
          const response = await fetchFn(options.endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!response.ok) {
            throw new Error(`expo push gateway responded with HTTP ${String(response.status)}`);
          }
        }
      } else {
        const response = await fetchFn(options.endpoint, {
          method: "POST",
          headers: {
            ...(trimmedKey !== "" ? { authorization: `Bearer ${trimmedKey}` } : {}),
            "content-type": "application/json; charset=utf-8",
          },
          body: JSON.stringify({ notifications: envelopes }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          throw new Error(`push gateway responded with HTTP ${String(response.status)}`);
        }
      }
      options.onOutcome?.(kind, "sent", envelopes.length);
      return { kind, outcome: "sent", deliveredCount: envelopes.length };
    } catch (error) {
      options.onError?.(error);
      options.onOutcome?.(kind, "failed", 1);
      return { kind, outcome: "failed", deliveredCount: 0 };
    }
  };

  return {
    name: "http-push",
    notifyUsers(userIds, kind) {
      const unique = [...new Set(userIds.filter((id) => id !== ""))];
      if (unique.length === 0) {
        options.onOutcome?.(kind, "skipped_no_token", 1);
        return Promise.resolve({ kind, outcome: "skipped_no_token", deliveredCount: 0 });
      }
      return send(() => options.lookup.tokensForUsers(unique), kind);
    },
    notifyDate(dateId, kind) {
      const loader = options.lookup.tokensForDate;
      if (loader === undefined) {
        options.onOutcome?.(kind, "skipped_no_token", 1);
        return Promise.resolve({ kind, outcome: "skipped_no_token", deliveredCount: 0 });
      }
      return send(() => loader(dateId), kind);
    },
    notifyProviderOrder(provider, providerOrderId, kind) {
      const loader = options.lookup.tokensForProviderOrder;
      if (loader === undefined) {
        options.onOutcome?.(kind, "skipped_no_token", 1);
        return Promise.resolve({ kind, outcome: "skipped_no_token", deliveredCount: 0 });
      }
      return send(() => loader(provider, providerOrderId), kind);
    },
  };
}
