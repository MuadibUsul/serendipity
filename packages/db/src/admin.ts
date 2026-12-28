import { createDate, transition } from "@serendipity/domain";
import type { Actor, DateEvent, DateRecord, DateState } from "@serendipity/domain";
import { isSafeVenueCategory } from "@serendipity/invitations";
import type { SafeVenueCategory } from "@serendipity/invitations";
import { isSafeDateTimeWindow, timeZoneForRegion } from "@serendipity/matching";
import {
  PAYMENT_LIFECYCLE,
  REFUND_LIFECYCLE,
  decideRefundPolicy,
  idempotencyKey,
} from "@serendipity/payments";
import type { PaymentProvider, PaymentState } from "@serendipity/payments";
import { effectOf } from "@serendipity/safety";
import type { Category, Decision, ReportState, Risk } from "@serendipity/safety";

import { inAuditedTransaction } from "./audit.js";
import type { AuditedTransaction, TransactionPool } from "./audit.js";
import type { Queryable } from "./queryable.js";

export const ADMIN_REPORT_DECISIONS = [
  "uphold",
  "suspend",
  "warn",
  "dismiss",
  "under_review",
  "overturn_appeal",
] as const;

export type AdminReportDecision = (typeof ADMIN_REPORT_DECISIONS)[number];

export type AdminVenueStatus = "active" | "pending" | "suspended" | "closed";

export interface AdminDbOverview {
  readonly users: {
    readonly total: number;
    readonly active: number;
    readonly paused: number;
    readonly suspended: number;
    readonly verified: number;
  };
  readonly datesByState: Readonly<Record<string, number>>;
  readonly activeDatesTotal: number;
  readonly safetyReports: {
    readonly open: number;
    readonly highRiskOpen: number;
    readonly underReview: number;
    readonly actioned: number;
    readonly dismissed: number;
    readonly overturned: number;
  };
  readonly payments: {
    readonly paidOrders: number;
    readonly pendingRefunds: number;
  };
  readonly venues: {
    readonly active: number;
    readonly total: number;
  };
  readonly soulmateIntelligence?: {
    readonly memoryProfilesActive: number;
    readonly episodicOutcomesTotal: number;
    readonly preferenceDivergencesDetected: number;
  };
}

export interface AdminReportView {
  readonly id: string;
  readonly dateId: string | null;
  readonly reporterRef: string;
  readonly subjectRef: string;
  readonly category: Category;
  readonly risk: Risk;
  readonly status: ReportState;
  readonly reviewStage: "open" | "under_review" | "resolved";
  readonly decision: Decision | null;
  readonly effect: {
    readonly accountSuspended: boolean;
    readonly matchHoldActive: boolean;
  };
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
}

export interface AdminDateView {
  readonly id: string;
  readonly partyARef: string;
  readonly partyBRef: string;
  readonly venueName: string;
  readonly venueCategory?: SafeVenueCategory | undefined;
  readonly isPublicSpace?: true | undefined;
  readonly safeHoursVerified?: boolean | undefined;
  readonly scheduledAt: Date | null;
  readonly endsAt: Date | null;
  readonly dateState: DateState;
  readonly amountMinor: number;
  readonly currency: string;
  readonly payments: {
    readonly paidCount: number;
    readonly refundedCount: number;
  };
  readonly checkins: {
    readonly checkedInCount: number;
    readonly revealed: boolean;
  };
}

export interface AdminVenueView {
  readonly id: string;
  readonly name: string;
  readonly region: string;
  readonly category?: SafeVenueCategory | undefined;
  readonly neighborhood?: string | null | undefined;
  readonly isPublicSpace?: true | undefined;
  readonly safeHoursWindow?: string | undefined;
  readonly status: AdminVenueStatus;
  readonly active: boolean;
  readonly amountMinor: number;
  readonly currency: string;
  readonly scheduledDatesCount: number;
}

export type ResolveReportOutcome =
  | { readonly kind: "resolved"; readonly report: AdminReportView }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly message: string };

export type ForceMajeureOutcome =
  | {
      readonly kind: "cancelled";
      readonly dateId: string;
      readonly dateState: DateState;
      readonly refundedOrders: number;
      readonly totalRefundMinor: number;
      readonly percentage: 100;
      readonly tier: "full_force_majeure";
      readonly participantIds: readonly [string, string];
    }
  | { readonly kind: "not_found" }
  | { readonly kind: "wrong_state"; readonly dateState: DateState };

