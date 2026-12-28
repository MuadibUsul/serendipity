import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { DEV_CALLER_HEADER } from "../../services/api/src/callers.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const hostileStringArb = fc.oneof(
  fc.string({ minLength: 0, maxLength: 160 }),
  fc.constantFrom(
    "",
    "   ",
    "\u0000\u0001\u0007\u001F",
    "\u202Eevil-rtl-override\u202C",
    "\u200B\u200C\u200D\uFEFF",
    "👨‍👩‍👧‍👦🏳️‍🌈🫠",
    "Z̸̡̢̛̗̘̙̜̝̞̟̠̊̋͌╍",
    "__proto__",
    "constructor",
    "prototype",
    "toString",
    "valueOf",
    "<script>alert(1)</script>",
    "'; DROP TABLE app.users; --",
    "${7*7}{{7*7}}",
    "\uD800",
    "\uDFFF",
    "A".repeat(4_096),
  ),
);

describe("hostile HTTP input fuzzing, prototype-pollution resistance & malformed headers", () => {
  it("never pollutes Object.prototype or returns 500 on raw __proto__ / constructor.prototype JSON payloads across endpoints", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    const protoPayloads = [
      '{"__proto__":{"admin":true,"isAdmin":true,"polluted":"pwn"},"phone":"+8613800138000"}',
      '{"constructor":{"prototype":{"admin":true,"polluted":"pwn"}},"phone":"+8613800138000"}',
      '{"__proto__":{"status":"verified","role":"ops"},"text":"你好，我在上海","category":"other","details":"test"}',
      '{"facts":{"__proto__":{"confirmed":true,"polluted":"pwn"}},"__proto__":{"bypass":true}}',
      '{"decision":"uphold","reason":"valid audit reason here","__proto__":{"auth_mode":"operator_token"}}',
      '{"code":{"__proto__":{"length":8}},"__proto__":{"revealed":true}}',
    ];

    const targets: { method: "POST" | "PUT"; url: string }[] = [
      { method: "POST", url: "/v1/auth/code" },
      { method: "POST", url: "/v1/auth/session" },
      { method: "POST", url: "/v1/auth/refresh" },
      { method: "POST", url: "/v1/interview/start" },
      { method: "POST", url: "/v1/interview/turn" },
      { method: "POST", url: "/v1/me/pause" },
      { method: "POST", url: "/v1/me/resume" },
      { method: "POST", url: "/v1/me/push-token" },
      { method: "POST", url: `/v1/dates/${seeded.id}/checkin` },
      { method: "POST", url: `/v1/dates/${seeded.id}/feedback` },
      { method: "POST", url: `/v1/dates/${seeded.id}/report` },
    ];

    for (const rawPayload of protoPayloads) {
      for (const target of targets) {
        const res = await h.api.app.inject({
          method: target.method,
          url: target.url,
          headers: {
            "content-type": "application/json",
            [DEV_CALLER_HEADER]: ALICE,
          },
          payload: rawPayload,
        });
        expect(res.statusCode).toBeLessThan(500);
        expect(res.body).not.toContain("at Object.");
      }
    }

    const cleanProbe: Record<string, unknown> = {};
    expect(cleanProbe["polluted"]).toBeUndefined();
    expect(cleanProbe["admin"]).toBeUndefined();
    expect(cleanProbe["isAdmin"]).toBeUndefined();
    expect(cleanProbe["bypass"]).toBeUndefined();
    expect(cleanProbe["auth_mode"]).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(Object.prototype).not.toHaveProperty("admin");
  });

  it("rejects hostile Unicode, oversized strings, and arbitrary JSON shapes cleanly (<500) across auth, profile, safety, and date mutations", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    const startInterview = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/start",
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: { mode: "text" },
    });
    expect(startInterview.statusCode).toBe(200);

    await fc.assert(
      fc.asyncProperty(
        hostileStringArb,
        fc.anything({ maxDepth: 2, maxKeys: 5 }),
        async (hostileStr, arbitraryValue) => {
          const authRes = await h.api.app.inject({
            method: "POST",
            url: "/v1/auth/code",
            payload: { phone: hostileStr, extra: arbitraryValue },
          });
          expect(authRes.statusCode).toBeLessThan(500);

          const sessionRes = await h.api.app.inject({
            method: "POST",
            url: "/v1/auth/session",
            payload: { phone: hostileStr, code: hostileStr },
          });
          expect(sessionRes.statusCode).toBeLessThan(500);

          const turnRes = await h.api.app.inject({
            method: "POST",
            url: "/v1/interview/turn",
            headers: { [DEV_CALLER_HEADER]: ALICE },
            payload: { message: hostileStr, extra: arbitraryValue },
          });
          expect(turnRes.statusCode).toBeLessThan(500);

          const checkinRes = await h.api.app.inject({
            method: "POST",
            url: `/v1/dates/${seeded.id}/checkin`,
            headers: { [DEV_CALLER_HEADER]: ALICE },
            payload: { code: hostileStr, method: arbitraryValue },
          });
          expect(checkinRes.statusCode).toBeLessThan(500);

          const feedbackRes = await h.api.app.inject({
            method: "POST",
            url: `/v1/dates/${seeded.id}/feedback`,
            headers: { [DEV_CALLER_HEADER]: ALICE },
            payload: {
              showed_up: arbitraryValue,
              felt_safe: arbitraryValue,
              meet_again: hostileStr,
            },
          });
          expect(feedbackRes.statusCode).toBeLessThan(500);

          const reportRes = await h.api.app.inject({
            method: "POST",
            url: `/v1/dates/${seeded.id}/report`,
            headers: { [DEV_CALLER_HEADER]: ALICE },
            payload: { category: hostileStr, details: hostileStr },
          });
          expect(reportRes.statusCode).toBeLessThan(500);
        },
      ),
      { numRuns: 60 },
    );
  });

  it("handles malformed JSON syntax, oversized payloads, and hostile Idempotency-Key / Authorization / Traceparent headers with deterministic 4xx responses", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    // Malformed raw JSON bodies
    for (const brokenJson of ["{", '{"phone":', "[1,2,", "\u0000", '"\uD800"']) {
      const res = await h.api.app.inject({
        method: "POST",
        url: "/v1/auth/code",
        headers: { "content-type": "application/json" },
        payload: brokenJson,
      });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
    }

    // Oversized field payload (>128 KB string)
    const hugeRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/report`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: { category: "other", details: "X".repeat(150_000) },
    });
    expect(hugeRes.statusCode).toBeGreaterThanOrEqual(400);
    expect(hugeRes.statusCode).toBeLessThan(500);

    // Hostile header fuzzing across Idempotency-Key, Authorization, X-Request-Id, Traceparent
    const malformedHeaderCases: Record<string, string>[] = [
      { authorization: "Bearer" },
      { authorization: "Basic dXNlcjpwYXNz" },
      { authorization: `Bearer ${"a".repeat(8192)}` },
      { "idempotency-key": "short" },
      { "idempotency-key": "bad spaces and $ymbols!!!" },
      { "idempotency-key": "k".repeat(300) },
      { "x-request-id": "../../etc/passwd\u0000" },
      { traceparent: "not-a-valid-w3c-traceparent" },
    ];

    for (const hdrs of malformedHeaderCases) {
      const res = await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: {
          [DEV_CALLER_HEADER]: ALICE,
          ...hdrs,
        },
      });
      expect(res.statusCode).toBeLessThan(500);
    }
  });
});
