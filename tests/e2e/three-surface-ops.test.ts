import { afterEach, describe, expect, it } from "vitest";

import { signCallback } from "@serendipity/identity";
import { signPaymentWebhook } from "@serendipity/payments";

import { AdminApiClient } from "../../apps/admin/src/api.js";
import type { AdminApiError } from "../../apps/admin/src/api.js";
import type { OperatorSession } from "../../apps/admin/src/auth.js";
import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { Api as MobileApi } from "../../apps/mobile/src/api/types";
import type { Session as MobileSession } from "../../apps/mobile/src/shell/state";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

function createAdminSurface(h: FullStackHarness) {
  let session: OperatorSession | null = null;
  const client = new AdminApiClient({
    getBaseUrl: () => "https://api.serendipity.test",
    getSession: () => session,
    onSessionUpdated(next) {
      session = next;
    },
    fetchImpl: h.fetchImpl,
    now: () => h.now().getTime(),
  });
  return {
    client,
    getSession: () => session,
  };
}

describe("3-surface live E2E incident, moderation & force-majeure operations journey (Mobile + API + Admin)", () => {
  it("coordinates Mobile (createHttpApi) + API (createApi) + Admin (AdminApiClient) across onboarding, payment, check-in, high-risk safety report, RBAC 403 block, operator resolution, reporter status sync, and 100% force-majeure refund", async () => {
    const OPERATOR_BEARER = "op_prod_e2e_console_token_at_least_32_bytes_99";
    harness = await createFullStackHarness({
      env: "prod",
      corsOrigins: ["https://app.meetserendip.com", "https://ops.meetserendip.com"],
      operatorTokens: [OPERATOR_BEARER],
    });
    const h = harness;

    const aliceClient = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
    }) as Required<MobileApi>;
    const bobClient = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
    }) as Required<MobileApi>;
    const carolClient = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
    }) as Required<MobileApi>;

    // 1. Alice, Bob, and Carol sign in through the real Mobile HTTP client (`createHttpApi`)
    expect(await aliceClient.requestCode("13800010001")).toEqual({ ok: true });
    const aliceOtp = h.sentSms[h.sentSms.length - 1]?.code ?? "";
    const aliceSignIn = await aliceClient.signIn("13800010001", aliceOtp);
    expect(aliceSignIn.ok).toBe(true);
    if (!aliceSignIn.ok) throw new Error("Alice sign-in failed");
    const aliceSess: MobileSession = aliceSignIn.session;

    h.advanceTimeMs(65_000);
    expect(await bobClient.requestCode("13800020002")).toEqual({ ok: true });
    const bobOtp = h.sentSms[h.sentSms.length - 1]?.code ?? "";
    const bobSignIn = await bobClient.signIn("13800020002", bobOtp);
    expect(bobSignIn.ok).toBe(true);
    if (!bobSignIn.ok) throw new Error("Bob sign-in failed");
    const bobSess: MobileSession = bobSignIn.session;

    h.advanceTimeMs(65_000);
    expect(await carolClient.requestCode("13800030003")).toEqual({ ok: true });
    const carolOtp = h.sentSms[h.sentSms.length - 1]?.code ?? "";
    const carolSignIn = await carolClient.signIn("13800030003", carolOtp);
    expect(carolSignIn.ok).toBe(true);
    if (!carolSignIn.ok) throw new Error("Carol sign-in failed");
    const carolSess: MobileSession = carolSignIn.session;

    // Register push tokens from Mobile
    await aliceClient.registerPushToken(aliceSess, "ios", "expo_tok_alice_live_e2e");
    await bobClient.registerPushToken(bobSess, "android", "expo_tok_bob_live_e2e");
    await carolClient.registerPushToken(carolSess, "ios", "expo_tok_carol_live_e2e");

    // Verify 18+ KYC via signed callbacks
    for (const [idx, s] of [aliceSess, bobSess, carolSess].entries()) {
      const kycBody = JSON.stringify({
        provider_ref: `kyc_3surf_${String(idx + 1)}`,
        subject: s.userId,
        status: "verified",
        age_verified: true,
        real_person_verified: true,
        checked_at: h.now().toISOString(),
        expires_at: new Date(h.now().getTime() + 180 * 86_400_000).toISOString(),
      });
      const kycRes = await h.api.app.inject({
        method: "POST",
        url: "/v1/identity/webhook",
        headers: {
          "content-type": "application/json",
          "x-signature": signCallback(h.identitySecret, kycBody, h.now()),
        },
        payload: kycBody,
      });
      expect(kycRes.statusCode).toBe(200);
    }

    // 2. Date #1 (Alice + Bob): bilateral accept -> AA payment + signed webhooks -> venue check-in -> REVEALED
    const date1 = h.seedInvitedDate({
      userA: aliceSess.userId,
      userB: bobSess.userId,
      amountMinor: 8_800,
      venueName: "不期手冲咖啡馆 · 天河旗舰店",
    });

    await aliceClient.acceptDate(aliceSess, date1.id);
    await bobClient.acceptDate(bobSess, date1.id);

    await aliceClient.createPayment(aliceSess, date1.id);
    await bobClient.createPayment(bobSess, date1.id);

    const d1Orders = h.getOrdersForDate(date1.id);
    expect(d1Orders).toHaveLength(2);
    for (const [idx, ord] of d1Orders.entries()) {
      const whBody = JSON.stringify({
        event_id: `evt_3surf_d1_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ord.providerOrderId,
        amount_minor: 8_800,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      const whRes = await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(h.webhookSecret, whBody, h.now()),
        },
        payload: whBody,
      });
      expect(whRes.statusCode).toBe(200);
    }

    const aliceStage1 = await aliceClient.getDateStage(aliceSess, date1.id);
    const bobStage1 = await bobClient.getDateStage(bobSess, date1.id);
    expect(aliceStage1.dateState).toBe("CONFIRMED");
    expect(aliceStage1.checkinCode).toBeTruthy();
    expect(bobStage1.checkinCode).toBeTruthy();

    const afterAliceCheckin = await aliceClient.submitCheckin(
      aliceSess,
      date1.id,
      aliceStage1.checkinCode ?? "",
    );
    expect(afterAliceCheckin.dateState).toBe("CHECKIN_PARTIAL");
    expect(afterAliceCheckin.revealed).toBe(false);

    const afterBobCheckin = await bobClient.submitCheckin(
      bobSess,
      date1.id,
      bobStage1.checkinCode ?? "",
    );
    expect(afterBobCheckin.dateState).toBe("REVEALED");
    expect(afterBobCheckin.revealed).toBe(true);

    // 3. Alice submits a high-risk safety report from Mobile (`reportDate` -> `POST /v1/dates/:id/report`)
    await aliceClient.reportDate(
      aliceSess,
      date1.id,
      "threat_or_violence",
      "对方在咖啡馆情绪失控拍桌威胁，现场店员已介入",
    );

    const aliceReportsBefore = await aliceClient.listMyReports(aliceSess);
    expect(aliceReportsBefore).toHaveLength(1);
    const filedReportId = aliceReportsBefore[0]?.id ?? "";
    expect(filedReportId).toBeTruthy();
    expect(aliceReportsBefore[0]).toMatchObject({
      category: "threat_or_violence",
      status: "received",
    });

    // 4. Alice tries to hit `/v1/admin/reports` with her C-end JWT -> 403 forbidden!
    const aliceAccessToken = aliceSess.tokens?.accessToken ?? "";
    expect(aliceAccessToken).toBeTruthy();
    const aliceForbiddenProbe = await h.api.app.inject({
      method: "GET",
      url: "/v1/admin/reports",
      headers: { authorization: `Bearer ${aliceAccessToken}` },
    });
    expect(aliceForbiddenProbe.statusCode).toBe(403);

    // And trying to verify Alice's C-end Bearer token in `AdminApiClient` also fails with 403 forbidden!
    const unauthorizedAdmin = createAdminSurface(h);
    await expect(
      unauthorizedAdmin.client.verifyBearerToken(aliceAccessToken),
    ).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    } satisfies Partial<AdminApiError>);
    expect(unauthorizedAdmin.getSession()).toBeNull();

    // 5. Operator signs into `AdminApiClient`, inspects `/v1/admin/me`, `/v1/admin/overview`, `/v1/admin/reports`, and resolves the report!
    const opsAdmin = createAdminSurface(h);
    const opsSession = await opsAdmin.client.verifyBearerToken(OPERATOR_BEARER);
    expect(opsSession.mode).toBe("api_token");

    const dashboardBefore = await opsAdmin.client.fetchDashboardSnapshot();
    expect(dashboardBefore.me.auth_mode).toBe("operator_token");
    expect(dashboardBefore.overview.safety_reports.open).toBe(1);
    expect(dashboardBefore.overview.safety_reports.high_risk_open).toBe(1);
    expect(dashboardBefore.overview.users.verified).toBe(3);

    const targetReport = dashboardBefore.reports.find((r) => r.id === filedReportId);
    expect(targetReport).toBeDefined();
    expect(targetReport?.risk).toBe("high");
    expect(targetReport?.status).toBe("open");
    expect(targetReport?.review_stage).toBe("open");
    expect(targetReport?.effect.match_hold_active).toBe(true);
    expect(targetReport?.reporter_ref).toMatch(/^usr_[0-9a-f]{10}$/);
    expect(targetReport?.subject_ref).toMatch(/^usr_[0-9a-f]{10}$/);

    // Stage 1: Operator marks report `under_review` with audit reason
    const underReviewRes = await opsAdmin.client.resolveReport(filedReportId, {
      decision: "under_review",
      reason: "正在联系合作咖啡馆店长核实监控与现场情况",
    });
    expect(underReviewRes.audit_recorded).toBe(true);
    expect(underReviewRes.report.review_stage).toBe("under_review");
    expect(underReviewRes.report.status).toBe("open");

    // Stage 2: Operator upholds report (`decision: "uphold"` -> suspends Bob, updates report to `actioned`)
    const upheldRes = await opsAdmin.client.resolveReport(filedReportId, {
      decision: "uphold",
      reason: "店长证实现场不当骚扰行为，立即封禁被举报账号",
    });
    expect(upheldRes.audit_recorded).toBe(true);
    expect(upheldRes.report.status).toBe("actioned");
    expect(upheldRes.report.decision).toBe("suspend");
    expect(upheldRes.report.review_stage).toBe("resolved");
    expect(upheldRes.report.effect.account_suspended).toBe(true);

    // 6. Alice immediately sees updated status (`"handled"`) in Mobile `listMyReports` (`GET /v1/me/reports`)!
    const aliceReportsAfter = await aliceClient.listMyReports(aliceSess);
    expect(aliceReportsAfter).toEqual([
      expect.objectContaining({
        id: filedReportId,
        category: "threat_or_violence",
        status: "handled",
      }),
    ]);

    // 7. Date #2 (Alice + Carol, starting in only 30 minutes -> normal user cancel would be 0% refund,
    //    but operator force-majeure MUST grant 100% unconditional `full_force_majeure` refund to both!)
    const date2 = h.seedInvitedDate({
      userA: aliceSess.userId,
      userB: carolSess.userId,
      startsAt: new Date(h.now().getTime() + 30 * 60_000),
      amountMinor: 9_600,
      venueName: "不期合作茶书房 · 越秀店",
    });

    await aliceClient.acceptDate(aliceSess, date2.id);
    await carolClient.acceptDate(carolSess, date2.id);

    await aliceClient.createPayment(aliceSess, date2.id);
    await carolClient.createPayment(carolSess, date2.id);

    const d2Orders = h.getOrdersForDate(date2.id);
    expect(d2Orders).toHaveLength(2);
    for (const [idx, ord] of d2Orders.entries()) {
      const whBody = JSON.stringify({
        event_id: `evt_3surf_d2_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ord.providerOrderId,
        amount_minor: 9_600,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      const whRes = await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(h.webhookSecret, whBody, h.now()),
        },
        payload: whBody,
      });
      expect(whRes.statusCode).toBe(200);
    }
    expect(h.getDate(date2.id)?.record.state).toBe("CONFIRMED");

    const forceMajeureRes = await opsAdmin.client.triggerForceMajeure(date2.id, {
      reason: "暴雨橙色预警导致门店所在街区临时封闭，无条件全额退还双方 AA 费用",
    });
    expect(forceMajeureRes).toMatchObject({
      date_id: date2.id,
      date_state: "CLOSED",
      refunded_orders: 2,
      total_refund_minor: 19_200,
      percentage: 100,
      tier: "full_force_majeure",
      audit_recorded: true,
    });

    // Both Alice and Carol see 100% SUCCEEDED refunds in their Mobile `getDateStage` views!
    const [aliceStage2, carolStage2] = await Promise.all([
      aliceClient.getDateStage(aliceSess, date2.id),
      carolClient.getDateStage(carolSess, date2.id),
    ]);
    expect(aliceStage2).toMatchObject({
      dateState: "CLOSED",
      orderState: "REFUNDED",
      refund: { amountMinor: 9_600, state: "SUCCEEDED", reason: "venue_unavailable" },
    });
    expect(carolStage2).toMatchObject({
      dateState: "CLOSED",
      orderState: "REFUNDED",
      refund: { amountMinor: 9_600, state: "SUCCEEDED", reason: "venue_unavailable" },
    });

    // Admin overview & staff audit log reflect every action deterministically
    const dashboardAfter = await opsAdmin.client.fetchDashboardSnapshot();
    expect(dashboardAfter.overview.users.suspended).toBe(1);
    expect(dashboardAfter.overview.safety_reports.open).toBe(0);
    expect(dashboardAfter.overview.safety_reports.actioned).toBe(1);

    const auditActions = h.staffAudits.map((a) => a.action);
    expect(auditActions).toContain("admin.safety.under_review");
    expect(auditActions).toContain("account.suspended");
    expect(auditActions).toContain("admin.safety.decided");
    expect(auditActions).toContain("admin.date.force_majeure");
  });
});