export interface AdminRepository {
  overview(now: Date): Promise<AdminDbOverview>;
  listReports(limit?: number): Promise<readonly AdminReportView[]>;
  resolveReport(input: {
    readonly reportId: string;
    readonly decision: AdminReportDecision;
    readonly reason: string;
    readonly operatorId: string;
    readonly now: Date;
    readonly traceId?: string | undefined;
  }): Promise<ResolveReportOutcome>;
  listDates(limit?: number): Promise<readonly AdminDateView[]>;
  forceMajeureDate(input: {
    readonly dateId: string;
    readonly reason: string;
    readonly operatorId: string;
    readonly provider: PaymentProvider;
    readonly now: Date;
    readonly traceId?: string | undefined;
  }): Promise<ForceMajeureOutcome>;
  listVenues(limit?: number): Promise<readonly AdminVenueView[]>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEFAULT_AMOUNT_MINOR = 1_800;
const DEFAULT_CURRENCY = "USD";

const ACTIVE_DATE_STATES: readonly DateState[] = [
  "INVITED",
  "BOTH_ACCEPTED",
  "PAYMENT_PENDING",
  "BOTH_PAID",
  "VENUE_RESERVED",
  "CONFIRMED",
  "VENUE_UNAVAILABLE",
  "CHECKIN_PARTIAL",
  "BOTH_CHECKED_IN",
  "REVEALED",
  "SAFETY_HOLD",
];

const OPS_ACTOR: Actor = { kind: "staff", role: "ops" };
const SAFETY_ACTOR: Actor = { kind: "staff", role: "safety" };
const PAYMENTS_ACTOR: Actor = { kind: "system", source: "payments" };

/**
 * Deterministic pseudonymous reference (`usr_<10hex>`) for staff consoles so
 * raw user UUIDs, phone numbers, chat messages, and KYC artifacts never cross
 * `/v1/admin/*`.
 */
export function pseudonymOf(userId: string): string {
  const cleaned = userId
    .replaceAll("-", "")
    .toLowerCase()
    .replace(/[^0-9a-f]/g, "");
  return `usr_${cleaned.padEnd(10, "0").slice(0, 10)}`;
}

function staffActorUuid(operatorId: string): string | null {
  return UUID_RE.test(operatorId) ? operatorId : null;
}

async function auditStaff(
  tx: AuditedTransaction,
  operatorId: string,
  action: string,
  objectType: string,
  objectId: string | null,
  metadata: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  await tx.audit({
    actorType: "staff",
    actorId: staffActorUuid(operatorId),
    action,
    objectType,
    objectId,
    metadata: { operator_id: operatorId, ...metadata },
  });
}

async function releaseHoldIfClear(db: Queryable, subjectId: string): Promise<void> {
  await db.query(
    `UPDATE app.users SET match_hold_at = NULL
     WHERE id = $1 AND NOT EXISTS (
       SELECT 1 FROM app.safety_reports
       WHERE subject_id = $1 AND status = 'open' AND risk = 'high'
     )`,
    [subjectId],
  );
}

interface DateLockRow {
  id: string;
  user_a: string;
  user_b: string;
  status: DateState;
  machine_version: number;
  revision: number;
  machine_context: Partial<DateRecord> & { amount_minor?: number; currency?: string };
  start_at: Date | null;
}

interface OrderLockRow {
  id: string;
  user_id: string;
  amount_minor: string;
  currency: string;
  state: PaymentState;
  provider_order_id: string | null;
}

function toDateRecord(row: DateLockRow): DateRecord {
  const defaults = createDate();
  const ctx = row.machine_context;
  return {
    machineVersion: row.machine_version,
    state: row.status,
    revision: row.revision,
    accepted: ctx.accepted ?? defaults.accepted,
    paymentsOpened: ctx.paymentsOpened ?? defaults.paymentsOpened,
    paid: ctx.paid ?? defaults.paid,
    venueConfirmed: ctx.venueConfirmed ?? defaults.venueConfirmed,
    checkedIn: ctx.checkedIn ?? defaults.checkedIn,
    heldFrom: ctx.heldFrom ?? defaults.heldFrom,
  };
}

function applyDomain(record: DateRecord, event: DateEvent, actor: Actor): DateRecord {
  const result = transition(record, event, actor);
  if (!result.ok) {
    throw new Error(
      `admin: domain refused ${event.type} in ${record.state}: ${result.error.message}`,
    );
  }
  return result.date;
}

async function saveDate(
  db: Queryable,
  dateId: string,
  next: DateRecord,
  expectedRevision: number,
  extraContext: Record<string, unknown>,
): Promise<void> {
  const mergedContext = {
    ...extraContext,
    accepted: next.accepted,
    paymentsOpened: next.paymentsOpened,
    paid: next.paid,
    venueConfirmed: next.venueConfirmed,
    checkedIn: next.checkedIn,
    heldFrom: next.heldFrom,
  };
  const { rowCount } = await db.query(
    `UPDATE app.dates
       SET status = $2, revision = $3, machine_context = $4, updated_at = now()
     WHERE id = $1 AND revision = $5`,
    [dateId, next.state, next.revision, JSON.stringify(mergedContext), expectedRevision],
  );
  if (rowCount !== 1) throw new Error("admin: date modified concurrently");
}

function clampLimit(limit: number | undefined, fallback = 50, max = 200): number {
  if (limit === undefined || !Number.isInteger(limit) || limit < 1) return fallback;
  return Math.min(limit, max);
}

export function pgAdminRepository(pool: TransactionPool & Queryable): AdminRepository {
  return {
    async overview(now) {
      const [userRes, verifiedRes, dateRes, reportRes, payRes, venueRes, memoryRes] =
        await Promise.all([
          pool.query<{ status: string; n: number }>(
            `SELECT status, count(*)::int AS n
           FROM app.users
           WHERE status <> 'deleted'
           GROUP BY status`,
          ),
          pool.query<{ n: number }>(
            `SELECT count(DISTINCT ia.user_id)::int AS n
           FROM app.identity_attestations ia
           JOIN app.users u ON u.id = ia.user_id
           WHERE u.status <> 'deleted'
             AND ia.age_verified
             AND ia.real_person_verified
             AND (ia.expires_at IS NULL OR ia.expires_at > $1)`,
            [now],
          ),
          pool.query<{ status: DateState; n: number }>(
            `SELECT status, count(*)::int AS n FROM app.dates GROUP BY status`,
          ),
          pool.query<{
            open: number;
            high_risk_open: number;
            under_review: number;
            actioned: number;
            dismissed: number;
            overturned: number;
          }>(
            `SELECT
             count(*) FILTER (WHERE r.status = 'open')::int AS open,
             count(*) FILTER (WHERE r.status = 'open' AND r.risk = 'high')::int AS high_risk_open,
             count(*) FILTER (
               WHERE r.status = 'open'
                 AND EXISTS (
                   SELECT 1 FROM app.audit_events a
                   WHERE a.object_type = 'safety_report'
                     AND a.object_id = r.id
                     AND a.action = 'admin.safety.under_review'
                 )
             )::int AS under_review,
             count(*) FILTER (WHERE r.status = 'actioned')::int AS actioned,
             count(*) FILTER (WHERE r.status = 'dismissed')::int AS dismissed,
             count(*) FILTER (WHERE r.status = 'overturned')::int AS overturned
           FROM app.safety_reports r`,
          ),
          pool.query<{ paid_orders: number; pending_refunds: number }>(
            `SELECT
             (SELECT count(*)::int FROM app.payment_orders WHERE state = 'PAID') AS paid_orders,
             (SELECT count(*)::int FROM app.refunds WHERE state IN ('REQUESTED', 'PENDING')) AS pending_refunds`,
          ),
          pool.query<{ total: number; active: number }>(
            `SELECT
             count(*)::int AS total,
             count(*) FILTER (WHERE status = 'active')::int AS active
           FROM app.venues`,
          ),
          pool.query<{
            memory_profiles_active: number;
            episodic_outcomes_total: number;
            preference_divergences_detected: number;
          }>(
            `SELECT
             (SELECT count(*)::int FROM app.preference_posteriors p
              JOIN app.users u ON u.id = p.user_id WHERE u.status <> 'deleted') AS memory_profiles_active,
             (SELECT count(*)::int FROM app.agent_memories m
              JOIN app.users u ON u.id = m.user_id
              WHERE u.status <> 'deleted' AND m.tier = 'episodic_outcome') AS episodic_outcomes_total,
             (SELECT count(*)::int FROM app.preference_posteriors p
              JOIN app.users u ON u.id = p.user_id
              WHERE u.status <> 'deleted' AND p.divergence_insight IS NOT NULL) AS preference_divergences_detected`,
          ),
        ]);

      let totalUsers = 0;
      let activeUsers = 0;
      let pausedUsers = 0;
      let suspendedUsers = 0;
      for (const row of userRes.rows) {
        totalUsers += row.n;
        if (row.status === "active") activeUsers = row.n;
        else if (row.status === "paused") pausedUsers = row.n;
        else if (row.status === "suspended") suspendedUsers = row.n;
      }

      const datesByState: Record<string, number> = {};
      const activeSet = new Set<string>(ACTIVE_DATE_STATES);
      let activeDatesTotal = 0;
      for (const row of dateRes.rows) {
        datesByState[row.status] = row.n;
        if (activeSet.has(row.status)) activeDatesTotal += row.n;
      }

      const rep = reportRes.rows[0];
      const pay = payRes.rows[0];
      const ven = venueRes.rows[0];
      const mem = memoryRes.rows[0];

      return {
        users: {
          total: totalUsers,
          active: activeUsers,
          paused: pausedUsers,
          suspended: suspendedUsers,
          verified: verifiedRes.rows[0]?.n ?? 0,
        },
        datesByState,
        activeDatesTotal,
        safetyReports: {
          open: rep?.open ?? 0,
          highRiskOpen: rep?.high_risk_open ?? 0,
          underReview: rep?.under_review ?? 0,
          actioned: rep?.actioned ?? 0,
          dismissed: rep?.dismissed ?? 0,
          overturned: rep?.overturned ?? 0,
        },
        payments: {
          paidOrders: pay?.paid_orders ?? 0,
          pendingRefunds: pay?.pending_refunds ?? 0,
        },
        venues: {
          active: ven?.active ?? 0,
          total: ven?.total ?? 0,
        },
        soulmateIntelligence: {
          memoryProfilesActive: mem?.memory_profiles_active ?? 0,
          episodicOutcomesTotal: mem?.episodic_outcomes_total ?? 0,
          preferenceDivergencesDetected: mem?.preference_divergences_detected ?? 0,
        },
      };
    },

    async listReports(limit) {
      const cap = clampLimit(limit);
      const { rows } = await pool.query<{
        id: string;
        date_id: string | null;
        reporter_id: string;
        subject_id: string;
        category: Category;
        risk: Risk;
        status: ReportState;
        decision: Decision | null;
        created_at: Date;
        decided_at: Date | null;
        subject_status: string;
        subject_hold: Date | null;
        under_review: boolean;
      }>(
        `SELECT r.id, r.date_id, r.reporter_id, r.subject_id, r.category, r.risk,
                r.status, r.decision, r.created_at, r.decided_at,
                u.status AS subject_status, u.match_hold_at AS subject_hold,
                EXISTS (
                  SELECT 1 FROM app.audit_events a
                  WHERE a.object_type = 'safety_report'
                    AND a.object_id = r.id
                    AND a.action = 'admin.safety.under_review'
                ) AS under_review
         FROM app.safety_reports r
         JOIN app.users u ON u.id = r.subject_id
         ORDER BY (r.status = 'open') DESC, (r.risk = 'high') DESC, r.created_at DESC
         LIMIT $1`,
        [cap],
      );
      return rows.map((row) => ({
        id: row.id,
        dateId: row.date_id,
        reporterRef: pseudonymOf(row.reporter_id),
        subjectRef: pseudonymOf(row.subject_id),
        category: row.category,
        risk: row.risk,
        status: row.status,
        reviewStage:
          row.status !== "open" ? "resolved" : row.under_review ? "under_review" : "open",
        decision: row.decision,
        effect: {
          accountSuspended: row.subject_status === "suspended",
          matchHoldActive: row.subject_hold !== null,
        },
        createdAt: row.created_at,
        decidedAt: row.decided_at,
      }));
    },

    resolveReport: ({ reportId, decision, reason, operatorId, now, traceId }) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<ResolveReportOutcome> => {
          const { rows } = await tx.db.query<{
            id: string;
            date_id: string | null;
            reporter_id: string;
            subject_id: string;
            category: Category;
            risk: Risk;
            status: ReportState;
            decision: Decision | null;
            created_at: Date;
            decided_at: Date | null;
          }>(
            `SELECT id, date_id, reporter_id, subject_id, category, risk, status, decision,
                    created_at, decided_at
             FROM app.safety_reports
             WHERE id = $1
             FOR UPDATE`,
            [reportId],
          );
          const row = rows[0];
          if (row === undefined) {
            await auditStaff(
              tx,
              operatorId,
              "admin.safety.report_not_found",
              "safety_report",
              reportId,
            );
            return { kind: "not_found" };
          }

          let nextStatus: ReportState = row.status;
          let nextDecision: Decision | null = row.decision;
          let nextDecidedAt: Date | null = row.decided_at;
          let markedUnderReview = false;

          if (decision === "under_review") {
            if (row.status !== "open") {
              await auditStaff(
                tx,
                operatorId,
                "admin.safety.resolve_refused",
                "safety_report",
                reportId,
                { status: row.status, requested_decision: decision },
              );
              return {
                kind: "conflict",
                message: "Only open safety reports can be marked under review.",
              };
            }
            markedUnderReview = true;
            await tx.db.query(
              `UPDATE app.users
               SET match_hold_at = coalesce(match_hold_at, $2), updated_at = $2
               WHERE id = $1`,
              [row.subject_id, now],
            );
            await auditStaff(
              tx,
              operatorId,
              "admin.safety.under_review",
              "safety_report",
              reportId,
              { reason },
            );
          } else if (decision === "overturn_appeal") {
            if (row.status !== "actioned") {
              await auditStaff(
                tx,
                operatorId,
                "admin.safety.resolve_refused",
                "safety_report",
                reportId,
                { status: row.status, requested_decision: decision },
              );
              return {
                kind: "conflict",
                message: "Only actioned safety reports can be overturned on appeal.",
              };
            }
            const { rowCount: updatedAppeal } = await tx.db.query(
              `UPDATE app.safety_appeals
               SET status = 'overturned', decided_by = $2, decided_at = $3
               WHERE report_id = $1 AND status = 'open'`,
              [reportId, operatorId, now],
            );
            if ((updatedAppeal ?? 0) === 0) {
              await tx.db.query(
                `INSERT INTO app.safety_appeals
                   (report_id, statement, status, recorded_by, decided_by, decided_at, created_at)
                 VALUES ($1, $2, 'overturned', $3, $3, $4, $4)`,
                [reportId, reason, operatorId, now],
              );
            }
            await tx.db.query(`UPDATE app.safety_reports SET status = 'overturned' WHERE id = $1`, [
              reportId,
            ]);
            nextStatus = "overturned";
            await tx.db.query(
              `UPDATE app.users SET status = 'active', updated_at = $2
               WHERE id = $1 AND status = 'suspended' AND NOT EXISTS (
                 SELECT 1 FROM app.safety_reports
                 WHERE subject_id = $1 AND status = 'actioned' AND decision = 'suspend'
               )`,
              [row.subject_id, now],
            );
            await releaseHoldIfClear(tx.db, row.subject_id);
            await auditStaff(
              tx,
              operatorId,
              "admin.safety.appeal_overturned",
              "safety_report",
              reportId,
              { reason },
            );
          } else {
            if (row.status !== "open") {
              await auditStaff(
                tx,
                operatorId,
                "admin.safety.resolve_refused",
                "safety_report",
                reportId,
                { status: row.status, requested_decision: decision },
              );
              return {
                kind: "conflict",
                message: "This safety report has already been decided.",
              };
            }
            const effectiveDecision: Decision = decision === "uphold" ? "suspend" : decision;
            const effect = effectOf(effectiveDecision);
            await tx.db.query(
              `UPDATE app.safety_reports
               SET status = $2, decision = $3, decided_by = $4, decided_at = $5
               WHERE id = $1`,
              [reportId, effect.report, effectiveDecision, operatorId, now],
            );
            nextStatus = effect.report;
            nextDecision = effectiveDecision;
            nextDecidedAt = now;
            if (effect.suspend) {
              await tx.db.query(
                `UPDATE app.users
                 SET status = 'suspended', paused_reason = NULL, paused_at = NULL, updated_at = $2
                 WHERE id = $1 AND status IN ('pending', 'active', 'paused')`,
                [row.subject_id, now],
              );
              await auditStaff(tx, operatorId, "account.suspended", "user", row.subject_id, {
                report_id: reportId,
              });
            }
            if (effect.releaseHold) {
              await releaseHoldIfClear(tx.db, row.subject_id);
            }
            await auditStaff(tx, operatorId, "admin.safety.decided", "safety_report", reportId, {
              decision: effectiveDecision,
              requested_decision: decision,
              reason,
            });
          }

          const { rows: subjectRows } = await tx.db.query<{
            status: string;
            match_hold_at: Date | null;
          }>(`SELECT status, match_hold_at FROM app.users WHERE id = $1`, [row.subject_id]);
          const subject = subjectRows[0];

          return {
            kind: "resolved",
            report: {
              id: row.id,
              dateId: row.date_id,
              reporterRef: pseudonymOf(row.reporter_id),
              subjectRef: pseudonymOf(row.subject_id),
              category: row.category,
              risk: row.risk,
              status: nextStatus,
              reviewStage:
                nextStatus !== "open" ? "resolved" : markedUnderReview ? "under_review" : "open",
              decision: nextDecision,
              effect: {
                accountSuspended: subject?.status === "suspended",
                matchHoldActive: (subject?.match_hold_at ?? null) !== null,
              },
              createdAt: row.created_at,
              decidedAt: nextDecidedAt,
            },
          };
        },
        { traceId },
      ),

    async listDates(limit) {
      const cap = clampLimit(limit);
      const { rows } = await pool.query<{
        id: string;
        user_a: string;
        user_b: string;
        venue_name: string | null;
        venue_category?: string | null;
        venue_region?: string | null;
        venue_amount_minor?: number | null;
        venue_currency?: string | null;
        start_at: Date | null;
        end_at: Date | null;
        status: DateState;
        machine_context: {
          amount_minor?: number;
          currency?: string;
          time_zone?: string;
          paid?: { A?: boolean; B?: boolean };
          checkedIn?: { A?: boolean; B?: boolean };
        };
        paid_count: number;
        refunded_count: number;
        db_checkin_count: number;
      }>(
        `SELECT d.id, d.user_a, d.user_b, v.name AS venue_name,
                v.category AS venue_category, v.region AS venue_region,
                v.amount_minor AS venue_amount_minor, v.currency AS venue_currency,
                d.start_at, d.end_at, d.status, d.machine_context,
                (SELECT count(*)::int FROM app.payment_orders p
                 WHERE p.date_id = d.id AND p.state = 'PAID') AS paid_count,
                (SELECT count(*)::int FROM app.payment_orders p
                 WHERE p.date_id = d.id AND p.state IN ('REFUND_REQUESTED', 'PARTIALLY_REFUNDED', 'REFUNDED')) AS refunded_count,
                (SELECT count(*)::int FROM app.checkins c
                 WHERE c.date_id = d.id) AS db_checkin_count
         FROM app.dates d
         LEFT JOIN app.venues v ON v.id = d.venue_id
         ORDER BY d.created_at DESC
         LIMIT $1`,
        [cap],
      );

      return rows.map((row) => {
        const ctx = row.machine_context;
        const checkedA = ctx.checkedIn?.A === true;
        const checkedB = ctx.checkedIn?.B === true;
        const ctxCheckins = (checkedA ? 1 : 0) + (checkedB ? 1 : 0);
        const checkedInCount = Math.max(ctxCheckins, row.db_checkin_count);
        const bothCheckedIn = checkedInCount >= 2 || (checkedA && checkedB);
        const revealed =
          row.status === "REVEALED" ||
          (bothCheckedIn &&
            (row.status === "COMPLETED" ||
              row.status === "POST_DATE_FEEDBACK" ||
              row.status === "CLOSED"));

        const ctxPaid = (ctx.paid?.A === true ? 1 : 0) + (ctx.paid?.B === true ? 1 : 0);
        const paidCount = row.paid_count > 0 || row.refunded_count > 0 ? row.paid_count : ctxPaid;

        const amountMinor =
          typeof ctx.amount_minor === "number" &&
          Number.isInteger(ctx.amount_minor) &&
          ctx.amount_minor > 0
            ? ctx.amount_minor
            : typeof row.venue_amount_minor === "number"
              ? row.venue_amount_minor
              : DEFAULT_AMOUNT_MINOR;
        const currency =
          typeof ctx.currency === "string" && /^[A-Z]{3}$/.test(ctx.currency)
            ? ctx.currency
            : typeof row.venue_currency === "string" && /^[A-Z]{3}$/.test(row.venue_currency)
              ? row.venue_currency
              : DEFAULT_CURRENCY;
        const tz =
          typeof ctx.time_zone === "string" ? ctx.time_zone : timeZoneForRegion(row.venue_region);

        return {
          id: row.id,
          partyARef: pseudonymOf(row.user_a),
          partyBRef: pseudonymOf(row.user_b),
          venueName: row.venue_name ?? "待分配合作门店",
          venueCategory: isSafeVenueCategory(row.venue_category)
            ? row.venue_category
            : "public_cafe",
          isPublicSpace: true,
          safeHoursVerified:
            row.start_at === null ? true : isSafeDateTimeWindow(row.start_at, row.end_at, tz),
          scheduledAt: row.start_at,
          endsAt: row.end_at,
          dateState: row.status,
          amountMinor,
          currency,
          payments: {
            paidCount,
            refundedCount: row.refunded_count,
          },
          checkins: {
            checkedInCount,
            revealed,
          },
        };
      });
    },

    forceMajeureDate: ({ dateId, reason, operatorId, provider, now, traceId }) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<ForceMajeureOutcome> => {
          const { rows } = await tx.db.query<DateLockRow>(
            `SELECT id, user_a, user_b, status, machine_version, revision, machine_context, start_at
             FROM app.dates
             WHERE id = $1
             FOR UPDATE`,
            [dateId],
          );
          const dateRow = rows[0];
          if (dateRow === undefined) {
            await auditStaff(tx, operatorId, "admin.date.force_majeure_not_found", "date", dateId);
            return { kind: "not_found" };
          }

          let record = toDateRecord(dateRow);
          const expectedRev = record.revision;

          const cancelRes =
            record.state === "SAFETY_HOLD"
              ? transition(record, { type: "SAFETY_RESOLVED", resolution: "cancel" }, SAFETY_ACTOR)
              : transition(record, { type: "CANCEL" }, OPS_ACTOR);

          if (!cancelRes.ok) {
            await auditStaff(tx, operatorId, "admin.date.force_majeure_refused", "date", dateId, {
              state: record.state,
            });
            return { kind: "wrong_state", dateState: record.state };
          }
          record = cancelRes.date;

          await tx.db.query(
            `UPDATE app.date_invites SET status = 'withdrawn'
             WHERE date_id = $1 AND status = 'pending'`,
            [dateId],
          );

          const { rows: paidOrders } = await tx.db.query<OrderLockRow>(
            `SELECT id, user_id, amount_minor, currency, state, provider_order_id
             FROM app.payment_orders
             WHERE date_id = $1 AND state = 'PAID'
             FOR UPDATE`,
            [dateId],
          );

          let refundedOrders = 0;
          let totalRefundMinor = 0;
          let allSettled = true;

          for (const order of paidOrders) {
            const amountMinor = Number(order.amount_minor);
            const policy = decideRefundPolicy({
              amountMinor,
              startsAt: dateRow.start_at ?? now,
              cancelledAt: now,
              reason: "venue_unavailable",
            });
            if (policy.refundMinor > 0 && order.provider_order_id !== null) {
              const key = idempotencyKey(dateId, order.user_id, "refund_force_majeure", 1);
              const res = await provider.requestRefund({
                providerOrderId: order.provider_order_id,
                amountMinor: policy.refundMinor,
                currency: order.currency,
                idempotencyKey: key,
                reason: "venue_unavailable",
              });
              REFUND_LIFECYCLE.assertCan("REQUESTED", res.state);
              await tx.db.query(
                `INSERT INTO app.refunds
                   (payment_order_id, amount_minor, state, reason, requested_by, provider_refund_id,
                    idempotency_key, created_at, settled_at)
                 VALUES ($1, $2, $3, 'venue_unavailable', 'staff', $4, $5, $6, $7)
                 ON CONFLICT (idempotency_key) DO NOTHING`,
                [
                  order.id,
                  policy.refundMinor,
                  res.state,
                  res.providerRefundId,
                  key,
                  now,
                  res.settledAt,
                ],
              );
              const targetOrderState: PaymentState =
                res.state === "SUCCEEDED" ? "REFUNDED" : "REFUND_REQUESTED";
              PAYMENT_LIFECYCLE.assertCan(order.state, targetOrderState);
              await tx.db.query(
                `UPDATE app.payment_orders SET state = $2, updated_at = $3 WHERE id = $1`,
                [order.id, targetOrderState, now],
              );
              refundedOrders += 1;
              totalRefundMinor += policy.refundMinor;
              if (res.state !== "SUCCEEDED") allSettled = false;
            }
          }

          if (allSettled && record.state === "CANCELLED_REFUND_PENDING") {
            record = applyDomain(record, { type: "REFUND_SETTLED" }, PAYMENTS_ACTOR);
          }

          if (record.revision !== expectedRev) {
            await saveDate(tx.db, dateId, record, expectedRev, dateRow.machine_context);
          }

          await auditStaff(tx, operatorId, "admin.date.force_majeure", "date", dateId, {
            reason,
            date_state: record.state,
            refunded_orders: refundedOrders,
            total_refund_minor: totalRefundMinor,
            tier: "full_force_majeure",
          });

          return {
            kind: "cancelled",
            dateId,
            dateState: record.state,
            refundedOrders,
            totalRefundMinor,
            percentage: 100,
            tier: "full_force_majeure",
            participantIds: [dateRow.user_a, dateRow.user_b],
          };
        },
        { traceId },
      ),

