// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { DATE_STATES } from "@serendipity/domain";
import { ACCOUNT_STATES } from "@serendipity/identity";
import { REPORT_STATES } from "@serendipity/safety";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminApiClient, FORBIDDEN_ADMIN_MESSAGE } from "./api.js";
import type {
  AdminAnalyticsResponse,
  AdminAuditEventWireItem,
  AdminOverviewResponse,
  AdminUserWireItem,
  AdminVenueWireItem,
} from "./api.js";
import {
  SESSION_STORAGE_KEY,
  loadOperatorSession,
  saveOperatorSession,
  scrubPersistentStorage,
  startIdleWatch,
} from "./auth.js";
import type { OperatorSession } from "./auth.js";
import { resolveAdminConfig, validateApiBaseUrl } from "./config.js";
import { initAdminConsole } from "./main.js";
import {
  ACCOUNT_STATUSES,
  CURATED_PERSONAL_AURAS,
  DATE_FILTER_OPTIONS,
  SAFE_VENUE_CATEGORIES,
  SUPPORTED_REGIONS,
  addPartnerVenue,
  applyOpsCommand,
  createInitialAdminState,
  formatAuditLogCsv,
  formatAuraLabel,
  formatMinorCurrency,
  safeVenueCategoryLabel,
  validateLiveVenueInput,
} from "./state.js";

const INDEX_HTML_PATH = resolve(import.meta.dirname, "../index.html");
const STYLES_CSS_PATH = resolve(import.meta.dirname, "./styles.css");
const INDEX_HTML = readFileSync(INDEX_HTML_PATH, "utf8");
const STYLES_CSS = readFileSync(STYLES_CSS_PATH, "utf8");

function mountAdminDom(): void {
  window.__SERENDIP_ADMIN_NO_AUTOBOOT__ = true;
  const parser = new DOMParser();
  const parsed = parser.parseFromString(INDEX_HTML, "text/html");
  document.documentElement.setAttribute("data-theme", "light");
  document.body.replaceChildren(...Array.from(parsed.body.childNodes));
  window.localStorage.clear();
  window.sessionStorage.clear();
}

function sampleOverview(openReports = 1): AdminOverviewResponse {
  return {
    generated_at: "2026-12-20T16:00:00.000Z",
    readiness: {
      status: "ready",
      checks: { process: "running", database: "ok", migrations: "ok" },
      migrations: { pending: 0, newer: 0 },
    },
    users: { total: 420, active: 390, paused: 22, suspended: 3, verified: 405 },
    dates_by_state: { INVITED: 4, PAYMENT_PENDING: 2, CONFIRMED: 5, CHECKIN_PARTIAL: 1 },
    active_dates_total: 12,
    safety_reports: {
      open: openReports,
      high_risk_open: openReports,
      under_review: 0,
      actioned: 4,
      dismissed: 2,
      overturned: 0,
    },
    payments: { paid_orders: 18, pending_refunds: 0 },
    venues: { active: 6, total: 7 },
    soulmate_intelligence: {
      memory_profiles_active: 312,
      episodic_outcomes_total: 148,
      preference_divergences_detected: 47,
    },
  };
}

function sampleAnalytics(windowDays = 7): AdminAnalyticsResponse {
  return {
    window_days: windowDays,
    generated_at: "2026-12-20T16:00:00.000Z",
    funnel: {
      skill_md_fetched: 510,
      pair_codes_created: 340,
      onboarding_completed: 295,
      match_ready_users: 268,
      dates_arranged: 96,
      dates_checked_in: 84,
      mutual_connections: 62,
      contacts_swapped: 54,
    },
    channels: {
      agent_pair: 148,
      agent_register: 79,
      web_json_paste: 48,
      claim_code: 20,
    },
    daily_series: [
      { date: "2026-12-14", onboarded: 32, dates_arranged: 10, checked_in: 8, mutuals: 6 },
      { date: "2026-12-15", onboarded: 38, dates_arranged: 12, checked_in: 11, mutuals: 8 },
      { date: "2026-12-16", onboarded: 41, dates_arranged: 14, checked_in: 12, mutuals: 9 },
      { date: "2026-12-17", onboarded: 44, dates_arranged: 15, checked_in: 13, mutuals: 10 },
      { date: "2026-12-18", onboarded: 46, dates_arranged: 16, checked_in: 14, mutuals: 11 },
      { date: "2026-12-19", onboarded: 50, dates_arranged: 15, checked_in: 14, mutuals: 9 },
      { date: "2026-12-20", onboarded: 44, dates_arranged: 14, checked_in: 12, mutuals: 9 },
    ],
    corridors: [
      {
        region: "US_SV",
        active_users: 215,
        match_ready_users: 148,
        active_venues: 8,
        active_dates: 7,
      },
      {
        region: "US_SF",
        active_users: 175,
        match_ready_users: 120,
        active_venues: 8,
        active_dates: 5,
      },
    ],
    auras: [
      { aura_id: "coastal_mist", count: 64 },
      { aura_id: "alpine_sage", count: 52 },
      { aura_id: "warm_linen", count: 47 },
      { aura_id: "dusk_iris", count: 38 },
    ],
    neighborhoods: [
      { neighborhood: "Downtown Palo Alto", region: "US_SV", venues_count: 3, active_dates: 4 },
      { neighborhood: "Hayes Valley", region: "US_SF", venues_count: 3, active_dates: 3 },
      { neighborhood: "Mountain View", region: "US_SV", venues_count: 2, active_dates: 2 },
    ],
  };
}

