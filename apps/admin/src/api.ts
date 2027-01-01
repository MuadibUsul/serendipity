import type { DateState } from "@serendipity/domain";
import type { Category, ReportState } from "@serendipity/safety";

import { isSessionExpired, shouldRefreshSession } from "./auth.js";
import type { OperatorSession } from "./auth.js";

export interface ApiReadinessPayload {
  readonly status: "ready" | "not_ready" | "draining";
  readonly checks: {
    readonly process: "running" | "up" | "draining";
    readonly database?: "ok" | "failed" | "not_checked";
    readonly migrations?: "ok" | "failed" | "not_checked";
  };
  readonly migrations: {
    readonly pending: number;
    readonly newer: number;
  };
}

export interface AuthSessionResponse {
  readonly user_id: string;
  readonly new_account: boolean;
  readonly access_token: string;
  readonly access_expires_at: string;
  readonly refresh_token: string;
  readonly refresh_expires_at: string;
}

export interface AdminMeResponse {
  readonly operator_id: string;
  readonly auth_mode: "staff_jwt" | "operator_token";
  readonly server_time: string;
}

export interface AdminSoulmateIntelligenceSummary {
  readonly memory_profiles_active: number;
  readonly episodic_outcomes_total: number;
  readonly preference_divergences_detected: number;
}

export interface AdminOverviewResponse {
  readonly generated_at: string;
  readonly readiness: ApiReadinessPayload;
  readonly users: {
    readonly total: number;
    readonly active: number;
    readonly paused: number;
    readonly suspended: number;
    readonly verified: number;
  };
  readonly dates_by_state: Readonly<Record<string, number>>;
  readonly active_dates_total: number;
  readonly safety_reports: {
    readonly open: number;
    readonly high_risk_open: number;
    readonly under_review: number;
    readonly actioned: number;
    readonly dismissed: number;
    readonly overturned: number;
  };
  readonly payments: {
    readonly paid_orders: number;
    readonly pending_refunds: number;
  };
  readonly venues: {
    readonly active: number;
    readonly total: number;
  };
  readonly soulmate_intelligence?: AdminSoulmateIntelligenceSummary;
}

export interface AdminAnalyticsFunnel {
  readonly skill_md_fetched: number;
  readonly pair_codes_created: number;
  readonly onboarding_completed: number;
  readonly match_ready_users: number;
  readonly dates_arranged: number;
  readonly dates_checked_in: number;
  readonly mutual_connections: number;
  readonly contacts_swapped: number;
}

export interface AdminAnalyticsChannels {
  readonly agent_pair: number;
  readonly agent_register: number;
  readonly web_json_paste: number;
  readonly claim_code: number;
}

export interface AdminAnalyticsDailyPoint {
  readonly date: string;
  readonly onboarded: number;
  readonly dates_arranged: number;
  readonly checked_in: number;
  readonly mutuals: number;
}

export interface AdminAnalyticsCorridor {
  readonly region: string;
  readonly active_users: number;
  readonly match_ready_users: number;
  readonly active_venues: number;
  readonly active_dates: number;
}

export interface AdminAnalyticsAuraCount {
  readonly aura_id: string;
  readonly count: number;
}

export interface AdminAnalyticsNeighborhood {
  readonly neighborhood: string;
  readonly region: string;
  readonly venues_count: number;
  readonly active_dates: number;
}

export interface AdminAnalyticsResponse {
  readonly window_days: number;
  readonly generated_at: string;
  readonly funnel: AdminAnalyticsFunnel;
  readonly channels: AdminAnalyticsChannels;
  readonly daily_series: readonly AdminAnalyticsDailyPoint[];
  readonly corridors: readonly AdminAnalyticsCorridor[];
  readonly auras: readonly AdminAnalyticsAuraCount[];
  readonly neighborhoods: readonly AdminAnalyticsNeighborhood[];
}

export type AdminReportDecision =
  "uphold" | "suspend" | "warn" | "dismiss" | "under_review" | "overturn_appeal";

