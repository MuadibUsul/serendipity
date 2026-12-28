// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { DATE_STATES } from "@serendipity/domain";
import { ACCOUNT_STATES } from "@serendipity/identity";
import { REPORT_STATES } from "@serendipity/safety";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminApiClient, FORBIDDEN_ADMIN_MESSAGE } from "./api.js";
import type { AdminOverviewResponse } from "./api.js";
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
  DATE_FILTER_OPTIONS,
  SAFE_VENUE_CATEGORIES,
  addPartnerVenue,
  applyOpsCommand,
  createInitialAdminState,
  formatAuditLogCsv,
  formatMinorCurrency,
  safeVenueCategoryLabel,
} from "./state.js";

const INDEX_HTML_PATH = resolve(import.meta.dirname, "../index.html");
const INDEX_HTML = readFileSync(INDEX_HTML_PATH, "utf8");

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

describe("apps/admin production configuration & URL hardening", () => {
  it("contains zero hardcoded localhost or 127.0.0.1 URLs in index.html", () => {
    expect(INDEX_HTML).not.toMatch(/127\.0\.0\.1|localhost/i);
    expect(INDEX_HTML).toContain('content="noindex, nofollow, noarchive"');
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
  });

  it("formats USD, CAD, and CNY minor currency units and labels all SafeVenueCategory values", () => {
    expect(formatMinorCurrency(4200, "USD")).toBe("$42.00");
    expect(formatMinorCurrency(4450, "CAD")).toBe("CA$44.50");
    expect(formatMinorCurrency(8800, "CNY")).toBe("¥88.00");
    for (const cat of SAFE_VENUE_CATEGORIES) {
      expect(safeVenueCategoryLabel(cat)).toBeTruthy();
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

  it("sends CORS-allowlisted headers including Idempotency-Key on /v1/admin/* mutations and parses RFC 9457 errors", async () => {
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
    const resolveHeaders = calls[2]?.init.headers as Record<string, string>;
    expect(resolveHeaders["Idempotency-Key"]).toBeTruthy();
  });
});

describe("apps/admin live RBAC hydration, keyboard shortcuts, auto-refresh & XSS/CSP safety", () => {
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });

  it("hydrates /v1/admin/* live data, executes live report resolution, supports shortcuts & tab-aware auto-refresh, and renders zero inline styles", async () => {
    mountAdminDom();

    let overviewFetches = 0;
    let reportResolved = false;

    const mockFetch: typeof fetch = (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

      if (url === "/api/v1/auth/session") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user_id: "usr-staff-001",
              new_account: false,
              access_token: "acc-live-token-0001",
              access_expires_at: "2030-01-01T00:00:00.000Z",
              refresh_token: "ref-live-token-0001",
              refresh_expires_at: "2030-01-08T00:00:00.000Z",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url === "/api/v1/admin/me") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              operator_id: "usr-staff-001",
              auth_mode: "staff_jwt",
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
              operator_id: "usr-staff-001",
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
      if (url === "/api/v1/admin/venues") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              venues: [
                {
                  id: "vn-live-01",
                  name: "Sightglass Coffee",
                  region: "San Francisco, CA",
                  category: "public_cafe",
                  neighborhood: "SoMa",
                  is_public_space: true,
                  safe_hours_window: "10:00-21:30",
                  status: "active",
                  active: true,
                  amount_minor: 8800,
                  currency: "CNY",
                  scheduled_dates_count: 3,
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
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

    // Sign in via Staff OTP -> auto-hydrates /v1/admin/*
    (document.getElementById("auth-phone") as HTMLInputElement).value = "+14155550199";
    (document.getElementById("auth-code") as HTMLInputElement).value = "654321";
    (document.getElementById("auth-form-otp") as HTMLFormElement).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );

    await vi.waitFor(() => {
      expect(controller.getState().liveOverview?.users.verified).toBe(405);
    });

    // Verify XSS neutralization, Safe-Venue/Safe-Time (10:00–21:30) badges, Soulmate Memory KPIs, CAD/CNY formatting & zero-inline-styles CSP compliance
    expect(document.querySelectorAll("img")).toHaveLength(0);
    const kpiText = document.getElementById("kpi-grid")?.textContent ?? "";
    expect(kpiText).toContain("Bayesian Memory Vaults");
    expect(kpiText).toContain("312");
    expect(kpiText).toContain("47 Soul Mirror shifts");
    const datesText = document.getElementById("dates-tbody")?.textContent ?? "";
    expect(datesText).toContain('Ritual Coffee <img src=x onerror="window.__xss=1">');
    expect(datesText).toContain("Bookstore Café · Public ✓");
    expect(datesText).toContain("10:00–21:30 Safe ✓");
    expect(datesText).toContain("CA$44.00");
    const venuesText = document.getElementById("venue-grid")?.textContent ?? "";
    expect(venuesText).toContain("Public Café · Public ✓");
    expect(venuesText).toContain("Safe 10:00–21:30 ✓");
    expect(venuesText).toContain("¥88.00");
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

    // Execute live safety report uphold decision through Double-Action Confirmation Modal
    const safetyRowBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>("#safety-tbody button"),
    ).find((b) => b.textContent === "Uphold & Suspend");
    expect(safetyRowBtn).toBeDefined();
    safetyRowBtn?.click();

    expect(document.getElementById("confirm-modal")?.hidden).toBe(false);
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
    expect(controller.getState().auditLog[0]?.traceId).toBe("tr-live-resolve-101");
    expect(document.getElementById("sr-announcer")?.textContent).toContain("rep-live-101");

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
        operatorId: "usr-staff-001",
        nowIso: "2026-12-20T00:00:00.000Z",
      }).ok,
    ).toBe(false);

    controller.destroy();
  });
});