describe("apps/admin production configuration, Gallery Ivory palette & default token auth tab", () => {
  it("contains zero hardcoded localhost or 127.0.0.1 URLs, uses Gallery Ivory #faf8f5, and sets Operator Access Token as default active login tab", () => {
    expect(INDEX_HTML).not.toMatch(/127\.0\.0\.1|localhost/i);
    expect(INDEX_HTML).toContain('content="noindex, nofollow, noarchive"');
    expect(INDEX_HTML).toContain('<meta name="theme-color" content="#faf8f5" />');
    expect(INDEX_HTML).not.toContain("#fff7f8");
    expect(STYLES_CSS).toContain("--bg: #faf8f5;");
    expect(STYLES_CSS).not.toContain("#fff7f8");

    const doc = new DOMParser().parseFromString(INDEX_HTML, "text/html");
    expect(doc.querySelectorAll("style")).toHaveLength(0);
    expect(doc.querySelectorAll("[style]")).toHaveLength(0);

    const tokenTab = doc.getElementById("auth-tab-token");
    const otpTab = doc.getElementById("auth-tab-otp");
    const tokenForm = doc.getElementById("auth-form-token");
    const otpForm = doc.getElementById("auth-form-otp");
    expect(tokenTab?.classList.contains("is-active")).toBe(true);
    expect(tokenTab?.getAttribute("aria-selected")).toBe("true");
    expect(otpTab?.classList.contains("is-active")).toBe(false);
    expect(otpTab?.getAttribute("aria-selected")).toBe("false");
    expect(tokenForm?.hasAttribute("hidden")).toBe(false);
    expect(otpForm?.hasAttribute("hidden")).toBe(true);

    // Venue modal defaults to Palo Alto / Silicon Valley coordinates (37.4448, -122.1617)
    expect((doc.getElementById("venue-lat") as HTMLInputElement | null)?.value).toBe("37.4448");
    expect((doc.getElementById("venue-lng") as HTMLInputElement | null)?.value).toBe("-122.1617");
  });

  it("defaults to relative /api proxy and strips loopback links on deployed HTTPS origins", () => {
    const prodLoc = { protocol: "https:", hostname: "ops.meetserendip.com" };
    const cfg = resolveAdminConfig(
      {
        VITE_API_BASE_URL: "http://127.0.0.1:4000",
        VITE_PUBLIC_WEB_URL: "https://meetserendip.com",
        VITE_MOBILE_PREVIEW_URL: "http://127.0.0.1:8081",
      },
      prodLoc,
    );

    expect(cfg.appEnv).toBe("prod");
    expect(cfg.isLoopbackHost).toBe(false);
    expect(cfg.apiBaseUrl).toBe("/api");
    expect(cfg.publicWebsiteUrl).toBe("https://meetserendip.com/");
    expect(cfg.mobilePreviewUrl).toBeNull();
  });

  it("blocks plaintext http:// and embedded credentials when running over HTTPS", () => {
    const prodLoc = { protocol: "https:", hostname: "ops.meetserendip.com" };
    expect(validateApiBaseUrl("/api/", prodLoc)).toEqual({ ok: true, normalized: "/api" });
    expect(validateApiBaseUrl("https://api.meetserendip.com/", prodLoc)).toEqual({
      ok: true,
      normalized: "https://api.meetserendip.com",
    });
    expect(validateApiBaseUrl("http://api.meetserendip.com", prodLoc).ok).toBe(false);
    expect(validateApiBaseUrl("//evil.example.com/api", prodLoc).ok).toBe(false);
    expect(validateApiBaseUrl("https://user:pass@api.meetserendip.com", prodLoc).ok).toBe(false);
  });
});

