import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import {
  ADMIN_MUTABLE_VENUE_STATUSES,
  ADMIN_REPORT_DECISIONS,
  ADMIN_USER_STATUSES,
} from "@serendipity/db/admin";
import type {
  AdminMutableVenueStatus,
  AdminReportDecision,
  AdminReportView,
  AdminRepository,
  AdminUserStatus,
  AdminUserView,
  AdminVenueView,
} from "@serendipity/db/admin";
import type { PushNotifier } from "@serendipity/db/push";
import type { WaitlistRepository } from "@serendipity/db/waitlist";
import { SAFE_VENUE_CATEGORIES, isSafeVenueCategory } from "@serendipity/invitations";
import type { PaymentProvider } from "@serendipity/payments";
import type { FastifyRequest } from "fastify";

import { isPlainObject, ownField } from "./body.js";
import { isUuid } from "./callers.js";
import type { AdminAuthMode, AdminCallers } from "./callers.js";
import { ApiError } from "./errors.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Metrics } from "./metrics.js";
import { isReady } from "./readiness.js";
import type { Readiness } from "./readiness.js";
import {
  ADMIN_CALLERS,
  ADMIN_REPO,
  CLOCK,
  LIFECYCLE,
  METRICS,
  PAYMENT_PROVIDER,
  PUSH_NOTIFIER,
  READINESS,
  WAITLIST_REPO,
} from "./tokens.js";
import { traceOf } from "./tracing.js";

function parseReason(body: unknown): string {
  const raw = ownField(body, "reason");
  if (typeof raw !== "string") {
    throw new ApiError("invalid_request", "Provide an audit reason between 8 and 500 characters.");
  }
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > 500) {
    throw new ApiError("invalid_request", "Provide an audit reason between 8 and 500 characters.");
  }
  return trimmed;
}

function parseDecision(body: unknown): AdminReportDecision {
  const raw = ownField(body, "decision");
  if (typeof raw !== "string" || !(ADMIN_REPORT_DECISIONS as readonly string[]).includes(raw)) {
    throw new ApiError(
      "invalid_request",
      `decision must be one of: ${ADMIN_REPORT_DECISIONS.join(", ")}.`,
    );
  }
  return raw as AdminReportDecision;
}

function parseOptionalLimit(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new ApiError("invalid_request", "limit must be a positive integer.");
  }
  const parsed = Number(raw);
  if (parsed < 1 || parsed > 200) {
    throw new ApiError("invalid_request", "limit must be between 1 and 200.");
  }
  return parsed;
}

function parseOptionalDays(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new ApiError("invalid_request", "days must be an integer between 1 and 30.");
  }
  const parsed = Number(raw);
  if (parsed < 1 || parsed > 30) {
    throw new ApiError("invalid_request", "days must be between 1 and 30.");
  }
  return parsed;
}

function parseUserStatus(raw: unknown): AdminUserStatus {
  if (typeof raw !== "string" || !(ADMIN_USER_STATUSES as readonly string[]).includes(raw)) {
    throw new ApiError(
      "invalid_request",
      `status must be one of: ${ADMIN_USER_STATUSES.join(", ")}.`,
    );
  }
  return raw as AdminUserStatus;
}

function parseVenueStatus(raw: unknown): AdminMutableVenueStatus {
  if (
    typeof raw !== "string" ||
    !(ADMIN_MUTABLE_VENUE_STATUSES as readonly string[]).includes(raw)
  ) {
    throw new ApiError(
      "invalid_request",
      `status must be one of: ${ADMIN_MUTABLE_VENUE_STATUSES.join(", ")}.`,
    );
  }
  return raw as AdminMutableVenueStatus;
}

function serializeAdminUser(user: AdminUserView) {
  return {
    id: user.id,
    user_ref: user.userRef,
    status: user.status,
    region: user.region,
    onboarding_channel: user.onboardingChannel,
    personal_aura: user.personalAura,
    age_verified: user.ageVerified,
    match_ready: user.matchReady,
    dates_count: user.datesCount,
    created_at: user.createdAt.toISOString(),
  };
}

function serializeAdminVenue(venue: AdminVenueView) {
  return {
    id: venue.id,
    name: venue.name,
    region: venue.region,
    category: venue.category ?? "public_cafe",
    neighborhood: venue.neighborhood ?? null,
    is_public_space: venue.isPublicSpace ?? true,
    safe_hours_window: venue.safeHoursWindow ?? "10:00-21:30",
    status: venue.status,
    active: venue.active,
    amount_minor: venue.amountMinor,
    currency: venue.currency,
    scheduled_dates_count: venue.scheduledDatesCount,
  };
}

