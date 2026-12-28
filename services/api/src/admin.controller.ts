import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ADMIN_REPORT_DECISIONS } from "@serendipity/db/admin";
import type { AdminReportDecision, AdminReportView, AdminRepository } from "@serendipity/db/admin";
import type { PushNotifier } from "@serendipity/db/push";
import type { PaymentProvider } from "@serendipity/payments";
import type { FastifyRequest } from "fastify";

import { ownField } from "./body.js";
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
      venues: list.map((venue) => ({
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
      })),
    };
  }
}