export interface AdminReportWireItem {
  readonly id: string;
  readonly date_id: string | null;
  readonly reporter_ref: string;
  readonly subject_ref: string;
  readonly category: Category;
  readonly risk: "high" | "standard";
  readonly status: ReportState;
  readonly review_stage: "open" | "under_review" | "resolved";
  readonly decision: "suspend" | "warn" | "dismiss" | null;
  readonly effect: {
    readonly account_suspended: boolean;
    readonly match_hold_active: boolean;
  };
  readonly created_at: string;
  readonly decided_at: string | null;
}

export interface AdminReportsResponse {
  readonly reports: readonly AdminReportWireItem[];
}

export interface AdminResolveReportResponse {
  readonly report: AdminReportWireItem;
  readonly audit_recorded: boolean;
  readonly operator_id: string;
  readonly trace_id?: string;
}

export type SafeVenueCategory =
  | "public_cafe"
  | "bookstore_cafe"
  | "museum_cafe"
  | "hotel_lounge"
  | "public_library"
  | "vinyl_music_cafe"
  | "art_cinema_cafe"
  | "botanical_garden_cafe";

export interface AdminDateWireItem {
  readonly id: string;
  readonly party_a_ref: string;
  readonly party_b_ref: string;
  readonly venue_name: string;
  readonly venue_category?: SafeVenueCategory;
  readonly is_public_space?: boolean;
  readonly safe_hours_verified?: boolean;
  readonly scheduled_at: string | null;
  readonly ends_at: string | null;
  readonly date_state: DateState;
  readonly amount_minor: number;
  readonly currency: string;
  readonly payments: {
    readonly paid_count: number;
    readonly refunded_count: number;
  };
  readonly checkins: {
    readonly checked_in_count: number;
    readonly revealed: boolean;
  };
}

export interface AdminDatesResponse {
  readonly dates: readonly AdminDateWireItem[];
}

export interface AdminForceMajeureResponse {
  readonly date_id: string;
  readonly date_state: DateState;
  readonly refunded_orders: number;
  readonly total_refund_minor: number;
  readonly percentage: number;
  readonly tier: string;
  readonly audit_recorded: boolean;
  readonly operator_id: string;
  readonly trace_id?: string;
}

export interface AdminVenueWireItem {
  readonly id: string;
  readonly name: string;
  readonly region: string;
  readonly category?: SafeVenueCategory;
  readonly neighborhood?: string | null;
  readonly address?: string | null;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly accommodates?: readonly string[];
  readonly is_public_space?: boolean;
  readonly safe_hours_window?: string;
  readonly status: "active" | "pending" | "suspended" | "closed";
  readonly active: boolean;
  readonly amount_minor: number;
  readonly currency: string;
  readonly scheduled_dates_count: number;
}

export interface AdminVenuesResponse {
  readonly venues: readonly AdminVenueWireItem[];
}

export interface AdminCreateVenueInput {
  readonly name: string;
  readonly region: string;
  readonly neighborhood: string;
  readonly address?: string;
  readonly category: SafeVenueCategory;
  readonly latitude: number;
  readonly longitude: number;
  readonly amount_minor?: number;
  readonly currency?: string;
  readonly accommodates?: readonly string[];
  readonly reason: string;
}

export interface AdminUpdateVenueStatusInput {
  readonly status: "active" | "suspended" | "closed";
  readonly reason: string;
}

export interface AdminVenueMutationResponse {
  readonly venue: AdminVenueWireItem;
  readonly audit_recorded: boolean;
  readonly operator_id: string;
  readonly trace_id?: string;
}

export type AdminWireAccountStatus = "pending" | "active" | "paused" | "suspended" | "deleted";

export interface AdminUserWireItem {
  readonly id: string;
  readonly user_ref: string;
  readonly status: AdminWireAccountStatus;
  readonly region: string | null;
  readonly onboarding_channel: string | null;
  readonly personal_aura: string | null;
  readonly age_verified: boolean;
  readonly match_ready: boolean;
  readonly dates_count: number;
  readonly created_at: string;
}

export interface AdminUsersResponse {
  readonly users: readonly AdminUserWireItem[];
}

