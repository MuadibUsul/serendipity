import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  createOpenAICompatibleInterviewProvider,
  sanitizeProposals,
} from "@serendipity/ai-adapters";
import { createHttpSmsProvider } from "@serendipity/auth";
import { FEATURE_FLAGS } from "@serendipity/config";
import { DATE_STATES } from "@serendipity/domain";
import {
  ACCOUNT_STATES,
  CallbackRejected,
  createHttpIdentityProvider,
  signCallback,
} from "@serendipity/identity";
import {
  PaymentCallbackRejected,
  createHttpPaymentProvider,
  signPaymentWebhook,
} from "@serendipity/payments";
import { NO_FACTS } from "@serendipity/profile";
import { REDACTED } from "@serendipity/redact";
import { REPORT_STATES, isCategory as isSafetyCategory } from "@serendipity/safety";

import { AdminApiClient } from "../../apps/admin/src/api.js";
import type { AdminApiError } from "../../apps/admin/src/api.js";
import type { OperatorSession } from "../../apps/admin/src/auth.js";
import {
  ACCOUNT_STATUSES,
  DATE_FILTER_OPTIONS,
  createInitialAdminState,
} from "../../apps/admin/src/state.js";
import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { HttpApiError } from "../../apps/mobile/src/api/http";
import { PROBLEM_CONTENT_TYPE } from "../../services/api/src/errors.js";
import { DEV_AUTH_SECRET, loadApiSettings } from "../../services/api/src/settings.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

function validProdEnv(): Record<string, string> {
  return {
    APP_ENV: "prod",
    DATABASE_URL:
      "postgresql://serendipity_app:Str0ng-Pr0d-Pass!@pg.prod.example.internal:5432/serendipity_prod?sslmode=verify-full",
    SECRET_STORE: "aws-sm://cn-south-1/serendipity-prod",
    AUTH_SECRET: "xK9#vP2$mN7qR5wZ1!bL8yT4jF6cH3gA",
    CORS_ORIGINS: "https://app.serendipity.example.com",
    SMS_PROVIDER_URL: "https://sms.prod.example.internal/v1/otp",
    SMS_PROVIDER_KEY: "sms-key-123",
    IDENTITY_PROVIDER_URL: "https://kyc.prod.example.internal/v1",
    IDENTITY_PROVIDER_KEY: "kyc-key-123",
    IDENTITY_WEBHOOK_SECRET: "kyc-secret-123",
    PAYMENT_PROVIDER_URL: "https://pay.prod.example.internal/v1",
    PAYMENT_PROVIDER_KEY: "pay-key-123",
    PAYMENT_WEBHOOK_SECRET: "pay-secret-123",
    AI_API_KEY: "ai-prod-key-123",
  };
}

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