function serializeReport(report: AdminReportView) {
  return {
    id: report.id,
    date_id: report.dateId,
    reporter_ref: report.reporterRef,
    subject_ref: report.subjectRef,
    category: report.category,
    risk: report.risk,
    status: report.status,
    review_stage: report.reviewStage,
    decision: report.decision,
    effect: {
      account_suspended: report.effect.accountSuspended,
      match_hold_active: report.effect.matchHoldActive,
    },
    created_at: report.createdAt.toISOString(),
    decided_at: report.decidedAt?.toISOString() ?? null,
  };
}

/**
 * RBAC-protected staff operations console API (`/v1/admin/*`).
 *
 * Every response carries `Cache-Control: no-store` and pseudonymous user
 * references (`usr_<10hex>`), never phone numbers, chat messages, or KYC
 * identity documents (ARCH-001 §10.2). Every mutation requires a human audit
 * reason (8..500 chars) and commits atomically with `app.audit_events`.
 */
@Controller("v1/admin")
export class AdminController {
  constructor(
    @Inject(ADMIN_REPO) private readonly admin: AdminRepository,
    @Inject(ADMIN_CALLERS) private readonly adminCallers: AdminCallers,
    @Inject(READINESS) private readonly readiness: Readiness,
    @Inject(LIFECYCLE) private readonly lifecycle: Lifecycle,
    @Inject(METRICS) private readonly metrics: Metrics,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
    @Inject(PUSH_NOTIFIER) private readonly push: PushNotifier,
    @Inject(CLOCK) private readonly clock: () => Date,
    @Inject(WAITLIST_REPO) private readonly waitlist: WaitlistRepository,
  ) {}

  private async authorize(
    request: FastifyRequest,
  ): Promise<{ readonly operatorId: string; readonly authMode: AdminAuthMode }> {
    const res = await this.adminCallers.resolve(request.headers);
    if (res.kind === "unauthenticated") {
      throw new ApiError("unauthenticated");
    }
    if (res.kind === "forbidden") {
      this.metrics.observeAdminAction("denied");
      throw new ApiError("forbidden", "Staff operator authorization is required.");
    }
    return { operatorId: res.operatorId, authMode: res.authMode };
  }

  @Get("me")
  @Header("cache-control", "no-store")
  async me(@Req() request: FastifyRequest) {
    const caller = await this.authorize(request);
    return {
      operator_id: caller.operatorId,
      auth_mode: caller.authMode,
      server_time: this.clock().toISOString(),
    };
  }

  @Get("overview")
  @Header("cache-control", "no-store")
  async overview(@Req() request: FastifyRequest) {
    await this.authorize(request);
    const now = this.clock();
    const [readyResult, snapshot] = await Promise.all([
      this.readiness.check(),
      this.admin.overview(now),
    ]);
    const draining = this.lifecycle.draining;
    const ready = !draining && isReady(readyResult);

    return {
      generated_at: now.toISOString(),
      readiness: {
        status: draining ? "draining" : ready ? "ready" : "not_ready",
        checks: {
          process: draining ? "draining" : "up",
          ...readyResult.checks,
        },
        migrations: {
          pending: readyResult.pendingMigrations,
          newer: readyResult.newerMigrations,
        },
      },
      users: snapshot.users,
      dates_by_state: snapshot.datesByState,
      active_dates_total: snapshot.activeDatesTotal,
      safety_reports: {
        open: snapshot.safetyReports.open,
        high_risk_open: snapshot.safetyReports.highRiskOpen,
        under_review: snapshot.safetyReports.underReview,
        actioned: snapshot.safetyReports.actioned,
        dismissed: snapshot.safetyReports.dismissed,
        overturned: snapshot.safetyReports.overturned,
      },
      payments: {
        paid_orders: snapshot.payments.paidOrders,
        pending_refunds: snapshot.payments.pendingRefunds,
      },
      venues: snapshot.venues,
      soulmate_intelligence: {
        memory_profiles_active: snapshot.soulmateIntelligence?.memoryProfilesActive ?? 0,
        episodic_outcomes_total: snapshot.soulmateIntelligence?.episodicOutcomesTotal ?? 0,
        preference_divergences_detected:
          snapshot.soulmateIntelligence?.preferenceDivergencesDetected ?? 0,
      },
    };
  }

