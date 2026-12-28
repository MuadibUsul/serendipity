import type { DateState } from "@serendipity/domain";
import { eligibility } from "@serendipity/identity";
import type { Attestation } from "@serendipity/identity";
import {
  DEFAULT_SAFETY_BADGE,
  PRE_CONNECT_AURA,
  isChemistryArchetype,
  isCuratedAuraId,
  isSafeVenueCategory,
  meetingFor,
} from "@serendipity/invitations";
import type {
  ChemistryArchetype,
  CuratedAuraId,
  MeetingBrief,
  PersonalAuraId,
  SafeVenueCategory,
} from "@serendipity/invitations";
import {
  LATENT_AXES,
  isSafeDateTimeWindow,
  resolveCounterpartAuraFallback,
  resolvePersonalAura,
  timeZoneForRegion,
} from "@serendipity/matching";
import type {
  LatentAxis,
  LatentVector8D,
  PreferencePosteriorState,
  SubtextSignal,
} from "@serendipity/matching";
import { cancellationRuleSummary } from "@serendipity/payments";
import type { PaymentState } from "@serendipity/payments";
import { NO_FACTS, isFactKey, missingForScheduling } from "@serendipity/profile";
import type { Fact, FactKey } from "@serendipity/profile";

import type { Queryable } from "./queryable.js";

export type HomeState = "new" | "matching" | "booked" | "in_relationship";

export interface HomeUpcomingDate {
  readonly meeting?: MeetingBrief | null;
  readonly id: string;
  readonly startsAt: string;
  readonly endsAt?: string | undefined;
  readonly timeZone: string;
  readonly venueName: string;
  readonly venueAddress: string;
  readonly venueCategory?: SafeVenueCategory | undefined;
  readonly venueNeighborhood?: string | null | undefined;
  readonly isPublicSpace?: true | undefined;
  readonly safetyBadge?: string | undefined;
  readonly safeHoursVerified?: boolean | undefined;
  readonly matchReasons?: readonly string[] | undefined;
  readonly chemistryArchetype?: ChemistryArchetype | undefined;
  readonly icebreakerQuestion?: string | undefined;
  readonly counterpartAura?: CuratedAuraId | undefined;
  readonly packageName: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly cancelRule: string;
  readonly status: "awaiting_you" | "accepted" | "payment_pending" | "confirmed" | "revealed";
  readonly dateState: DateState;
  readonly paymentState: PaymentState | null;
  readonly checkedIn: boolean;
  readonly bothCheckedIn: boolean;
}

export interface HomePendingFeedback {
  readonly dateId: string;
  readonly venueName: string;
  readonly endsAt: string;
}

export interface HomeRelationship {
  readonly id: string;
  readonly dateId: string;
  readonly sharedName: string;
  readonly metOn: string;
  readonly chatOpen: boolean;
  readonly canSend: boolean;
}

export interface HomeSnapshot {
  readonly state: HomeState;
  readonly personalAura?: PersonalAuraId | undefined;
  readonly soulMirrorInsight?: string | null | undefined;
  readonly schedulingMissing?: readonly string[] | undefined;
  readonly upcoming: HomeUpcomingDate | null;
  readonly pendingFeedback: HomePendingFeedback | null;
  readonly relationships: readonly HomeRelationship[];
  readonly me: {
    readonly verification: "not_started" | "pending" | "verified";
    readonly matchingPaused: boolean;
    readonly profileApproved: boolean;
  };
}

export interface HomeRepository {
  forUser(
    userId: string,
    now: Date,
    options?: {
      readonly identityProvider?: string;
      readonly requireRealPerson?: boolean;
      readonly requireKyc?: boolean;
    },
  ): Promise<HomeSnapshot | null>;
  registerPushToken(
    userId: string,
    platform: "ios" | "android" | "web",
    token: string,
    now: Date,
  ): Promise<void>;
}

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
];