export interface AdminUpdateUserStatusInput {
  readonly status: "active" | "paused" | "suspended";
  readonly reason: string;
}

export interface AdminUpdateUserStatusResponse {
  readonly user: AdminUserWireItem;
  readonly audit_recorded: boolean;
  readonly operator_id: string;
  readonly trace_id?: string;
}

export interface AdminAuditEventWireItem {
  readonly id: string;
  readonly at: string;
  readonly actor_type: string;
  readonly actor_ref: string;
  readonly action: string;
  readonly object_type: string;
  readonly object_id: string;
  readonly metadata: Readonly<Record<string, unknown>> | null;
}

export interface AdminAuditEventsResponse {
  readonly events: readonly AdminAuditEventWireItem[];
}

export interface AdminLiveSnapshot {
  readonly me: AdminMeResponse;
  readonly overview: AdminOverviewResponse;
  readonly analytics: AdminAnalyticsResponse | null;
  readonly reports: readonly AdminReportWireItem[];
  readonly dates: readonly AdminDateWireItem[];
  readonly venues: readonly AdminVenueWireItem[];
  readonly users: readonly AdminUserWireItem[] | null;
  readonly auditEvents: readonly AdminAuditEventWireItem[] | null;
}

export const FORBIDDEN_ADMIN_MESSAGE =
  "This account does not have operator console permissions (403 Forbidden).";

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  readonly traceId: string | null;

  constructor(
    message: string,
    status: number,
    code: string,
    retryAfterSeconds: number | null = null,
    traceId: string | null = null,
  ) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
    this.traceId = traceId;
  }
}