describe("apps/admin domain parity, double-action gates & CSV export hardening", () => {
  it("uses only valid @serendipity/domain DateState, @serendipity/identity AccountState, and @serendipity/safety ReportState values", () => {
    const validDates = new Set<string>(DATE_STATES);
    for (const filter of DATE_FILTER_OPTIONS) {
      if (filter !== "ALL") {
        expect(validDates.has(filter)).toBe(true);
      }
    }

    const initial = createInitialAdminState();
    for (const row of initial.dates) {
      expect(validDates.has(row.status)).toBe(true);
    }

    expect(ACCOUNT_STATUSES).toEqual(ACCOUNT_STATES);
    const validReports = new Set<string>(REPORT_STATES);
    for (const ticket of initial.safety) {
      expect(validReports.has(ticket.status)).toBe(true);
    }
    expect(SUPPORTED_REGIONS).toEqual([
      "US_SV",
      "US_SF",
      "US_NYC",
      "US_SEA",
      "US_BOS",
      "US_LA",
      "CA_TOR",
      "CA_VAN",
    ]);
    for (const aura of CURATED_PERSONAL_AURAS) {
      expect(formatAuraLabel(aura)).toBeTruthy();
    }
  });

  it("formats USD, CAD, and CNY minor currency units, labels SafeVenueCategory, and validates live venue input", () => {
    expect(formatMinorCurrency(4200, "USD")).toBe("$42.00");
    expect(formatMinorCurrency(4450, "CAD")).toBe("CA$44.50");
    expect(formatMinorCurrency(8800, "CNY")).toBe("¥88.00");
    for (const cat of SAFE_VENUE_CATEGORIES) {
      expect(safeVenueCategoryLabel(cat)).toBeTruthy();
    }

    const invalidReason = validateLiveVenueInput({
      name: "Books Inc. Palo Alto",
      region: "US_SV",
      neighborhood: "Downtown Palo Alto",
      address: "317 University Ave",
      category: "bookstore_cafe",
      latitude: 37.4448,
      longitude: -122.1617,
      priceMajor: 38,
      currency: "USD",
      dietaryRaw: "Vegan, Oat Milk",
      reason: "short",
    });
    expect(invalidReason.ok).toBe(false);

    const validVenue = validateLiveVenueInput({
      name: "Books Inc. Palo Alto",
      region: "US_SV",
      neighborhood: "Downtown Palo Alto",
      address: "317 University Ave",
      category: "bookstore_cafe",
      latitude: 37.4448,
      longitude: -122.1617,
      priceMajor: 38,
      currency: "USD",
      dietaryRaw: "Vegan, Oat Milk",
      reason: "Onboarded verified Palo Alto bookstore café in safe hours",
    });
    expect(validVenue.ok).toBe(true);
    if (validVenue.ok) {
      expect(validVenue.payload.amount_minor).toBe(3800);
      expect(validVenue.payload.accommodates).toEqual(["Vegan", "Oat Milk"]);
    }
  });

  it("enforces >= 8 char audit reasons, confirmation tokens, and neutralizes CSV formula injection", () => {
    const state = createInitialAdminState();

    // < 8 char audit reason fails
    const shortReason = applyOpsCommand(state, {
      command: { kind: "date_action", dateId: "DT-9412", action: "cancel_and_refund" },
      reason: "short",
      typedToken: "DT-9412",
      acknowledgedRunbook: true,
      operatorId: "op-1",
      nowIso: "2026-12-20T00:00:00.000Z",
    });
    expect(shortReason.ok).toBe(false);

    // Mismatched confirmation token fails
    const badToken = applyOpsCommand(state, {
      command: { kind: "date_action", dateId: "DT-9412", action: "cancel_and_refund" },
      reason: "Partner café espresso machine outage",
      typedToken: "WRONG-ID",
      acknowledgedRunbook: true,
      operatorId: "op-1",
      nowIso: "2026-12-20T00:00:00.000Z",
    });
    expect(badToken.ok).toBe(false);

    // Valid double-confirmed operation succeeds and exports CSV safely
    const valid = applyOpsCommand(state, {
      command: { kind: "date_action", dateId: "DT-9412", action: "cancel_and_refund" },
      reason: '=CMD|" /C calc"!A0 "quoted"',
      typedToken: "DT-9412",
      acknowledgedRunbook: true,
      operatorId: "op-1",
      nowIso: "2026-12-20T00:00:00.000Z",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      const csv = formatAuditLogCsv(valid.state.auditLog);
      expect(csv).toContain("audit_id,timestamp_utc,operator_id,action");
      // Formula prefix `=` must be neutralized with leading single quote and quotes doubled
      expect(csv).toContain('"\'=CMD|"" /C calc""!A0 ""quoted"""');
    }
  });
});

describe("apps/admin RBAC /v1/admin/* client, 403 gate & session hygiene", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("isolates tokens to sessionStorage, scrubs localStorage, and auto-locks on inactivity", () => {
    window.localStorage.setItem("access_token", "leaked");
    window.localStorage.setItem(SESSION_STORAGE_KEY, "leaked-session");
    scrubPersistentStorage(window.localStorage);
    expect(window.localStorage.getItem("access_token")).toBeNull();
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();

    const now = 1_700_000_000_000;
    const devSession: OperatorSession = {
      operatorId: "local-dev",
      mode: "dev_preview",
      accessToken: null,
      accessExpiresAtMs: now + 60_000,
      refreshToken: null,
      refreshExpiresAtMs: 0,
      authenticatedAtMs: now,
    };
    saveOperatorSession(window.sessionStorage, devSession);
    expect(loadOperatorSession(window.sessionStorage, now, true)?.mode).toBe("dev_preview");
    expect(loadOperatorSession(window.sessionStorage, now, false)).toBeNull();

    vi.useFakeTimers();
    let locked = false;
    const handle = startIdleWatch(
      window,
      () => {
        locked = true;
      },
      5_000,
    );
    vi.advanceTimersByTime(4_000);
    handle.touch();
    vi.advanceTimersByTime(4_000);
    expect(locked).toBe(false);
    vi.advanceTimersByTime(1_500);
    expect(locked).toBe(true);
    handle.dispose();
  });

  it("rejects non-staff C-end OTP logins with 403 Forbidden message, revokes session, and clears storage", async () => {
    const seenUrls: string[] = [];
    let currentSession: OperatorSession | null = null;

    const mockFetch: typeof fetch = (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seenUrls.push(url);

      if (url === "/api/v1/auth/session") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user_id: "usr-regular-cend",
              new_account: false,
              access_token: "sa_regular_user_token_123456",
              access_expires_at: "2026-12-20T01:00:00.000Z",
              refresh_token: "sr_regular_user_refresh_123456",
              refresh_expires_at: "2026-12-27T01:00:00.000Z",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }

      if (url === "/api/v1/admin/me") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: "about:blank",
              title: "Not allowed",
              status: 403,
              code: "forbidden",
              trace_id: "tr-forbidden-1",
            }),
            { status: 403, headers: { "content-type": "application/problem+json" } },
          ),
        );
      }

      return Promise.resolve(new Response(null, { status: 204 }));
    };

    const client = new AdminApiClient({
      getBaseUrl: () => "/api",
      getSession: () => currentSession,
      onSessionUpdated: (next) => {
        currentSession = next;
      },
      fetchImpl: mockFetch,
    });

    await expect(client.signInWithOtp("+14155550100", "123456")).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
      message: "This account does not have operator console permissions (403 Forbidden).",
      traceId: "tr-forbidden-1",
    });
    expect(FORBIDDEN_ADMIN_MESSAGE).toBe(
      "This account does not have operator console permissions (403 Forbidden).",
    );
    expect(currentSession).toBeNull();
    expect(seenUrls).toEqual(["/api/v1/auth/session", "/api/v1/admin/me", "/api/v1/auth/logout"]);
  });

  it("sends CORS-allowlisted headers including Idempotency-Key across all /v1/admin/* endpoints and parses RFC 9457 errors", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let currentSession: OperatorSession | null = null;
    const corsAllowedHeaders = new Set([
      "accept",
      "content-type",
      "authorization",
      "x-request-id",
      "traceparent",
      "idempotency-key",
    ]);

    const mockFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init: init ?? {} });

      if (url === "/api/v1/auth/code") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              type: "about:blank",
              title: "Too many requests",
              status: 429,
              code: "rate_limited",
              detail: "Too many codes requested. Try again later.",
              trace_id: "trace-429-abc",
            }),
            {
              status: 429,
              headers: {
                "content-type": "application/problem+json; charset=utf-8",
                "retry-after": "45",
              },
            },
          ),
        );
      }
      if (url === "/api/v1/admin/me") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              operator_id: "op_112233445566",
              auth_mode: "operator_token",
              server_time: "2026-12-20T16:00:00.000Z",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/analytics?days=7") {
        return Promise.resolve(
          new Response(JSON.stringify(sampleAnalytics(7)), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url === "/api/v1/admin/users?limit=100&status=active") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              users: [
                {
                  id: "00000000-0000-4000-8000-000000000011",
                  user_ref: "usr_a1b2c3d4e5",
                  status: "active",
                  region: "US_SV",
                  onboarding_channel: "agent_pair",
                  personal_aura: "coastal_mist",
                  age_verified: true,
                  match_ready: true,
                  dates_count: 3,
                  created_at: "2026-12-19T12:00:00.000Z",
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/users/00000000-0000-4000-8000-000000000011/status") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: {
                id: "00000000-0000-4000-8000-000000000011",
                user_ref: "usr_a1b2c3d4e5",
                status: "paused",
                region: "US_SV",
                onboarding_channel: "agent_pair",
                personal_aura: "coastal_mist",
                age_verified: true,
                match_ready: false,
                dates_count: 3,
                created_at: "2026-12-19T12:00:00.000Z",
              },
              audit_recorded: true,
              operator_id: "op_112233445566",
              trace_id: "tr-user-status-1",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/venues" && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              venue: {
                id: "vn-created-1",
                name: "Books Inc. Palo Alto",
                region: "US_SV",
                category: "bookstore_cafe",
                neighborhood: "Downtown Palo Alto",
                address: "317 University Ave, Palo Alto, CA",
                latitude: 37.4448,
                longitude: -122.1617,
                is_public_space: true,
                safe_hours_window: "10:00-21:30",
                status: "active",
                active: true,
                amount_minor: 3800,
                currency: "USD",
                scheduled_dates_count: 0,
              },
              audit_recorded: true,
              operator_id: "op_112233445566",
              trace_id: "tr-venue-create-1",
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/venues/vn-created-1/status") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              venue: {
                id: "vn-created-1",
                name: "Books Inc. Palo Alto",
                region: "US_SV",
                category: "bookstore_cafe",
                neighborhood: "Downtown Palo Alto",
                is_public_space: true,
                safe_hours_window: "10:00-21:30",
                status: "suspended",
                active: false,
                amount_minor: 3800,
                currency: "USD",
                scheduled_dates_count: 0,
              },
              audit_recorded: true,
              operator_id: "op_112233445566",
              trace_id: "tr-venue-status-1",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/audit-events?limit=50") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              events: [
                {
                  id: "9001",
                  at: "2026-12-20T16:05:00.000Z",
                  actor_type: "staff",
                  actor_ref: "op_112233445566",
                  action: "admin.venue.created",
                  object_type: "venue",
                  object_id: "vn-created-1",
                  metadata: {
                    name: "Books Inc. Palo Alto",
                    region: "US_SV",
                    reason: "Onboarded verified Palo Alto bookstore café",
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/reports/rep-1/resolve") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              report: {
                id: "rep-1",
                date_id: "dt-1",
                reporter_ref: "usr_aaaaaaaaaa",
                subject_ref: "usr_bbbbbbbbbb",
                category: "harassment",
                risk: "standard",
                status: "actioned",
                review_stage: "resolved",
                decision: "suspend",
                effect: { account_suspended: true, match_hold_active: false },
                created_at: "2026-12-20T15:00:00.000Z",
                decided_at: "2026-12-20T16:00:00.000Z",
              },
              audit_recorded: true,
              operator_id: "op_112233445566",
              trace_id: "tr-resolve-1",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/dates/dt-2/force-majeure") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              date_id: "dt-2",
              date_state: "CANCELLED_REFUND_PENDING",
              refunded_orders: 2,
              total_refund_minor: 8400,
              percentage: 100,
              tier: "full_force_majeure",
              audit_recorded: true,
              operator_id: "op_112233445566",
              trace_id: "tr-fm-2",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    };

    const client = new AdminApiClient({
      getBaseUrl: () => "/api",
      getSession: () => currentSession,
      onSessionUpdated: (next) => {
        currentSession = next;
      },
      fetchImpl: mockFetch,
    });

    await expect(client.requestOtpCode("+14155550101")).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
      retryAfterSeconds: 45,
      traceId: "trace-429-abc",
    });

    const verified = await client.verifyBearerToken("op_secret_token_at_least_32_bytes_long_001");
    expect(verified.operatorId).toBe("op_112233445566");

    const analytics = await client.getAnalytics(7);
    expect(analytics.funnel.skill_md_fetched).toBe(510);

    const users = await client.listUsers({ limit: 100, status: "active" });
    expect(users.users[0]?.user_ref).toBe("usr_a1b2c3d4e5");

    const updatedUser = await client.updateUserStatus("00000000-0000-4000-8000-000000000011", {
      status: "paused",
      reason: "Temporary member hold per support ticket",
    });
    expect(updatedUser.user.status).toBe("paused");

    const createdVenue = await client.createVenue({
      name: "Books Inc. Palo Alto",
      region: "US_SV",
      neighborhood: "Downtown Palo Alto",
      address: "317 University Ave, Palo Alto, CA",
      category: "bookstore_cafe",
      latitude: 37.4448,
      longitude: -122.1617,
      amount_minor: 3800,
      currency: "USD",
      accommodates: ["Vegan"],
      reason: "Onboarded verified Palo Alto bookstore café",
    });
    expect(createdVenue.venue.region).toBe("US_SV");

    const suspendedVenue = await client.updateVenueStatus("vn-created-1", {
      status: "suspended",
      reason: "Temporary renovation closure this week",
    });
    expect(suspendedVenue.venue.status).toBe("suspended");

    const auditEvents = await client.listAuditEvents(50);
    expect(auditEvents.events[0]?.action).toBe("admin.venue.created");

    const resolved = await client.resolveReport("rep-1", {
      decision: "uphold",
      reason: "Confirmed severe harassment violation",
    });
    expect(resolved.report.status).toBe("actioned");

    const fm = await client.triggerForceMajeure("dt-2", {
      reason: "Partner café power outage in Hayes Valley",
    });
    expect(fm.percentage).toBe(100);
    expect(fm.refunded_orders).toBe(2);

    for (const c of calls) {
      expect(c.init.credentials).toBe("omit");
      const headers = c.init.headers as Record<string, string>;
      for (const h of Object.keys(headers)) {
        expect(corsAllowedHeaders.has(h.toLowerCase())).toBe(true);
      }
    }
    const postCallsWithIdempotency = calls.filter((c) => c.init.method === "POST").slice(1);
    for (const postCall of postCallsWithIdempotency) {
      const headers = postCall.init.headers as Record<string, string>;
      expect(headers["Idempotency-Key"]).toBeTruthy();
    }
  });
});

