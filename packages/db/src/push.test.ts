import { describe, expect, it } from "vitest";

import {
  EXPO_PUSH_URL,
  PRIVACY_SAFE_PUSH_COPY,
  createHttpPushNotifier,
  createNoopPushNotifier,
  isExpoPushEndpoint,
} from "./push.js";
import type {
  DispatchedPushEnvelope,
  PushOutcome,
  PushTokenLookup,
  RegisteredPushToken,
} from "./push.js";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

const lookup: PushTokenLookup = {
  tokensForUsers: (userIds) =>
    Promise.resolve(
      userIds.flatMap<RegisteredPushToken>((userId) =>
        userId === USER_A
          ? [
              { userId, platform: "android", token: "tok-a" },
              { userId, platform: "android", token: "tok-a" }, // duplicate deduped
            ]
          : userId === USER_B
            ? [{ userId, platform: "ios", token: "tok-b" }]
            : [],
      ),
    ),
};

describe("PushNotifier privacy & resilience", () => {
  it("dispatches strictly generic lock-screen copy with zero user IDs, names, or venue PII", async () => {
    let postedBody = "";
    let authHeader = "";

    const notifier = createHttpPushNotifier({
      endpoint: "https://push.serendip.example/v1/send",
      apiKey: "push-secret-key",
      lookup,
      fetchImpl: (_input, init) => {
        authHeader = (init?.headers as Record<string, string>)["authorization"] ?? "";
        postedBody = typeof init?.body === "string" ? init.body : "";
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 202 }));
      },
    });

    const res = await notifier.notifyUsers([USER_A, USER_B], "invitation");
    expect(res).toEqual({ kind: "invitation", outcome: "sent", deliveredCount: 2 });
    expect(authHeader).toBe("Bearer push-secret-key");

    expect(postedBody).not.toContain(USER_A);
    expect(postedBody).not.toContain(USER_B);
    const parsed = JSON.parse(postedBody) as { notifications: DispatchedPushEnvelope[] };
    expect(parsed.notifications).toEqual([
      {
        kind: "invitation",
        platform: "android",
        token: "tok-a",
        title: PRIVACY_SAFE_PUSH_COPY.invitation.title,
        body: PRIVACY_SAFE_PUSH_COPY.invitation.body,
        deep_link: PRIVACY_SAFE_PUSH_COPY.invitation.deepLink,
      },
      {
        kind: "invitation",
        platform: "ios",
        token: "tok-b",
        title: PRIVACY_SAFE_PUSH_COPY.invitation.title,
        body: PRIVACY_SAFE_PUSH_COPY.invitation.body,
        deep_link: PRIVACY_SAFE_PUSH_COPY.invitation.deepLink,
      },
    ]);
  });

  it("isolates gateway failures without throwing and reports skipped_no_token when no device is registered", async () => {
    const outcomes: PushOutcome[] = [];
    const failingNotifier = createHttpPushNotifier({
      endpoint: "https://push.serendip.example/v1/send",
      apiKey: "push-secret-key",
      lookup,
      onOutcome: (_kind, outcome) => outcomes.push(outcome),
      fetchImpl: () => Promise.resolve(new Response("bad gateway", { status: 502 })),
    });

    const failed = await failingNotifier.notifyUsers([USER_A], "date_confirmed");
    expect(failed).toEqual({ kind: "date_confirmed", outcome: "failed", deliveredCount: 0 });

    const skipped = await failingNotifier.notifyUsers(
      ["99999999-9999-4999-8999-999999999999"],
      "date_cancelled",
    );
    expect(skipped).toEqual({
      kind: "date_cancelled",
      outcome: "skipped_no_token",
      deliveredCount: 0,
    });
    expect(outcomes).toEqual(["failed", "skipped_no_token"]);

    const noop = createNoopPushNotifier({ lookup });
    const noopRes = await noop.notifyUsers([USER_A], "invitation");
    expect(noopRes).toEqual({ kind: "invitation", outcome: "noop", deliveredCount: 1 });
  });

  it("sends native Expo Push JSON array batches (<= 100) to exp.host with optional Bearer token", async () => {
    expect(isExpoPushEndpoint(EXPO_PUSH_URL)).toBe(true);
    expect(isExpoPushEndpoint("https://push.serendip.example/v1/send")).toBe(false);

    const batches: { headers: Record<string, string>; payload: unknown }[] = [];
    const manyTokens: RegisteredPushToken[] = Array.from({ length: 125 }, (_, idx) => ({
      userId: USER_A,
      platform: idx % 2 === 0 ? "android" : "ios",
      token: `ExponentPushToken[test-${String(idx)}]`,
    }));

    const expoKeyless = createHttpPushNotifier({
      endpoint: EXPO_PUSH_URL,
      lookup: { tokensForUsers: () => Promise.resolve(manyTokens) },
      fetchImpl: (_input, init) => {
        batches.push({
          headers: (init?.headers ?? {}) as Record<string, string>,
          payload: JSON.parse(typeof init?.body === "string" ? init.body : "null") as unknown,
        });
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      },
    });

    const res = await expoKeyless.notifyUsers([USER_A], "date_confirmed");
    expect(res).toEqual({ kind: "date_confirmed", outcome: "sent", deliveredCount: 125 });
    expect(batches).toHaveLength(2);
    expect(batches[0]?.headers["authorization"]).toBeUndefined();
    expect(Array.isArray(batches[0]?.payload)).toBe(true);
    expect((batches[0]?.payload as unknown[]).length).toBe(100);
    expect((batches[1]?.payload as unknown[]).length).toBe(25);
    expect((batches[0]?.payload as unknown[])[0]).toEqual({
      to: "ExponentPushToken[test-0]",
      title: PRIVACY_SAFE_PUSH_COPY.date_confirmed.title,
      body: PRIVACY_SAFE_PUSH_COPY.date_confirmed.body,
      sound: "default",
      data: {
        url: PRIVACY_SAFE_PUSH_COPY.date_confirmed.deepLink,
        kind: "date_confirmed",
      },
    });

    let authWithExpoToken = "";
    const expoAuthed = createHttpPushNotifier({
      endpoint: EXPO_PUSH_URL,
      apiKey: "expo-access-token-secret",
      lookup,
      fetchImpl: (_input, init) => {
        authWithExpoToken = (init?.headers as Record<string, string>)["authorization"] ?? "";
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      },
    });
    await expoAuthed.notifyUsers([USER_A], "invitation");
    expect(authWithExpoToken).toBe("Bearer expo-access-token-secret");
  });
});