export interface AdminApiClientOptions {
  readonly getBaseUrl: () => string;
  readonly getSession: () => OperatorSession | null;
  readonly onSessionUpdated: (session: OperatorSession | null) => void;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req-${String(Date.now())}-${Math.random().toString(16).slice(2, 10)}`;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function parseErrorPayload(
  payload: unknown,
  status: number,
): { code: string; message: string; traceId: string | null } {
  if (typeof payload === "object" && payload !== null) {
    const rec = payload as Record<string, unknown>;
    const nested =
      typeof rec["error"] === "object" && rec["error"] !== null
        ? (rec["error"] as Record<string, unknown>)
        : rec;
    const code = nonEmptyString(nested["code"]) ?? `http_${String(status)}`;
    const message =
      status === 403
        ? FORBIDDEN_ADMIN_MESSAGE
        : (nonEmptyString(nested["detail"]) ??
          nonEmptyString(nested["message"]) ??
          nonEmptyString(nested["title"]) ??
          `API responded with HTTP ${String(status)}.`);
    const traceId = nonEmptyString(nested["trace_id"]) ?? nonEmptyString(rec["trace_id"]);
    return { code, message, traceId };
  }
  return {
    code: status === 403 ? "forbidden" : `http_${String(status)}`,
    message:
      status === 403 ? FORBIDDEN_ADMIN_MESSAGE : `API responded with HTTP ${String(status)}.`,
    traceId: null,
  };
}

function sessionFromAuthResponse(
  body: AuthSessionResponse,
  nowMs: number,
  operatorIdOverride?: string,
): OperatorSession {
  const accessMs = Date.parse(body.access_expires_at);
  const refreshMs = Date.parse(body.refresh_expires_at);
  return {
    operatorId: operatorIdOverride ?? body.user_id,
    mode: "api_otp",
    accessToken: body.access_token,
    accessExpiresAtMs: Number.isFinite(accessMs) ? accessMs : nowMs + 15 * 60 * 1000,
    refreshToken: body.refresh_token,
    refreshExpiresAtMs: Number.isFinite(refreshMs) ? refreshMs : nowMs + 7 * 24 * 60 * 60 * 1000,
    authenticatedAtMs: nowMs,
  };
}

export class AdminApiClient {
  readonly #getBaseUrl: () => string;
  readonly #getSession: () => OperatorSession | null;
  readonly #onSessionUpdated: (session: OperatorSession | null) => void;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  readonly #now: () => number;
  #refreshInFlight: Promise<OperatorSession | null> | null = null;

  constructor(options: AdminApiClientOptions) {
    this.#getBaseUrl = options.getBaseUrl;
    this.#getSession = options.getSession;
    this.#onSessionUpdated = options.onSessionUpdated;
    this.#fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.#timeoutMs = options.timeoutMs ?? 10_000;
    this.#now = options.now ?? (() => Date.now());
  }

  async checkReadiness(): Promise<{
    readonly httpStatus: number;
    readonly ok: boolean;
    readonly payload: ApiReadinessPayload | null;
  }> {
    const res = await this.#rawRequest("GET", "/readyz", { authenticated: false });
    const payload = (await this.#readJsonSafe(res)) as ApiReadinessPayload | null;
    return {
      httpStatus: res.status,
      ok: res.ok && payload?.status === "ready",
      payload,
    };
  }

  async requestOtpCode(phone: string): Promise<{ readonly resendAfterSeconds: number }> {
    const body = await this.#requestJson<{ readonly resend_after_s?: number }>(
      "POST",
      "/v1/auth/code",
      {
        authenticated: false,
        body: { phone: phone.trim() },
      },
    );
    return {
      resendAfterSeconds:
        typeof body.resend_after_s === "number" && body.resend_after_s > 0
          ? body.resend_after_s
          : 60,
    };
  }

  /**
   * Authenticates via Staff OTP (`/v1/auth/session`) and immediately verifies
   * staff RBAC authorization via `GET /v1/admin/me`. If the user is a regular
   * C-end account (`403 forbidden`), revokes and clears the session at once.
   */
  async signInWithOtp(phone: string, code: string): Promise<OperatorSession> {
    const body = await this.#requestJson<AuthSessionResponse>("POST", "/v1/auth/session", {
      authenticated: false,
      body: { phone: phone.trim(), code: code.trim() },
    });

    const meRes = await this.#rawRequest("GET", "/v1/admin/me", {
      authenticated: false,
      explicitBearerToken: body.access_token,
    });

    if (!meRes.ok) {
      const errBody = await this.#readJsonSafe(meRes);
      const parsed = parseErrorPayload(errBody, meRes.status);
      this.#onSessionUpdated(null);
      try {
        await this.#rawRequest("POST", "/v1/auth/logout", {
          authenticated: false,
          explicitBearerToken: body.access_token,
        });
      } catch {
        // Best-effort revocation of non-staff token.
      }
      throw new AdminApiError(parsed.message, meRes.status, parsed.code, null, parsed.traceId);
    }

    const mePayload = (await this.#readJsonSafe(meRes)) as AdminMeResponse | null;
    const session = sessionFromAuthResponse(
      body,
      this.#now(),
      mePayload?.operator_id ?? body.user_id,
    );
    this.#onSessionUpdated(session);
    return session;
  }

  /**
   * Verifies an issued operator or staff bearer token live against `GET /v1/admin/me`.
   */
  async verifyBearerToken(rawToken: string): Promise<OperatorSession> {
    const token = rawToken.trim();
    if (token.length < 16) {
      throw new AdminApiError("Bearer token must be at least 16 characters.", 400, "invalid_token");
    }
    const res = await this.#rawRequest("GET", "/v1/admin/me", {
      authenticated: false,
      explicitBearerToken: token,
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        this.#onSessionUpdated(null);
      }
      const errBody = await this.#readJsonSafe(res);
      const parsed = parseErrorPayload(errBody, res.status);
      throw new AdminApiError(parsed.message, res.status, parsed.code, null, parsed.traceId);
    }
    const me = (await this.#readJsonSafe(res)) as AdminMeResponse | null;
    const nowMs = this.#now();
    const session: OperatorSession = {
      operatorId: me?.operator_id ?? `token:${token.slice(0, 6)}`,
      mode: "api_token",
      accessToken: token,
      accessExpiresAtMs: nowMs + 60 * 60 * 1000,
      refreshToken: null,
      refreshExpiresAtMs: 0,
      authenticatedAtMs: nowMs,
    };
    this.#onSessionUpdated(session);
    return session;
  }

  async getAdminMe(): Promise<AdminMeResponse> {
    return this.#requestJson<AdminMeResponse>("GET", "/v1/admin/me", { authenticated: true });
  }

  async getOverview(): Promise<AdminOverviewResponse> {
    return this.#requestJson<AdminOverviewResponse>("GET", "/v1/admin/overview", {
      authenticated: true,
    });
  }

  async getAnalytics(days = 7): Promise<AdminAnalyticsResponse> {
    const safeDays = Math.min(30, Math.max(1, Math.round(days)));
    return this.#requestJson<AdminAnalyticsResponse>(
      "GET",
      `/v1/admin/analytics?days=${encodeURIComponent(String(safeDays))}`,
      { authenticated: true },
    );
  }

  async listReports(): Promise<AdminReportsResponse> {
    return this.#requestJson<AdminReportsResponse>("GET", "/v1/admin/reports", {
      authenticated: true,
    });
  }

  async resolveReport(
    reportId: string,
    input: { readonly decision: AdminReportDecision; readonly reason: string },
    idempotencyKey?: string,
  ): Promise<AdminResolveReportResponse> {
    return this.#requestJson<AdminResolveReportResponse>(
      "POST",
      `/v1/admin/reports/${encodeURIComponent(reportId)}/resolve`,
      {
        authenticated: true,
        body: { decision: input.decision, reason: input.reason.trim() },
        idempotencyKey: idempotencyKey ?? makeRequestId(),
      },
    );
  }

  async listDates(): Promise<AdminDatesResponse> {
    return this.#requestJson<AdminDatesResponse>("GET", "/v1/admin/dates", {
      authenticated: true,
    });
  }

  async triggerForceMajeure(
    dateId: string,
    input: { readonly reason: string },
    idempotencyKey?: string,
  ): Promise<AdminForceMajeureResponse> {
    return this.#requestJson<AdminForceMajeureResponse>(
      "POST",
      `/v1/admin/dates/${encodeURIComponent(dateId)}/force-majeure`,
      {
        authenticated: true,
        body: { reason: input.reason.trim() },
        idempotencyKey: idempotencyKey ?? makeRequestId(),
      },
    );
  }

  async listVenues(): Promise<AdminVenuesResponse> {
    return this.#requestJson<AdminVenuesResponse>("GET", "/v1/admin/venues", {
      authenticated: true,
    });
  }

  async createVenue(
    input: AdminCreateVenueInput,
    idempotencyKey?: string,
  ): Promise<AdminVenueMutationResponse> {
    const payload: AdminCreateVenueInput = {
      name: input.name.trim(),
      region: input.region.trim(),
      neighborhood: input.neighborhood.trim(),
      ...(input.address !== undefined && input.address.trim() !== ""
        ? { address: input.address.trim() }
        : {}),
      category: input.category,
      latitude: input.latitude,
      longitude: input.longitude,
      ...(input.amount_minor !== undefined ? { amount_minor: input.amount_minor } : {}),
      ...(input.currency !== undefined && input.currency.trim() !== ""
        ? { currency: input.currency.trim().toUpperCase() }
        : {}),
      ...(input.accommodates !== undefined ? { accommodates: input.accommodates } : {}),
      reason: input.reason.trim(),
    };
    return this.#requestJson<AdminVenueMutationResponse>("POST", "/v1/admin/venues", {
      authenticated: true,
      body: payload,
      idempotencyKey: idempotencyKey ?? makeRequestId(),
    });
  }

  async updateVenueStatus(
    venueId: string,
    input: AdminUpdateVenueStatusInput,
    idempotencyKey?: string,
  ): Promise<AdminVenueMutationResponse> {
    return this.#requestJson<AdminVenueMutationResponse>(
      "POST",
      `/v1/admin/venues/${encodeURIComponent(venueId)}/status`,
      {
        authenticated: true,
        body: { status: input.status, reason: input.reason.trim() },
        idempotencyKey: idempotencyKey ?? makeRequestId(),
      },
    );
  }

  async listUsers(options?: {
    readonly limit?: number;
    readonly status?: string;
  }): Promise<AdminUsersResponse> {
    const limit = Math.min(200, Math.max(1, Math.round(options?.limit ?? 100)));
    const query = new URLSearchParams({ limit: String(limit) });
    if (options?.status !== undefined && options.status.trim() !== "") {
      query.set("status", options.status.trim());
    }
    return this.#requestJson<AdminUsersResponse>("GET", `/v1/admin/users?${query.toString()}`, {
      authenticated: true,
    });
  }

  async updateUserStatus(
    userId: string,
    input: AdminUpdateUserStatusInput,
    idempotencyKey?: string,
  ): Promise<AdminUpdateUserStatusResponse> {
    return this.#requestJson<AdminUpdateUserStatusResponse>(
      "POST",
      `/v1/admin/users/${encodeURIComponent(userId)}/status`,
      {
        authenticated: true,
        body: { status: input.status, reason: input.reason.trim() },
        idempotencyKey: idempotencyKey ?? makeRequestId(),
      },
    );
  }

  async listAuditEvents(limit = 100): Promise<AdminAuditEventsResponse> {
    const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
    return this.#requestJson<AdminAuditEventsResponse>(
      "GET",
      `/v1/admin/audit-events?limit=${encodeURIComponent(String(safeLimit))}`,
      { authenticated: true },
    );
  }

  async fetchDashboardSnapshot(analyticsDays = 7): Promise<AdminLiveSnapshot> {
    const [me, overview, analyticsRes, reportsRes, datesRes, venuesRes, usersRes, auditEventsRes] =
      await Promise.all([
        this.getAdminMe(),
        this.getOverview(),
        this.getAnalytics(analyticsDays) as Promise<AdminAnalyticsResponse | undefined>,
        this.listReports(),
        this.listDates(),
        this.listVenues(),
        this.listUsers({ limit: 100 }) as Promise<AdminUsersResponse | undefined>,
        this.listAuditEvents(100) as Promise<AdminAuditEventsResponse | undefined>,
      ]);

    const analytics =
      analyticsRes !== undefined && typeof analyticsRes === "object" && "funnel" in analyticsRes
        ? analyticsRes
        : null;
    const users = usersRes !== undefined && Array.isArray(usersRes.users) ? usersRes.users : null;
    const auditEvents =
      auditEventsRes !== undefined && Array.isArray(auditEventsRes.events)
        ? auditEventsRes.events
        : null;

    return {
      me,
      overview,
      analytics,
      reports: reportsRes.reports,
      dates: datesRes.dates,
      venues: venuesRes.venues,
      users,
      auditEvents,
    };
  }

  async logout(): Promise<void> {
    const current = this.#getSession();
    this.#onSessionUpdated(null);
    if (current?.accessToken === null || current?.accessToken === undefined) return;
    try {
      await this.#rawRequest("POST", "/v1/auth/logout", {
        authenticated: false,
        explicitBearerToken: current.accessToken,
      });
    } catch {
      // Best-effort remote revocation; local tab session is already wiped.
    }
  }

  async #refreshAccessToken(session: OperatorSession): Promise<OperatorSession | null> {
    if (session.refreshToken === null) return null;
    if (this.#refreshInFlight !== null) return this.#refreshInFlight;

    this.#refreshInFlight = (async (): Promise<OperatorSession | null> => {
      try {
        const res = await this.#rawRequest("POST", "/v1/auth/refresh", {
          authenticated: false,
          body: { refresh_token: session.refreshToken },
        });
        if (!res.ok) {
          this.#onSessionUpdated(null);
          return null;
        }
        const payload = (await this.#readJsonSafe(res)) as AuthSessionResponse | null;
        if (payload === null || typeof payload.access_token !== "string") {
          this.#onSessionUpdated(null);
          return null;
        }
        const nextSession = sessionFromAuthResponse(payload, this.#now(), session.operatorId);
        this.#onSessionUpdated(nextSession);
        return nextSession;
      } catch {
        return null;
      } finally {
        this.#refreshInFlight = null;
      }
    })();

    return this.#refreshInFlight;
  }

  async #requestJson<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    options: {
      readonly authenticated: boolean;
      readonly body?: unknown;
      readonly idempotencyKey?: string;
    },
  ): Promise<T> {
    let session = this.#getSession();
    const nowMs = this.#now();

    if (options.authenticated) {
      if (session === null) {
        throw new AdminApiError("Operator session is required.", 401, "unauthenticated");
      }
      if (shouldRefreshSession(session, nowMs) || isSessionExpired(session, nowMs)) {
        session = await this.#refreshAccessToken(session);
        if (session === null) {
          throw new AdminApiError("Session expired. Please sign in again.", 401, "session_expired");
        }
      }
    }

    let res = await this.#rawRequest(method, path, {
      authenticated: options.authenticated,
      ...(options.body !== undefined ? { body: options.body } : {}),
      ...(options.idempotencyKey !== undefined ? { idempotencyKey: options.idempotencyKey } : {}),
    });

    if (
      res.status === 401 &&
      options.authenticated &&
      session?.refreshToken !== null &&
      session !== null
    ) {
      const refreshed = await this.#refreshAccessToken(session);
      if (refreshed !== null) {
        res = await this.#rawRequest(method, path, {
          authenticated: true,
          ...(options.body !== undefined ? { body: options.body } : {}),
          ...(options.idempotencyKey !== undefined
            ? { idempotencyKey: options.idempotencyKey }
            : {}),
        });
      } else {
        this.#onSessionUpdated(null);
      }
    }

    if (!res.ok) {
      if (options.authenticated && (res.status === 401 || res.status === 403)) {
        this.#onSessionUpdated(null);
      }
      const retryHeader = res.headers.get("retry-after");
      const retryAfter =
        retryHeader !== null && /^\d+$/.test(retryHeader) ? Number(retryHeader) : null;
      const errPayload = await this.#readJsonSafe(res);
      const parsed = parseErrorPayload(errPayload, res.status);
      throw new AdminApiError(parsed.message, res.status, parsed.code, retryAfter, parsed.traceId);
    }

    if (res.status === 204) {
      return undefined as T;
    }

    const data = await this.#readJsonSafe(res);
    if (data === null) {
      throw new AdminApiError("Unexpected non-JSON response from API.", 502, "invalid_response");
    }
    return data as T;
  }

  async #rawRequest(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    options: {
      readonly authenticated: boolean;
      readonly explicitBearerToken?: string;
      readonly body?: unknown;
      readonly idempotencyKey?: string;
    },
  ): Promise<Response> {
    const base = this.#getBaseUrl().replace(/\/+$/, "");
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const url = `${base}${cleanPath}`;

    // Keep request headers strictly within services/api CORS Access-Control-Allow-Headers
    // (Accept, Content-Type, Authorization, X-Request-Id, Traceparent, Idempotency-Key).
    const headers: Record<string, string> = {
      Accept: "application/json, application/problem+json",
      "X-Request-Id": makeRequestId(),
    };

    if (options.idempotencyKey !== undefined && options.idempotencyKey !== "") {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }

    const bearer =
      options.explicitBearerToken ??
      (options.authenticated ? (this.#getSession()?.accessToken ?? undefined) : undefined);
    if (bearer !== undefined && bearer !== "") {
      headers["Authorization"] = `Bearer ${bearer}`;
    }

    let serializedBody: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.#timeoutMs);

    try {
      return await this.#fetch(url, {
        method,
        headers,
        ...(serializedBody !== undefined ? { body: serializedBody } : {}),
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new AdminApiError(
          `Request timed out after ${String(this.#timeoutMs)}ms (${cleanPath}).`,
          504,
          "timeout",
        );
      }
      throw new AdminApiError(
        `Network error reaching ${url}. Check API connectivity or proxy configuration.`,
        0,
        "network_error",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async #readJsonSafe(res: Response): Promise<unknown> {
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("application/json") && !contentType.includes("+json")) {
      return null;
    }
    try {
      return await res.json();
    } catch {
      return null;
    }
  }
}