describe("apps/admin live RBAC hydration across all 6 new endpoints, keyboard shortcuts, auto-refresh & XSS/CSP safety", () => {
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });

  it("unlocks via default Operator Access Token tab, renders live analytics/users/venues/audit-events, executes live user/venue/report mutations, exports live audit CSV, and renders zero inline styles", async () => {
    mountAdminDom();

    let overviewFetches = 0;
    let reportResolved = false;
    const requestedAnalyticsWindows: number[] = [];

    const liveUsers: AdminUserWireItem[] = [
      {
        id: "00000000-0000-4000-8000-000000000101",
        user_ref: "usr_sv11223344",
        status: "active",
        region: "US_SV",
        onboarding_channel: "agent_pair",
        personal_aura: "coastal_mist",
        age_verified: true,
        match_ready: true,
        dates_count: 5,
        created_at: "2026-12-18T18:00:00.000Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000102",
        user_ref: "usr_sf55667788",
        status: "paused",
        region: "US_SF",
        onboarding_channel: "web_json_paste",
        personal_aura: "alpine_sage",
        age_verified: true,
        match_ready: false,
        dates_count: 2,
        created_at: "2026-12-19T18:00:00.000Z",
      },
    ];

    const liveVenues: AdminVenueWireItem[] = [
      {
        id: "vn-live-01",
        name: "Sightglass Coffee",
        region: "US_SF",
        category: "public_cafe",
        neighborhood: "SoMa",
        address: "270 7th St, San Francisco, CA",
        is_public_space: true,
        safe_hours_window: "10:00-21:30",
        status: "active",
        active: true,
        amount_minor: 8800,
        currency: "CNY",
        scheduled_dates_count: 3,
      },
    ];

    const liveAuditEvents: AdminAuditEventWireItem[] = [
      {
        id: "evt-8001",
        at: "2026-12-20T15:45:00.000Z",
        actor_type: "staff",
        actor_ref: "op_99887766",
        action: "admin.system.boot_check",
        object_type: "system",
        object_id: "bay-area-corridor",
        metadata: {
          corridors: "US_SV,US_SF",
          reason: "Initial shift readiness audit check",
        },
      },
    ];

    const mockFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      const parsedBody =
        typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

      if (url === "/api/v1/admin/me") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              operator_id: "op_99887766",
              auth_mode: "operator_token",
              server_time: "2026-12-20T16:00:00.000Z",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/overview") {
        overviewFetches += 1;
        return Promise.resolve(
          new Response(JSON.stringify(sampleOverview(reportResolved ? 0 : 1)), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.startsWith("/api/v1/admin/analytics")) {
        const match = /days=(\d+)/.exec(url);
        const days = match?.[1] !== undefined ? Number(match[1]) : 7;
        requestedAnalyticsWindows.push(days);
        return Promise.resolve(
          new Response(JSON.stringify(sampleAnalytics(days)), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.startsWith("/api/v1/admin/users") && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify({ users: liveUsers }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (
        url === "/api/v1/admin/users/00000000-0000-4000-8000-000000000101/status" &&
        method === "POST"
      ) {
        const nextStatus = parsedBody["status"] as "active" | "paused" | "suspended";
        const reason = typeof parsedBody["reason"] === "string" ? parsedBody["reason"] : "";
        const target = liveUsers[0];
        if (target === undefined) {
          return Promise.resolve(new Response(null, { status: 404 }));
        }
        const updated: AdminUserWireItem = {
          ...target,
          status: nextStatus,
          match_ready: nextStatus === "active",
        };
        liveUsers[0] = updated;
        liveAuditEvents.unshift({
          id: `evt-${String(8001 + liveAuditEvents.length)}`,
          at: "2026-12-20T16:02:00.000Z",
          actor_type: "staff",
          actor_ref: "op_99887766",
          action: "admin.user.status_changed",
          object_type: "user",
          object_id: updated.user_ref,
          metadata: { status: nextStatus, reason, trace_id: "tr-user-mut-1" },
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: updated,
              audit_recorded: true,
              operator_id: "op_99887766",
              trace_id: "tr-user-mut-1",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/venues" && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify({ venues: liveVenues }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url === "/api/v1/admin/venues" && method === "POST") {
        const created: AdminVenueWireItem = {
          id: "vn-palo-alto-01",
          name: typeof parsedBody["name"] === "string" ? parsedBody["name"] : "",
          region: typeof parsedBody["region"] === "string" ? parsedBody["region"] : "US_SV",
          category: parsedBody["category"] as "bookstore_cafe",
          neighborhood:
            typeof parsedBody["neighborhood"] === "string" ? parsedBody["neighborhood"] : "",
          address: typeof parsedBody["address"] === "string" ? parsedBody["address"] : "",
          latitude: Number(parsedBody["latitude"]),
          longitude: Number(parsedBody["longitude"]),
          accommodates: (parsedBody["accommodates"] as string[] | undefined) ?? [],
          is_public_space: true,
          safe_hours_window: "10:00-21:30",
          status: "active",
          active: true,
          amount_minor: Number(parsedBody["amount_minor"] ?? 4200),
          currency: typeof parsedBody["currency"] === "string" ? parsedBody["currency"] : "USD",
          scheduled_dates_count: 0,
        };
        liveVenues.unshift(created);
        liveAuditEvents.unshift({
          id: `evt-${String(8001 + liveAuditEvents.length)}`,
          at: "2026-12-20T16:03:00.000Z",
          actor_type: "staff",
          actor_ref: "op_99887766",
          action: "admin.venue.created",
          object_type: "venue",
          object_id: created.id,
          metadata: {
            name: created.name,
            region: created.region,
            reason: typeof parsedBody["reason"] === "string" ? parsedBody["reason"] : "",
            trace_id: "tr-venue-new-1",
          },
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              venue: created,
              audit_recorded: true,
              operator_id: "op_99887766",
              trace_id: "tr-venue-new-1",
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/venues/vn-live-01/status" && method === "POST") {
        const nextStatus = parsedBody["status"] as "active" | "suspended" | "closed";
        const idx = liveVenues.findIndex((v) => v.id === "vn-live-01");
        const current = liveVenues[idx];
        if (current === undefined) {
          return Promise.resolve(new Response(null, { status: 404 }));
        }
        const updated: AdminVenueWireItem = {
          ...current,
          status: nextStatus,
          active: nextStatus === "active",
        };
        liveVenues[idx] = updated;
        liveAuditEvents.unshift({
          id: `evt-${String(8001 + liveAuditEvents.length)}`,
          at: "2026-12-20T16:04:00.000Z",
          actor_type: "staff",
          actor_ref: "op_99887766",
          action: "admin.venue.status_changed",
          object_type: "venue",
          object_id: updated.id,
          metadata: {
            status: nextStatus,
            reason: typeof parsedBody["reason"] === "string" ? parsedBody["reason"] : "",
            trace_id: "tr-venue-toggle-1",
          },
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              venue: updated,
              audit_recorded: true,
              operator_id: "op_99887766",
              trace_id: "tr-venue-toggle-1",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/reports") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              reports: [
                {
                  id: "rep-live-101",
                  date_id: "dt-live-501",
                  reporter_ref: "usr_1111111111",
                  subject_ref: "usr_2222222222",
                  category: "threat_or_violence",
                  risk: "high",
                  status: reportResolved ? "actioned" : "open",
                  review_stage: reportResolved ? "resolved" : "open",
                  decision: reportResolved ? "suspend" : null,
                  effect: { account_suspended: reportResolved, match_hold_active: !reportResolved },
                  created_at: "2026-12-20T15:30:00.000Z",
                  decided_at: reportResolved ? "2026-12-20T16:01:00.000Z" : null,
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/reports/rep-live-101/resolve") {
        reportResolved = true;
        liveAuditEvents.unshift({
          id: `evt-${String(8001 + liveAuditEvents.length)}`,
          at: "2026-12-20T16:01:00.000Z",
          actor_type: "staff",
          actor_ref: "op_99887766",
          action: "admin.report.resolved",
          object_type: "report",
          object_id: "rep-live-101",
          metadata: {
            decision: "suspend",
            reason: typeof parsedBody["reason"] === "string" ? parsedBody["reason"] : "",
            trace_id: "tr-live-resolve-101",
          },
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              report: {
                id: "rep-live-101",
                date_id: "dt-live-501",
                reporter_ref: "usr_1111111111",
                subject_ref: "usr_2222222222",
                category: "threat_or_violence",
                risk: "high",
                status: "actioned",
                review_stage: "resolved",
                decision: "suspend",
                effect: { account_suspended: true, match_hold_active: false },
                created_at: "2026-12-20T15:30:00.000Z",
                decided_at: "2026-12-20T16:01:00.000Z",
              },
              audit_recorded: true,
              operator_id: "op_99887766",
              trace_id: "tr-live-resolve-101",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/dates") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              dates: [
                {
                  id: "dt-live-501",
                  party_a_ref: "usr_1111111111",
                  party_b_ref: "usr_2222222222",
                  venue_name: 'Ritual Coffee <img src=x onerror="window.__xss=1">',
                  venue_category: "bookstore_cafe",
                  is_public_space: true,
                  safe_hours_verified: true,
                  scheduled_at: "2026-12-21T02:30:00.000Z",
                  ends_at: "2026-12-21T04:00:00.000Z",
                  date_state: "CONFIRMED",
                  amount_minor: 4400,
                  currency: "CAD",
                  payments: { paid_count: 2, refunded_count: 0 },
                  checkins: { checked_in_count: 1, revealed: false },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url.startsWith("/api/v1/admin/audit-events")) {
        return Promise.resolve(
          new Response(JSON.stringify({ events: liveAuditEvents }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }

      return Promise.resolve(new Response(null, { status: 204 }));
    };

    const controller = initAdminConsole({
      fetchImpl: mockFetch,
      locationOverride: { protocol: "https:", hostname: "ops.meetserendip.com" },
      envOverride: { VITE_APP_ENV: "prod" },
      autoRefreshIntervalMs: 1_000,
    });

    // Unlock via default active Operator Access Token tab (#auth-form-token)
    expect((document.getElementById("auth-form-token") as HTMLFormElement).hidden).toBe(false);
    expect((document.getElementById("auth-form-otp") as HTMLFormElement).hidden).toBe(true);
    (document.getElementById("auth-bearer-token") as HTMLInputElement).value =
      "op_live_production_bearer_token_99887766";
    (document.getElementById("auth-form-token") as HTMLFormElement).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );

    await vi.waitFor(() => {
      expect(controller.getState().liveOverview?.users.verified).toBe(405);
      expect(controller.getState().liveAnalytics?.funnel.skill_md_fetched).toBe(510);
    });

    // Verify Overview: Funnel, Channels, Curated Personal Auras, 7-Day Daily Series & US_SV / US_SF Corridors
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(document.querySelectorAll("[style]")).toHaveLength(0);
    const funnelText = document.getElementById("funnel-list")?.textContent ?? "";
    expect(funnelText).toContain("Skill.md Fetched");
    expect(funnelText).toContain("510");
    expect(funnelText).toContain("Contacts Swapped");
    expect(funnelText).toContain("54");

    const channelText = document.getElementById("channel-list")?.textContent ?? "";
    expect(channelText).toContain("1-Line Agent Pair");
    expect(channelText).toContain("148");
    expect(channelText).toContain("Web AI JSON Paste");

    const auraText = document.getElementById("aura-list")?.textContent ?? "";
    expect(auraText).toContain("Coastal Mist · 64");
    expect(auraText).toContain("Alpine Sage · 52");

    const corridorText = document.getElementById("corridor-list")?.textContent ?? "";
    expect(corridorText).toContain("US_SV · Silicon Valley");
    expect(corridorText).toContain("US_SF · San Francisco");

    const hoodText = document.getElementById("hood-list")?.textContent ?? "";
    expect(hoodText).toContain("Downtown Palo Alto · US_SV");

    expect(document.querySelectorAll("#weekly-chart svg rect.bar-fill-onboarded").length).toBe(7);

    // Switch analytics window pill to 14 Days -> triggers GET /v1/admin/analytics?days=14
    const pill14 = Array.from(
      document.querySelectorAll<HTMLButtonElement>("#analytics-window-pills button"),
    ).find((b) => b.getAttribute("data-days") === "14");
    pill14?.click();
    await vi.waitFor(() => {
      expect(requestedAnalyticsWindows).toContain(14);
      expect(controller.getState().liveAnalytics?.window_days).toBe(14);
    });

    // Verify Users (Privacy-Safe) live DB hydration & POST /v1/admin/users/:id/status mutation
    const usersText = document.getElementById("users-tbody")?.textContent ?? "";
    expect(usersText).toContain("usr_sv11223344");
    expect(usersText).toContain("US_SV");
    expect(usersText).toContain("Coastal Mist");
    expect(usersText).toContain("Match Ready");

    const pauseUserBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>("#users-tbody button"),
    ).find((b) => b.textContent === "Pause");
    expect(pauseUserBtn).toBeDefined();
    pauseUserBtn?.click();

    expect(document.getElementById("confirm-modal")?.hidden).toBe(false);
    (document.getElementById("confirm-reason") as HTMLTextAreaElement).value =
      "Member requested temporary travel pause on matching";
    (document.getElementById("confirm-form") as HTMLFormElement).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );

    await vi.waitFor(() => {
      expect(controller.getState().users[0]?.accountStatus).toBe("paused");
    });

    // Verify + Add Venue live POST /v1/admin/venues
    const addVenueBtn = document.getElementById("open-venue-modal") as HTMLButtonElement;
    expect(addVenueBtn.hidden).toBe(false);
    addVenueBtn.click();
    expect(document.getElementById("venue-modal")?.hidden).toBe(false);

    (document.getElementById("venue-region") as HTMLSelectElement).value = "US_SV";
    (document.getElementById("venue-name") as HTMLInputElement).value = "Books Inc. Palo Alto";
    (document.getElementById("venue-hood") as HTMLInputElement).value = "Downtown Palo Alto";
    (document.getElementById("venue-address") as HTMLInputElement).value =
      "317 University Ave, Palo Alto, CA";
    (document.getElementById("venue-category") as HTMLSelectElement).value = "bookstore_cafe";
    (document.getElementById("venue-price") as HTMLInputElement).value = "38";
    (document.getElementById("venue-reason") as HTMLInputElement).value =
      "Verified independent bookstore café in Palo Alto safe hours";
    (document.getElementById("venue-form") as HTMLFormElement).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );

    await vi.waitFor(() => {
      expect(controller.getState().venues.some((v) => v.name === "Books Inc. Palo Alto")).toBe(
        true,
      );
    });

    // Verify Venue Suspend via POST /v1/admin/venues/:id/status
    const suspendSightglassBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>("#venue-grid .venue-card button"),
    ).find((b) => b.closest(".venue-card")?.textContent.includes("Sightglass Coffee"));
    expect(suspendSightglassBtn?.textContent).toBe("Suspend Venue");
    suspendSightglassBtn?.click();

    expect(document.getElementById("confirm-modal")?.hidden).toBe(false);
    (document.getElementById("confirm-reason") as HTMLTextAreaElement).value =
      "Espresso bar plumbing maintenance window this weekend";
    (document.getElementById("confirm-form") as HTMLFormElement).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );

    await vi.waitFor(() => {
      const sightglass = controller.getState().venues.find((v) => v.id === "vn-live-01");
      expect(sightglass?.active).toBe(false);
      expect(sightglass?.venueStatus).toBe("suspended");
    });

    // Execute live safety report uphold decision through Double-Action Confirmation Modal
    const safetyRowBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>("#safety-tbody button"),
    ).find((b) => b.textContent === "Uphold & Suspend");
    expect(safetyRowBtn).toBeDefined();
    safetyRowBtn?.click();

    (document.getElementById("confirm-reason") as HTMLTextAreaElement).value =
      "Verified P0 safety threat report against venue witness log";
    (document.getElementById("confirm-token-input") as HTMLInputElement).value = "rep-live-101";
    (document.getElementById("confirm-runbook-check") as HTMLInputElement).checked = true;
    (document.getElementById("confirm-form") as HTMLFormElement).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );

    await vi.waitFor(() => {
      expect(controller.getState().safety[0]?.status).toBe("actioned");
    });

    // Verify Shift Operations Audit Trail hydrated from PostgreSQL app.audit_events + CSV export
    const auditText = document.getElementById("audit-tbody")?.textContent ?? "";
    expect(auditText).toContain("evt-8001");
    expect(auditText).toContain("admin.system.boot_check");
    expect(auditText).toContain("admin.venue.created");
    expect(auditText).toContain("admin.venue.status_changed");
    expect(auditText).toContain("admin.user.status_changed");
    expect(auditText).toContain("admin.report.resolved");
    expect(auditText).toContain("tr-live-resolve-101");

    const exportedCsv = formatAuditLogCsv(controller.getState().auditLog);
    expect(exportedCsv).toContain("admin.venue.created");
    expect(exportedCsv).toContain("admin.user.status_changed");

    // Still zero inline style attributes after full live rendering and mutations
    expect(document.querySelectorAll("[style]")).toHaveLength(0);

    // Keyboard shortcut `/` focuses global search; `Escape` clears & blurs
    const search = document.getElementById("global-search") as HTMLInputElement;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
    expect(document.activeElement).toBe(search);
    search.value = "nonexistent";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(controller.getState().search).toBe("");

    // Keyboard shortcut `r` triggers live refresh
    const fetchesBeforeR = overviewFetches;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
    await vi.waitFor(() => {
      expect(overviewFetches).toBeGreaterThan(fetchesBeforeR);
    });

    // Tab-aware auto-refresh: pauses while document.hidden === true, catches up on visibilitychange
    vi.useFakeTimers();
    const fetchesBeforeAuto = overviewFetches;
    (document.getElementById("auto-refresh-toggle") as HTMLButtonElement).click();
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    vi.advanceTimersByTime(2_500);
    expect(overviewFetches).toBe(fetchesBeforeAuto);

    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.useRealTimers();
    await vi.waitFor(() => {
      expect(overviewFetches).toBeGreaterThan(fetchesBeforeAuto);
    });

    // Also verify pure addPartnerVenue bounds check
    expect(
      addPartnerVenue(controller.getState(), {
        name: "Valid Café",
        hood: "Mission",
        priceUsd: 9999,
        packageName: "Table",
        dietaryRaw: "Vegan",
        operatorId: "op_99887766",
        nowIso: "2026-12-20T00:00:00.000Z",
      }).ok,
    ).toBe(false);

    controller.destroy();
  });
});