    async listVenues(limit) {
      const cap = clampLimit(limit);
      const fmtMin = (m: number) =>
        `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      const { rows } = await pool.query<{
        id: string;
        name: string;
        region: string;
        category?: string | null;
        neighborhood?: string | null;
        safe_start_minute?: number | null;
        safe_end_minute?: number | null;
        amount_minor?: number | null;
        currency?: string | null;
        status: AdminVenueStatus;
        scheduled_dates_count: number;
      }>(
        `SELECT v.id, v.name, v.region, v.category, v.neighborhood,
                v.safe_start_minute, v.safe_end_minute, v.amount_minor, v.currency, v.status,
                count(d.id) FILTER (WHERE d.status = ANY($1))::int AS scheduled_dates_count
         FROM app.venues v
         LEFT JOIN app.dates d ON d.venue_id = v.id
         GROUP BY v.id
         ORDER BY (v.status = 'active') DESC, v.created_at ASC
         LIMIT $2`,
        [ACTIVE_DATE_STATES, cap],
      );
      return rows.map((row) => {
        const startMin = typeof row.safe_start_minute === "number" ? row.safe_start_minute : 600;
        const endMin = typeof row.safe_end_minute === "number" ? row.safe_end_minute : 1290;
        return {
          id: row.id,
          name: row.name,
          region: row.region,
          category: isSafeVenueCategory(row.category) ? row.category : "public_cafe",
          neighborhood: row.neighborhood ?? null,
          isPublicSpace: true,
          safeHoursWindow: `${fmtMin(startMin)}-${fmtMin(endMin)}`,
          status: row.status,
          active: row.status === "active",
          amountMinor:
            typeof row.amount_minor === "number" && row.amount_minor >= 0
              ? row.amount_minor
              : DEFAULT_AMOUNT_MINOR,
          currency:
            typeof row.currency === "string" && /^[A-Z]{3}$/.test(row.currency)
              ? row.currency
              : DEFAULT_CURRENCY,
          scheduledDatesCount: row.scheduled_dates_count,
        };
      });
    },
  };
}
