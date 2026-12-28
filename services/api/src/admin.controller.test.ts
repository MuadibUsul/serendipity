import type {
  AdminAuditEventView,
  AdminDateView,
  AdminReportDecision,
  AdminReportView,
  AdminRepository,
  AdminUserView,
  AdminVenueView,
  DispatchedPushEnvelope,
} from "@serendipity/db";
import { pseudonymOf } from "@serendipity/db/admin";
import { createNoopPushNotifier } from "@serendipity/db/push";
import { afterEach, describe, expect, it } from "vitest";

import { createApi } from "./app.js";
import type { Api } from "./app.js";
import { devHeaderCallers } from "./callers.js";
import { READY, captureLogs, fixedReadiness } from "./test-support.js";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const STAFF_USER_ID = "11111111-1111-4111-8111-111111111111";
const NORMAL_USER_ID = "22222222-2222-4222-8222-222222222222";
const SUBJECT_USER_ID = "33333333-3333-4333-8333-333333333333";
const REPORT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DATE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TERMINAL_DATE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VENUE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const OPERATOR_TOKEN = "ops-live-secret-token.v2~high+entropy_0123456789";

function createFakeAdminRepository(): AdminRepository {
  const reports = new Map<string, AdminReportView>([
    [
      REPORT_ID,
      {
        id: REPORT_ID,
        dateId: DATE_ID,
        reporterRef: pseudonymOf(NORMAL_USER_ID),
        subjectRef: pseudonymOf(SUBJECT_USER_ID),
        category: "harassment",
        risk: "standard",
        status: "open",
        reviewStage: "open",
        decision: null,
        effect: { accountSuspended: false, matchHoldActive: false },
        createdAt: NOW,
        decidedAt: null,
      },
    ],
  ]);

  const dates = new Map<string, AdminDateView>([
    [
      DATE_ID,
      {
        id: DATE_ID,
        partyARef: pseudonymOf(NORMAL_USER_ID),
        partyBRef: pseudonymOf(SUBJECT_USER_ID),
        venueName: "东山口静谧茶室",
        scheduledAt: new Date("2026-12-22T11:30:00.000Z"),
        endsAt: new Date("2026-12-22T13:00:00.000Z"),
        dateState: "CONFIRMED",
        amountMinor: 8_800,
        currency: "CNY",
        payments: { paidCount: 2, refundedCount: 0 },
        checkins: { checkedInCount: 0, revealed: false },
      },
    ],
    [
      TERMINAL_DATE_ID,
      {
        id: TERMINAL_DATE_ID,
        partyARef: pseudonymOf(NORMAL_USER_ID),
        partyBRef: pseudonymOf(SUBJECT_USER_ID),
        venueName: "天河精品咖啡",
        scheduledAt: new Date("2026-12-18T11:30:00.000Z"),
        endsAt: new Date("2026-12-18T13:00:00.000Z"),
        dateState: "COMPLETED",
        amountMinor: 8_800,
        currency: "CNY",
        payments: { paidCount: 2, refundedCount: 0 },
        checkins: { checkedInCount: 2, revealed: true },
      },
    ],
  ]);

  const venues: AdminVenueView[] = [
    {
      id: VENUE_ID,
      name: "东山口静谧茶室",
      region: "GZ_CORE",
      status: "active",
      active: true,
      amountMinor: 8_800,
      currency: "CNY",
      scheduledDatesCount: 1,
    },
  ];

  const users = new Map<string, AdminUserView>([
    [
      NORMAL_USER_ID,
      {
        id: NORMAL_USER_ID,
        userRef: pseudonymOf(NORMAL_USER_ID),
        status: "active",
        region: "US_SV",
        onboardingChannel: "agent_pair",
        personalAura: "warm_linen",
        ageVerified: true,
        matchReady: true,
        datesCount: 2,
        createdAt: NOW,
      },
    ],
    [
      SUBJECT_USER_ID,
      {
        id: SUBJECT_USER_ID,
        userRef: pseudonymOf(SUBJECT_USER_ID),
        status: "paused",
        region: "US_SF",
        onboardingChannel: "web_json_paste",
        personalAura: "moonlit_graphite",
        ageVerified: true,
        matchReady: false,
        datesCount: 2,
        createdAt: NOW,
      },
    ],
  ]);

  const auditEvents: AdminAuditEventView[] = [];

  return {
    overview() {
      const currentReport = reports.get(REPORT_ID);
      return Promise.resolve({
        users: {
          total: 3,
          active: currentReport?.effect.accountSuspended ? 2 : 3,
          paused: 0,
          suspended: currentReport?.effect.accountSuspended ? 1 : 0,
          verified: 3,
        },
        datesByState: { CONFIRMED: 1, COMPLETED: 1 },
        activeDatesTotal: 1,
        safetyReports: {
          open: currentReport?.status === "open" ? 1 : 0,
          highRiskOpen: 0,
          underReview: currentReport?.reviewStage === "under_review" ? 1 : 0,
          actioned: currentReport?.status === "actioned" ? 1 : 0,
          dismissed: currentReport?.status === "dismissed" ? 1 : 0,
          overturned: currentReport?.status === "overturned" ? 1 : 0,
        },
        payments: { paidOrders: 4, pendingRefunds: 0 },
        venues: { active: 1, total: 1 },
      });
    },
    listReports() {
      return Promise.resolve([...reports.values()]);
    },
    resolveReport({ reportId, decision, now }) {
      const existing = reports.get(reportId);
      if (existing === undefined) return Promise.resolve({ kind: "not_found" });
      if (decision === "under_review") {
        if (existing.status !== "open") {
          return Promise.resolve({ kind: "conflict", message: "Report is already closed." });
        }
        const updated: AdminReportView = {
          ...existing,
          reviewStage: "under_review",
          effect: { ...existing.effect, matchHoldActive: true },
        };
        reports.set(reportId, updated);
        return Promise.resolve({ kind: "resolved", report: updated });
      }
      if (decision === "overturn_appeal") {
        if (existing.status !== "actioned") {
          return Promise.resolve({ kind: "conflict", message: "Report is not actioned." });
        }
        const updated: AdminReportView = {
          ...existing,
          status: "overturned",
          reviewStage: "resolved",
          effect: { accountSuspended: false, matchHoldActive: false },
        };
        reports.set(reportId, updated);
        return Promise.resolve({ kind: "resolved", report: updated });
      }
      if (existing.status !== "open") {
        return Promise.resolve({ kind: "conflict", message: "Report is already decided." });
      }
      const mapped = decision === "uphold" ? "suspend" : decision;
      const updated: AdminReportView = {
        ...existing,
        status: mapped === "dismiss" ? "dismissed" : "actioned",
        reviewStage: "resolved",
        decision: mapped,
        effect: {
          accountSuspended: mapped === "suspend",
          matchHoldActive: false,
        },
        decidedAt: now,
      };
      reports.set(reportId, updated);
      return Promise.resolve({ kind: "resolved", report: updated });
    },
    listDates() {
      return Promise.resolve([...dates.values()]);
    },
    forceMajeureDate({ dateId }) {
      const existing = dates.get(dateId);
      if (existing === undefined) return Promise.resolve({ kind: "not_found" });
      if (existing.dateState === "COMPLETED" || existing.dateState === "CLOSED") {
        return Promise.resolve({ kind: "wrong_state", dateState: existing.dateState });
      }
      dates.set(dateId, {
        ...existing,
        dateState: "CLOSED",
        payments: { paidCount: 0, refundedCount: 2 },
      });
      return Promise.resolve({
        kind: "cancelled",
        dateId,
        dateState: "CLOSED",
        refundedOrders: 2,
        totalRefundMinor: 17_600,
        percentage: 100,
        tier: "full_force_majeure",
        participantIds: [NORMAL_USER_ID, SUBJECT_USER_ID],
      });
    },
    listVenues() {
      return Promise.resolve([...venues]);
    },
    analytics(now, windowDays = 7) {
      return Promise.resolve({
        windowDays,
        generatedAt: now,
        funnel: {
          skillMdFetched: 42,
          pairCodesCreated: 18,
          onboardingCompleted: 14,
          matchReadyUsers: 11,
          datesArranged: 6,
          datesCheckedIn: 5,
          mutualConnections: 3,
          contactsSwapped: 2,
        },
        channels: {
          agentPair: 7,
          agentRegister: 3,
          webJsonPaste: 4,
          claimCode: 2,
        },
        dailySeries: [
          {
            date: now.toISOString().slice(0, 10),
            onboarded: 4,
            datesArranged: 2,
            checkedIn: 2,
            mutuals: 1,
          },
        ],
        corridors: [
          {
            region: "US_SV",
            activeUsers: 8,
            matchReadyUsers: 7,
            activeVenues: 8,
            activeDates: 2,
          },
          {
            region: "US_SF",
            activeUsers: 6,
            matchReadyUsers: 4,
            activeVenues: 8,
            activeDates: 1,
          },
        ],
        auras: [
          { auraId: "warm_linen", count: 5 },
          { auraId: "moonlit_graphite", count: 4 },
        ],
        neighborhoods: [
          {
            neighborhood: "Palo Alto · University Ave",
            region: "US_SV",
            venuesCount: 3,
            activeDates: 2,
          },
        ],
      });
    },
    listUsers(options = {}) {
      const list = [...users.values()]
        .filter((u) => options.status === undefined || u.status === options.status)
        .slice(0, options.limit ?? 100);
      return Promise.resolve(list);
    },
    setUserStatus({ userId, status, reason, operatorId, now }) {
      const existing = users.get(userId);
      if (existing === undefined) return Promise.resolve({ kind: "not_found" });
      const updated: AdminUserView = {
        ...existing,
        status,
        matchReady: status === "active" && existing.ageVerified,
      };
      users.set(userId, updated);
      auditEvents.unshift({
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01",
        at: now,
        actorType: "staff",
        actorRef: operatorId,
        action: "admin.user.status_changed",
        objectType: "user",
        objectId: pseudonymOf(userId),
        metadata: { previous_status: existing.status, status, reason },
      });
      return Promise.resolve({ kind: "updated", user: updated });
    },
    createVenue(input) {
      const created: AdminVenueView = {
        id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        name: input.name,
        region: input.region,
        category: input.category,
        neighborhood: input.neighborhood,
        isPublicSpace: true,
        safeHoursWindow: "10:00-21:30",
        status: "active",
        active: true,
        amountMinor: input.amountMinor,
        currency: input.currency,
        scheduledDatesCount: 0,
      };
      venues.push(created);
      auditEvents.unshift({
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02",
        at: input.now,
        actorType: "staff",
        actorRef: input.operatorId,
        action: "admin.venue.created",
        objectType: "venue",
        objectId: created.id,
        metadata: { name: created.name, region: created.region, reason: input.reason },
      });
      return Promise.resolve(created);
    },
    setVenueStatus({ venueId, status, reason, operatorId, now }) {
      const idx = venues.findIndex((v) => v.id === venueId);
      const existing = idx >= 0 ? venues[idx] : undefined;
      if (existing === undefined) return Promise.resolve({ kind: "not_found" });
      const updated: AdminVenueView = {
        ...existing,
        status,
        active: status === "active",
      };
      venues[idx] = updated;
      auditEvents.unshift({
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03",
        at: now,
        actorType: "staff",
        actorRef: operatorId,
        action: "admin.venue.status_changed",
        objectType: "venue",
        objectId: venueId,
        metadata: { previous_status: existing.status, status, reason },
      });
      return Promise.resolve({ kind: "updated", venue: updated });
    },
    listAuditEvents(limit = 100) {
      return Promise.resolve(auditEvents.slice(0, limit));
    },
  };
}