function deriveUpcomingStatus(
  dateState: DateState,
  inviteStatus: string,
  paymentState: PaymentState | null,
): HomeUpcomingDate["status"] {
  if (dateState === "REVEALED") return "revealed";
  if (
    dateState === "BOTH_PAID" ||
    dateState === "VENUE_RESERVED" ||
    dateState === "CONFIRMED" ||
    dateState === "VENUE_UNAVAILABLE" ||
    dateState === "CHECKIN_PARTIAL" ||
    dateState === "BOTH_CHECKED_IN"
  ) {
    return "confirmed";
  }
  if (dateState === "BOTH_ACCEPTED" || dateState === "PAYMENT_PENDING") {
    return paymentState === "PAID" ? "confirmed" : "payment_pending";
  }
  return inviteStatus === "accepted" ? "accepted" : "awaiting_you";
}

export function pgHomeRepository(
  db: Queryable,
  defaults: {
    readonly identityProvider?: string;
    readonly requireRealPerson?: boolean;
    readonly requireKyc?: boolean;
  } = {},
): HomeRepository {
  return {
    async forUser(userId, now, options = {}) {
      const effectiveIdentityProvider = options.identityProvider ?? defaults.identityProvider;
      const effectiveRequireRealPerson =
        options.requireRealPerson ?? defaults.requireRealPerson ?? true;
      const effectiveRequireKyc = options.requireKyc ?? defaults.requireKyc ?? true;
      const { rows: users } = await db.query<{ status: string }>(
        `SELECT status FROM app.users WHERE id = $1`,
        [userId],
      );
      const user = users[0];
      if (user === undefined || user.status === "deleted") return null;

      const { rows: attRows } = await db.query<{
        provider: string;
        provider_ref: string;
        age_verified: boolean;
        real_person_verified: boolean;
        verified_at: Date;
        expires_at: Date | null;
      }>(
        `SELECT provider, provider_ref, age_verified, real_person_verified, verified_at, expires_at
         FROM app.identity_attestations WHERE user_id = $1`,
        [userId],
      );
      const attestations: Attestation[] = attRows.map((row) => ({
        provider: row.provider,
        providerRef: row.provider_ref,
        ageVerified: row.age_verified,
        realPersonVerified: row.real_person_verified,
        verifiedAt: row.verified_at,
        expiresAt: row.expires_at,
      }));
      let verification: "not_started" | "pending" | "verified" = "not_started";
      if (effectiveIdentityProvider !== undefined) {
        const answer = eligibility(attestations, now, {
          provider: effectiveIdentityProvider,
          requireRealPerson: effectiveRequireRealPerson,
        });
        verification = answer.eligible
          ? "verified"
          : attestations.length > 0
            ? "pending"
            : "not_started";
      } else if (
        attestations.some(
          (a) =>
            a.ageVerified &&
            (!effectiveRequireRealPerson || a.realPersonVerified) &&
            (a.expiresAt === null || a.expiresAt > now),
        )
      ) {
        verification = "verified";
      } else if (attestations.length > 0) {
        verification = "pending";
      }

      const { rowCount: approvedCount } = await db.query(
        `SELECT 1 FROM app.profile_versions WHERE user_id = $1 AND approval_state = 'approved' LIMIT 1`,
        [userId],
      );
      const profileApproved = (approvedCount ?? 0) > 0;

      // Never selects the other person's user_id or PII.
      const { rows: dateRows } = await db.query<{
        id: string;
        status: DateState;
        start_at: Date | null;
        end_at: Date | null;
        machine_context: {
          amount_minor?: number;
          currency?: string;
          time_zone?: string;
          meeting_plan?: unknown;
          match_reasons?: unknown;
          chemistry_archetype?: unknown;
          icebreaker_question?: unknown;
          auras?: { A?: unknown; B?: unknown };
          latent_vectors?: { A?: unknown; B?: unknown };
          checkedIn?: { A?: boolean; B?: boolean };
        };
        party: "A" | "B";
        venue_name: string | null;
        venue_address: string | null;
        venue_category?: string | null;
        venue_neighborhood?: string | null;
        venue_safety_badge?: string | null;
        venue_region?: string | null;
        venue_amount_minor?: number | null;
        venue_currency?: string | null;
        invite_status: string | null;
        payment_state: PaymentState | null;
        amount_minor: string | null;
        currency: string | null;
      }>(
        `SELECT d.id, d.status, d.start_at, d.end_at, d.machine_context,
                CASE WHEN d.user_a = $1 THEN 'A' ELSE 'B' END AS party,
                v.name AS venue_name, v.address AS venue_address,
                v.category AS venue_category, v.neighborhood AS venue_neighborhood,
                v.safety_badge AS venue_safety_badge, v.region AS venue_region,
                v.amount_minor AS venue_amount_minor, v.currency AS venue_currency,
                i.status AS invite_status,
                p.state AS payment_state, p.amount_minor, p.currency
         FROM app.dates d
         LEFT JOIN app.venues v ON v.id = d.venue_id
         LEFT JOIN app.date_invites i ON i.date_id = d.id AND i.user_id = $1
         LEFT JOIN LATERAL (
           SELECT state, amount_minor, currency FROM app.payment_orders
           WHERE date_id = d.id AND user_id = $1
           ORDER BY created_at DESC LIMIT 1
         ) p ON true
         WHERE (d.user_a = $1 OR d.user_b = $1) AND d.status = ANY($2)
           AND coalesce(i.status, 'accepted') NOT IN ('declined', 'expired', 'withdrawn')
         ORDER BY d.created_at DESC LIMIT 1`,
        [userId, ACTIVE_DATE_STATES],
      );

      let upcoming: HomeUpcomingDate | null = null;
      const dRow = dateRows[0];
      if (dRow !== undefined && dRow.start_at !== null) {
        const checkedA = dRow.machine_context.checkedIn?.A === true;
        const checkedB = dRow.machine_context.checkedIn?.B === true;
        const checkedIn = dRow.party === "A" ? checkedA : checkedB;
        const isChineseRegion =
          typeof dRow.venue_region === "string" && /^(GZ|SH|BJ|SZ|HZ|CD)_/.test(dRow.venue_region);
        const resolvedCurrency =
          dRow.currency ??
          dRow.machine_context.currency ??
          dRow.venue_currency ??
          (isChineseRegion
            ? "CNY"
            : typeof dRow.venue_region === "string" && dRow.venue_region.startsWith("CA_")
              ? "CAD"
              : "USD");
        const isZh = resolvedCurrency === "CNY" || isChineseRegion;
        const amountMinor =
          dRow.amount_minor !== null
            ? Number(dRow.amount_minor)
            : typeof dRow.machine_context.amount_minor === "number"
              ? dRow.machine_context.amount_minor
              : typeof dRow.venue_amount_minor === "number"
                ? dRow.venue_amount_minor
                : isZh
                  ? 8_800
                  : 1_800;
        const timeZone =
          typeof dRow.machine_context.time_zone === "string"
            ? dRow.machine_context.time_zone
            : timeZoneForRegion(dRow.venue_region);
        const endsAtDate = dRow.end_at ?? new Date(dRow.start_at.getTime() + 60 * 60 * 1_000);
        const rawReasons = dRow.machine_context.match_reasons;
        const parsedReasons = Array.isArray(rawReasons)
          ? rawReasons.filter((item): item is string => typeof item === "string").slice(0, 3)
          : [];
        const matchReasons =
          parsedReasons.length > 0
            ? parsedReasons
            : isZh
              ? [
                  "同城认证公共安全空间 · 10:00–21:30 安全时段",
                  "双方核心关系期待与时间节奏双向契合",
                  "60 分钟轻松微约会 · 各自 AA 零负担",
                ]
              : [
                  "Verified public venue · 10:00–21:30 safe daytime/evening window",
                  "Mutual alignment on core relationship goals & conversational rhythm",
                  "60-minute pressure-free coffee micro-date · fair split (AA)",
                ];
        const chemistryArchetype: ChemistryArchetype = isChemistryArchetype(
          dRow.machine_context.chemistry_archetype,
        )
          ? dRow.machine_context.chemistry_archetype
          : "deep_resonance";
        const icebreakerQuestion =
          typeof dRow.machine_context.icebreaker_question === "string" &&
          dRow.machine_context.icebreaker_question.trim().length > 0
            ? dRow.machine_context.icebreaker_question.trim()
            : isZh
              ? "破冰一问：最近有没有哪件小事，让你觉得生活节奏慢下来、整个人都很放松？"
              : "Icebreaker: What is one small everyday ritual lately that immediately slows your pace down and helps you recharge?";
        upcoming = {
          id: dRow.id,
          startsAt: dRow.start_at.toISOString(),
          endsAt: endsAtDate.toISOString(),
          timeZone,
          venueName: dRow.venue_name ?? (isZh ? "合作约会门店" : "Verified Partner Café"),
          venueAddress: dRow.venue_address ?? (isZh ? "门店详情已锁定" : "Venue address confirmed"),
          venueCategory: isSafeVenueCategory(dRow.venue_category)
            ? dRow.venue_category
            : "public_cafe",
          venueNeighborhood: dRow.venue_neighborhood ?? null,
          isPublicSpace: true,
          safetyBadge: dRow.venue_safety_badge ?? DEFAULT_SAFETY_BADGE,
          safeHoursVerified: isSafeDateTimeWindow(dRow.start_at, endsAtDate, timeZone),
          ...(dRow.machine_context.meeting_plan === undefined
            ? { matchReasons, chemistryArchetype, icebreakerQuestion }
            : {
                meeting:
                  meetingFor(
                    dRow.id,
                    dRow.status,
                    dRow.party,
                    dRow.machine_context.meeting_plan,
                    isZh,
                  ) ?? null,
              }),
          packageName: isZh
            ? "双人见面套餐（AA 各自支付）"
            : "60-Min Micro-Date Package (Split / AA)",
          amountMinor,
          currency: resolvedCurrency,
          cancelRule: cancellationRuleSummary(resolvedCurrency),
          status: deriveUpcomingStatus(
            dRow.status,
            dRow.invite_status ?? "pending",
            dRow.payment_state,
          ),
          dateState: dRow.status,
          paymentState: dRow.payment_state,
          checkedIn,
          bothCheckedIn: checkedA && checkedB,
        };
      }

      const { rows: feedbackRows } = await db.query<{
        date_id: string;
        end_at: Date;
        venue_name: string | null;
      }>(
        `SELECT d.id AS date_id, d.end_at, v.name AS venue_name
         FROM app.dates d
         LEFT JOIN app.venues v ON v.id = d.venue_id
         WHERE (d.user_a = $1 OR d.user_b = $1)
           AND d.status = 'POST_DATE_FEEDBACK'
           AND d.end_at IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM app.post_date_feedback f WHERE f.date_id = d.id AND f.user_id = $1
           )
         ORDER BY d.end_at DESC LIMIT 1`,
        [userId],
      );
      const pendingFeedback: HomePendingFeedback | null =
        feedbackRows[0] === undefined
          ? null
          : {
              dateId: feedbackRows[0].date_id,
              venueName: feedbackRows[0].venue_name ?? "Recent Partner Café",
              endsAt: feedbackRows[0].end_at.toISOString(),
            };

      const { rows: relRows } = await db.query<{
        id: string;
        date_id: string;
        created_at: Date;
        chat_open: boolean;
        left_at: Date | null;
        blocked_at: Date | null;
        status_a: string;
        status_b: string;
      }>(
        `SELECT r.id, r.date_id, r.created_at, r.chat_open, r.left_at, r.blocked_at,
                ua.status AS status_a, ub.status AS status_b
         FROM app.relationships r
         JOIN app.users ua ON ua.id = r.user_a
         JOIN app.users ub ON ub.id = r.user_b
         WHERE (r.user_a = $1 OR r.user_b = $1) AND r.mutual_opt_in_at IS NOT NULL
         ORDER BY r.created_at DESC LIMIT 20`,
        [userId],
      );

      const { rowCount: chatConsentCount } = await db.query(
        `SELECT 1 FROM app.consent_grants
         WHERE user_id = $1 AND scope = 'relationship_chat' AND revoked_at IS NULL LIMIT 1`,
        [userId],
      );
      const hasChatConsent = (chatConsentCount ?? 0) > 0;

      const relationships: HomeRelationship[] = relRows.map((row, index) => {
        const open =
          row.chat_open &&
          row.left_at === null &&
          row.blocked_at === null &&
          row.status_a === "active" &&
          row.status_b === "active";
        return {
          id: row.id,
          dateId: row.date_id,
          sharedName: `Connection #${String(index + 1)}`,
          metOn: row.created_at.toISOString().slice(0, 10),
          chatOpen: open,
          canSend: open && hasChatConsent,
        };
      });

      const matchingPaused = user.status === "paused";
      let state: HomeState = "new";
      if (upcoming !== null) {
        state = "booked";
      } else if (
        relationships.some((r) => r.chatOpen) ||
        (matchingPaused && relationships.length > 0)
      ) {
        state = "in_relationship";
      } else if (profileApproved) {
        state = "matching";
      }

      const [factRes, memRes, postRes] = await Promise.all([
        db.query<{
          key: string;
          value: Fact["value"];
          provenance: Fact["provenance"];
          certainty: Fact["certainty"];
          visibility_scope: Fact["visibility"];
          updated_at: Date;
        }>(
          `SELECT pf.key, pf.value, pf.provenance, pf.certainty, pf.visibility_scope, pf.updated_at
           FROM app.profile_facts pf
           WHERE pf.profile_version_id = (
             SELECT pv.id FROM app.profile_versions pv
             WHERE pv.user_id = $1
             ORDER BY (pv.approval_state = 'approved') DESC, pv.version DESC
             LIMIT 1
           )`,
          [userId],
        ),
        db.query<{
          tier: string;
          axis: string;
          summary_redacted: string;
          signal_weight: string | number;
          confidence: string | number;
        }>(
          `SELECT tier, axis, summary_redacted, signal_weight, confidence
           FROM app.agent_memories
           WHERE user_id = $1 AND tier IN ('semantic', 'subtext')
           ORDER BY created_at DESC LIMIT 24`,
          [userId],
        ),
        db.query<{
          stated_mean: number[];
          posterior_mean: number[];
          posterior_variance: number[];
          observation_count: number;
          divergence_score: string | number;
          divergence_insight: string | null;
        }>(
          `SELECT stated_mean, posterior_mean, posterior_variance,
                  observation_count, divergence_score, divergence_insight
           FROM app.preference_posteriors WHERE user_id = $1`,
          [userId],
        ),
      ]);

      const toVec8 = (arr: readonly number[] | undefined, fb: number): LatentVector8D => [
        arr?.[0] ?? fb,
        arr?.[1] ?? fb,
        arr?.[2] ?? fb,
        arr?.[3] ?? fb,
        arr?.[4] ?? fb,
        arr?.[5] ?? fb,
        arr?.[6] ?? fb,
        arr?.[7] ?? fb,
      ];
      const postRow = postRes.rows[0];
      const soulMirrorInsight = postRow?.divergence_insight ?? null;
      const posteriorState: PreferencePosteriorState | null =
        postRow === undefined
          ? null
          : {
              statedMean: toVec8(postRow.stated_mean, 0),
              posteriorMean: toVec8(postRow.posterior_mean, 0),
              posteriorVariance: toVec8(postRow.posterior_variance, 0.5),
              observationCount: postRow.observation_count,
              divergenceScore: Number(postRow.divergence_score),
              divergenceInsight: postRow.divergence_insight,
            };

      const factsObj: Record<string, unknown> = {};
      const approvedFactsMap = new Map<FactKey, Fact>();
      for (const f of factRes.rows) {
        factsObj[f.key] = f.value;
        if (profileApproved && isFactKey(f.key)) {
          approvedFactsMap.set(f.key, {
            key: f.key,
            value: f.value,
            provenance: f.provenance,
            certainty: f.certainty,
            visibility: f.visibility_scope,
            updatedAt: f.updated_at,
          });
        }
      }
      const schedulingMissing = profileApproved
        ? missingForScheduling(approvedFactsMap)
        : missingForScheduling(NO_FACTS);
      if (!effectiveRequireKyc && verification !== "verified") {
        const confirmedBirthYear = factRes.rows.find(
          (f) => f.key === "self.birth_year" && f.provenance === "confirmed",
        );
        if (
          confirmedBirthYear !== undefined &&
          typeof confirmedBirthYear.value === "number" &&
          Number.isInteger(confirmedBirthYear.value)
        ) {
          const age = now.getUTCFullYear() - confirmedBirthYear.value;
          if (age >= 18 && age <= 100) {
            verification = "verified";
          }
        }
      }
      const allowedAxes = new Set<string>(LATENT_AXES);
      const subtextSignals: SubtextSignal[] = [];
      let aestheticHint: string | undefined;
      for (const m of memRes.rows) {
        if (m.tier === "semantic" && m.axis === "personal_aura" && aestheticHint === undefined) {
          aestheticHint = m.summary_redacted;
        } else if (m.tier === "subtext" && allowedAxes.has(m.axis) && subtextSignals.length < 8) {
          subtextSignals.push({
            axis: m.axis as LatentAxis,
            signalWeight: Number(m.signal_weight),
            confidence: Number(m.confidence),
          });
        }
      }

      const personalAura: PersonalAuraId =
        !profileApproved && factRes.rows.length === 0 && memRes.rows.length === 0
          ? PRE_CONNECT_AURA
          : resolvePersonalAura({
              facts: factsObj,
              subtext: subtextSignals,
              posterior: posteriorState,
              aestheticHint,
            });

      if (upcoming !== null && dRow !== undefined) {
        const otherParty = dRow.party === "A" ? "B" : "A";
        const rawStoredAura = dRow.machine_context.auras?.[otherParty];
        const rawStoredLatent = dRow.machine_context.latent_vectors?.[otherParty];
        let counterpartAura: CuratedAuraId;
        if (isCuratedAuraId(rawStoredAura)) {
          counterpartAura = rawStoredAura;
        } else if (
          Array.isArray(rawStoredLatent) &&
          rawStoredLatent.length === 8 &&
          rawStoredLatent.every((n) => typeof n === "number" && Number.isFinite(n))
        ) {
          counterpartAura = resolvePersonalAura({
            latentVector: toVec8(rawStoredLatent as number[], 0),
          });
        } else {
          counterpartAura = resolveCounterpartAuraFallback({
            dateId: dRow.id,
            viewerAura: personalAura,
            chemistryArchetype: upcoming.chemistryArchetype,
          });
        }
        upcoming = {
          ...upcoming,
          counterpartAura,
        };
      }

      return {
        state,
        personalAura,
        soulMirrorInsight,
        schedulingMissing,
        upcoming,
        pendingFeedback,
        relationships,
        me: {
          verification,
          matchingPaused,
          profileApproved,
        },
      };
    },

    async registerPushToken(userId, platform, token, now) {
      await db.query(
        `INSERT INTO app.push_tokens (user_id, platform, token, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, token) DO UPDATE SET platform = EXCLUDED.platform, updated_at = EXCLUDED.updated_at`,
        [userId, platform, token, now],
      );
    },
  };
}