  @Get("reports")
  @Header("cache-control", "no-store")
  async reports(@Req() request: FastifyRequest, @Query("limit") rawLimit?: string) {
    await this.authorize(request);
    const limit = parseOptionalLimit(rawLimit);
    const list = await this.admin.listReports(limit);
    return {
      reports: list.map(serializeReport),
    };
  }

  @Post("reports/:id/resolve")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async resolveReport(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const caller = await this.authorize(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const decision = parseDecision(body);
    const reason = parseReason(body);
    const trace = traceOf(request);

    const outcome = await this.admin.resolveReport({
      reportId: id,
      decision,
      reason,
      operatorId: caller.operatorId,
      now: this.clock(),
      traceId: trace?.traceId,
    });
    if (outcome.kind === "not_found") throw new ApiError("not_found");
    if (outcome.kind === "conflict") throw new ApiError("conflict", outcome.message);

    this.metrics.observeAdminAction("report_resolve");
    this.metrics.observeSafetyEvent("admin_resolved");

    return {
      report: serializeReport(outcome.report),
      audit_recorded: true as const,
      operator_id: caller.operatorId,
      ...(trace === undefined ? {} : { trace_id: trace.traceId }),
    };
  }

  @Get("dates")
  @Header("cache-control", "no-store")
  async dates(@Req() request: FastifyRequest, @Query("limit") rawLimit?: string) {
    await this.authorize(request);
    const limit = parseOptionalLimit(rawLimit);
    const list = await this.admin.listDates(limit);
    return {
      dates: list.map((item) => ({
        id: item.id,
        party_a_ref: item.partyARef,
        party_b_ref: item.partyBRef,
        venue_name: item.venueName,
        venue_category: item.venueCategory ?? "public_cafe",
        is_public_space: item.isPublicSpace ?? true,
        safe_hours_verified: item.safeHoursVerified ?? true,
        scheduled_at: item.scheduledAt?.toISOString() ?? null,
        ends_at: item.endsAt?.toISOString() ?? null,
        date_state: item.dateState,
        amount_minor: item.amountMinor,
        currency: item.currency,
        payments: {
          paid_count: item.payments.paidCount,
          refunded_count: item.payments.refundedCount,
        },
        checkins: {
          checked_in_count: item.checkins.checkedInCount,
          revealed: item.checkins.revealed,
        },
      })),
    };
  }

  @Post("dates/:id/force-majeure")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async forceMajeure(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const caller = await this.authorize(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const reason = parseReason(body);
    const trace = traceOf(request);

    let outcome;
    try {
      outcome = await this.admin.forceMajeureDate({
        dateId: id,
        reason,
        operatorId: caller.operatorId,
        provider: this.paymentProvider,
        now: this.clock(),
        traceId: trace?.traceId,
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError("unavailable", "Payment refund service is temporarily unavailable.", {
        cause: error,
      });
    }

    if (outcome.kind === "not_found") throw new ApiError("not_found");
    if (outcome.kind === "wrong_state") {
      throw new ApiError("conflict", "This date can no longer be cancelled via force-majeure.");
    }

    this.metrics.observeAdminAction("force_majeure");
    this.metrics.observeSafetyEvent("force_majeure");
    void this.push.notifyUsers(outcome.participantIds, "date_cancelled");

    return {
      date_id: outcome.dateId,
      date_state: outcome.dateState,
      refunded_orders: outcome.refundedOrders,
      total_refund_minor: outcome.totalRefundMinor,
      percentage: outcome.percentage,
      tier: outcome.tier,
      audit_recorded: true as const,
      operator_id: caller.operatorId,
      ...(trace === undefined ? {} : { trace_id: trace.traceId }),
    };
  }

  @Get("venues")
  @Header("cache-control", "no-store")
  async venues(@Req() request: FastifyRequest, @Query("limit") rawLimit?: string) {
    await this.authorize(request);
    const limit = parseOptionalLimit(rawLimit);
    const list = await this.admin.listVenues(limit);
    return {
      venues: list.map(serializeAdminVenue),
    };
  }

  @Post("venues")
  @HttpCode(201)
  @Header("cache-control", "no-store")
  async createVenue(@Req() request: FastifyRequest, @Body() body: unknown) {
    const caller = await this.authorize(request);
    if (!isPlainObject(body)) {
      throw new ApiError("invalid_request", "Provide venue details and audit reason.");
    }
    const reason = parseReason(body);
    const rawName = ownField(body, "name");
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (name.length < 2 || name.length > 120) {
      throw new ApiError("invalid_request", "name must be 2 to 120 characters.");
    }

    const rawRegion = ownField(body, "region");
    const region = typeof rawRegion === "string" ? rawRegion.trim().toUpperCase() : "";
    if (!/^[A-Z]{2,4}_[A-Z0-9_]{2,16}$/.test(region)) {
      throw new ApiError("invalid_request", "Provide a valid region code (e.g. US_SV, US_SF).");
    }

    const rawCategory = ownField(body, "category") ?? "public_cafe";
    if (!isSafeVenueCategory(rawCategory)) {
      throw new ApiError(
        "invalid_request",
        `category must be one of: ${SAFE_VENUE_CATEGORIES.join(", ")}.`,
      );
    }

    const rawNeighborhood = ownField(body, "neighborhood");
    const neighborhood =
      typeof rawNeighborhood === "string" && rawNeighborhood.trim() !== ""
        ? rawNeighborhood.trim().slice(0, 120)
        : null;

    const rawAddress = ownField(body, "address");
    const address =
      typeof rawAddress === "string" && rawAddress.trim().length >= 2
        ? rawAddress.trim().slice(0, 240)
        : `${neighborhood ?? region}, Verified Public Space`;

    const rawLat = ownField(body, "latitude");
    const rawLon = ownField(body, "longitude");
    const latitude = typeof rawLat === "number" ? rawLat : Number(rawLat);
    const longitude = typeof rawLon === "number" ? rawLon : Number(rawLon);
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new ApiError(
        "invalid_request",
        "Provide valid numeric latitude (-90..90) and longitude (-180..180).",
      );
    }

    const defaultCurrency = region.startsWith("CA_")
      ? "CAD"
      : /^(GZ|SH|BJ|SZ|HZ|CD)_/.test(region)
        ? "CNY"
        : "USD";
    const rawCurrency = ownField(body, "currency");
    const currency =
      rawCurrency === undefined || rawCurrency === ""
        ? defaultCurrency
        : typeof rawCurrency === "string"
          ? rawCurrency.trim().toUpperCase()
          : "";
    if (currency !== "USD" && currency !== "CAD" && currency !== "CNY") {
      throw new ApiError("invalid_request", "currency must be USD, CAD, or CNY.");
    }

    const rawAmount = ownField(body, "amount_minor");
    const defaultAmount = currency === "CNY" ? 8_800 : currency === "CAD" ? 2_000 : 1_800;
    const amountMinor = rawAmount === undefined ? defaultAmount : Number(rawAmount);
    if (!Number.isInteger(amountMinor) || amountMinor < 0 || amountMinor > 100_000) {
      throw new ApiError(
        "invalid_request",
        "amount_minor must be an integer between 0 and 100000.",
      );
    }

    const rawAccom = ownField(body, "accommodates");
    const accommodates = Array.isArray(rawAccom)
      ? rawAccom.filter((a): a is string => typeof a === "string")
      : [];

    const trace = traceOf(request);
    const created = await this.admin.createVenue({
      name,
      region,
      neighborhood,
      address,
      category: rawCategory,
      latitude,
      longitude,
      amountMinor,
      currency,
      accommodates,
      reason,
      operatorId: caller.operatorId,
      now: this.clock(),
      traceId: trace?.traceId,
    });
    this.metrics.observeAdminAction("venue_create");

    return {
      venue: serializeAdminVenue(created),
      audit_recorded: true as const,
      operator_id: caller.operatorId,
      ...(trace === undefined ? {} : { trace_id: trace.traceId }),
    };
  }

  @Post("venues/:id/status")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async updateVenueStatusPost(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.handleVenueStatusChange(request, id, body);
  }

  @Patch("venues/:id")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async updateVenueStatusPatch(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.handleVenueStatusChange(request, id, body);
  }

  private async handleVenueStatusChange(request: FastifyRequest, id: string, body: unknown) {
    const caller = await this.authorize(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const status = parseVenueStatus(ownField(body, "status"));
    const reason = parseReason(body);
    const trace = traceOf(request);

    const outcome = await this.admin.setVenueStatus({
      venueId: id,
      status,
      reason,
      operatorId: caller.operatorId,
      now: this.clock(),
      traceId: trace?.traceId,
    });
    if (outcome.kind === "not_found") throw new ApiError("not_found");

    this.metrics.observeAdminAction("venue_status_change");
    return {
      venue: serializeAdminVenue(outcome.venue),
      audit_recorded: true as const,
      operator_id: caller.operatorId,
      ...(trace === undefined ? {} : { trace_id: trace.traceId }),
    };
  }

  @Get("analytics")
  @Header("cache-control", "no-store")
  async analytics(@Req() request: FastifyRequest, @Query("days") rawDays?: string) {
    await this.authorize(request);
    const days = parseOptionalDays(rawDays);
    const view = await this.admin.analytics(this.clock(), days);
    return {
      window_days: view.windowDays,
      generated_at: view.generatedAt.toISOString(),
      funnel: {
        skill_md_fetched: view.funnel.skillMdFetched,
        pair_codes_created: view.funnel.pairCodesCreated,
        onboarding_completed: view.funnel.onboardingCompleted,
        match_ready_users: view.funnel.matchReadyUsers,
        dates_arranged: view.funnel.datesArranged,
        dates_checked_in: view.funnel.datesCheckedIn,
        mutual_connections: view.funnel.mutualConnections,
        contacts_swapped: view.funnel.contactsSwapped,
      },
      channels: {
        agent_pair: view.channels.agentPair,
        agent_register: view.channels.agentRegister,
        web_json_paste: view.channels.webJsonPaste,
        claim_code: view.channels.claimCode,
      },
      daily_series: view.dailySeries.map((pt) => ({
        date: pt.date,
        onboarded: pt.onboarded,
        dates_arranged: pt.datesArranged,
        checked_in: pt.checkedIn,
        mutuals: pt.mutuals,
      })),
      corridors: view.corridors.map((c) => ({
        region: c.region,
        active_users: c.activeUsers,
        match_ready_users: c.matchReadyUsers,
        active_venues: c.activeVenues,
        active_dates: c.activeDates,
      })),
      auras: view.auras.map((a) => ({
        aura_id: a.auraId,
        count: a.count,
      })),
      neighborhoods: view.neighborhoods.map((n) => ({
        neighborhood: n.neighborhood,
        region: n.region,
        venues_count: n.venuesCount,
        active_dates: n.activeDates,
      })),
    };
  }

  @Get("users")
  @Header("cache-control", "no-store")
  async users(
    @Req() request: FastifyRequest,
    @Query("limit") rawLimit?: string,
    @Query("status") rawStatus?: string,
  ) {
    await this.authorize(request);
    const limit = parseOptionalLimit(rawLimit);
    const status =
      rawStatus === undefined || rawStatus === "" ? undefined : parseUserStatus(rawStatus);
    const list = await this.admin.listUsers({ limit, status, now: this.clock() });
    return {
      users: list.map(serializeAdminUser),
    };
  }

  @Post("users/:id/status")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async setUserStatus(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const caller = await this.authorize(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const status = parseUserStatus(ownField(body, "status"));
    const reason = parseReason(body);
    const trace = traceOf(request);

    const outcome = await this.admin.setUserStatus({
      userId: id,
      status,
      reason,
      operatorId: caller.operatorId,
      now: this.clock(),
      traceId: trace?.traceId,
    });
    if (outcome.kind === "not_found") throw new ApiError("not_found");

    this.metrics.observeAdminAction("user_status_change");
    return {
      user: serializeAdminUser(outcome.user),
      audit_recorded: true as const,
      operator_id: caller.operatorId,
      ...(trace === undefined ? {} : { trace_id: trace.traceId }),
    };
  }

  @Get("audit-events")
  @Header("cache-control", "no-store")
  async auditEvents(@Req() request: FastifyRequest, @Query("limit") rawLimit?: string) {
    await this.authorize(request);
    const limit = parseOptionalLimit(rawLimit);
    const events = await this.admin.listAuditEvents(limit);
    return {
      events: events.map((ev) => ({
        id: ev.id,
        at: ev.at.toISOString(),
        actor_type: ev.actorType,
        actor_ref: ev.actorRef,
        action: ev.action,
        object_type: ev.objectType,
        object_id: ev.objectId,
        metadata: ev.metadata,
      })),
    };
  }

  @Get("waitlist")
  @Header("cache-control", "no-store")
  async getWaitlist(@Req() request: FastifyRequest, @Query("limit") rawLimit?: string) {
    await this.authorize(request);
    const limit = parseOptionalLimit(rawLimit);
    const view = await this.waitlist.summary(limit);
    return {
      total: view.total,
      by_platform: view.byPlatform,
      by_region: view.byRegion,
      by_source: view.bySource,
      recent: view.recent.map((r) => ({
        id: r.id,
        email: r.email,
        platform: r.platform,
        region: r.region,
        referral_source: r.referralSource,
        created_at: r.createdAt.toISOString(),
        updated_at: r.updatedAt.toISOString(),
      })),
    };
  }
}