let running: Api | undefined;

afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

async function startAdminApi() {
  const logs = captureLogs();
  const pushedEnvelopes: DispatchedPushEnvelope[] = [];
  const push = createNoopPushNotifier({
    lookup: {
      tokensForUsers: (userIds) =>
        Promise.resolve(
          userIds.map((userId, idx) => ({
            userId,
            platform: "android" as const,
            token: `fcm-token-${String(idx + 1)}`,
          })),
        ),
    },
    onDispatch: (env) => pushedEnvelopes.push(env),
  });
  const api = await createApi({
    env: "test",
    logger: logs.logger,
    readiness: fixedReadiness(READY),
    push,
    admin: {
      repository: createFakeAdminRepository(),
      callers: devHeaderCallers("test"),
      adminUserIds: [STAFF_USER_ID],
      operatorTokens: [OPERATOR_TOKEN],
      clock: () => NOW,
    },
  });
  running = api;
  return { api, pushedEnvelopes };
}

describe("AdminController (/v1/admin/*)", () => {
  it("enforces 401 for unauthenticated or wrong operator tokens, and 403 for non-admin C-end users", async () => {
    const { api } = await startAdminApi();

    const unauth = await api.app.inject({ method: "GET", url: "/v1/admin/me" });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.json()).toMatchObject({ code: "unauthenticated", status: 401 });

    const wrongToken = await api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: {
        authorization: "Bearer wrong-operator-token-with.dots~and+length-0000",
        "x-dev-user-id": STAFF_USER_ID,
      },
    });
    expect(wrongToken.statusCode).toBe(401);

    const normalUser = await api.app.inject({
      method: "GET",
      url: "/v1/admin/overview",
      headers: { "x-dev-user-id": NORMAL_USER_ID },
    });
    expect(normalUser.statusCode).toBe(403);
    expect(normalUser.json()).toMatchObject({ code: "forbidden", status: 403 });

    const metricsText = (await api.app.inject({ method: "GET", url: "/metrics" })).body;
    expect(metricsText).toContain('serendipity_admin_actions_total{action="denied"} 1');
  });

  it("authorizes both staff_jwt (ADMIN_USER_IDS) and operator_token (ADMIN_OPERATOR_TOKENS) with no-store headers", async () => {
    const { api } = await startAdminApi();

    const staffRes = await api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: { "x-dev-user-id": STAFF_USER_ID },
    });
    expect(staffRes.statusCode).toBe(200);
    expect(staffRes.headers["cache-control"]).toBe("no-store");
    expect(staffRes.json()).toEqual({
      operator_id: STAFF_USER_ID,
      auth_mode: "staff_jwt",
      server_time: NOW.toISOString(),
    });

    const opRes = await api.app.inject({
      method: "GET",
      url: "/v1/admin/me",
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
    expect(opRes.statusCode).toBe(200);
    expect(opRes.headers["cache-control"]).toBe("no-store");
    expect(opRes.json()).toMatchObject({
      auth_mode: "operator_token",
      server_time: NOW.toISOString(),
    });
    expect(opRes.json<{ operator_id: string }>().operator_id).toMatch(/^op_[0-9a-f]{12}$/);
    expect(opRes.body).not.toContain(OPERATOR_TOKEN);
  });

  it("serves overview, venues, dates, and reports with pseudonymous usr_<10hex> refs and zero raw user UUIDs", async () => {
    const { api } = await startAdminApi();
    const headers = { authorization: `Bearer ${OPERATOR_TOKEN}` };

    const overview = await api.app.inject({ method: "GET", url: "/v1/admin/overview", headers });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toMatchObject({
      generated_at: NOW.toISOString(),
      readiness: {
        status: "ready",
        checks: { process: "up", database: "ok", migrations: "current" },
        migrations: { pending: 0, newer: 0 },
      },
      users: { total: 3, active: 3, suspended: 0, verified: 3 },
      active_dates_total: 1,
      safety_reports: { open: 1, under_review: 0, actioned: 0 },
      payments: { paid_orders: 4, pending_refunds: 0 },
      venues: { active: 1, total: 1 },
    });

    const reports = await api.app.inject({ method: "GET", url: "/v1/admin/reports", headers });
    expect(reports.statusCode).toBe(200);
    expect(reports.body).not.toContain(NORMAL_USER_ID);
    expect(reports.body).not.toContain(SUBJECT_USER_ID);
    expect(reports.json()).toEqual({
      reports: [
        {
          id: REPORT_ID,
          date_id: DATE_ID,
          reporter_ref: "usr_2222222222",
          subject_ref: "usr_3333333333",
          category: "harassment",
          risk: "standard",
          status: "open",
          review_stage: "open",
          decision: null,
          effect: { account_suspended: false, match_hold_active: false },
          created_at: NOW.toISOString(),
          decided_at: null,
        },
      ],
    });

    const dates = await api.app.inject({ method: "GET", url: "/v1/admin/dates", headers });
    expect(dates.statusCode).toBe(200);
    expect(dates.body).not.toContain(NORMAL_USER_ID);
    expect(dates.body).not.toContain(SUBJECT_USER_ID);

    const venues = await api.app.inject({ method: "GET", url: "/v1/admin/venues", headers });
    expect(venues.statusCode).toBe(200);
    expect(venues.json()).toEqual({
      venues: [
        {
          id: VENUE_ID,
          name: "东山口静谧茶室",
          region: "GZ_CORE",
          category: "public_cafe",
          neighborhood: null,
          is_public_space: true,
          safe_hours_window: "10:00-21:30",
          status: "active",
          active: true,
          amount_minor: 8_800,
          currency: "CNY",
          scheduled_dates_count: 1,
        },
      ],
    });
  });

  it("validates audit reasons (>=8 chars) and resolves safety reports through under_review -> uphold -> overturn_appeal", async () => {
    const { api } = await startAdminApi();
    const headers = { authorization: `Bearer ${OPERATOR_TOKEN}` };

    const shortReason = await api.app.inject({
      method: "POST",
      url: `/v1/admin/reports/${REPORT_ID}/resolve`,
      headers,
      payload: { decision: "uphold", reason: "too5" },
    });
    expect(shortReason.statusCode).toBe(400);

    const resolveStep = async (decision: AdminReportDecision, reason: string) =>
      api.app.inject({
        method: "POST",
        url: `/v1/admin/reports/${REPORT_ID}/resolve`,
        headers,
        payload: { decision, reason },
      });

    const underReview = await resolveStep("under_review", "核查现场签到记录与门店反馈中");
    expect(underReview.statusCode).toBe(200);
    expect(underReview.json()).toMatchObject({
      audit_recorded: true,
      report: {
        status: "open",
        review_stage: "under_review",
        effect: { match_hold_active: true, account_suspended: false },
      },
    });

    const upheld = await resolveStep("uphold", "门店核实存在严重违约骚扰行为，予以封禁");
    expect(upheld.statusCode).toBe(200);
    expect(upheld.json()).toMatchObject({
      audit_recorded: true,
      report: {
        status: "actioned",
        review_stage: "resolved",
        decision: "suspend",
        effect: { account_suspended: true, match_hold_active: false },
      },
    });

    const overturned = await resolveStep("overturn_appeal", "申诉复核确认系误报，恢复账号正常状态");
    expect(overturned.statusCode).toBe(200);
    expect(overturned.json()).toMatchObject({
      audit_recorded: true,
      report: {
        status: "overturned",
        review_stage: "resolved",
        effect: { account_suspended: false, match_hold_active: false },
      },
    });
  });

  it("executes 100% force-majeure date cancellation with privacy-safe push and rejects terminal dates with 409", async () => {
    const { api, pushedEnvelopes } = await startAdminApi();
    const headers = { "x-dev-user-id": STAFF_USER_ID };

    const terminal = await api.app.inject({
      method: "POST",
      url: `/v1/admin/dates/${TERMINAL_DATE_ID}/force-majeure`,
      headers,
      payload: { reason: "尝试取消已结束约会应被拒绝" },
    });
    expect(terminal.statusCode).toBe(409);

    const cancelled = await api.app.inject({
      method: "POST",
      url: `/v1/admin/dates/${DATE_ID}/force-majeure`,
      headers,
      payload: { reason: "台风红色预警合作门店临时停业，全额退回双方押金" },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({
      date_id: DATE_ID,
      date_state: "CLOSED",
      refunded_orders: 2,
      total_refund_minor: 17_600,
      percentage: 100,
      tier: "full_force_majeure",
      audit_recorded: true,
      operator_id: STAFF_USER_ID,
    });

    expect(pushedEnvelopes).toHaveLength(2);
    for (const env of pushedEnvelopes) {
      expect(env.kind).toBe("date_cancelled");
      expect(env.title).toBe("Serendip");
      expect(env.body).not.toContain("东山口");
      expect(env.body).not.toContain(NORMAL_USER_ID);
    }

    const metricsText = (await api.app.inject({ method: "GET", url: "/metrics" })).body;
    expect(metricsText).toContain('serendipity_admin_actions_total{action="force_majeure"} 1');
    expect(metricsText).toContain('serendipity_safety_events_total{event="force_majeure"} 1');
  });

  it("serves /v1/admin/analytics funnel & corridor metrics and validates days window (1..30)", async () => {
    const { api } = await startAdminApi();
    const headers = { authorization: `Bearer ${OPERATOR_TOKEN}` };

    for (const badDays of ["0", "31", "abc"]) {
      const bad = await api.app.inject({
        method: "GET",
        url: `/v1/admin/analytics?days=${badDays}`,
        headers,
      });
      expect(bad.statusCode).toBe(400);
    }

    const res = await api.app.inject({
      method: "GET",
      url: "/v1/admin/analytics?days=14",
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toMatchObject({
      window_days: 14,
      generated_at: NOW.toISOString(),
      funnel: {
        skill_md_fetched: 42,
        pair_codes_created: 18,
        onboarding_completed: 14,
        match_ready_users: 11,
        dates_arranged: 6,
        dates_checked_in: 5,
        mutual_connections: 3,
        contacts_swapped: 2,
      },
      channels: {
        agent_pair: 7,
        agent_register: 3,
        web_json_paste: 4,
        claim_code: 2,
      },
    });
    const corridors = res.json<{ corridors: { region: string; active_venues: number }[] }>()
      .corridors;
    expect(corridors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ region: "US_SV", active_venues: 8 }),
        expect.objectContaining({ region: "US_SF", active_venues: 8 }),
      ]),
    );
  });

  it("manages users, venues (create + POST/PATCH status), and redacted audit-events with mandatory audit reasons", async () => {
    const { api } = await startAdminApi();
    const headers = { authorization: `Bearer ${OPERATOR_TOKEN}` };

    // 1. List users with optional status filter
    const activeUsers = await api.app.inject({
      method: "GET",
      url: "/v1/admin/users?status=active&limit=25",
      headers,
    });
    expect(activeUsers.statusCode).toBe(200);
    expect(activeUsers.headers["cache-control"]).toBe("no-store");
    expect(activeUsers.json()).toEqual({
      users: [
        {
          id: NORMAL_USER_ID,
          user_ref: pseudonymOf(NORMAL_USER_ID),
          status: "active",
          region: "US_SV",
          onboarding_channel: "agent_pair",
          personal_aura: "warm_linen",
          age_verified: true,
          match_ready: true,
          dates_count: 2,
          created_at: NOW.toISOString(),
        },
      ],
    });

    const badUserFilter = await api.app.inject({
      method: "GET",
      url: "/v1/admin/users?status=deleted",
      headers,
    });
    expect(badUserFilter.statusCode).toBe(400);

    // 2. Mutate user status (reject short reason / unknown UUID)
    const shortUserReason = await api.app.inject({
      method: "POST",
      url: `/v1/admin/users/${NORMAL_USER_ID}/status`,
      headers,
      payload: { status: "suspended", reason: "short" },
    });
    expect(shortUserReason.statusCode).toBe(400);

    const unknownUser = await api.app.inject({
      method: "POST",
      url: "/v1/admin/users/99999999-9999-4999-8999-999999999999/status",
      headers,
      payload: { status: "paused", reason: "Operator requested temporary account pause" },
    });
    expect(unknownUser.statusCode).toBe(404);

    const suspendRes = await api.app.inject({
      method: "POST",
      url: `/v1/admin/users/${NORMAL_USER_ID}/status`,
      headers,
      payload: {
        status: "suspended",
        reason: "Confirmed repeat no-show across two Stanford corridor micro-dates",
      },
    });
    expect(suspendRes.statusCode).toBe(200);
    expect(suspendRes.json()).toMatchObject({
      audit_recorded: true,
      user: {
        id: NORMAL_USER_ID,
        user_ref: pseudonymOf(NORMAL_USER_ID),
        status: "suspended",
        match_ready: false,
      },
    });

    // 3. Create safe public venue (201) + reject unsafe category or invalid coordinates (400)
    const badVenueCat = await api.app.inject({
      method: "POST",
      url: "/v1/admin/venues",
      headers,
      payload: {
        name: "Late Night Dive Bar",
        region: "US_SF",
        neighborhood: "Mission",
        category: "nightclub",
        latitude: 37.7599,
        longitude: -122.4148,
        reason: "Testing invalid non-public category rejection",
      },
    });
    expect(badVenueCat.statusCode).toBe(400);

    const createdVenue = await api.app.inject({
      method: "POST",
      url: "/v1/admin/venues",
      headers,
      payload: {
        name: "Bell's Books & Espresso Corner",
        region: "US_SV",
        neighborhood: "Palo Alto · Downtown",
        address: "536 Emerson St, Palo Alto, CA",
        category: "bookstore_cafe",
        latitude: 37.4446,
        longitude: -122.1615,
        amount_minor: 1_800,
        currency: "USD",
        accommodates: ["vegetarian", "vegan"],
        reason: "Onboarded verified Palo Alto daytime bookstore cafe partner",
      },
    });
    expect(createdVenue.statusCode).toBe(201);
    expect(createdVenue.json()).toMatchObject({
      audit_recorded: true,
      venue: {
        name: "Bell's Books & Espresso Corner",
        region: "US_SV",
        category: "bookstore_cafe",
        neighborhood: "Palo Alto · Downtown",
        is_public_space: true,
        safe_hours_window: "10:00-21:30",
        status: "active",
        active: true,
        amount_minor: 1_800,
        currency: "USD",
      },
    });

    // 4. Update venue status via both POST /v1/admin/venues/:id/status and PATCH /v1/admin/venues/:id
    const pausedVenue = await api.app.inject({
      method: "POST",
      url: `/v1/admin/venues/${VENUE_ID}/status`,
      headers,
      payload: {
        status: "suspended",
        reason: "Temporary espresso bar renovation through Friday afternoon",
      },
    });
    expect(pausedVenue.statusCode).toBe(200);
    expect(pausedVenue.json()).toMatchObject({
      audit_recorded: true,
      venue: { id: VENUE_ID, status: "suspended", active: false },
    });

    const reopenedVenue = await api.app.inject({
      method: "PATCH",
      url: `/v1/admin/venues/${VENUE_ID}`,
      headers,
      payload: {
        status: "active",
        reason: "Renovation complete and daytime seating verified by ops",
      },
    });
    expect(reopenedVenue.statusCode).toBe(200);
    expect(reopenedVenue.json()).toMatchObject({
      audit_recorded: true,
      venue: { id: VENUE_ID, status: "active", active: true },
    });

    // 5. Inspect audit log feed (zero raw user UUIDs on user events)
    const audits = await api.app.inject({
      method: "GET",
      url: "/v1/admin/audit-events?limit=20",
      headers,
    });
    expect(audits.statusCode).toBe(200);
    expect(audits.headers["cache-control"]).toBe("no-store");
    expect(audits.body).not.toContain(NORMAL_USER_ID);
    const events = audits.json<{
      events: { action: string; object_type: string; object_id: string | null }[];
    }>().events;
    expect(events.map((e) => e.action)).toEqual([
      "admin.venue.status_changed",
      "admin.venue.status_changed",
      "admin.venue.created",
      "admin.user.status_changed",
    ]);
    expect(events.find((e) => e.object_type === "user")?.object_id).toBe(
      pseudonymOf(NORMAL_USER_ID),
    );

    const metricsText = (await api.app.inject({ method: "GET", url: "/metrics" })).body;
    expect(metricsText).toContain('serendipity_admin_actions_total{action="user_status_change"} 1');
    expect(metricsText).toContain('serendipity_admin_actions_total{action="venue_create"} 1');
    expect(metricsText).toContain(
      'serendipity_admin_actions_total{action="venue_status_change"} 2',
    );
  });
});