describe("external provider HTTP contracts", () => {
  it("SMS provider authenticates properly and never leaks phone or OTP on failure", async () => {
    const requests: { url: string; auth: string | undefined; body: string }[] = [];
    const okProvider = createHttpSmsProvider({
      endpoint: "https://sms.example.invalid/send",
      apiKey: "secret-sms-key",
      providerName: "test-sms",
      fetchImpl: (url, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
          auth: headers.get("authorization") ?? undefined,
          body: typeof init?.body === "string" ? init.body : "",
        });
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 202 }));
      },
    });

    await okProvider.sendCode("+8613800001234", "482910");
    expect(requests[0]?.auth).toBe("Bearer secret-sms-key");
    expect(requests[0]?.body).toContain("+8613800001234");

    const failing = createHttpSmsProvider({
      endpoint: "https://sms.example.invalid/send",
      apiKey: "secret-sms-key",
      fetchImpl: () => Promise.resolve(new Response("bad gateway", { status: 502 })),
    });
    await expect(failing.sendCode("+8613800001234", "482910")).rejects.toThrow(/status 502/);
    await expect(failing.sendCode("+8613800001234", "482910")).rejects.not.toThrow(/13800001234/);
    await expect(failing.sendCode("+8613800001234", "482910")).rejects.not.toThrow(/482910/);
  });

  it("Identity HTTP provider verifies HMAC webhooks and strips vendor PII", () => {
    const secret = "kyc-webhook-secret-key-at-least-16";
    const provider = createHttpIdentityProvider({
      name: "test-kyc",
      endpoint: "https://kyc.example.invalid",
      apiKey: "kyc-key",
      callbackSecret: secret,
    });
    const now = new Date("2026-11-20T10:00:00Z");
    const subject = "11111111-1111-4111-8111-111111111111";
    const rawBody = JSON.stringify({
      provider_ref: "kyc_ref_abcdef1234",
      subject,
      status: "verified",
      age_verified: true,
      real_person_verified: true,
      checked_at: "2026-11-20T09:59:30Z",
      expires_at: "2027-11-20T09:59:30Z",
      full_name: "张三",
      id_number: "440101199901011234",
      birth_date: "1999-01-01",
    });

    const sig = signCallback(secret, rawBody, now);
    const parsed = provider.parseCallback({ "x-signature": sig }, rawBody, now);

    expect(parsed.status).toBe("verified");
    expect(parsed.ageVerified).toBe(true);
    expect(parsed.realPersonVerified).toBe(true);
    expect(parsed.subject).toBe(subject);
    expect("full_name" in parsed).toBe(false);
    expect("id_number" in parsed).toBe(false);
    expect("birth_date" in parsed).toBe(false);

    expect(() => provider.parseCallback({}, rawBody, now)).toThrow(CallbackRejected);
    const staleSig = signCallback(secret, rawBody, new Date("2026-11-20T09:00:00Z"));
    expect(() => provider.parseCallback({ "x-signature": staleSig }, rawBody, now)).toThrow(
      CallbackRejected,
    );
  });

  it("Payment HTTP provider sends idempotency keys, verifies webhooks, and redacts PII", async () => {
    const seenHeaders: string[] = [];
    const secret = "pay-webhook-secret-at-least-16";
    const provider = createHttpPaymentProvider({
      name: "test-pay",
      endpoint: "https://pay.example.invalid/v1",
      apiKey: "pay-key",
      webhookSecret: secret,
      fetchImpl: (_url, init) => {
        const key = new Headers(init?.headers).get("idempotency-key");
        if (key !== null) seenHeaders.push(key);
        return Promise.resolve(
          new Response(
            JSON.stringify({
              provider_order_id: "ord_12345678",
              state: "REQUIRES_ACTION",
              checkout_url: "https://pay.example.invalid/checkout/ord_12345678",
            }),
            { status: 201 },
          ),
        );
      },
    });

    const created = await provider.createOrder({
      dateId: "date-1",
      userId: "user-1",
      amountMinor: 8800,
      currency: "CNY",
      idempotencyKey: "idem-abc-123",
      description: "Double check",
    });
    expect(created.providerOrderId).toBe("ord_12345678");
    expect(seenHeaders).toEqual(["idem-abc-123"]);

    const now = new Date("2026-11-20T10:00:00Z");
    const webhookBody = JSON.stringify({
      event_id: "evt-1",
      event_type: "payment.succeeded",
      provider_order_id: "ord_12345678",
      amount_minor: 8800,
      currency: "CNY",
      occurred_at: "2026-11-20T09:59:55Z",
      buyer_phone: "13800138000",
      buyer_email: "user@example.com",
    });
    const sig = signPaymentWebhook(secret, webhookBody, now);
    const event = provider.parseWebhook({ "x-signature": sig }, webhookBody, now);

    expect(event.eventType).toBe("payment.succeeded");
    expect(event.payloadRedacted["buyer_phone"]).toBe(REDACTED);
    expect(event.payloadRedacted["buyer_email"]).toBe(REDACTED);
    expect(() => provider.parseWebhook({ "x-signature": "t=1,v1=0" }, webhookBody, now)).toThrow(
      PaymentCallbackRejected,
    );
  });

  it("OpenAI-compatible interview adapter extracts proposals and falls back on upstream errors", async () => {
    const provider = createOpenAICompatibleInterviewProvider({
      apiKey: "ai-test-key",
      fetchImpl: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      assistant_text: "记下了你在广州天河，很期待认识你。",
                      proposals: [
                        {
                          key: "self.city_region",
                          value: "GZ_CORE",
                          provenance: "explicit",
                          certainty: "high",
                        },
                        {
                          key: "self.relationship_goal",
                          value: "long_term",
                          provenance: "confirmed",
                          certainty: "high",
                        },
                      ],
                      suggestions: ["周六下午比较方便"],
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          ),
        ),
    });

    const okReply = await provider.reply([], "我在广州天河", NO_FACTS);
    expect(okReply.proposals.some((p) => p.key === "self.city_region")).toBe(true);
    // Any attempt by the LLM to output "confirmed" directly is stripped/downgraded.
    expect(okReply.proposals.every((p) => p.provenance !== "confirmed")).toBe(true);

    const sanitized = sanitizeProposals([
      { key: "self.city_region", value: "SH_CORE", provenance: "confirmed", certainty: "high" },
    ]);
    expect(sanitized[0]?.provenance).toBe("explicit");

    const outageProvider = createOpenAICompatibleInterviewProvider({
      apiKey: "ai-test-key",
      fetchImpl: () => Promise.resolve(new Response("upstream error", { status: 503 })),
    });
    const fallbackReply = await outageProvider.reply([], "周末下午方便，预算 200 元", NO_FACTS);
    expect(fallbackReply.proposals.some((p) => p.key === "date.budget_per_person")).toBe(true);
  });

  it("fail-closed prod settings reject dev secrets, wildcard CORS, non-TLS DB, and partial providers", () => {
    expect(loadApiSettings(validProdEnv()).ok).toBe(true);

    const withDevSecret = { ...validProdEnv(), AUTH_SECRET: DEV_AUTH_SECRET };
    expect(loadApiSettings(withDevSecret).ok).toBe(false);

    const withWildcardCors = { ...validProdEnv(), CORS_ORIGINS: "*" };
    expect(loadApiSettings(withWildcardCors).ok).toBe(false);

    const withLocalDb = {
      ...validProdEnv(),
      DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/serendipity_prod?sslmode=require",
    };
    expect(loadApiSettings(withLocalDb).ok).toBe(false);

    const withoutTls = {
      ...validProdEnv(),
      DATABASE_URL: "postgresql://u:p@pg.prod.example.internal:5432/serendipity_prod",
    };
    expect(loadApiSettings(withoutTls).ok).toBe(false);

    const partialPay = {
      ...validProdEnv(),
      PAYMENT_PROVIDER_URL: "https://pay.prod.example.internal/v1",
      PAYMENT_PROVIDER_KEY: "",
      PAYMENT_WEBHOOK_SECRET: "",
    };
    expect(loadApiSettings(partialPay).ok).toBe(false);
  });

  it("infra/environments/.env.prod.example covers every required production setting in loadApiSettings", () => {
    const examplePath = fileURLToPath(
      new URL("../../infra/environments/.env.prod.example", import.meta.url),
    );
    const raw = readFileSync(examplePath, "utf8");
    const populated: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/CHANGE_ME_[A-Z0-9_]+/g, "Pr0d_S3cr3t_V4lu3_At_L3ast_32_Byt3s_L0ng!");
      populated[key] = value;
    }
    const loaded = loadApiSettings(populated);
    expect(loaded).toMatchObject({ ok: true });
  });
});

