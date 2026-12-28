import { afterEach, describe, expect, it } from "vitest";

import { normalizePhone } from "@serendipity/auth";
import { signCallback } from "@serendipity/identity";
import { signPaymentWebhook } from "@serendipity/payments";

import { AdminApiClient } from "../../apps/admin/src/api.js";
import type { OperatorSession } from "../../apps/admin/src/auth.js";
import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { Api as MobileApi } from "../../apps/mobile/src/api/types";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

describe("Round 3 North America (+1 / USD) + China (+86 / CNY) + One Living Card & Admin contract parity", () => {
  it("normalizes both North America NANP (+1) and China Mainland (+86) phone formats without cross-market collisions", () => {
    // North America (+1 US / Canada)
    expect(normalizePhone("+14155552671")).toBe("+14155552671");
    expect(normalizePhone("+1 (415) 555-2671")).toBe("+14155552671");
    expect(normalizePhone("(415) 555-2671")).toBe("+14155552671");
    expect(normalizePhone("415-555-2671")).toBe("+14155552671");
    expect(normalizePhone("1-212-555-0199")).toBe("+12125550199");

    // Rejects invalid NANP area/exchange codes (0/1 leading digit or N11 service codes like 911/411)
    expect(normalizePhone("+11155552671")).toBeNull();
    expect(normalizePhone("+19115552671")).toBeNull();

    // China Mainland (+86)
    expect(normalizePhone("13800138000")).toBe("+8613800138000");
    expect(normalizePhone("13112345678")).toBe("+8613112345678"); // 11-digit starting with 131 stays +86, never +1-311!
    expect(normalizePhone("+86 139-0013-9000")).toBe("+8613900139000");
  });

  it("drives North America (+1 / US_NYC / USD) BYO-AI onboarding + One Living Card safe-venue/safe-hours flow alongside China (+86 / GZ_CORE / CNY) & Admin Console parity", async () => {
    const OPERATOR_TOKEN = "op_round3_multimarket_token_at_least_32_bytes_99";
    harness = await createFullStackHarness({
      env: "prod",
      initialNow: new Date("2026-12-22T15:00:00Z"),
      corsOrigins: ["https://app.meetserendip.com", "https://ops.meetserendip.com"],
      operatorTokens: [OPERATOR_TOKEN],
    });
    const h = harness;

    const mayaMobile = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
    }) as Required<MobileApi>;
    const liamMobile = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
    }) as Required<MobileApi>;
    const chenMobile = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
    }) as Required<MobileApi>;

    // 1. North America (+1) OTP Sign-In for Maya (+14155552671) and Liam ((212) 555-0188)
    expect(await mayaMobile.requestCode("+1 (415) 555-2671")).toEqual({ ok: true });
    const mayaOtp = h.sentSms.find((s) => s.phoneE164 === "+14155552671")?.code ?? "";
    expect(mayaOtp).toMatch(/^\d{6}$/);
    const mayaLogin = await mayaMobile.signIn("+1 (415) 555-2671", mayaOtp);
    expect(mayaLogin.ok).toBe(true);
    if (!mayaLogin.ok) throw new Error("Maya login failed");
    const maya = mayaLogin.session;

    h.advanceTimeMs(65_000);
    expect(await liamMobile.requestCode("(212) 555-0188")).toEqual({ ok: true });
    const liamOtp = h.sentSms.find((s) => s.phoneE164 === "+12125550188")?.code ?? "";
    const liamLogin = await liamMobile.signIn("(212) 555-0188", liamOtp);
    expect(liamLogin.ok).toBe(true);
    if (!liamLogin.ok) throw new Error("Liam login failed");
    const liam = liamLogin.session;

    // China Mainland (+86) OTP Sign-In for Chen (+8613800138888)
    h.advanceTimeMs(65_000);
    expect(await chenMobile.requestCode("+86 138 0013 8888")).toEqual({ ok: true });
    const chenOtp = h.sentSms.find((s) => s.phoneE164 === "+8613800138888")?.code ?? "";
    const chenLogin = await chenMobile.signIn("+86 138 0013 8888", chenOtp);
    expect(chenLogin.ok).toBe(true);
    if (!chenLogin.ok) throw new Error("Chen login failed");
    const chen = chenLogin.session;

    // 2. Maya uses Mobile `getExternalImportPrompt` + `importExternalPortrait` (Claude JSON) -> confirms -> approves!
    const promptBundle = await mayaMobile.getExternalImportPrompt(maya);
    expect(promptBundle.version).toBe("byo-ai-v2");
    expect(promptBundle.expectedKeys).toContain("self.gender");

    const imported = await mayaMobile.importExternalPortrait(
      maya,
      JSON.stringify({
        "self.city_region": "US_NYC",
        "self.gender": "woman",
        "seeking.genders": ["man"],
        "self.birth_year": 1997,
        "self.relationship_goal": "long_term",
        "seeking.relationship_goals": ["long_term", "open_to_long_term"],
        "seeking.age_range": { min: 26, max: 35 },
        "date.budget_per_person": { currency: "USD", max_minor: 3_500 },
        "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
        "self.interests": ["coffee", "art", "reading"],
        "self.social_energy": "calm_intimate",
      }),
      "claude",
    );
    expect(imported.source).toBe("claude");
    // BYO-AI stages facts as `explicit` (never pre-confirmed), so user must confirm before approving!
    expect(imported.readyToApprove).toBe(false);
    expect(imported.draft?.state).toBe("draft");

    // Confirm all draft facts and approve via Mobile `patchProfileFacts` + `approveProfile`
    const confirmPatches = (imported.draft?.facts ?? []).map((f) => ({
      key: f.key,
      confirm: true,
    }));
    const patched = await mayaMobile.patchProfileFacts(maya, confirmPatches);
    expect(patched.missingRequired).toEqual([]);
    const approvedView = await mayaMobile.approveProfile(maya);
    expect(approvedView.approved?.state).toBe("approved");

    // 18+ KYC verification for Maya & Liam
    for (const [idx, s] of [maya, liam].entries()) {
      const kycBody = JSON.stringify({
        provider_ref: `kyc_na_${String(idx + 1)}`,
        subject: s.userId,
        status: "verified",
        age_verified: true,
        real_person_verified: true,
        checked_at: h.now().toISOString(),
        expires_at: new Date(h.now().getTime() + 180 * 86_400_000).toISOString(),
      });
      const res = await h.api.app.inject({
        method: "POST",
        url: "/v1/identity/webhook",
        headers: {
          "content-type": "application/json",
          "x-signature": signCallback(h.identitySecret, kycBody, h.now()),
        },
        payload: kycBody,
      });
      expect(res.statusCode).toBe(200);
    }

    // 3. Seed a North America (`US_NYC` / `USD` / `America/New_York`) safe afternoon bookstore café date (14:00–15:00 EST = 19:00–20:00 UTC)
    const nycStart = new Date("2026-12-26T19:00:00Z");
    const nycEnd = new Date("2026-12-26T20:00:00Z");
    const nycDate = h.seedInvitedDate({
      userA: maya.userId,
      userB: liam.userId,
      region: "US_NYC",
      timeZone: "America/New_York",
      startsAt: nycStart,
      endsAt: nycEnd,
      amountMinor: 2_400,
      currency: "USD",
      venueName: "McNally Jackson Bookstore Café · SoHo",
      venueAddress: "52 Prince St, New York, NY 10012",
      venueCategory: "bookstore_cafe",
      venueNeighborhood: "SoHo · Manhattan",
      safetyBadge: "Verified Public Bookstore Café",
    });

    // Also seed a China Mainland (`GZ_CORE` / `CNY` / `Asia/Shanghai`) safe afternoon date (15:00–16:00 CST = 07:00–08:00 UTC)
    const gzDate = h.seedInvitedDate({
      userA: chen.userId,
      userB: liam.userId,
      region: "GZ_CORE",
      timeZone: "Asia/Shanghai",
      startsAt: new Date("2026-12-27T07:00:00Z"),
      endsAt: new Date("2026-12-27T08:00:00Z"),
      amountMinor: 8_800,
      currency: "CNY",
      venueName: "不期认证美术馆咖啡厅 · 珠江新城",
      venueAddress: "广州市天河区珠江新城兴盛路 12 号",
      venueCategory: "museum_cafe",
      venueNeighborhood: "珠江新城",
    });

    // 4. Verify One Living Card `home()` & `getDateStage()` contract for Maya (USD / US_NYC)
    const mayaHome = await mayaMobile.home(maya);
    expect(mayaHome.state).toBe("booked");
    expect(mayaHome.upcoming).toMatchObject({
      id: nycDate.id,
      timeZone: "America/New_York",
      venueName: "McNally Jackson Bookstore Café · SoHo",
      venueCategory: "bookstore_cafe",
      venueNeighborhood: "SoHo · Manhattan",
      isPublicSpace: true,
      safetyBadge: "Verified Public Bookstore Café",
      safeHoursVerified: true,
      amountMinor: 2_400,
      currency: "USD",
    });
    expect(mayaHome.upcoming?.matchReasons).toHaveLength(3);

    const mayaStage = await mayaMobile.getDateStage(maya, nycDate.id);
    expect(mayaStage).toMatchObject({
      dateId: nycDate.id,
      safeHoursVerified: true,
    });
    expect(mayaStage.matchReasons).toHaveLength(3);

    // Maya & Liam accept and pay in USD ($24.00 = 2400 minor)
    await mayaMobile.acceptDate(maya, nycDate.id);
    await liamMobile.acceptDate(liam, nycDate.id);
    await mayaMobile.createPayment(maya, nycDate.id);
    await liamMobile.createPayment(liam, nycDate.id);

    for (const [idx, ord] of h.getOrdersForDate(nycDate.id).entries()) {
      expect(ord.currency).toBe("USD");
      expect(ord.amountMinor).toBe(2_400);
      const whBody = JSON.stringify({
        event_id: `evt_usd_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ord.providerOrderId,
        amount_minor: 2_400,
        currency: "USD",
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
    expect((await mayaMobile.getDateStage(maya, nycDate.id)).dateState).toBe("CONFIRMED");

    // 5. Verify Admin Console (`AdminApiClient`) surfaces safe-venue, safe-hours, and USD + CNY multi-currency metadata!
    let adminSession: OperatorSession | null = null;
    const adminClient = new AdminApiClient({
      getBaseUrl: () => "https://api.serendipity.test",
      getSession: () => adminSession,
      onSessionUpdated(next) {
        adminSession = next;
      },
      fetchImpl: h.fetchImpl,
      now: () => h.now().getTime(),
    });

    await adminClient.verifyBearerToken(OPERATOR_TOKEN);
    const snapshot = await adminClient.fetchDashboardSnapshot();

    const adminNycDate = snapshot.dates.find((d) => d.id === nycDate.id);
    const adminGzDate = snapshot.dates.find((d) => d.id === gzDate.id);
    expect(adminNycDate).toMatchObject({
      id: nycDate.id,
      venue_category: "bookstore_cafe",
      is_public_space: true,
      safe_hours_verified: true,
      amount_minor: 2_400,
      currency: "USD",
      date_state: "CONFIRMED",
    });
    expect(adminGzDate).toMatchObject({
      id: gzDate.id,
      venue_category: "museum_cafe",
      is_public_space: true,
      safe_hours_verified: true,
      amount_minor: 8_800,
      currency: "CNY",
    });

    const adminNycVenue = snapshot.venues.find(
      (v) => v.name === "McNally Jackson Bookstore Café · SoHo",
    );
    expect(adminNycVenue).toMatchObject({
      region: "US_NYC",
      category: "bookstore_cafe",
      is_public_space: true,
      safe_hours_window: "10:00-21:30",
      amount_minor: 2_400,
      currency: "USD",
    });
  });
});
