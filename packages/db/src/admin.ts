import { createDate, transition } from "@serendipity/domain";
import type { Actor, DateEvent, DateRecord, DateState } from "@serendipity/domain";
import { CURATED_AURA_IDS, isCuratedAuraId, isSafeVenueCategory } from "@serendipity/invitations";
import type { CuratedAuraId, SafeVenueCategory } from "@serendipity/invitations";
import {
  isSafeDateTimeWindow,
  resolvePersonalAura,
  timeZoneForRegion,
} from "@serendipity/matching";
import {
  PAYMENT_LIFECYCLE,
  REFUND_LIFECYCLE,
  decideRefundPolicy,
  idempotencyKey,
} from "@serendipity/payments";
import type { PaymentProvider, PaymentState } from "@serendipity/payments";
import { DIETARY_RESTRICTIONS, isFactKey, missingForScheduling } from "@serendipity/profile";
import type { Fact, FactKey } from "@serendipity/profile";
import { redactFields } from "@serendipity/redact";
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
export const ADMIN_MUTABLE_VENUE_STATUSES = ["active", "suspended", "closed"] as const;
export type AdminMutableVenueStatus = (typeof ADMIN_MUTABLE_VENUE_STATUSES)[number];

export const ADMIN_USER_STATUSES = ["active", "paused", "suspended"] as const;
export type AdminUserStatus = (typeof ADMIN_USER_STATUSES)[number];

export interface AdminAnalyticsDailyPoint {
  readonly date: string;
  readonly onboarded: number;
  readonly datesArranged: number;
  readonly checkedIn: number;
  readonly mutuals: number;
}

export interface AdminAnalyticsCorridor {
  readonly region: string;
  readonly activeUsers: number;
  readonly matchReadyUsers: number;
  readonly activeVenues: number;
  readonly activeDates: number;
}

export interface AdminAnalyticsAuraCount {
  readonly auraId: string;
  readonly count: number;
}

export interface AdminAnalyticsNeighborhood {
  readonly neighborhood: string;
  readonly region: string;
  readonly venuesCount: number;
  readonly activeDates: number;
}

export interface AdminAnalyticsView {
  readonly windowDays: number;
  readonly generatedAt: Date;
  readonly funnel: {
    readonly skillMdFetched: number;
    readonly pairCodesCreated: number;
    readonly onboardingCompleted: number;
    readonly matchReadyUsers: number;
    readonly datesArranged: number;
    readonly datesCheckedIn: number;
    readonly mutualConnections: number;
    readonly contactsSwapped: number;
  };
  readonly channels: {
    readonly agentPair: number;
    readonly agentRegister: number;
    readonly webJsonPaste: number;
    readonly claimCode: number;
  };
  readonly dailySeries: readonly AdminAnalyticsDailyPoint[];
  readonly corridors: readonly AdminAnalyticsCorridor[];
  readonly auras: readonly AdminAnalyticsAuraCount[];
  readonly neighborhoods: readonly AdminAnalyticsNeighborhood[];
}

export interface AdminUserView {
  readonly id: string;
  readonly userRef: string;
  readonly status: "active" | "paused" | "suspended" | "pending";
  readonly region: string | null;
  readonly onboardingChannel: string;
  readonly personalAura: CuratedAuraId;
  readonly ageVerified: boolean;
  readonly matchReady: boolean;
  readonly datesCount: number;
  readonly createdAt: Date;
}

export type SetUserStatusOutcome =
  { readonly kind: "updated"; readonly user: AdminUserView } | { readonly kind: "not_found" };

export interface CreateAdminVenueInput {
  readonly name: string;
  readonly region: string;
  readonly neighborhood: string | null;
  readonly address: string;
  readonly category: SafeVenueCategory;
  readonly latitude: number;
  readonly longitude: number;
  readonly amountMinor: number;
  readonly currency: string;
  readonly accommodates: readonly string[];
  readonly reason: string;
  readonly operatorId: string;
  readonly now: Date;
  readonly traceId?: string | undefined;
}

