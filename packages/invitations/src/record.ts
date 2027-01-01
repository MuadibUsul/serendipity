/**
 * What the invitation logic works on: one person's side of one date. It is
 * built for a viewer, so it holds that person's invitation and the facts the
 * two share (time, safe public venue, where the date stands, privacy-safe
 * match insights), and nothing that belongs to the other person: no id, no
 * profile, no photo, no contact (ADR-006: hidden at the API layer, not only
 * in the UI). The repository fills it without ever selecting the other
 * person's columns.
 */
import type { DateRecord, Party } from "@serendipity/domain";

import type { MeetingBrief } from "./meeting.js";

export const INVITE_STATUSES = ["pending", "accepted", "declined", "expired", "withdrawn"] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

export const SAFE_VENUE_CATEGORIES = [
  "public_cafe",
  "bookstore_cafe",
  "museum_cafe",
  "hotel_lounge",
  "public_library",
  "vinyl_music_cafe",
  "art_cinema_cafe",
  "botanical_garden_cafe",
] as const;
export type SafeVenueCategory = (typeof SAFE_VENUE_CATEGORIES)[number];

export function isSafeVenueCategory(value: unknown): value is SafeVenueCategory {
  return typeof value === "string" && (SAFE_VENUE_CATEGORIES as readonly string[]).includes(value);
}

export const CHEMISTRY_ARCHETYPES = [
  "deep_resonance",
  "complementary_spark",
  "unexpected_soulmate",
  "calm_sanctuary",
] as const;
export type ChemistryArchetype = (typeof CHEMISTRY_ARCHETYPES)[number];

export function isChemistryArchetype(value: unknown): value is ChemistryArchetype {
  return typeof value === "string" && (CHEMISTRY_ARCHETYPES as readonly string[]).includes(value);
}

export const PRE_CONNECT_AURA = "gallery_ivory" as const;

export const CURATED_AURA_IDS = [
  "coastal_mist",
  "alpine_sage",
  "warm_linen",
  "dusk_iris",
  "fjord_teal",
  "terracotta_clay",
  "rose_quartz",
  "moonlit_graphite",
] as const;
export type CuratedAuraId = (typeof CURATED_AURA_IDS)[number];
export type PersonalAuraId = CuratedAuraId | typeof PRE_CONNECT_AURA;

export function isCuratedAuraId(value: unknown): value is CuratedAuraId {
  return typeof value === "string" && (CURATED_AURA_IDS as readonly string[]).includes(value);
}

export function isPersonalAuraId(value: unknown): value is PersonalAuraId {
  return value === PRE_CONNECT_AURA || isCuratedAuraId(value);
}

export interface Venue {
  readonly name: string;
  readonly address: string;
  readonly category?: SafeVenueCategory | undefined;
  readonly neighborhood?: string | null | undefined;
  readonly isPublicSpace?: true | undefined;
  readonly safetyBadge?: string | undefined;
}

export interface InvitationRecord {
  /** Present only on agent-arranged dates. Null until the meeting is ready. */
  readonly meeting?: MeetingBrief | null;
  readonly dateId: string;
  /** The viewer's side of the date. */
  readonly party: Party;
  /** Where the date stands (`@serendipity/domain`). Holds both sides' flags: never shown as is. */
  readonly date: DateRecord;
  /** The viewer's own invitation. */
  readonly invite: {
    readonly status: InviteStatus;
    readonly expiresAt: Date;
    readonly respondedAt: Date | null;
  };
  /** The proposed time, once there is one. */
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  /** The platform-assigned verified public venue, once one is chosen. */
  readonly venue: Venue | null;
  /** Privacy-safe bilateral match insights ("Why You Two"), shared by both parties. */
  readonly matchReasons?: readonly string[] | undefined;
  /** Zero-PII chemistry archetype curated from counterfactual A2A rehearsal. */
  readonly chemistryArchetype?: ChemistryArchetype | null | undefined;
  /** Tailored 60-minute micro-date icebreaker prompt, shared by both parties. */
  readonly icebreakerQuestion?: string | null | undefined;
  /** Zero-PII curated harmonic aura of the matched counterpart, for two-soul ambient blending. */
  readonly counterpartAura?: CuratedAuraId | null | undefined;
  /** Whether the scheduled time is verified inside the `10:00–21:30` local safety window. */
  readonly safeHoursVerified?: boolean | undefined;
}