describe("API <-> Mobile <-> Admin payload & RFC 9457 error schema parity", () => {
  it("preserves exact payload & RFC 9457 error codes between services/api and mobile createHttpApi", async () => {
    harness = await createFullStackHarness({
      env: "prod",
      fixedOtpCode: "654321",
    });
    const h = harness;
    const mobile = createHttpApi("https://api.serendipity.test", { fetchImpl: h.fetchImpl });

    // Sign-in contract parity: invalid phone -> invalid_phone, wrong OTP -> invalid_code
    expect(await mobile.requestCode("not-a-phone")).toEqual({
      ok: false,
      problem: "invalid_phone",
    });
    expect(await mobile.requestCode("13600136001")).toEqual({ ok: true });
    expect(await mobile.signIn("13600136001", "000000")).toEqual({
      ok: false,
      problem: "invalid_code",
    });

    const signedA = await mobile.signIn("13600136001", "654321");
    expect(signedA.ok).toBe(true);
    if (!signedA.ok) throw new Error("sign-in A failed");
    const alice = signedA.session;

    await mobile.requestCode("13600136002");
    const signedB = await mobile.signIn("13600136002", "654321");
    expect(signedB.ok).toBe(true);
    if (!signedB.ok) throw new Error("sign-in B failed");
    const bob = signedB.session;

    // RFC 9457 Problem Details parity -> HttpApiError carries status, code & detail
    await expect(
      mobile.patchProfileFacts?.(alice, [{ key: "date.dietary_restrictions", value: ["vegan"] }]),
    ).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    } satisfies Partial<HttpApiError>);

    await expect(mobile.approveProfile?.(alice)).rejects.toMatchObject({
      status: 409,
      code: "conflict",
    } satisfies Partial<HttpApiError>);

    // Expired invitation answer returns 410 gone
    const expiredDate = h.seedInvitedDate({
      userA: alice.userId,
      userB: bob.userId,
      expiresAt: new Date(h.now().getTime() - 1_000),
    });
    await expect(mobile.acceptDate?.(alice, expiredDate.id)).rejects.toMatchObject({
      status: 410,
      code: "gone",
    } satisfies Partial<HttpApiError>);

    // Relationship contact card reload parity: persisted "waiting" wire status maps to "waiting_other"
    await mobile.setConsent?.(alice, "relationship_chat", true);
    await mobile.setConsent?.(bob, "relationship_chat", true);
    const liveDate = h.seedInvitedDate({ userA: alice.userId, userB: bob.userId });
    await mobile.acceptDate?.(alice, liveDate.id);
    await mobile.acceptDate?.(bob, liveDate.id);
    const ordA = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${liveDate.id}/payment`,
      headers: { authorization: `Bearer ${alice.tokens?.accessToken ?? ""}` },
    });
    const ordB = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${liveDate.id}/payment`,
      headers: { authorization: `Bearer ${bob.tokens?.accessToken ?? ""}` },
    });
    for (const [idx, res] of [ordA, ordB].entries()) {
      const ordId = res.json<{ order: { provider_order_id: string } }>().order.provider_order_id;
      const body = JSON.stringify({
        event_id: `evt_contract_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ordId,
        amount_minor: 8_800,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(h.webhookSecret, body, h.now()),
        },
        payload: body,
      });
    }
    const stageA = await mobile.getDateStage?.(alice, liveDate.id);
    const stageB = await mobile.getDateStage?.(bob, liveDate.id);
    await mobile.submitCheckin?.(alice, liveDate.id, stageA?.checkinCode ?? "");
    await mobile.submitCheckin?.(bob, liveDate.id, stageB?.checkinCode ?? "");
    h.endDateAndOpenFeedback(liveDate.id);
    await mobile.submitFeedback?.(alice, liveDate.id, {
      feltSafe: true,
      comfort: 5,
      wantsToContinue: true,
    });
    await mobile.submitFeedback?.(bob, liveDate.id, {
      feltSafe: true,
      comfort: 5,
      wantsToContinue: true,
    });

    const relId = (await mobile.home(alice)).relationships[0]?.id ?? "";
    expect(relId).not.toBe("");

    const offered = await mobile.offerContact?.(alice, relId, {
      kind: "wechat",
      value: "alice_contract_wx",
    });
    expect(offered).toEqual({
      status: "waiting_other",
      mine: { kind: "wechat", value: "alice_contract_wx" },
      theirs: null,
    });

    // Reloading via GET /v1/relationships/:id/contact MUST also preserve status: "waiting_other"
    const reloaded = await mobile.getContact?.(alice, relId);
    expect(reloaded).toEqual({
      status: "waiting_other",
      mine: { kind: "wechat", value: "alice_contract_wx" },
      theirs: null,
    });

    // Safety report & deck settings contract parity
    await mobile.reportDate?.(alice, liveDate.id, "no_show", "对方迟到未提前说明");
    const myReports = await mobile.listMyReports?.(alice);
    expect(myReports).toHaveLength(1);
    expect(myReports?.[0]).toMatchObject({ category: "no_show", status: "received" });

    const updatedDeck = await mobile.setDeckSettings?.(alice, {
      excluded: ["date.tastes"],
      included: ["date.dietary_restrictions"],
    });
    expect(updatedDeck).toEqual({
      excluded: ["date.tastes"],
      included: ["date.dietary_restrictions"],
    });
  });

  it("verifies AdminApiClient readiness, auth, CORS headers, RFC 9457 problem+json parsing, and domain enum alignment", async () => {
    // 1. Domain enum alignment in apps/admin/src/state.ts
    const validDateStates = new Set<string>(DATE_STATES);
    for (const opt of DATE_FILTER_OPTIONS) {
      if (opt !== "ALL") {
        expect(validDateStates.has(opt)).toBe(true);
      }
    }
    const adminInitial = createInitialAdminState();
    for (const d of adminInitial.dates) {
      expect(validDateStates.has(d.status)).toBe(true);
    }
    const validReportStates = new Set<string>(REPORT_STATES);
    for (const s of adminInitial.safety) {
      expect(isSafetyCategory(s.category)).toBe(true);
      expect(validReportStates.has(s.status)).toBe(true);
    }
    const validAccountStates = new Set<string>(ACCOUNT_STATES);
    for (const status of ACCOUNT_STATUSES) {
      expect(validAccountStates.has(status)).toBe(true);
    }
    const validFlagVars = new Set<string>(Object.values(FEATURE_FLAGS));
    for (const f of adminInitial.flags) {
      expect(validFlagVars.has(f.key)).toBe(true);
    }

    // 2. Live AdminApiClient <-> services/api HTTP, CORS & RFC 9457 Problem Details parity
    const OPERATOR_TOKEN = "op_prod_contract_token_at_least_32_bytes_long_01";
    harness = await createFullStackHarness({
      env: "prod",
      corsOrigins: ["https://ops.serendipity.example.com"],
      fixedOtpCode: "246810",
      operatorTokens: [OPERATOR_TOKEN],
    });
    const h = harness;
    const seeded = h.seedInvitedDate({
      userA: "11111111-1111-4111-8111-111111111111",
      userB: "22222222-2222-4222-8222-222222222222",
    });

    const preflight = await h.api.app.inject({
      method: "OPTIONS",
      url: "/readyz",
      headers: { origin: "https://ops.serendipity.example.com" },
    });
    const allowedHeaders = new Set(
      (preflight.headers["access-control-allow-headers"] ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s !== ""),
    );
    expect(allowedHeaders.has("idempotency-key")).toBe(true);
    // Browser simple CORS request headers are always allowed alongside Access-Control-Allow-Headers
    allowedHeaders.add("accept");
    allowedHeaders.add("accept-language");
    allowedHeaders.add("content-language");

    const seenOutboundHeaders = new Set<string>();
    const trackingFetch: typeof fetch = async (input, init) => {
      if (init?.headers !== undefined) {
        new Headers(init.headers).forEach((_v, k) => {
          seenOutboundHeaders.add(k.toLowerCase());
        });
      }
      return h.fetchImpl(input, init);
    };

    let currentSession: OperatorSession | null = null;
    const adminClient = new AdminApiClient({
      getBaseUrl: () => "https://api.serendipity.test",
      getSession: () => currentSession,
      onSessionUpdated(next) {
        currentSession = next;
      },
      fetchImpl: trackingFetch,
      now: () => h.now().getTime(),
    });

    const ready = await adminClient.checkReadiness();
    expect(ready.ok).toBe(true);
    expect(ready.httpStatus).toBe(200);
    expect(ready.payload).toMatchObject({
      status: "ready",
      checks: { process: "running", database: "ok" },
      migrations: { pending: 0, newer: 0 },
    });

    // RFC 9457 application/problem+json errors MUST parse real `code` and `detail`/`title`
    const rawBadAuth = await h.api.app.inject({
      method: "POST",
      url: "/v1/auth/session",
      payload: { phone: "13500135099", code: "999999" },
    });
    expect(rawBadAuth.headers["content-type"]).toContain(PROBLEM_CONTENT_TYPE);

    await adminClient.requestOtpCode("13500135099");
    await expect(adminClient.signInWithOtp("13500135099", "999999")).rejects.toMatchObject({
      status: 400,
      code: "invalid_code",
    } satisfies Partial<AdminApiError>);

    // Non-staff C-end OTP user MUST be rejected by GET /v1/admin/me with 403 forbidden and session cleared
    await expect(adminClient.signInWithOtp("13500135099", "246810")).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    } satisfies Partial<AdminApiError>);
    expect(currentSession).toBeNull();

    // Forged operator token is rejected with 401 unauthenticated
    await expect(
      adminClient.verifyBearerToken("sa_forged_token_that_is_rejected_by_backend_999"),
    ).rejects.toMatchObject({
      status: 401,
      code: "unauthenticated",
    } satisfies Partial<AdminApiError>);

    // Valid configured ADMIN_OPERATOR_TOKENS bearer authenticates and hydrates full dashboard snapshot
    const verifiedTokenSession = await adminClient.verifyBearerToken(OPERATOR_TOKEN);
    expect(verifiedTokenSession.mode).toBe("api_token");
    expect(verifiedTokenSession.operatorId).toMatch(/^op_[0-9a-f]{12}$/);

    const snapshot = await adminClient.fetchDashboardSnapshot();
    expect(snapshot.me.auth_mode).toBe("operator_token");
    expect(snapshot.overview.readiness.status).toBe("ready");
    expect(snapshot.dates.some((d) => d.id === seeded.id)).toBe(true);
    expect(snapshot.venues.length).toBeGreaterThanOrEqual(1);

    const fmResult = await adminClient.triggerForceMajeure(
      seeded.id,
      { reason: "合作咖啡馆临时电力检修全额取消" },
      "idem-admin-fm-contract-01",
    );
    expect(fmResult).toMatchObject({
      date_id: seeded.id,
      percentage: 100,
      tier: "full_force_majeure",
      audit_recorded: true,
    });

    await adminClient.logout();
    expect(currentSession).toBeNull();

    // Every header AdminApiClient sends (including Idempotency-Key) must be permitted by services/api CORS allowlist
    expect(seenOutboundHeaders.has("idempotency-key")).toBe(true);
    for (const hdr of seenOutboundHeaders) {
      expect(allowedHeaders.has(hdr)).toBe(true);
    }
  });
});