export type SetVenueStatusOutcome =
  { readonly kind: "updated"; readonly venue: AdminVenueView } | { readonly kind: "not_found" };

export interface AdminAuditEventView {
  readonly id: string;
  readonly at: Date;
  readonly actorType: string;
  readonly actorRef: string;
  readonly action: string;
  readonly objectType: string;
  readonly objectId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
}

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
  analytics(now: Date, windowDays?: number): Promise<AdminAnalyticsView>;
  listUsers(options?: {
    readonly limit?: number | undefined;
    readonly status?: AdminUserStatus | undefined;
    readonly now?: Date | undefined;
  }): Promise<readonly AdminUserView[]>;
  setUserStatus(input: {
    readonly userId: string;
    readonly status: AdminUserStatus;
    readonly reason: string;
    readonly operatorId: string;
    readonly now: Date;
    readonly traceId?: string | undefined;
  }): Promise<SetUserStatusOutcome>;
  createVenue(input: CreateAdminVenueInput): Promise<AdminVenueView>;
  setVenueStatus(input: {
    readonly venueId: string;
    readonly status: AdminMutableVenueStatus;
    readonly reason: string;
    readonly operatorId: string;
    readonly now: Date;
    readonly traceId?: string | undefined;
  }): Promise<SetVenueStatusOutcome>;
  listAuditEvents(limit?: number): Promise<readonly AdminAuditEventView[]>;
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

function clampDays(days: number | undefined): number {
  if (days === undefined || !Number.isInteger(days) || days < 1) return 7;
  return Math.min(days, 30);
}

function isoDateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function sanitizeAuditMetadata(raw: unknown): Readonly<Record<string, unknown>> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const scrubbed = redactFields(raw as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(scrubbed)) {
    const low = k.toLowerCase();
    if (
      typeof v === "string" &&
      UUID_RE.test(v) &&
      (low === "user_id" ||
        low === "subject_id" ||
        low === "reporter_id" ||
        low === "initiator_user_id" ||
        low === "completed_user_id")
    ) {
      out[k] = pseudonymOf(v);
    } else if (low === "operator_id" && typeof v === "string" && UUID_RE.test(v)) {
      out[k] = `staff_${pseudonymOf(v).slice(4)}`;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function formatSafeHoursWindow(
  startMin: number | null | undefined,
  endMin: number | null | undefined,
): string {
  const s = typeof startMin === "number" ? startMin : 600;
  const e = typeof endMin === "number" ? endMin : 1260;
  const fmt = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return `${fmt(s)}-${fmt(e)}`;
}

async function loadAdminUsersFromDb(
  db: Queryable,
  options: {
    readonly limit: number;
    readonly status?: AdminUserStatus | undefined;
    readonly singleUserId?: string | undefined;
    readonly now: Date;
  },
): Promise<AdminUserView[]> {
  const whereParts = ["u.status <> 'deleted'"];
  const params: unknown[] = [];
  if (options.singleUserId !== undefined) {
    params.push(options.singleUserId);
    whereParts.push(`u.id = $${String(params.length)}`);
  }
  if (options.status !== undefined) {
    params.push(options.status);
    whereParts.push(`u.status = $${String(params.length)}`);
  }
  params.push(options.now);
  const nowParam = `$${String(params.length)}`;
  params.push(options.limit);
  const limitParam = `$${String(params.length)}`;

  const { rows: userRows } = await db.query<{
    id: string;
    status: "active" | "paused" | "suspended" | "pending";
    match_hold_at: Date | null;
    created_at: Date;
    approved_version_id: string | null;
    kyc_verified: boolean;
    aura_hint: string | null;
    telemetry_channel: string | null;
    code_kind: string | null;
    has_byo_memory: boolean;
    has_phone: boolean;
    dates_count: number;
  }>(
    `SELECT u.id, u.status, u.match_hold_at, u.created_at,
            (
              SELECT pv.id FROM app.profile_versions pv
              WHERE pv.user_id = u.id AND pv.approval_state = 'approved'
              ORDER BY pv.version DESC LIMIT 1
            ) AS approved_version_id,
            EXISTS (
              SELECT 1 FROM app.identity_attestations ia
              WHERE ia.user_id = u.id AND ia.age_verified
                AND (ia.expires_at IS NULL OR ia.expires_at > ${nowParam})
            ) AS kyc_verified,
            (
              SELECT m.summary_redacted FROM app.agent_memories m
              WHERE m.user_id = u.id AND m.tier = 'semantic' AND m.axis = 'personal_aura'
              ORDER BY m.created_at DESC LIMIT 1
            ) AS aura_hint,
            (
              SELECT pe.channel FROM app.product_events pe
              WHERE pe.user_id = u.id
                AND pe.channel IN ('agent_pair', 'agent_register', 'web_json_paste')
              ORDER BY pe.created_at ASC LIMIT 1
            ) AS telemetry_channel,
            (
              SELECT aoc.kind FROM app.agent_onboarding_codes aoc
              WHERE aoc.completed_user_id = u.id OR aoc.initiator_user_id = u.id
              ORDER BY aoc.created_at ASC LIMIT 1
            ) AS code_kind,
            EXISTS (
              SELECT 1 FROM app.agent_memories m
              WHERE m.user_id = u.id AND m.source_type = 'byo_ai_import'
            ) AS has_byo_memory,
            EXISTS (
              SELECT 1 FROM app.auth_phone_accounts p WHERE p.user_id = u.id
            ) AS has_phone,
            (
              SELECT count(*)::int FROM app.dates d
              WHERE d.user_a = u.id OR d.user_b = u.id
            ) AS dates_count
     FROM app.users u
     WHERE ${whereParts.join(" AND ")}
     ORDER BY u.created_at DESC
     LIMIT ${limitParam}`,
    params,
  );

  const versionIds = userRows
    .map((r) => r.approved_version_id)
    .filter((id): id is string => id !== null);
  const factsByVersion = new Map<string, Map<FactKey, Fact>>();
  if (versionIds.length > 0) {
    const { rows: factRows } = await db.query<{
      profile_version_id: string;
      key: string;
      value: Fact["value"];
      provenance: Fact["provenance"];
      certainty: Fact["certainty"];
      visibility_scope: Fact["visibility"];
      updated_at: Date;
    }>(
      `SELECT profile_version_id, key, value, provenance, certainty, visibility_scope, updated_at
       FROM app.profile_facts
       WHERE profile_version_id = ANY($1::uuid[])`,
      [versionIds],
    );
    for (const f of factRows) {
      if (!isFactKey(f.key)) continue;
      let map = factsByVersion.get(f.profile_version_id);
      if (map === undefined) {
        map = new Map<FactKey, Fact>();
        factsByVersion.set(f.profile_version_id, map);
      }
      map.set(f.key, {
        key: f.key,
        value: f.value,
        provenance: f.provenance,
        certainty: f.certainty,
        visibility: f.visibility_scope,
        updatedAt: f.updated_at,
      });
    }
  }

  return userRows.map((u) => {
    const facts =
      u.approved_version_id !== null
        ? (factsByVersion.get(u.approved_version_id) ?? new Map<FactKey, Fact>())
        : new Map<FactKey, Fact>();
    const regionFact = facts.get("self.city_region")?.value;
    const region = typeof regionFact === "string" ? regionFact : null;
    const birthFact = facts.get("self.birth_year");
    const adultFromBirthYear =
      birthFact?.provenance === "confirmed" &&
      typeof birthFact.value === "number" &&
      Number.isInteger(birthFact.value) &&
      options.now.getUTCFullYear() - birthFact.value >= 18 &&
      options.now.getUTCFullYear() - birthFact.value <= 100;
    const ageVerified = u.kyc_verified || adultFromBirthYear;
    const matchReady =
      u.status === "active" &&
      u.match_hold_at === null &&
      u.approved_version_id !== null &&
      ageVerified &&
      missingForScheduling(facts).length === 0;

    const onboardingChannel =
      u.telemetry_channel ??
      (u.code_kind === "pair"
        ? "agent_pair"
        : u.code_kind === "claim"
          ? "agent_register"
          : u.has_byo_memory
            ? "web_json_paste"
            : u.has_phone
              ? "phone_otp"
              : "agent_register");

    const personalAura: CuratedAuraId = isCuratedAuraId(u.aura_hint)
      ? u.aura_hint
      : resolvePersonalAura({ facts, aestheticHint: u.aura_hint ?? undefined });

    return {
      id: u.id,
      userRef: pseudonymOf(u.id),
      status: u.status,
      region,
      onboardingChannel,
      personalAura,
      ageVerified,
      matchReady,
      datesCount: u.dates_count,
      createdAt: u.created_at,
    };
  });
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

    async analytics(now, rawDays) {
      const windowDays = clampDays(rawDays);
      const startDayUtc = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (windowDays - 1)),
      );

      const [
        eventCountsRes,
        channelCountsRes,
        eventDailyRes,
        liveCountsRes,
        usersDailyRes,
        datesDailyRes,
        checkinsDailyRes,
        mutualsDailyRes,
        venuesByRegionRes,
        datesByRegionRes,
        neighborhoodsRes,
        allUsersList,
      ] = await Promise.all([
        pool.query<{ event_name: string; n: number }>(
          `SELECT event_name, count(*)::int AS n
           FROM app.product_events
           WHERE created_at >= $1
           GROUP BY event_name`,
          [startDayUtc],
        ),
        pool.query<{ channel: string; n: number }>(
          `SELECT channel, count(*)::int AS n
           FROM app.product_events
           WHERE created_at >= $1 AND channel IS NOT NULL
           GROUP BY channel`,
          [startDayUtc],
        ),
        pool.query<{ day: string; event_name: string; n: number }>(
          `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                  event_name, count(*)::int AS n
           FROM app.product_events
           WHERE created_at >= $1
           GROUP BY 1, 2`,
          [startDayUtc],
        ),
        pool.query<{
          pair_codes: number;
          claim_codes: number;
          approved_users: number;
          dates_total: number;
          dates_checked_in: number;
          mutual_rels: number;
          contacts_swapped: number;
        }>(
          `SELECT
             (SELECT count(*)::int FROM app.agent_onboarding_codes WHERE kind = 'pair' AND created_at >= $1) AS pair_codes,
             (SELECT count(*)::int FROM app.agent_onboarding_codes WHERE kind = 'claim' AND created_at >= $1) AS claim_codes,
             (SELECT count(DISTINCT pv.user_id)::int FROM app.profile_versions pv
              JOIN app.users u ON u.id = pv.user_id
              WHERE u.status <> 'deleted' AND pv.approval_state = 'approved' AND coalesce(pv.approved_at, pv.created_at) >= $1) AS approved_users,
             (SELECT count(*)::int FROM app.dates WHERE created_at >= $1) AS dates_total,
             (SELECT count(DISTINCT date_id)::int FROM app.checkins WHERE verified_at >= $1) AS dates_checked_in,
             (SELECT count(*)::int FROM app.relationships WHERE mutual_opt_in_at >= $1) AS mutual_rels,
             (SELECT count(*)::int FROM (
                SELECT relationship_id FROM app.contact_offers
                WHERE created_at >= $1
                GROUP BY relationship_id HAVING count(DISTINCT user_id) >= 2
              ) swapped) AS contacts_swapped`,
          [startDayUtc],
        ),
        pool.query<{ day: string; n: number }>(
          `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS n
           FROM app.users WHERE status <> 'deleted' AND created_at >= $1 GROUP BY 1`,
          [startDayUtc],
        ),
        pool.query<{ day: string; n: number }>(
          `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS n
           FROM app.dates WHERE created_at >= $1 GROUP BY 1`,
          [startDayUtc],
        ),
        pool.query<{ day: string; n: number }>(
          `SELECT to_char(verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(DISTINCT date_id)::int AS n
           FROM app.checkins WHERE verified_at >= $1 GROUP BY 1`,
          [startDayUtc],
        ),
        pool.query<{ day: string; n: number }>(
          `SELECT to_char(mutual_opt_in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS n
           FROM app.relationships WHERE mutual_opt_in_at >= $1 GROUP BY 1`,
          [startDayUtc],
        ),
        pool.query<{ region: string; active_venues: number }>(
          `SELECT region, count(*) FILTER (WHERE status = 'active')::int AS active_venues
           FROM app.venues GROUP BY region`,
        ),
        pool.query<{ region: string; active_dates: number }>(
          `SELECT v.region, count(d.id)::int AS active_dates
           FROM app.dates d
           JOIN app.venues v ON v.id = d.venue_id
           WHERE d.status = ANY($1)
           GROUP BY v.region`,
          [ACTIVE_DATE_STATES],
        ),
        pool.query<{
          neighborhood: string;
          region: string;
          venues_count: number;
          active_dates: number;
        }>(
          `SELECT coalesce(v.neighborhood, v.region) AS neighborhood,
                  v.region,
                  count(DISTINCT v.id) FILTER (WHERE v.status = 'active')::int AS venues_count,
                  count(d.id) FILTER (WHERE d.status = ANY($1))::int AS active_dates
           FROM app.venues v
           LEFT JOIN app.dates d ON d.venue_id = v.id
           GROUP BY 1, 2
           ORDER BY active_dates DESC, venues_count DESC, 1 ASC
           LIMIT 24`,
          [ACTIVE_DATE_STATES],
        ),
        loadAdminUsersFromDb(pool, { limit: 500, now }),
      ]);

      const evMap = new Map<string, number>();
      for (const r of eventCountsRes.rows) evMap.set(r.event_name, r.n);
      const ev = (name: string) => evMap.get(name) ?? 0;

      const chMap = new Map<string, number>();
      for (const r of channelCountsRes.rows) chMap.set(r.channel, r.n);

      const live = liveCountsRes.rows[0];
      const matchReadyUsers = allUsersList.filter((u) => u.matchReady).length;

      let livePairUsers = 0;
      let liveRegUsers = 0;
      let livePasteUsers = 0;
      for (const u of allUsersList) {
        if (u.createdAt >= startDayUtc) {
          if (u.onboardingChannel === "agent_pair") livePairUsers += 1;
          else if (u.onboardingChannel === "web_json_paste") livePasteUsers += 1;
          else if (u.onboardingChannel === "agent_register") liveRegUsers += 1;
        }
      }

      const pairCodesCreated = Math.max(ev("pair_code_created"), live?.pair_codes ?? 0);
      const onboardingCompleted = Math.max(
        ev("pair_completed") + ev("agent_registered") + ev("web_ai_imported"),
        live?.approved_users ?? 0,
      );
      const skillMdFetched = Math.max(
        ev("skill_md_fetched"),
        pairCodesCreated + onboardingCompleted,
      );

      const evDay = new Map<string, Map<string, number>>();
      for (const r of eventDailyRes.rows) {
        let m = evDay.get(r.day);
        if (m === undefined) {
          m = new Map<string, number>();
          evDay.set(r.day, m);
        }
        m.set(r.event_name, r.n);
      }
      const uDay = new Map(usersDailyRes.rows.map((r) => [r.day, r.n]));
      const dDay = new Map(datesDailyRes.rows.map((r) => [r.day, r.n]));
      const cDay = new Map(checkinsDailyRes.rows.map((r) => [r.day, r.n]));
      const mDay = new Map(mutualsDailyRes.rows.map((r) => [r.day, r.n]));

      const dailySeries: AdminAnalyticsDailyPoint[] = [];
      for (let i = 0; i < windowDays; i += 1) {
        const dayDate = new Date(startDayUtc.getTime() + i * 86_400_000);
        const key = isoDateKey(dayDate);
        const em = evDay.get(key);
        const evOnb =
          (em?.get("pair_completed") ?? 0) +
          (em?.get("agent_registered") ?? 0) +
          (em?.get("web_ai_imported") ?? 0);
        dailySeries.push({
          date: key,
          onboarded: Math.max(evOnb, uDay.get(key) ?? 0),
          datesArranged: Math.max(em?.get("date_arranged") ?? 0, dDay.get(key) ?? 0),
          checkedIn: Math.max(em?.get("date_checked_in") ?? 0, cDay.get(key) ?? 0),
          mutuals: Math.max(em?.get("mutual_connection_unlocked") ?? 0, mDay.get(key) ?? 0),
        });
      }

      const corridorMap = new Map<
        string,
        { activeUsers: number; matchReadyUsers: number; activeVenues: number; activeDates: number }
      >();
      const ensureCorridor = (reg: string) => {
        let entry = corridorMap.get(reg);
        if (entry === undefined) {
          entry = { activeUsers: 0, matchReadyUsers: 0, activeVenues: 0, activeDates: 0 };
          corridorMap.set(reg, entry);
        }
        return entry;
      };
      ensureCorridor("US_SV");
      ensureCorridor("US_SF");
      ensureCorridor("US_NYC");
      ensureCorridor("US_SEA");
      ensureCorridor("US_BOS");
      ensureCorridor("US_LA");
      ensureCorridor("CA_TOR");
      ensureCorridor("CA_VAN");
      for (const u of allUsersList) {
        if (u.region === null) continue;
        const entry = ensureCorridor(u.region);
        if (u.status === "active") entry.activeUsers += 1;
        if (u.matchReady) entry.matchReadyUsers += 1;
      }
      for (const v of venuesByRegionRes.rows) {
        ensureCorridor(v.region).activeVenues = v.active_venues;
      }
      for (const d of datesByRegionRes.rows) {
        ensureCorridor(d.region).activeDates = d.active_dates;
      }
      const corridors: AdminAnalyticsCorridor[] = [...corridorMap.entries()].map(([region, c]) => ({
        region,
        ...c,
      }));

      const auraCounts = new Map<string, number>();
      for (const auraId of CURATED_AURA_IDS) auraCounts.set(auraId, 0);
      for (const u of allUsersList) {
        auraCounts.set(u.personalAura, (auraCounts.get(u.personalAura) ?? 0) + 1);
      }
      const auras: AdminAnalyticsAuraCount[] = [...auraCounts.entries()]
        .map(([auraId, count]) => ({ auraId, count }))
        .sort((a, b) => b.count - a.count || a.auraId.localeCompare(b.auraId));

      return {
        windowDays,
        generatedAt: now,
        funnel: {
          skillMdFetched,
          pairCodesCreated,
          onboardingCompleted,
          matchReadyUsers,
          datesArranged: Math.max(ev("date_arranged"), live?.dates_total ?? 0),
          datesCheckedIn: Math.max(ev("date_checked_in"), live?.dates_checked_in ?? 0),
          mutualConnections: Math.max(ev("mutual_connection_unlocked"), live?.mutual_rels ?? 0),
          contactsSwapped: Math.max(ev("contact_swapped"), live?.contacts_swapped ?? 0),
        },
        channels: {
          agentPair: Math.max(chMap.get("agent_pair") ?? 0, livePairUsers),
          agentRegister: Math.max(chMap.get("agent_register") ?? 0, liveRegUsers),
          webJsonPaste: Math.max(chMap.get("web_json_paste") ?? 0, livePasteUsers),
          claimCode: Math.max(chMap.get("claim_code") ?? 0, live?.claim_codes ?? 0),
        },
        dailySeries,
        corridors,
        auras,
        neighborhoods: neighborhoodsRes.rows.map((r) => ({
          neighborhood: r.neighborhood,
          region: r.region,
          venuesCount: r.venues_count,
          activeDates: r.active_dates,
        })),
      };
    },

    listUsers(options = {}) {
      const cap = clampLimit(options.limit, 100, 200);
      return loadAdminUsersFromDb(pool, {
        limit: cap,
        status: options.status,
        now: options.now ?? new Date(),
      });
    },

    setUserStatus: ({ userId, status, reason, operatorId, now, traceId }) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<SetUserStatusOutcome> => {
          const { rows } = await tx.db.query<{ status: string }>(
            `SELECT status FROM app.users WHERE id = $1 AND status <> 'deleted' FOR UPDATE`,
            [userId],
          );
          const current = rows[0];
          if (current === undefined) {
            await auditStaff(tx, operatorId, "admin.user.not_found", "user", userId);
            return { kind: "not_found" };
          }

          if (status === "active") {
            await tx.db.query(
              `UPDATE app.users
               SET status = 'active', paused_at = NULL, paused_reason = NULL, match_hold_at = NULL, updated_at = $2
               WHERE id = $1`,
              [userId, now],
            );
          } else if (status === "paused") {
            if (current.status === "suspended") {
              await tx.db.query(
                `UPDATE app.users
                 SET status = 'active', paused_at = NULL, paused_reason = NULL, match_hold_at = NULL, updated_at = $2
                 WHERE id = $1`,
                [userId, now],
              );
            }
            await tx.db.query(
              `UPDATE app.users
               SET status = 'paused', paused_at = coalesce(paused_at, $2), paused_reason = coalesce(paused_reason, 'break'), updated_at = $2
               WHERE id = $1`,
              [userId, now],
            );
            await tx.db.query(
              `UPDATE app.match_policies SET active = false WHERE user_id = $1 AND active = true`,
              [userId],
            );
          } else {
            await tx.db.query(
              `UPDATE app.users
               SET status = 'suspended', paused_at = NULL, paused_reason = NULL, updated_at = $2
               WHERE id = $1`,
              [userId, now],
            );
            await tx.db.query(
              `UPDATE app.match_policies SET active = false WHERE user_id = $1 AND active = true`,
              [userId],
            );
            await tx.db.query(
              `UPDATE app.auth_sessions SET status = 'revoked', ended_at = coalesce(ended_at, $2)
               WHERE user_id = $1 AND status IN ('active', 'rotated')`,
              [userId, now],
            );
          }

          await auditStaff(tx, operatorId, "admin.user.status_changed", "user", userId, {
            previous_status: current.status,
            status,
            reason,
          });

          const loaded = await loadAdminUsersFromDb(tx.db, {
            limit: 1,
            singleUserId: userId,
            now,
          });
          const view = loaded[0];
          if (view === undefined) return { kind: "not_found" };
          return { kind: "updated", user: view };
        },
        { traceId },
      ),

    createVenue: (input) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<AdminVenueView> => {
          const allowedDietary = new Set<string>(DIETARY_RESTRICTIONS);
          const accommodates = input.accommodates.filter((a) => allowedDietary.has(a));
          const pointWkt = `SRID=4326;POINT(${String(input.longitude)} ${String(input.latitude)})`;
          const { rows } = await tx.db.query<{
            id: string;
            name: string;
            region: string;
            category: SafeVenueCategory;
            neighborhood: string | null;
            safe_start_minute: number;
            safe_end_minute: number;
            status: AdminVenueStatus;
            amount_minor: number;
            currency: string;
          }>(
            `INSERT INTO app.venues (
               name, region, address, location, status, category, neighborhood,
               safety_badge, is_public_space, safe_start_minute, safe_end_minute,
               amount_minor, currency, accommodates, created_at
             )
             VALUES (
               $1, $2, $3, ST_GeogFromText($4), 'active', $5, $6,
               'Verified Public Venue', true, 600, 1290,
               $7, $8, $9::text[], $10
             )
             RETURNING id, name, region, category, neighborhood,
                       safe_start_minute, safe_end_minute, status, amount_minor, currency`,
            [
              input.name,
              input.region,
              input.address,
              pointWkt,
              input.category,
              input.neighborhood,
              input.amountMinor,
              input.currency,
              accommodates,
              input.now,
            ],
          );
          const created = rows[0];
          if (created === undefined) throw new Error("admin: failed to insert venue");

          await auditStaff(tx, input.operatorId, "admin.venue.created", "venue", created.id, {
            name: created.name,
            region: created.region,
            category: created.category,
            reason: input.reason,
          });

          return {
            id: created.id,
            name: created.name,
            region: created.region,
            category: created.category,
            neighborhood: created.neighborhood,
            isPublicSpace: true,
            safeHoursWindow: formatSafeHoursWindow(
              created.safe_start_minute,
              created.safe_end_minute,
            ),
            status: created.status,
            active: created.status === "active",
            amountMinor: created.amount_minor,
            currency: created.currency.trim(),
            scheduledDatesCount: 0,
          };
        },
        { traceId: input.traceId },
      ),

    setVenueStatus: ({ venueId, status, reason, operatorId, traceId }) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<SetVenueStatusOutcome> => {
          const { rows } = await tx.db.query<{
            id: string;
            name: string;
            region: string;
            category: string | null;
            neighborhood: string | null;
            safe_start_minute: number | null;
            safe_end_minute: number | null;
            status: AdminVenueStatus;
            amount_minor: number | null;
            currency: string | null;
          }>(
            `SELECT id, name, region, category, neighborhood,
                    safe_start_minute, safe_end_minute, status, amount_minor, currency
             FROM app.venues WHERE id = $1 FOR UPDATE`,
            [venueId],
          );
          const current = rows[0];
          if (current === undefined) {
            await auditStaff(tx, operatorId, "admin.venue.not_found", "venue", venueId);
            return { kind: "not_found" };
          }

          await tx.db.query(`UPDATE app.venues SET status = $2 WHERE id = $1`, [venueId, status]);

          const { rows: countRows } = await tx.db.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM app.dates WHERE venue_id = $1 AND status = ANY($2)`,
            [venueId, ACTIVE_DATE_STATES],
          );

          await auditStaff(tx, operatorId, "admin.venue.status_changed", "venue", venueId, {
            previous_status: current.status,
            status,
            reason,
          });

          return {
            kind: "updated",
            venue: {
              id: current.id,
              name: current.name,
              region: current.region,
              category: isSafeVenueCategory(current.category) ? current.category : "public_cafe",
              neighborhood: current.neighborhood,
              isPublicSpace: true,
              safeHoursWindow: formatSafeHoursWindow(
                current.safe_start_minute,
                current.safe_end_minute,
              ),
              status,
              active: status === "active",
              amountMinor:
                typeof current.amount_minor === "number" && current.amount_minor >= 0
                  ? current.amount_minor
                  : DEFAULT_AMOUNT_MINOR,
              currency:
                typeof current.currency === "string" && /^[A-Z]{3}$/.test(current.currency.trim())
                  ? current.currency.trim()
                  : DEFAULT_CURRENCY,
              scheduledDatesCount: countRows[0]?.n ?? 0,
            },
          };
        },
        { traceId },
      ),

    async listAuditEvents(limit) {
      const cap = clampLimit(limit, 100, 200);
      const { rows } = await pool.query<{
        id: string;
        at: Date;
        actor_type: string;
        actor_id: string | null;
        action: string;
        object_type: string;
        object_id: string | null;
        metadata_redacted: unknown;
      }>(
        `SELECT id, at, actor_type, actor_id, action, object_type, object_id, metadata_redacted
         FROM app.audit_events
         ORDER BY at DESC
         LIMIT $1`,
        [cap],
      );

      return rows.map((row) => {
        const meta = sanitizeAuditMetadata(row.metadata_redacted);
        const rawOpId = meta["operator_id"];
        const actorRef =
          row.actor_type === "staff"
            ? typeof rawOpId === "string" && rawOpId.trim() !== ""
              ? rawOpId
              : row.actor_id !== null
                ? `staff_${pseudonymOf(row.actor_id).slice(4)}`
                : "staff"
            : row.actor_id !== null
              ? pseudonymOf(row.actor_id)
              : row.actor_type;
        const objectId =
          row.object_id !== null &&
          (row.object_type === "user" || row.object_type === "account") &&
          UUID_RE.test(row.object_id)
            ? pseudonymOf(row.object_id)
            : row.object_id;
        return {
          id: row.id,
          at: row.at,
          actorType: row.actor_type,
          actorRef,
          action: row.action,
          objectType: row.object_type,
          objectId,
          metadata: meta,
        };
      });
    },
  };
}
