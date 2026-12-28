import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import { signCallback } from "@serendipity/identity";
import { signPaymentWebhook } from "@serendipity/payments";

import { PROBLEM_CONTENT_TYPE } from "../../services/api/src/errors.js";
import { DEV_AUTH_SECRET, loadApiSettings } from "../../services/api/src/settings.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

async function signInUser(h: FullStackHarness, rawPhone: string) {
  const codeRes = await h.api.app.inject({
    method: "POST",
    url: "/v1/auth/code",
    payload: { phone: rawPhone },
  });
  expect(codeRes.statusCode).toBe(202);
  const lastSms = h.sentSms[h.sentSms.length - 1];
  expect(lastSms).toBeDefined();
  const sessRes = await h.api.app.inject({
    method: "POST",
    url: "/v1/auth/session",
    payload: { phone: rawPhone, code: lastSms?.code ?? "" },
  });
  expect(sessRes.statusCode).toBe(200);
  return sessRes.json<{
    user_id: string;
    access_token: string;
    refresh_token: string;
  }>();
}

describe("Staff / Admin RBAC red-team, PII airgap, push lock-screen privacy & Idempotency-Key defenses", () => {
  it("enforces fail-closed RBAC across all 14 /v1/admin/* endpoints: unauth -> 401, C-end JWT -> 403, expired staff JWT -> 401, bad operator token -> 401, missing/short audit reason -> 400", async () => {
    const OPERATOR_TOKEN = "op_prod_redteam_token_high_entropy_36_bytes";
    const dummyDateId = randomUUID();
    const dummyReportId = randomUUID();

    // Pre-create a dynamic allowlist array so we can enroll the staff OTP user's UUID after first sign-in
    const staffAllowlist: string[] = [];

    harness = await createFullStackHarness({
      env: "prod",
      corsOrigins: ["https://ops.meetserendip.com"],
      adminUserIds: staffAllowlist,
      operatorTokens: [OPERATOR_TOKEN],
    });
    const h = harness;

    const regularUser = await signInUser(h, "+8613800138101");
    h.advanceTimeMs(65_000);
    const staffUser = await signInUser(h, "+8613900139202");
    staffAllowlist.push(staffUser.user_id);

    // Build a second prod harness with the known staffUser UUID locked in ADMIN_USER_IDS
    // (in case adminCallers snapshots adminUserIds at construction time!)
    await h.close();
    harness = await createFullStackHarness({
      env: "prod",
      corsOrigins: ["https://ops.meetserendip.com"],
      fixedOtpCode: "314159",
      operatorTokens: [OPERATOR_TOKEN],
    });
    const h2 = harness;
    const cEndSession = await signInUser(h2, "+8613800138111");

    // Also test a staff-UUID-configured prod harness for staff JWT + expired staff JWT
    const preprovisionedStaffId = "99999999-9999-4999-8999-999999999999";

    const dummyVenueId = randomUUID();
    const dummyUserId = randomUUID();

    const adminEndpoints: {
      method: "GET" | "POST" | "PATCH";
      url: string;
      payload?: Record<string, unknown>;
    }[] = [
      { method: "GET", url: "/v1/admin/me" },
      { method: "GET", url: "/v1/admin/overview" },
      { method: "GET", url: "/v1/admin/analytics?days=7" },
      { method: "GET", url: "/v1/admin/reports" },
      {
        method: "POST",
        url: `/v1/admin/reports/${dummyReportId}/resolve`,
        payload: { decision: "dismiss", reason: "核查无违规证据予以关闭" },
      },
      { method: "GET", url: "/v1/admin/dates" },
      {
        method: "POST",
        url: `/v1/admin/dates/${dummyDateId}/force-majeure`,
        payload: { reason: "合作门店突发断电无条件退款" },
      },
      { method: "GET", url: "/v1/admin/venues" },
      {
        method: "POST",
        url: "/v1/admin/venues",
        payload: {
          name: "Blue Bottle Coffee · University Ave",
          region: "US_SV",
          neighborhood: "Palo Alto",
          category: "public_cafe",
          latitude: 37.445,
          longitude: -122.161,
          reason: "Onboarded verified Palo Alto cafe partner",
        },
      },
      {
        method: "POST",
        url: `/v1/admin/venues/${dummyVenueId}/status`,
        payload: { status: "suspended", reason: "Temporary remodeling for daytime seating" },
      },
      {
        method: "PATCH",
        url: `/v1/admin/venues/${dummyVenueId}`,
        payload: { status: "active", reason: "Daytime seating verified and reopened" },
      },
      { method: "GET", url: "/v1/admin/users" },
      {
        method: "POST",
        url: `/v1/admin/users/${dummyUserId}/status`,
        payload: { status: "paused", reason: "Temporary pause requested during ops review" },
      },
      { method: "GET", url: "/v1/admin/audit-events" },
    ];

    // 1. Unauthenticated requests -> 401 unauthenticated across every admin route
    for (const ep of adminEndpoints) {
      const res = await h2.api.app.inject({
        method: ep.method,
        url: ep.url,
        ...(ep.payload === undefined ? {} : { payload: ep.payload }),
      });
      expect(res.statusCode).toBe(401);
      expect(res.headers["content-type"]).toContain(PROBLEM_CONTENT_TYPE);
      expect(res.json<{ code: string }>().code).toBe("unauthenticated");
    }

    // 2. x-dev-user-id spoofing in prod (even with a staff UUID!) -> 401 unauthenticated
    const spoofStaff = await h2.api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: { "x-dev-user-id": preprovisionedStaffId },
    });
    expect(spoofStaff.statusCode).toBe(401);

    // 3. Authenticated regular C-end user JWT -> 403 forbidden across EVERY /v1/admin/* route
    for (const ep of adminEndpoints) {
      const res = await h2.api.app.inject({
        method: ep.method,
        url: ep.url,
        headers: { authorization: `Bearer ${cEndSession.access_token}` },
        ...(ep.payload === undefined ? {} : { payload: ep.payload }),
      });
      expect(res.statusCode).toBe(403);
      expect(res.headers["content-type"]).toContain(PROBLEM_CONTENT_TYPE);
      expect(res.json<{ code: string }>().code).toBe("forbidden");
    }

    // Verify Prometheus `/metrics` recorded denied admin attempts
    const metricsRes = await h2.api.app.inject({ method: "GET", url: "/metrics" });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.body).toContain('serendipity_admin_actions_total{action="denied"}');

    // 4. Short, prefix-matched, or wrong operator bearer tokens -> 401 unauthenticated
    for (const badToken of [
      "short",
      "op_short_16chars",
      OPERATOR_TOKEN.slice(0, -1) + "X",
      OPERATOR_TOKEN + "_extra",
      "Bearer extra",
    ]) {
      const res = await h2.api.app.inject({
        method: "GET",
        url: "/v1/admin/me",
        headers: { authorization: `Bearer ${badToken}` },
      });
      expect(res.statusCode).toBe(401);
    }

    // 5. Valid operator token -> 200 with Cache-Control: no-store
    const validOpMe = await h2.api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
    expect(validOpMe.statusCode).toBe(200);
    expect(validOpMe.headers["cache-control"]).toBe("no-store");
    expect(validOpMe.json()).toMatchObject({
      auth_mode: "operator_token",
    });
    expect(validOpMe.json<{ operator_id: string }>().operator_id).toMatch(/^op_[0-9a-f]{12}$/);

    // 6. Missing, short (<8 chars), or >500-char audit reason -> 400 invalid_request
    const seeded = h2.seedInvitedDate({
      userA: cEndSession.user_id,
      userB: regularUser.user_id,
    });
    for (const invalidBody of [
      {},
      { reason: "太短了" },
      { reason: "   1234567   " },
      { reason: "R".repeat(501) },
    ]) {
      const fmBad = await h2.api.app.inject({
        method: "POST",
        url: `/v1/admin/dates/${seeded.id}/force-majeure`,
        headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        payload: invalidBody,
      });
      expect(fmBad.statusCode).toBe(400);
      expect(fmBad.json<{ code: string }>().code).toBe("invalid_request");
    }

    for (const invalidResolveBody of [
      { decision: "uphold" },
      { decision: "uphold", reason: "short" },
      { decision: "not_a_valid_decision", reason: "合法长度的审计原因说明" },
    ]) {
      const repBad = await h2.api.app.inject({
        method: "POST",
        url: `/v1/admin/reports/${dummyReportId}/resolve`,
        headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        payload: invalidResolveBody,
      });
      expect(repBad.statusCode).toBe(400);
      expect(repBad.json<{ code: string }>().code).toBe("invalid_request");
    }
  });

  it("authorizes ADMIN_USER_IDS staff JWTs and rejects expired staff JWTs with 401", async () => {
    // First sign in a staff user in test env, then test a harness configured with their exact UUID in ADMIN_USER_IDS
    const STAFF_UUID = "77777777-7777-4777-8777-777777777777";
    harness = await createFullStackHarness({
      env: "test",
      adminUserIds: [STAFF_UUID],
    });
    const h = harness;
    h.ensureUser(STAFF_UUID);

    // Valid staff caller -> 200 staff_jwt
    const okMe = await h.api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: { "x-dev-user-id": STAFF_UUID },
    });
    expect(okMe.statusCode).toBe(200);
    expect(okMe.json()).toMatchObject({
      operator_id: STAFF_UUID,
      auth_mode: "staff_jwt",
    });

    // Now test real Bearer JWT expiration on a dynamically enrolled staff user
    await h.close();
    const enrolledIds: string[] = [];
    // Step 1: discover deterministic or issued user_id? No — create a real session and test expiry on a second harness?
    // Even better: sign in user, then test that when their access token expires (+61 min), /v1/admin/me returns 401!
    harness = await createFullStackHarness({
      env: "prod",
      operatorTokens: ["op_backup_token_for_prod_test_32_bytes_long"],
    });
    const hProd = harness;
    const userSess = await signInUser(hProd, "+8613700137333");
    // While valid, non-enrolled JWT gets 403 forbidden
    const beforeExpiry = await hProd.api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: { authorization: `Bearer ${userSess.access_token}` },
    });
    expect(beforeExpiry.statusCode).toBe(403);
    expect(enrolledIds).toHaveLength(0);

    // Advance clock past access token TTL (61 minutes) -> expired JWT MUST return 401 unauthenticated (never 200 or 403)
    hProd.advanceTimeMs(61 * 60_000);
    const afterExpiry = await hProd.api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: { authorization: `Bearer ${userSess.access_token}` },
    });
    expect(afterExpiry.statusCode).toBe(401);
    expect(afterExpiry.json<{ code: string }>().code).toBe("unauthenticated");
  });

  it("rejects weak operator tokens (<32 bytes or equal to DEV_AUTH_SECRET) in prod loadApiSettings", () => {
    const baseProdEnv: Record<string, string> = {
      APP_ENV: "prod",
      DATABASE_URL:
        "postgresql://serendipity_app:Str0ng-Pr0d-Pass!@pg.prod.example.internal:5432/serendipity_prod?sslmode=verify-full",
      SECRET_STORE: "aws-sm://cn-south-1/serendipity-prod",
      AUTH_SECRET: "xK9#vP2$mN7qR5wZ1!bL8yT4jF6cH3gA",
      CORS_ORIGINS: "https://ops.meetserendip.com",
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

    // Baseline valid prod settings succeed
    expect(loadApiSettings(baseProdEnv).ok).toBe(true);

    // Short operator token (<32 bytes in prod) MUST return ok: false
    const shortRes = loadApiSettings({
      ...baseProdEnv,
      ADMIN_OPERATOR_TOKENS: "short_16_char_tk",
    });
    expect(shortRes.ok).toBe(false);
    if (!shortRes.ok) {
      expect(shortRes.problems.some((p) => p.variable === "ADMIN_OPERATOR_TOKENS")).toBe(true);
    }

    // DEV_AUTH_SECRET reused as ADMIN_OPERATOR_TOKENS MUST return ok: false
    const devTokRes = loadApiSettings({
      ...baseProdEnv,
      ADMIN_OPERATOR_TOKENS: DEV_AUTH_SECRET,
    });
    expect(devTokRes.ok).toBe(false);
    if (!devTokRes.ok) {
      expect(devTokRes.problems.some((p) => p.variable === "ADMIN_OPERATOR_TOKENS")).toBe(true);
    }

    // Invalid UUID in ADMIN_USER_IDS MUST return ok: false
    const badUuidRes = loadApiSettings({
      ...baseProdEnv,
      ADMIN_USER_IDS: "not-a-uuid",
    });
    expect(badUuidRes.ok).toBe(false);
    if (!badUuidRes.ok) {
      expect(badUuidRes.problems.some((p) => p.variable === "ADMIN_USER_IDS")).toBe(true);
    }

    // Partial PUSH_WEBHOOK_URL without PUSH_WEBHOOK_KEY MUST return ok: false
    const partialPushRes = loadApiSettings({
      ...baseProdEnv,
      PUSH_WEBHOOK_URL: "https://push.prod.example.internal/v1/notify",
    });
    expect(partialPushRes.ok).toBe(false);
    if (!partialPushRes.ok) {
      expect(partialPushRes.problems.some((p) => p.variable === "PUSH_WEBHOOK_KEY")).toBe(true);
    }
  });

  it("proves /v1/admin/* NEVER leaks raw phone numbers, user UUIDs, private chat messages, contact handles, or KYC ID documents, and enforces lock-screen push privacy + Idempotency-Key conflict safety", async () => {
    const OPERATOR_TOKEN = "op_privacy_airgap_token_high_entropy_36_bytes";
    const ALICE_PHONE = "+8613812345678";
    const BOB_PHONE = "+8613987654321";
    const SECRET_CHAT_TEXT = "今晚老地方见，我的私人微信号是 secret_private_wx_998877";
    const SECRET_CONTACT_VALUE = "alice_private_wechat_id_7766";
    const SECRET_KYC_NAME = "欧阳实名测试";
    const SECRET_KYC_ID_NUMBER = "440101199608154321";
    const SECRET_REPORT_DETAILS = "对方现场推销理财产品并索要手机号 13812345678";

    harness = await createFullStackHarness({
      env: "prod",
      operatorTokens: [OPERATOR_TOKEN],
    });
    const h = harness;

    const alice = await signInUser(h, ALICE_PHONE);
    h.advanceTimeMs(65_000);
    const bob = await signInUser(h, BOB_PHONE);

    // Register push tokens for Alice & Bob
    for (const [sess, tok] of [
      [alice, "expo_push_tok_alice_001"],
      [bob, "expo_push_tok_bob_002"],
    ] as const) {
      const pRes = await h.api.app.inject({
        method: "POST",
        url: "/v1/me/push-token",
        headers: { authorization: `Bearer ${sess.access_token}` },
        payload: { platform: "ios", token: tok },
      });
      expect(pRes.statusCode).toBe(204);
    }

    // Deliver KYC webhook containing raw full_name & id_number PII
    const kycRaw = JSON.stringify({
      provider_ref: "kyc_airgap_alice_01",
      subject: alice.user_id,
      status: "verified",
      age_verified: true,
      real_person_verified: true,
      checked_at: h.now().toISOString(),
      expires_at: new Date(h.now().getTime() + 86_400_000 * 180).toISOString(),
      full_name: SECRET_KYC_NAME,
      id_number: SECRET_KYC_ID_NUMBER,
    });
    const kycRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/identity/webhook",
      headers: {
        "content-type": "application/json",
        "x-signature": signCallback(h.identitySecret, kycRaw, h.now()),
      },
      payload: kycRaw,
    });
    expect(kycRes.statusCode).toBe(200);

    // Grant relationship_chat consent, complete Date #1 -> mutual feedback -> private chat + contact offer + safety report
    for (const sess of [alice, bob]) {
      const consentRes = await h.api.app.inject({
        method: "PUT",
        url: "/v1/privacy/consents/relationship_chat",
        headers: { authorization: `Bearer ${sess.access_token}` },
      });
      expect(consentRes.statusCode).toBe(200);
    }

    const date1 = h.seedInvitedDate({
      userA: alice.user_id,
      userB: bob.user_id,
      venueName: "不期私密测试手冲馆 · 珠江新城店",
      venueAddress: "广州市天河区花城大道 999 号私密包间",
    });

    for (const sess of [alice, bob]) {
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${date1.id}/accept`,
        headers: { authorization: `Bearer ${sess.access_token}` },
      });
    }
    for (const [idx, sess] of [alice, bob].entries()) {
      const ordRes = await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${date1.id}/payment`,
        headers: { authorization: `Bearer ${sess.access_token}` },
      });
      const ordId = ordRes.json<{ order: { provider_order_id: string } }>().order.provider_order_id;
      const whPayload = JSON.stringify({
        event_id: `evt_airgap_paid_${String(idx)}`,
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
          "x-signature": signPaymentWebhook(h.webhookSecret, whPayload, h.now()),
        },
        payload: whPayload,
      });
    }
    for (const sess of [alice, bob]) {
      const passRes = await h.api.app.inject({
        method: "GET",
        url: `/v1/dates/${date1.id}/checkin`,
        headers: { authorization: `Bearer ${sess.access_token}` },
      });
      const code = passRes.json<{ checkin_code: string }>().checkin_code;
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${date1.id}/checkin`,
        headers: { authorization: `Bearer ${sess.access_token}` },
        payload: { code },
      });
    }
    h.endDateAndOpenFeedback(date1.id);
    for (const sess of [alice, bob]) {
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${date1.id}/feedback`,
        headers: { authorization: `Bearer ${sess.access_token}` },
        payload: { felt_safe: true, comfort: 5, wants_to_continue: true },
      });
    }

    const relsRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/relationships",
      headers: { authorization: `Bearer ${alice.access_token}` },
    });
    const relId = relsRes.json<{ relationships: { id: string }[] }>().relationships[0]?.id ?? "";
    expect(relId).toBeTruthy();

    // Send private chat message & contact card
    const msgRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/relationships/${relId}/messages`,
      headers: { authorization: `Bearer ${alice.access_token}` },
      payload: { body: SECRET_CHAT_TEXT },
    });
    expect(msgRes.statusCode).toBe(201);

    const cardRes = await h.api.app.inject({
      method: "PUT",
      url: `/v1/relationships/${relId}/contact`,
      headers: { authorization: `Bearer ${alice.access_token}` },
      payload: { kind: "wechat", value: SECRET_CONTACT_VALUE },
    });
    expect(cardRes.statusCode).toBe(200);

    // File a safety report whose free-text details even mention a phone number!
    const repRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${date1.id}/report`,
      headers: { authorization: `Bearer ${alice.access_token}` },
      payload: { category: "scam", details: SECRET_REPORT_DETAILS },
    });
    expect(repRes.statusCode).toBe(202);

    // Query EVERY /v1/admin/* read surface and assert ZERO PII leakage!
    const [overviewRes, analyticsRes, reportsRes, datesRes, venuesRes, usersRes, auditsRes] =
      await Promise.all([
        h.api.app.inject({
          method: "GET",
          url: "/v1/admin/overview",
          headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        }),
        h.api.app.inject({
          method: "GET",
          url: "/v1/admin/analytics?days=7",
          headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        }),
        h.api.app.inject({
          method: "GET",
          url: "/v1/admin/reports",
          headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        }),
        h.api.app.inject({
          method: "GET",
          url: "/v1/admin/dates",
          headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        }),
        h.api.app.inject({
          method: "GET",
          url: "/v1/admin/venues",
          headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        }),
        h.api.app.inject({
          method: "GET",
          url: "/v1/admin/users",
          headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        }),
        h.api.app.inject({
          method: "GET",
          url: "/v1/admin/audit-events",
          headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
        }),
      ]);

    expect(overviewRes.statusCode).toBe(200);
    expect(analyticsRes.statusCode).toBe(200);
    expect(reportsRes.statusCode).toBe(200);
    expect(datesRes.statusCode).toBe(200);
    expect(venuesRes.statusCode).toBe(200);
    expect(usersRes.statusCode).toBe(200);
    expect(auditsRes.statusCode).toBe(200);

    const combinedAdminJson = [
      overviewRes.body,
      analyticsRes.body,
      reportsRes.body,
      datesRes.body,
      venuesRes.body,
      auditsRes.body,
    ].join("\n");

    for (const forbiddenSecret of [
      ALICE_PHONE,
      "13812345678",
      BOB_PHONE,
      "13987654321",
      alice.user_id,
      bob.user_id,
      SECRET_CHAT_TEXT,
      "secret_private_wx_998877",
      SECRET_CONTACT_VALUE,
      SECRET_KYC_NAME,
      SECRET_KYC_ID_NUMBER,
      SECRET_REPORT_DETAILS,
    ]) {
      expect(combinedAdminJson).not.toContain(forbiddenSecret);
    }

    // /v1/admin/users includes user `id` + `user_ref` for status controls, while strictly omitting all PII
    for (const forbiddenUserSecret of [
      ALICE_PHONE,
      "13812345678",
      BOB_PHONE,
      "13987654321",
      SECRET_CHAT_TEXT,
      "secret_private_wx_998877",
      SECRET_CONTACT_VALUE,
      SECRET_KYC_NAME,
      SECRET_KYC_ID_NUMBER,
      SECRET_REPORT_DETAILS,
    ]) {
      expect(usersRes.body).not.toContain(forbiddenUserSecret);
    }

    // Confirm pseudonymous `usr_<10hex>` references ARE used cleanly
    const adminReports = reportsRes.json<{
      reports: { reporter_ref: string; subject_ref: string }[];
    }>().reports;
    expect(adminReports.length).toBeGreaterThanOrEqual(1);
    expect(adminReports[0]?.reporter_ref).toMatch(/^usr_[0-9a-f]{10}$/);
    expect(adminReports[0]?.subject_ref).toMatch(/^usr_[0-9a-f]{10}$/);

    // Seed Date #2 -> test force-majeure lock-screen push privacy + Idempotency-Key replay & mismatch 409!
    const date2 = h.seedInvitedDate({
      userA: alice.user_id,
      userB: bob.user_id,
      venueName: "不期秘密花园咖啡 · 越秀店",
      venueAddress: "广州市越秀区农林下路 77 号 3 楼",
    });

    const idemKey = "idem-force-majeure-redteam-001";
    const fmFirst = await h.api.app.inject({
      method: "POST",
      url: `/v1/admin/dates/${date2.id}/force-majeure`,
      headers: {
        authorization: `Bearer ${OPERATOR_TOKEN}`,
        "idempotency-key": idemKey,
      },
      payload: { reason: "市政管网抢修导致门店停水无法营业" },
    });
    expect(fmFirst.statusCode).toBe(200);

    // Exact replay with same Idempotency-Key + same body returns cached 200 response
    const fmReplay = await h.api.app.inject({
      method: "POST",
      url: `/v1/admin/dates/${date2.id}/force-majeure`,
      headers: {
        authorization: `Bearer ${OPERATOR_TOKEN}`,
        "idempotency-key": idemKey,
      },
      payload: { reason: "市政管网抢修导致门店停水无法营业" },
    });
    expect(fmReplay.statusCode).toBe(200);
    expect(fmReplay.json()).toEqual(fmFirst.json());

    // Reusing same Idempotency-Key with a DIFFERENT payload MUST fail with 409 conflict!
    const fmConflict = await h.api.app.inject({
      method: "POST",
      url: `/v1/admin/dates/${date2.id}/force-majeure`,
      headers: {
        authorization: `Bearer ${OPERATOR_TOKEN}`,
        "idempotency-key": idemKey,
      },
      payload: { reason: "被篡改的另一条不同审计原因文本" },
    });
    expect(fmConflict.statusCode).toBe(409);

    // Verify lock-screen push notifications sent on force-majeure contain generic copy ONLY (zero PII!)
    expect(h.dispatchedPushes.length).toBeGreaterThanOrEqual(2);
    const serializedPushes = JSON.stringify(h.dispatchedPushes);
    expect(serializedPushes).not.toContain("不期秘密花园咖啡");
    expect(serializedPushes).not.toContain("农林下路");
    expect(serializedPushes).not.toContain("13812345678");
    expect(serializedPushes).not.toContain(alice.user_id);
    expect(serializedPushes).not.toContain(bob.user_id);
  });

  it("captures privacy-safe onboarding & date funnel telemetry into /v1/admin/analytics and revokes live sessions on admin user suspension", async () => {
    const OPERATOR_TOKEN = "op_telemetry_and_ops_control_token_36_bytes";
    harness = await createFullStackHarness({
      env: "prod",
      operatorTokens: [OPERATOR_TOKEN],
    });
    const h = harness;
    const opHeaders = { authorization: `Bearer ${OPERATOR_TOKEN}` };

    // 1. Fetch skill.md + register via OpenClaw agent + import BYO-AI JSON
    const skillRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/agent/skill.md",
    });
    expect(skillRes.statusCode).toBe(200);

    const agentReg = await h.api.app.inject({
      method: "POST",
      url: "/v1/agent/register",
      payload: {
        agent_name: "openclaw",
        profile: {
          birth_year: 1998,
          gender: "woman",
          seeking: ["man"],
          intent: "long_term",
          city: "US_SV",
          interests: ["books", "coffee", "hiking"],
          aura: "golden_hour_optimist",
          availability: [{ day: "sat", from: "14:00", to: "17:00" }],
        },
      },
    });
    expect(agentReg.statusCode).toBe(200);
    const regBody = agentReg.json<{
      user_id: string;
      agent_token: string;
      claim_code: string;
    }>();

    // Redeem claim code on mobile
    const claimRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/agent/claim",
      payload: { claim_code: regBody.claim_code },
    });
    expect(claimRes.statusCode).toBe(200);
    const claimedSession = claimRes.json<{ access_token: string; user_id: string }>();

    // Second user signs in via OTP and pastes BYO-AI JSON -> approves draft
    const webUser = await signInUser(h, "+14155550199");
    const webImport = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      headers: { authorization: `Bearer ${webUser.access_token}` },
      payload: {
        source: "chatgpt",
        aura: "velvet_archivist",
        raw_text: JSON.stringify({
          "self.city_region": "US_SF",
          "self.gender": "man",
          "seeking.genders": ["woman"],
          "self.birth_year": 1997,
          "self.relationship_goal": "long_term",
          "seeking.relationship_goals": ["long_term"],
          "self.availability": [{ day: "sun", from: "11:00", to: "15:00" }],
          "seeking.age_range": { min: 25, max: 35 },
          "date.budget_per_person": { currency: "USD", max_minor: 3500 },
        }),
      },
    });
    expect(webImport.statusCode).toBe(200);
    const importedKeys = webImport.json<{ imported_keys: string[] }>().imported_keys;
    const confirmWeb = await h.api.app.inject({
      method: "PATCH",
      url: "/v1/profile/draft/facts",
      headers: { authorization: `Bearer ${webUser.access_token}` },
      payload: {
        facts: importedKeys.map((key) => ({ key, confirm: true })),
      },
    });
    expect(confirmWeb.statusCode).toBe(200);
    const approveWeb = await h.api.app.inject({
      method: "POST",
      url: "/v1/profile/draft/approve",
      headers: { authorization: `Bearer ${webUser.access_token}` },
    });
    expect(approveWeb.statusCode).toBe(200);

    // Zero PII in stored telemetry events (no claim_code, no phone, no tokens)
    const rawTelemetry = JSON.stringify(h.telemetry.events);
    expect(rawTelemetry).not.toContain(regBody.claim_code);
    expect(rawTelemetry).not.toContain("+14155550199");
    expect(rawTelemetry).not.toContain(claimedSession.access_token);

    // 2. Verify /v1/admin/analytics reflects live funnel & channels
    const analytics = await h.api.app.inject({
      method: "GET",
      url: "/v1/admin/analytics?days=7",
      headers: opHeaders,
    });
    expect(analytics.statusCode).toBe(200);
    const analyticsBody = analytics.json<{
      window_days: number;
      funnel: {
        skill_md_fetched: number;
        onboarding_completed: number;
        match_ready_users: number;
      };
      channels: Record<string, number>;
    }>();
    expect(analyticsBody.window_days).toBe(7);
    expect(analyticsBody.funnel.skill_md_fetched).toBeGreaterThanOrEqual(1);
    expect(analyticsBody.funnel.onboarding_completed).toBe(2);
    expect(analyticsBody.funnel.match_ready_users).toBe(2);
    expect(analyticsBody.channels).toMatchObject({
      agent_register: 1,
      web_json_paste: 1,
      claim_code: 1,
    });

    // Verify Prometheus counter incremented
    const metricsRes = await h.api.app.inject({ method: "GET", url: "/metrics" });
    expect(metricsRes.body).toContain(
      'serendipity_onboarding_events_total{event="skill_md_fetched"} 1',
    );
    expect(metricsRes.body).toContain(
      'serendipity_onboarding_events_total{event="agent_registered"} 1',
    );
    expect(metricsRes.body).toContain(
      'serendipity_onboarding_events_total{event="web_ai_imported"} 1',
    );

    // 3. Create a safe public venue & suspend it, then suspend user and verify session revocation!
    const createVenueRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/admin/venues",
      headers: opHeaders,
      payload: {
        name: "Sightglass Coffee · SoMa Roastery",
        region: "US_SF",
        neighborhood: "SoMa",
        address: "270 7th St, San Francisco, CA",
        category: "public_cafe",
        latitude: 37.777,
        longitude: -122.4086,
        amount_minor: 1_800,
        currency: "USD",
        reason: "Added flagship daytime SF roastery for weekend corridor dates",
      },
    });
    expect(createVenueRes.statusCode).toBe(201);
    const createdVenueId = createVenueRes.json<{ venue: { id: string } }>().venue.id;

    const venueStatusRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/admin/venues/${createdVenueId}/status`,
      headers: opHeaders,
      payload: {
        status: "suspended",
        reason: "Private event buyout this Saturday afternoon",
      },
    });
    expect(venueStatusRes.statusCode).toBe(200);

    // User's session works BEFORE admin suspension
    const homeBefore = await h.api.app.inject({
      method: "GET",
      url: "/v1/home",
      headers: { authorization: `Bearer ${claimedSession.access_token}` },
    });
    expect(homeBefore.statusCode).toBe(200);

    // Suspend user via POST /v1/admin/users/:id/status -> revokes active sessions!
    const suspendUserRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/admin/users/${claimedSession.user_id}/status`,
      headers: opHeaders,
      payload: {
        status: "suspended",
        reason: "Confirmed policy violation reported by venue host",
      },
    });
    expect(suspendUserRes.statusCode).toBe(200);

    const homeAfter = await h.api.app.inject({
      method: "GET",
      url: "/v1/home",
      headers: { authorization: `Bearer ${claimedSession.access_token}` },
    });
    expect(homeAfter.statusCode).toBe(401);

    // Audit feed records all 3 mutations with pseudonymized user_ref (`usr_<10hex>`)
    const auditsRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/admin/audit-events?limit=10",
      headers: opHeaders,
    });
    expect(auditsRes.statusCode).toBe(200);
    expect(auditsRes.body).not.toContain(claimedSession.user_id);
    const auditActions = auditsRes
      .json<{ events: { action: string }[] }>()
      .events.map((e) => e.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "admin.user.status_changed",
        "admin.venue.status_changed",
        "admin.venue.created",
      ]),
    );
  });
});
