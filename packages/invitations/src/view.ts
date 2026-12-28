/**
 * The invitation as its person sees it (PRD-001 §5.3, §6.1): when, where,
 * and where it stands. Built field by field from an allowlist, never by
 * spreading a record, so a field added to the record later cannot leak.
 *
 * Privacy rules beyond "nothing about the other person":
 * - Whether the other person has accepted is not shown. The viewer learns only
 *   their own answer, and that the date is confirmed once both have accepted.
 * - A date the other person declined looks exactly like one that expired:
 *   "closed", with no reason (PRD-001 §7: a refusal is never made public).
 */
import type { DateState } from "@serendipity/domain";

import type { MeetingBrief } from "./meeting.js";

import { isChemistryArchetype, isCuratedAuraId, isSafeVenueCategory } from "./record.js";
import type {
  ChemistryArchetype,
  CuratedAuraId,
  InvitationRecord,
  SafeVenueCategory,
} from "./record.js";

export const VIEW_STATUSES = [
  /** Waiting for this person's answer. */
  "awaiting_you",
  /** This person accepted; the date is not confirmed yet. */
  "accepted",
  /** Both accepted: the date goes on to payment and booking. */
  "confirmed",
  /** This person declined. */
  "declined",
  /** Not happening, for a reason that is not shown (declined by someone else, expired, withdrawn). */
  "closed",
] as const;
export type ViewStatus = (typeof VIEW_STATUSES)[number];

export interface InvitationVenueView {
  readonly name: string;
  readonly address: string;
  readonly category: SafeVenueCategory;
  readonly neighborhood: string | null;
  readonly is_public_space: true;
  readonly safety_badge: string;
}

export interface InvitationView {
  readonly meeting?: MeetingBrief | null;
  readonly date_id: string;
  readonly status: ViewStatus;
  /** Until when an answer is taken; only while one is still possible. */
  readonly answer_by: string | null;
  readonly starts_at: string | null;
  readonly ends_at: string | null;
  readonly venue: InvitationVenueView | null;
  readonly match_reasons: readonly string[];
  readonly chemistry_archetype: ChemistryArchetype | null;
  readonly icebreaker_question: string | null;
  readonly counterpart_aura: CuratedAuraId | null;
  readonly safe_hours_verified: boolean;
}

/** The keys a view may carry, for tests and for anyone reviewing the contract. */
export const VIEW_KEYS = [
  "date_id",
  "status",
  "answer_by",
  "starts_at",
  "ends_at",
  "venue",
  "match_reasons",
  "chemistry_archetype",
  "icebreaker_question",
  "counterpart_aura",
  "safe_hours_verified",
] as const;

export const VENUE_KEYS = [
  "name",
  "address",
  "category",
  "neighborhood",
  "is_public_space",
  "safety_badge",
] as const;

export const DEFAULT_SAFETY_BADGE = "Verified Public Venue";

/** The date has gone past the invitation: both accepted and it moves on. */
const CONFIRMED_STATES: readonly DateState[] = [
  "BOTH_ACCEPTED",
  "PAYMENT_PENDING",
  "BOTH_PAID",
  "VENUE_RESERVED",
  "CONFIRMED",
  "VENUE_UNAVAILABLE",
  "CHECKIN_PARTIAL",
  "BOTH_CHECKED_IN",
];

/** The invitation is over without a date. */
const CLOSED_STATES: readonly DateState[] = [
  "EXPIRED",
  "CANCELLED_BEFORE_PAYMENT",
  "CANCELLED_REFUND_PENDING",
  "CLOSED",
];

export function viewStatus(record: InvitationRecord, now: Date): ViewStatus {
  const { invite, date } = record;
  if (invite.status === "declined") return "declined";
  if (CLOSED_STATES.includes(date.state)) return "closed";
  if (CONFIRMED_STATES.includes(date.state)) return "confirmed";
  if (date.state !== "INVITED") return "closed";
  if (invite.status === "expired" || invite.status === "withdrawn") return "closed";
  // Past the deadline but the expiry job has not run yet: already closed for everyone.
  if (now.getTime() >= invite.expiresAt.getTime()) return "closed";
  return invite.status === "accepted" ? "accepted" : "awaiting_you";
}

/** What the viewer may see of their invitation, and nothing else. */
export function invitationView(record: InvitationRecord, now: Date): InvitationView {
  const status = viewStatus(record, now);
  const open = status === "awaiting_you" || status === "accepted";
  const active = open || status === "confirmed";
  const reasons =
    active && Array.isArray(record.matchReasons)
      ? record.matchReasons.filter((item): item is string => typeof item === "string").slice(0, 3)
      : [];
  return {
    ...(record.meeting === undefined
      ? {}
      : {
          meeting:
            active && record.meeting
              ? {
                  role: record.meeting.role,
                  call: record.meeting.call,
                  reply: record.meeting.reply,
                  nod: record.meeting.nod,
                  phrase: record.meeting.phrase,
                  tip: record.meeting.tip,
                  opener: record.meeting.opener,
                }
              : null,
        }),
    date_id: record.dateId,
    status,
    answer_by: open ? record.invite.expiresAt.toISOString() : null,
    starts_at: record.startsAt === null ? null : record.startsAt.toISOString(),
    ends_at: record.endsAt === null ? null : record.endsAt.toISOString(),
    venue:
      record.venue === null
        ? null
        : {
            name: record.venue.name,
            address: record.venue.address,
            category: isSafeVenueCategory(record.venue.category)
              ? record.venue.category
              : "public_cafe",
            neighborhood:
              typeof record.venue.neighborhood === "string" && record.venue.neighborhood.length > 0
                ? record.venue.neighborhood
                : null,
            is_public_space: true,
            safety_badge:
              typeof record.venue.safetyBadge === "string" && record.venue.safetyBadge.length > 0
                ? record.venue.safetyBadge
                : DEFAULT_SAFETY_BADGE,
          },
    match_reasons: record.meeting === undefined ? reasons : [],
    chemistry_archetype:
      record.meeting === undefined && active && isChemistryArchetype(record.chemistryArchetype)
        ? record.chemistryArchetype
        : null,
    icebreaker_question:
      record.meeting === undefined &&
      active &&
      typeof record.icebreakerQuestion === "string" &&
      record.icebreakerQuestion.trim().length > 0
        ? record.icebreakerQuestion.trim()
        : null,
    counterpart_aura:
      active && isCuratedAuraId(record.counterpartAura) ? record.counterpartAura : null,
    safe_hours_verified: record.safeHoursVerified ?? record.startsAt !== null,
  };
}
