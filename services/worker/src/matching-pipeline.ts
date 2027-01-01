import { createHash } from "node:crypto";

import { PROTOCOL_VERSION } from "@serendipity/a2a-protocol";
import { CONSENT_POLICY_VERSION } from "@serendipity/consent";
import { inAuditedTransaction } from "@serendipity/db/audit";
import type { TransactionPool } from "@serendipity/db/audit";
import type { PushNotifier } from "@serendipity/db/push";
import type { ProductTelemetryRepository } from "@serendipity/db/telemetry";
import { createDate, transition } from "@serendipity/domain";
import type { Actor, DateRecord } from "@serendipity/domain";
import {
  SPY_CANON,
  SPY_DOMAINS,
  isSafeVenueCategory,
  isSpyDomain,
  planMeeting,
} from "@serendipity/invitations";
import type {
  MeetingPlan,
  MeetingSignals,
  SafeVenueCategory,
  SpyDomain,
} from "@serendipity/invitations";
import {
  DEFAULT_DATE_LENGTH_MINUTES,
  LATENT_AXES,
  SAFE_DATE_END_MAX_MIN,
  SAFE_DATE_START_MIN,
  decidePair,
  encodePersonLatentVector,
  findSafeDateSlot,
  isSafeDateSlot,
  isSafeDateTimeWindow,
  localSlotToUtcRange,
  readHardRules,
  rehearseMicroDateA2A,
  resolvePersonalAura,
  scorePair,
  scoreSoulmatePair,
  solveOptimalCohortMatching,
  timeZoneForRegion,
  verifyPass,
} from "@serendipity/matching";
import type {
  Candidate,
  ChemistryArchetype,
  CuratedAuraId,
  LatentAxis,
  LatentVector8D,
  PairContext,
  PreferencePosteriorState,
  RankProfile,
  SoulmatePerson,
  SubtextSignal,
  Wish,
} from "@serendipity/matching";
import { DIETARY_RESTRICTIONS, isFactKey, missingForScheduling } from "@serendipity/profile";
import type { DietaryRestriction, Fact, FactKey, Facts, GrantedScopes } from "@serendipity/profile";
import { dietaryNeedsOf, fairVenues, suitableVenues } from "@serendipity/venues";
import type { CommuteEstimate, DietaryOffer, Traveller } from "@serendipity/venues";
import type pg from "pg";

export interface MatchableVenue extends DietaryOffer {
  readonly id: string;
  readonly name: string;
  readonly region: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly category?: SafeVenueCategory | undefined;
  readonly neighborhood?: string | null | undefined;
  readonly isPublicSpace?: boolean | undefined;
  readonly safeStartMinute?: number | undefined;
  readonly safeEndMinute?: number | undefined;
  readonly culturalTags?: readonly string[] | undefined;
  readonly safeHoursByDay?: Readonly<Record<string, readonly [number, number] | null>> | undefined;
}

export interface MatchablePerson {
  readonly candidate: Candidate;
  readonly rankProfile: RankProfile;
  readonly facts: Facts;
  readonly grantedFactScopes: GrantedScopes;
  readonly consentVersion: number | null;
  readonly policyVersion: number;
  readonly region: string;
  readonly traveller: Traveller;
  readonly recentExposures?: number | undefined;
  readonly embedding?: readonly number[] | null | undefined;
  readonly chemistryBonus?: number | undefined;
  readonly posterior?: PreferencePosteriorState | undefined;
  readonly subtext?: readonly SubtextSignal[] | undefined;
  readonly latentVector?: LatentVector8D | undefined;
  readonly aestheticHint?: string | undefined;
}

export interface CreatedMatch {
  readonly meeting: MeetingPlan;
  readonly paidBooking: boolean;
  readonly userA: string;
  readonly userB: string;
  readonly policyVersionA: number;
  readonly policyVersionB: number;
  readonly consentVersionA: number;
  readonly consentVersionB: number;
  readonly venueId: string;
  readonly venueCategory: SafeVenueCategory;
  readonly isPublicSpace: true;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly timeZone: string;
  readonly localStartMinute: number;
  readonly localEndMinute: number;
  readonly safeHoursVerified: true;
  readonly matchReasons: readonly string[];
  readonly chemistryArchetype?: ChemistryArchetype | undefined;
  readonly icebreakerQuestion?: string | undefined;
  readonly auraA?: CuratedAuraId | undefined;
  readonly auraB?: CuratedAuraId | undefined;
  readonly latentVectorA?: LatentVector8D | undefined;
  readonly latentVectorB?: LatentVector8D | undefined;
  readonly negotiationOutcomeJson?: Readonly<Record<string, unknown>> | undefined;
  readonly amountMinor: number;
  readonly currency: string;
  readonly protocolVersion: string;
  readonly verdict: "PASS" | "DIRECT";
}

export interface MatchingStore {
  loadMatchable(now: Date): Promise<readonly MatchablePerson[]>;
  loadVenues(): Promise<readonly MatchableVenue[]>;
  /** Fresh verification snapshot right before inviting. */
  freshConsentVersion(userId: string): Promise<number | null>;
  persistMatch(match: CreatedMatch, now: Date): Promise<string | null>;
}

export interface MatchingCycleOptions {
  readonly paidBooking?: boolean;
  readonly a2aNegotiationEnabled: boolean;
  readonly commuteEstimate?: CommuteEstimate;
  readonly maxPairsPerCycle?: number;
  readonly dateLengthMinutes?: number;
  readonly minimumScoreFloor?: number;
  readonly pushNotifier?: PushNotifier | undefined;
  readonly telemetry?: ProductTelemetryRepository | undefined;
}

export interface MatchingCycleResult {
  readonly evaluatedPairs: number;
  readonly createdDates: number;
  readonly overturned: number;
}

const INVITE_TTL_MS = 48 * 60 * 60 * 1000;
const LEAD_TIME_DAYS = 3;
const DEFAULT_A2A_SCORE_FLOOR = 0.25;

const VERIFIER_ACTOR: Actor = { kind: "system", source: "verifier" };
const BOOKING_ACTOR: Actor = { kind: "system", source: "booking" };

const DEFAULT_FALLBACK_COMMUTE_MINUTES = 25;

// Approximate corridor coordinates (km along Caltrain Peninsula/South Bay & SF neighborhoods)
// used strictly inside venue ranking (`fairVenues`) so home_area never leaves the server.
const BAY_AREA_CORRIDOR_KM: Readonly<
  Record<
    string,
    {
      readonly corridor: "sv" | "sf" | "nyc" | "sea" | "bos" | "la" | "tor" | "van";
      readonly x: number;
      readonly y: number;
    }
  >
> = {
  // Silicon Valley / Peninsula -> South Bay corridor (`US_SV`)
  redwood_city: { corridor: "sv", x: -8, y: 0 },
  atherton: { corridor: "sv", x: -3, y: 0 },
  menlo_park: { corridor: "sv", x: 0, y: 0 },
  stanford: { corridor: "sv", x: 2.5, y: -1.5 },
  palo_alto: { corridor: "sv", x: 3.5, y: 0 },
  downtown_palo_alto: { corridor: "sv", x: 3.5, y: 0 },
  california_ave: { corridor: "sv", x: 5.5, y: -0.5 },
  los_altos: { corridor: "sv", x: 9.5, y: -2.5 },
  mountain_view: { corridor: "sv", x: 11.5, y: 0 },
  castro_street: { corridor: "sv", x: 11.5, y: 0 },
  sunnyvale: { corridor: "sv", x: 17, y: 0.5 },
  cupertino: { corridor: "sv", x: 21, y: -3 },
  santa_clara: { corridor: "sv", x: 24, y: 1.5 },
  south_bay: { corridor: "sv", x: 25, y: 1.5 },
  san_jose: { corridor: "sv", x: 29, y: 2 },
  // San Francisco neighborhoods (`US_SF`)
  marina: { corridor: "sf", x: -1.8, y: 3.2 },
  russian_hill: { corridor: "sf", x: -0.4, y: 2.8 },
  north_beach: { corridor: "sf", x: 0.8, y: 2.9 },
  civic_center: { corridor: "sf", x: 0.2, y: 0.2 },
  richmond: { corridor: "sf", x: -4.8, y: 0.8 },
  inner_richmond: { corridor: "sf", x: -4.2, y: 0.8 },
  golden_gate_park: { corridor: "sf", x: -4.5, y: -0.2 },
  haight: { corridor: "sf", x: -2.5, y: -0.4 },
  haight_ashbury: { corridor: "sf", x: -2.5, y: -0.4 },
  hayes_valley: { corridor: "sf", x: -0.6, y: -0.2 },
  soma: { corridor: "sf", x: 1.2, y: 0.4 },
  yerba_buena: { corridor: "sf", x: 1.2, y: 0.5 },
  mission: { corridor: "sf", x: -0.3, y: -2.2 },
  valencia: { corridor: "sf", x: -0.5, y: -2.2 },
  // New York City (`US_NYC`)
  midtown: { corridor: "nyc", x: 0, y: 4.2 },
  union_square: { corridor: "nyc", x: -0.4, y: 1.8 },
  greenwich_village: { corridor: "nyc", x: -1.1, y: 1.2 },
  soho: { corridor: "nyc", x: -0.9, y: 0.2 },
  lower_east_side: { corridor: "nyc", x: 0.5, y: -0.4 },
  gowanus: { corridor: "nyc", x: 1.2, y: -4.8 },
  prospect_heights: { corridor: "nyc", x: 2.5, y: -5.4 },
  crown_heights: { corridor: "nyc", x: 3.1, y: -5.9 },
  // Seattle (`US_SEA`)
  downtown_seattle: { corridor: "sea", x: 0, y: 0 },
  capitol_hill: { corridor: "sea", x: 1.6, y: 1.1 },
  lower_queen_anne: { corridor: "sea", x: -2.1, y: 1.9 },
  // Boston & Cambridge (`US_BOS`)
  copley_square: { corridor: "bos", x: 0, y: 0 },
  back_bay: { corridor: "bos", x: -0.6, y: 0.1 },
  fenway: { corridor: "bos", x: -1.8, y: -1.2 },
  brookline: { corridor: "bos", x: -3.9, y: -0.9 },
  harvard_square: { corridor: "bos", x: -3.5, y: 3.2 },
  // Los Angeles (`US_LA`)
  downtown_la: { corridor: "la", x: 0, y: 0 },
  eagle_rock: { corridor: "la", x: 4.5, y: 9.8 },
  pasadena: { corridor: "la", x: 11.2, y: 11.5 },
  westwood: { corridor: "la", x: -17.5, y: 2.1 },
  // Toronto (`CA_TOR`)
  entertainment_district: { corridor: "tor", x: 0, y: 0 },
  trinity_bellwoods: { corridor: "tor", x: -1.9, y: 0.3 },
  yorkville: { corridor: "tor", x: 0.4, y: 2.9 },
  summerhill: { corridor: "tor", x: 0.1, y: 4.1 },
  // Vancouver (`CA_VAN`)
  downtown_vancouver: { corridor: "van", x: 0, y: 0 },
  yaletown: { corridor: "van", x: -0.6, y: -0.6 },
  chinatown: { corridor: "van", x: 1.4, y: -0.2 },
  shaughnessy: { corridor: "van", x: -1.2, y: -4.5 },
};

function normalizeBayAreaPlace(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (key === "") return null;
  if (Object.hasOwn(BAY_AREA_CORRIDOR_KM, key)) return key;
  if (key.includes("menlo")) return "menlo_park";
  if (key.includes("stanford")) return "stanford";
  if (key.includes("palo_alto")) return "palo_alto";
  if (key.includes("los_altos")) return "los_altos";
  if (key.includes("mountain_view") || key.includes("castro")) return "mountain_view";
  if (key.includes("sunnyvale")) return "sunnyvale";
  if (key.includes("cupertino")) return "cupertino";
  if (key.includes("santa_clara") || key.includes("south_bay")) return "santa_clara";
  if (key.includes("san_jose")) return "san_jose";
  if (key.includes("north_beach")) return "north_beach";
  if (key.includes("russian_hill")) return "russian_hill";
  if (key.includes("marina")) return "marina";
  if (key.includes("civic_center")) return "civic_center";
  if (key.includes("hayes")) return "hayes_valley";
  if (key.includes("soma") || key.includes("sfmoma")) return "soma";
  if (key.includes("mission") || key.includes("valencia")) return "mission";
  if (key.includes("haight")) return "haight";
  if (key.includes("richmond") || key.includes("golden_gate")) return "inner_richmond";
  if (key.includes("soho")) return "soho";
  if (key.includes("midtown")) return "midtown";
  if (key.includes("union_sq")) return "union_square";
  if (key.includes("village")) return "greenwich_village";
  if (key.includes("lower_east") || key.includes("les")) return "lower_east_side";
  if (key.includes("gowanus")) return "gowanus";
  if (key.includes("prospect")) return "prospect_heights";
  if (key.includes("crown_heights")) return "crown_heights";
  if (key.includes("capitol_hill")) return "capitol_hill";
  if (key.includes("queen_anne")) return "lower_queen_anne";
  if (key.includes("seattle")) return "downtown_seattle";
  if (key.includes("harvard")) return "harvard_square";
  if (key.includes("copley")) return "copley_square";
  if (key.includes("back_bay")) return "back_bay";
  if (key.includes("fenway")) return "fenway";
  if (key.includes("brookline")) return "brookline";
  if (key.includes("pasadena")) return "pasadena";
  if (key.includes("eagle_rock")) return "eagle_rock";
  if (key.includes("westwood")) return "westwood";
  if (key.includes("downtown_la") || key.includes("dtla")) return "downtown_la";
  if (key.includes("trinity") || key.includes("bellwoods")) return "trinity_bellwoods";
  if (key.includes("yorkville")) return "yorkville";
  if (key.includes("summerhill")) return "summerhill";
  if (key.includes("entertainment")) return "entertainment_district";
  if (key.includes("yaletown")) return "yaletown";
  if (key.includes("chinatown")) return "chinatown";
  if (key.includes("shaughnessy")) return "shaughnessy";
  if (key.includes("vancouver")) return "downtown_vancouver";
  return null;
}

export function estimateBayAreaCommuteMinutes(
  area: string,
  venueNeighborhood: string | null | undefined,
): number {
  const fromKey = normalizeBayAreaPlace(area);
  const toKey = normalizeBayAreaPlace(venueNeighborhood);
  if (fromKey === null || toKey === null) return DEFAULT_FALLBACK_COMMUTE_MINUTES;
  const from = BAY_AREA_CORRIDOR_KM[fromKey];
  const to = BAY_AREA_CORRIDOR_KM[toKey];
  if (from === undefined || to === undefined) return DEFAULT_FALLBACK_COMMUTE_MINUTES;
  if (from.corridor !== to.corridor) return 55;
  const distKm = Math.hypot(from.x - to.x, from.y - to.y);
  const minutesPerKm = from.corridor === "sv" || from.corridor === "la" ? 1.45 : 3.2;
  return Math.max(6, Math.round(7 + distKm * minutesPerKm));
}

function buildDefaultCommuteEstimate(venues: readonly MatchableVenue[]): CommuteEstimate {
  const venueById = new Map(venues.map((v) => [v.id, v]));
  return (area, venueId) => {
    const venue = venueById.get(venueId);
    if (venue === undefined) return DEFAULT_FALLBACK_COMMUTE_MINUTES;
    return estimateBayAreaCommuteMinutes(area, venue.neighborhood ?? venue.name);
  };
}

const TAG_TO_SPY_DOMAIN: Readonly<Record<string, SpyDomain>> = {
  scifi_tech: "scifi_tech",
  scifi: "scifi_tech",
  sci_fi: "scifi_tech",
  tech: "scifi_tech",
  coding: "scifi_tech",
  ai: "scifi_tech",
  history_space: "history_space",
  astronomy: "history_space",
  space: "history_space",
  history: "history_space",
  cosmos: "history_space",
  philosophy: "philosophy",
  psychology: "philosophy",
  cinema: "cinema",
  film: "cinema",
  movies: "cinema",
  movie: "cinema",
  music: "music",
  jazz: "music",
  vinyl: "music",
  classical: "music",
  concerts: "music",
  reading: "reading",
  books: "reading",
  literature: "reading",
  poetry: "reading",
  art: "art",
  design: "art",
  architecture: "art",
  museum: "art",
  gallery: "art",
  photography: "art",
  hiking: "hiking",
  outdoors: "hiking",
  nature: "hiking",
  trail: "hiking",
  climbing: "hiking",
  travel: "travel",
  wandering: "travel",
  languages: "travel",
  cooking: "cooking",
  baking: "cooking",
  culinary: "cooking",
  food: "cooking",
  pastry: "cooking",
  tea: "cooking",
  coffee: "coffee",
  espresso: "coffee",
  cafe: "coffee",
  classic: "classic",
};

function mapTagsToSpyDomains(tags: readonly string[]): Set<SpyDomain> {
  const out = new Set<SpyDomain>();
  for (const raw of tags) {
    const key = raw.trim().toLowerCase();
    if (Object.hasOwn(TAG_TO_SPY_DOMAIN, key)) {
      const domain = TAG_TO_SPY_DOMAIN[key];
      if (domain !== undefined) out.add(domain);
    }
  }
  return out;
}

function deriveSharedSpyDomains(a: MatchablePerson, b: MatchablePerson): readonly SpyDomain[] {
  const selfA = mapTagsToSpyDomains(a.rankProfile.self.interests);
  const selfB = mapTagsToSpyDomains(b.rankProfile.self.interests);
  const seekA = mapTagsToSpyDomains(a.rankProfile.seeking.interests.map((w) => w.tag));
  const seekB = mapTagsToSpyDomains(b.rankProfile.seeking.interests.map((w) => w.tag));

  const shared = new Set<SpyDomain>();
  for (const d of selfA) {
    if (selfB.has(d) || seekB.has(d)) shared.add(d);
  }
  for (const d of selfB) {
    if (seekA.has(d)) shared.add(d);
  }

  const depthA = a.facts.get("self.conversation_depth")?.value;
  const depthB = b.facts.get("self.conversation_depth")?.value;
  if (shared.size === 0) {
    if (depthA === "deep_philosophical" && depthB === "deep_philosophical") {
      shared.add("philosophy");
    } else if (depthA === "deep_philosophical" || depthB === "deep_philosophical") {
      if (selfA.has("history_space") || selfB.has("history_space")) shared.add("history_space");
      else if (selfA.has("philosophy") || selfB.has("philosophy")) shared.add("philosophy");
    } else if (depthA === "witty_playful" && depthB === "witty_playful") {
      shared.add(selfA.has("scifi_tech") || selfB.has("scifi_tech") ? "scifi_tech" : "cinema");
    }
  }
  return [...shared];
}

function initialStyleSignal(facts: Facts): string | undefined {
  const energy = facts.get("self.social_energy")?.value;
  if (energy === "calm_intimate") return "quiet";
  if (energy === "high_energy") return "lively";
  if (energy === "balanced") return "balanced";
  return undefined;
}

function readStringTags(facts: Facts, key: FactKey): string[] {
  const val = facts.get(key)?.value;
  return Array.isArray(val) ? val.filter((item): item is string => typeof item === "string") : [];
}

function readWeightedWishes(facts: Facts, key: FactKey): Wish[] {
  const val = facts.get(key)?.value;
  if (!Array.isArray(val)) return [];
  const out: Wish[] = [];
  for (const item of val as unknown[]) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const tag = rec["tag"];
    const weight = rec["weight"];
    if (typeof tag === "string" && (weight === 1 || weight === 2 || weight === 3)) {
      out.push({ tag, weight });
    }
  }
  return out;
}

/**
 * Derives adult age in whole years from `self.birth_year` (`18..100`), falling
 * back to `fallback` only when `self.birth_year` is absent in legacy fixtures.
 */
export function deriveCandidateAge(
  facts: Facts,
  now: Date,
  fallback: number | null = null,
): number | null {
  const birthYear = facts.get("self.birth_year")?.value;
  if (typeof birthYear === "number" && Number.isInteger(birthYear)) {
    const age = now.getUTCFullYear() - birthYear;
    return age >= 18 && age <= 100 ? age : null;
  }
  return fallback;
}

/** Builds a complete `RankProfile` including real weighted `seeking.*` wishes. */
export function buildRankProfile(
  userId: string,
  facts: Facts,
  visualTags: readonly string[] = [],
): RankProfile {
  return {
    userId,
    self: {
      interests: readStringTags(facts, "self.interests"),
      communication: readStringTags(facts, "self.communication_style"),
      appearance: [...visualTags],
    },
    seeking: {
      interests: readWeightedWishes(facts, "seeking.interests"),
      communication: readWeightedWishes(facts, "seeking.communication_style"),
      appearance: readWeightedWishes(facts, "seeking.appearance_style"),
    },
  };
}

function featureTokensOf(person: MatchablePerson): Set<string> {
  const tokens = new Set<string>();
  for (const t of person.rankProfile.self.interests) tokens.add(`int:${t}`);
  for (const t of person.rankProfile.self.communication) tokens.add(`comm:${t}`);
  for (const t of readStringTags(person.facts, "self.lifestyle")) tokens.add(`life:${t}`);
  for (const t of readStringTags(person.facts, "date.atmosphere")) tokens.add(`atm:${t}`);
  for (const t of readStringTags(person.facts, "date.tastes")) tokens.add(`taste:${t}`);
  for (const w of readWeightedWishes(person.facts, "date.cuisines")) tokens.add(`cui:${w.tag}`);
  for (const scalarKey of [
    "self.relationship_goal",
    "self.social_energy",
    "self.drinking",
    "self.smoking",
    "self.family_plans",
  ] as const) {
    const v = person.facts.get(scalarKey)?.value;
    if (typeof v === "string") tokens.add(`${scalarKey}:${v}`);
  }
  return tokens;
}

/**
 * Computes cosine similarity in `[0, 1]` from vector embeddings when both
 * candidates have one, otherwise from normalized profile trait vectors
 * (never touches private `date.dietary_restrictions`).
 */
export function computePairSimilarity(a: MatchablePerson, b: MatchablePerson): number | null {
  const embA = a.embedding;
  const embB = b.embedding;
  if (
    embA !== null &&
    embA !== undefined &&
    embB !== null &&
    embB !== undefined &&
    embA.length > 0 &&
    embA.length === embB.length
  ) {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < embA.length; i += 1) {
      const va = embA[i] ?? 0;
      const vb = embB[i] ?? 0;
      dot += va * vb;
      normA += va * va;
      normB += vb * vb;
    }
    if (normA > 0 && normB > 0) {
      return Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
    }
  }

  const tokensA = featureTokensOf(a);
  const tokensB = featureTokensOf(b);
  if (tokensA.size === 0 || tokensB.size === 0) return null;

  let shared = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) shared += 1;
  }
  const cosine = shared / (Math.sqrt(tokensA.size) * Math.sqrt(tokensB.size));
  return Math.max(0, Math.min(1, cosine));
}

function hasSevereLifestyleClash(a: MatchablePerson, b: MatchablePerson): boolean {
  const goalA = a.facts.get("self.relationship_goal")?.value;
  const goalB = b.facts.get("self.relationship_goal")?.value;
  const famA = a.facts.get("self.family_plans")?.value;
  const famB = b.facts.get("self.family_plans")?.value;
  if (
    (goalA === "long_term" || goalB === "long_term") &&
    ((famA === "wants_kids" && famB === "no_kids") || (famA === "no_kids" && famB === "wants_kids"))
  ) {
    return true;
  }

  const smokeA = a.facts.get("self.smoking")?.value;
  const smokeB = b.facts.get("self.smoking")?.value;
  const drinkA = a.facts.get("self.drinking")?.value;
  const drinkB = b.facts.get("self.drinking")?.value;
  const energyA = a.facts.get("self.social_energy")?.value;
  const energyB = b.facts.get("self.social_energy")?.value;

  const smokeClash =
    (smokeA === "never" && smokeB === "regular") || (smokeB === "never" && smokeA === "regular");
  const drinkClash =
    (drinkA === "never" && drinkB === "regular") || (drinkB === "never" && drinkA === "regular");
  const energyClash =
    (energyA === "calm_intimate" && energyB === "high_energy") ||
    (energyB === "calm_intimate" && energyA === "high_energy");

  return (smokeClash && drinkClash) || (smokeClash && energyClash);
}

const INTEREST_LABELS_ZH: Readonly<Record<string, string>> = {
  coffee: "精品咖啡",
  cinema: "电影",
  hiking: "户外徒步",
  photography: "摄影",
  reading: "阅读",
  music: "现场音乐",
  art: "艺术看展",
  cooking: "美食料理",
  travel: "旅行探索",
  fitness: "运动健身",
  pets: "宠物友好",
};

const VENUE_CATEGORY_ZH: Readonly<Record<SafeVenueCategory, string>> = {
  public_cafe: "认证公共精品咖啡馆",
  bookstore_cafe: "认证书店公共空间",
  museum_cafe: "认证美术馆公共咖啡厅",
  hotel_lounge: "认证星级酒店公共大堂吧",
  public_library: "认证公共图书馆中庭/咖啡区",
  vinyl_music_cafe: "认证黑胶音乐咖啡馆",
  art_cinema_cafe: "认证艺术影院大堂咖啡吧",
  botanical_garden_cafe: "认证植物园温室茶室",
};

const VENUE_CATEGORY_EN: Readonly<Record<SafeVenueCategory, string>> = {
  public_cafe: "verified public specialty café",
  bookstore_cafe: "verified public bookstore café",
  museum_cafe: "verified museum public café",
  hotel_lounge: "verified hotel public lounge",
  public_library: "verified public library atrium",
  vinyl_music_cafe: "verified vinyl listening café",
  art_cinema_cafe: "verified art-house cinema café",
  botanical_garden_cafe: "verified botanical garden tea room",
};

/**
 * Generates 3 specific, privacy-safe bilateral match insights ("Why You Two").
 * Never references names, ages, phone numbers, home areas, or private dietary
 * restrictions.
 */
export function buildMatchReasons(
  a: MatchablePerson,
  b: MatchablePerson,
  venue: MatchableVenue,
): readonly [string, string, string] {
  const chineseMarket =
    /^(GZ|SH|BJ|SZ|HZ|CD)_/.test(venue.region) ||
    (venue.currency === "CNY" &&
      !venue.region.startsWith("US_") &&
      !venue.region.startsWith("CA_"));
  const englishMarket = !chineseMarket;
  const category: SafeVenueCategory = isSafeVenueCategory(venue.category)
    ? venue.category
    : "public_cafe";

  const interestsB = new Set(b.rankProfile.self.interests);
  const sharedInterests = a.rankProfile.self.interests.filter((tag) => interestsB.has(tag));
  const commB = new Set(b.rankProfile.self.communication);
  const sharedComm = a.rankProfile.self.communication.filter((tag) => commB.has(tag));

  const energyA = a.facts.get("self.social_energy")?.value;
  const energyB = b.facts.get("self.social_energy")?.value;
  const goalA = a.facts.get("self.relationship_goal")?.value;
  const goalB = b.facts.get("self.relationship_goal")?.value;

  if (englishMarket) {
    const r1 =
      goalA === "long_term" && goalB === "long_term"
        ? `Aligned on intentional long-term dating · ${VENUE_CATEGORY_EN[category]}`
        : `Mutually aligned relationship expectations · ${VENUE_CATEGORY_EN[category]}`;
    const r2 =
      sharedInterests.length > 0
        ? `Shared enthusiasm for ${sharedInterests.slice(0, 2).join(" & ")}${sharedComm.length > 0 ? ` with ${sharedComm[0] ?? "warm"} conversation style` : ""}`
        : "Complementary interests and natural conversation pace";
    const r3 =
      typeof energyA === "string" && energyA === energyB
        ? `Matched ${energyA.replaceAll("_", " ")} social energy · 10:00–21:30 verified safe hours`
        : "Harmonious lifestyle rhythm · 60-min AA micro-date in verified safe hours (10:00–21:30)";
    return [r1, r2, r3];
  }

  const r1 =
    goalA === "long_term" && goalB === "long_term"
      ? `双方都期待认真稳定的长期关系 · 已锁定${VENUE_CATEGORY_ZH[category]}`
      : `核心关系节奏双向契合 · 已锁定${VENUE_CATEGORY_ZH[category]}`;

  const zhShared = sharedInterests
    .slice(0, 2)
    .map((tag) => INTEREST_LABELS_ZH[tag] ?? tag)
    .join("与");
  const r2 =
    zhShared.length > 0
      ? `共同偏爱${zhShared}，聊天话题与沟通频率自然合拍`
      : "兴趣视野与沟通节奏互补，适合轻松无压力的初次见面";

  const r3 =
    typeof energyA === "string" && energyA === energyB
      ? "生活作息与社交能量高度同频 · 10:00–21:30 白天/傍晚安全时段"
      : "生活习惯健康契合 · 10:00–21:30 安全时段 60 分钟 AA 微约会";

  return [r1, r2, r3];
}

function toSoulmatePerson(person: MatchablePerson): SoulmatePerson {
  return {
    userId: person.candidate.id,
    facts: person.facts,
    subtext: person.subtext,
    posterior: person.posterior,
    latentVector: person.latentVector ?? encodePersonLatentVector(person.facts, person.subtext),
    embedding: person.embedding,
    recentExposures: person.recentExposures,
  };
}

function deterministicPairUuid(idA: string, idB: string): string {
  const [first, second] = idA < idB ? [idA, idB] : [idB, idA];
  const hex = createHash("sha256").update(`pair:${first}:${second}`).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function clampDateLength(raw: number | undefined): number {
  if (raw === undefined || !Number.isInteger(raw)) return DEFAULT_DATE_LENGTH_MINUTES;
  return Math.max(30, Math.min(120, raw));
}

function intersectVenueSafeHours(
  windows: readonly {
    readonly day: "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
    readonly from: number;
    readonly to: number;
  }[],
  venue: MatchableVenue,
) {
  const defaultStart = Math.max(SAFE_DATE_START_MIN, venue.safeStartMinute ?? SAFE_DATE_START_MIN);
  const defaultEnd = Math.min(SAFE_DATE_END_MAX_MIN, venue.safeEndMinute ?? SAFE_DATE_END_MAX_MIN);
  return windows.flatMap((w) => {
    const dayEntry = venue.safeHoursByDay?.[w.day];
    if (dayEntry === null) return [];
    const vStart =
      dayEntry !== undefined ? Math.max(SAFE_DATE_START_MIN, dayEntry[0]) : defaultStart;
    const vEnd =
      dayEntry !== undefined ? Math.min(SAFE_DATE_END_MAX_MIN, dayEntry[1]) : defaultEnd;
    const from = Math.max(w.from, vStart);
    const to = Math.min(w.to, vEnd);
    return from < to ? [{ day: w.day, from, to }] : [];
  });
}

function venueCulturalAffinity(
  venue: MatchableVenue,
  sharedDomains: readonly SpyDomain[],
  a: MatchablePerson,
  b: MatchablePerson,
): number {
  const cat = venue.category ?? "public_cafe";
  const tags = new Set((venue.culturalTags ?? []).map((t) => t.trim().toLowerCase()));
  let score = 0;

  for (const domain of sharedDomains) {
    if (domain === "cinema" && cat === "art_cinema_cafe") score += 5;
    if (domain === "music" && cat === "vinyl_music_cafe") score += 5;
    if (
      (domain === "reading" || domain === "philosophy" || domain === "scifi_tech") &&
      (cat === "public_library" || cat === "bookstore_cafe")
    ) {
      score += 5;
    }
    if (domain === "art" && (cat === "museum_cafe" || cat === "botanical_garden_cafe")) {
      score += 5;
    }
    if ((domain === "hiking" || domain === "travel") && cat === "botanical_garden_cafe") {
      score += 4;
    }
    if (domain === "coffee" && cat === "public_cafe") score += 3;

    if (tags.has(domain)) score += 2;
    if (domain === "cinema" && tags.has("film")) score += 1;
    if (domain === "music" && (tags.has("vinyl") || tags.has("jazz"))) score += 1;
    if (domain === "reading" && tags.has("books")) score += 1;
  }

  const energyA = a.facts.get("self.social_energy")?.value;
  const energyB = b.facts.get("self.social_energy")?.value;
  const calmPair =
    energyA === "calm_intimate" ||
    energyB === "calm_intimate" ||
    a.facts.get("self.conversation_depth")?.value === "deep_philosophical" ||
    b.facts.get("self.conversation_depth")?.value === "deep_philosophical";
  if (
    calmPair &&
    (cat === "public_library" || cat === "bookstore_cafe" || cat === "museum_cafe" || tags.has("quiet_talk"))
  ) {
    score += 1;
  }

  return score;
}

function commuteSignatureOf(
  venue: MatchableVenue,
  a: Traveller,
  b: Traveller,
  estimate: CommuteEstimate,
): { readonly maxLeg: number; readonly totalLeg: number } {
  const minA = a.area === null ? 0 : (estimate(a.area, venue.id) ?? 0);
  const minB = b.area === null ? 0 : (estimate(b.area, venue.id) ?? 0);
  return { maxLeg: Math.max(minA, minB), totalLeg: minA + minB };
}

function allocateUniqueMeetingPlan(
  basePlan: MeetingPlan,
  pairUuid: string,
  venueSlotKey: string,
  usedBySlot: Map<string, Set<string>>,
): MeetingPlan {
  let used = usedBySlot.get(venueSlotKey);
  if (used === undefined) {
    used = new Set<string>();
    usedBySlot.set(venueSlotKey, used);
  }
  const startDomain: SpyDomain = isSpyDomain(basePlan.domain) ? basePlan.domain : "classic";
  const domainStartIdx = Math.max(0, SPY_DOMAINS.indexOf(startDomain));
  const startOffset = Number.parseInt(pairUuid.slice(0, 8), 16);

  for (let dOffset = 0; dOffset < SPY_DOMAINS.length; dOffset += 1) {
    const domain = SPY_DOMAINS[(domainStartIdx + dOffset) % SPY_DOMAINS.length] ?? startDomain;
    const exchanges = SPY_CANON[domain];
    for (let k = 0; k < exchanges.length; k += 1) {
      const exchangeIndex = (startOffset + k) % exchanges.length;
      const candidate = exchanges[exchangeIndex];
      const callKey = candidate?.call[0] ?? `${domain}:${String(exchangeIndex)}`;
      if (!used.has(callKey)) {
        used.add(callKey);
        return {
          ...basePlan,
          domain,
          exchangeIndex,
        };
      }
    }
  }

  return {
    ...basePlan,
    domain: startDomain,
    exchangeIndex: startOffset % SPY_CANON[startDomain].length,
  };
}

/**
 * Deterministic matching pipeline combining bilateral hard-rule filtering
 * (including `self.gender`/`seeking.genders` and the `10:00–21:30` Hard Safety
 * Window Law), trait/embedding + chemistry-calibrated bilateral scoring,
 * A2A compatibility verification, `verifyPass`, and verified public-space
 * venue assignment.
 */
export async function runMatchingCycle(
  store: MatchingStore,
  now: Date,
  options: MatchingCycleOptions,
): Promise<MatchingCycleResult> {
  const [people, venues] = await Promise.all([store.loadMatchable(now), store.loadVenues()]);
  const estimate = options.commuteEstimate ?? buildDefaultCommuteEstimate(venues);
  const maxPairs = options.maxPairsPerCycle ?? 100;
  const dateLengthMinutes = clampDateLength(options.dateLengthMinutes);
  const scoreFloor = options.minimumScoreFloor ?? DEFAULT_A2A_SCORE_FLOOR;

  let evaluatedPairs = 0;
  let createdDates = 0;
  let overturned = 0;

  interface CandidateEdge {
    readonly meeting: MeetingPlan;
    readonly signalsA: MeetingSignals;
    readonly signalsB: MeetingSignals;
    readonly sharedDomains: readonly SpyDomain[];
    readonly a: MatchablePerson;
    readonly b: MatchablePerson;
    readonly soulA: SoulmatePerson;
    readonly soulB: SoulmatePerson;
    readonly venue: MatchableVenue;
    readonly topTiedVenues: readonly MatchableVenue[];
    readonly score: number;
    readonly context: PairContext;
    readonly chemistryArchetype: ChemistryArchetype;
    readonly icebreakerQuestion: string;
    readonly soulReasons: readonly [string, string, string];
    readonly verdict: "PASS" | "DIRECT";
    readonly negotiationOutcomeJson: Readonly<Record<string, unknown>> | undefined;
  }

  const edgeByKey = new Map<string, CandidateEdge>();
  const keyOf = (id1: string, id2: string): string =>
    id1 < id2 ? `${id1}:${id2}` : `${id2}:${id1}`;

  for (let i = 0; i < people.length; i += 1) {
    for (let j = i + 1; j < people.length; j += 1) {
      const p1 = people[i];
      const p2 = people[j];
      if (p1 === undefined || p2 === undefined || p1.candidate.id === p2.candidate.id) continue;
      evaluatedPairs += 1;

      const [a, b] = p1.candidate.id < p2.candidate.id ? [p1, p2] : [p2, p1];
      const rulesA = readHardRules(a.candidate.profileSnapshot);
      const rulesB = readHardRules(b.candidate.profileSnapshot);
      if (!rulesA.ok || !rulesB.ok) continue;
      const budgetA = rulesA.rules.budgetPerPerson;
      const budgetB = rulesB.rules.budgetPerPerson;
      // Check the actual venue against both budgets, not only the cheapest venue in town.
      const regionPublicVenues = venues.filter(
        (v) =>
          v.region === a.region &&
          v.isPublicSpace !== false &&
          v.currency === budgetA.currency &&
          v.currency === budgetB.currency &&
          v.amountMinor <= Math.min(budgetA.minor, budgetB.minor),
      );
      const dietaryA = dietaryNeedsOf(a.facts, a.grantedFactScopes);
      const dietaryB = dietaryNeedsOf(b.facts, b.grantedFactScopes);
      const accommodating = suitableVenues(regionPublicVenues, [dietaryA, dietaryB]);
      const cheapest = accommodating.reduce<MatchableVenue | null>(
        (min, v) => (min === null || v.amountMinor < min.amountMinor ? v : min),
        null,
      );

      const pairContext: PairContext = {
        dateLengthMinutes,
        cheapestPackagePerPerson:
          cheapest === null ? null : { currency: cheapest.currency, minor: cheapest.amountMinor },
      };

      const hard = decidePair(a.candidate, b.candidate, pairContext);
      if (!hard.pass) continue;
      if (hasSevereLifestyleClash(a, b)) continue;

      const soulA = toSoulmatePerson(a);
      const soulB = toSoulmatePerson(b);
      const soulOutcome = scoreSoulmatePair(soulA, soulB);
      if (!soulOutcome.eligible) continue;

      const similarity = computePairSimilarity(a, b);
      const baseFit = scorePair(a.rankProfile, b.rankProfile, {
        similarity,
        recentExposures: {
          a: a.recentExposures ?? 0,
          b: b.recentExposures ?? 0,
        },
      }).score;
      const chemistryAdj = Math.max(
        -0.05,
        Math.min(0.05, ((a.chemistryBonus ?? 0) + (b.chemistryBonus ?? 0)) / 2),
      );
      const fit = Math.max(
        0,
        Math.min(1, 0.72 * soulOutcome.score + 0.28 * baseFit + chemistryAdj),
      );
      if (fit < scoreFloor) continue;

      let verdict: "PASS" | "DIRECT" = "DIRECT";
      let negotiationOutcomeJson: Readonly<Record<string, unknown>> | undefined = undefined;
      const signals: Record<"A" | "B", MeetingSignals> = {
        A: { style: initialStyleSignal(a.facts) },
        B: { style: initialStyleSignal(b.facts) },
      };
      if (options.a2aNegotiationEnabled) {
        const pairUuid = deterministicPairUuid(a.candidate.id, b.candidate.id);
        const rehearsal = rehearseMicroDateA2A(pairUuid, soulA, soulB, now.getTime());
        if (rehearsal.status !== "PASS") continue;
        verdict = "PASS";
        // Use only the two low-disclosure rehearsal topics. Never quote either agent.
        for (const message of rehearsal.transcript) {
          if (message.kind !== "answer") continue;
          const side = message.side;
          if (message.topic === "date_style")
            signals[side] = { ...signals[side], style: message.level };
          if (message.topic === "conversational_chemistry")
            signals[side] = { ...signals[side], conversation: message.level };
        }
        negotiationOutcomeJson = {
          chemistry_archetype: rehearsal.chemistryArchetype ?? soulOutcome.chemistryArchetype,
          rounds: 3,
          model_calls: rehearsal.negotiation.modelCalls,
          values_concordance: soulOutcome.valuesConcordance,
          dynamic_complementarity: soulOutcome.dynamicComplementarity,
          latent_posterior_fit: soulOutcome.latentPosteriorFit,
        };
      }

      const sharedDomains = deriveSharedSpyDomains(a, b);
      const rankedVenues = fairVenues(accommodating, a.traveller, b.traveller, fit, estimate);
      const eligibleVenues = rankedVenues.filter(
        (venue) =>
          findSafeDateSlot(
            intersectVenueSafeHours(rulesA.rules.availability, venue),
            intersectVenueSafeHours(rulesB.rules.availability, venue),
            dateLengthMinutes,
          ) !== null,
      );
      const firstEligible = eligibleVenues[0];
      if (firstEligible === undefined) continue;

      const fairestCommute = commuteSignatureOf(firstEligible, a.traveller, b.traveller, estimate);
      const fairCandidateBand = eligibleVenues.filter(
        (venue) => commuteSignatureOf(venue, a.traveller, b.traveller, estimate).maxLeg <= fairestCommute.maxLeg + 10,
      );
      const scoredCandidates = fairCandidateBand
        .map((venue) => ({
          venue,
          affinity: venueCulturalAffinity(venue, sharedDomains, a, b),
          commute: commuteSignatureOf(venue, a.traveller, b.traveller, estimate),
        }))
        .sort(
          (x, y) =>
            y.affinity - x.affinity ||
            x.commute.maxLeg - y.commute.maxLeg ||
            x.commute.totalLeg - y.commute.totalLeg,
        );
      const topChoice = scoredCandidates[0];
      if (topChoice === undefined) continue;
      const chosenVenue = topChoice.venue;
      const topTiedVenues = scoredCandidates
        .filter(
          (c) =>
            c.affinity === topChoice.affinity &&
            c.commute.maxLeg === topChoice.commute.maxLeg &&
            c.commute.totalLeg === topChoice.commute.totalLeg,
        )
        .map((c) => c.venue);

      edgeByKey.set(keyOf(a.candidate.id, b.candidate.id), {
        a,
        b,
        soulA,
        soulB,
        venue: chosenVenue,
        topTiedVenues: topTiedVenues.length > 0 ? topTiedVenues : [chosenVenue],
        signalsA: signals.A,
        signalsB: signals.B,
        sharedDomains,
        meeting: planMeeting(
          chosenVenue.category ?? "public_cafe",
          signals.A,
          signals.B,
          sharedDomains,
        ),
        score: fit,
        context: pairContext,
        chemistryArchetype: soulOutcome.chemistryArchetype,
        icebreakerQuestion: soulOutcome.icebreakerQuestion,
        soulReasons: soulOutcome.matchReasons,
        verdict,
        negotiationOutcomeJson,
      });
    }
  }

  // Global maximum-weight cohort assignment solver (zero welfare-improving swaps, zero unmatched compatible pairs)
  const cohortNodes = people.map((p) => ({ userId: p.candidate.id }));
  const assignment = solveOptimalCohortMatching(cohortNodes, {
    scoreFloor,
    scorePairFn: (u, v) => edgeByKey.get(keyOf(u.userId, v.userId))?.score ?? null,
  });

  // Prioritize globally optimal pairs first, then remaining eligible edges as fallback if a pair is overturned at verifyPass
  const optimalKeys = new Set<string>();
  const orderedEdges: CandidateEdge[] = [];
  const sortedOptimal = [...assignment.pairs].sort((x, y) => y.utility - x.utility);
  for (const assigned of sortedOptimal) {
    const k = keyOf(assigned.userA.userId, assigned.userB.userId);
    const edge = edgeByKey.get(k);
    if (edge !== undefined) {
      optimalKeys.add(k);
      orderedEdges.push(edge);
    }
  }
  const fallbackEdges = [...edgeByKey.entries()]
    .filter(([k]) => !optimalKeys.has(k))
    .map(([, edge]) => edge)
    .sort(
      (x, y) =>
        y.score - x.score ||
        `${x.a.candidate.id}:${x.b.candidate.id}`.localeCompare(
          `${y.a.candidate.id}:${y.b.candidate.id}`,
        ),
    );
  orderedEdges.push(...fallbackEdges);

  const busyUsers = new Set<string>();
  const venueBookingsInCycle = new Map<string, number>();
  const usedPhrasesByVenueSlot = new Map<string, Set<string>>();

  for (const item of orderedEdges) {
    if (createdDates >= maxPairs) break;
    if (busyUsers.has(item.a.candidate.id) || busyUsers.has(item.b.candidate.id)) continue;

    const pairId = `${item.a.candidate.id}:${item.b.candidate.id}`;
    const pairUuid = deterministicPairUuid(item.a.candidate.id, item.b.candidate.id);
    const pairHash = Number.parseInt(pairUuid.slice(0, 8), 16);
    const [freshConsentA, freshConsentB] = await Promise.all([
      store.freshConsentVersion(item.a.candidate.id),
      store.freshConsentVersion(item.b.candidate.id),
    ]);

    const verification = verifyPass(
      {
        pairId,
        userA: item.a.candidate.id,
        userB: item.b.candidate.id,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        policyVersionA: item.a.policyVersion,
        policyVersionB: item.b.policyVersion,
        verdict: "PASS",
        protocolVersion: PROTOCOL_VERSION,
      },
      {
        at: now,
        a: item.a.candidate,
        b: item.b.candidate,
        context: item.context,
        consentVersionA: freshConsentA,
        consentVersionB: freshConsentB,
        supportedProtocols: [PROTOCOL_VERSION],
      },
    );

    if (!verification.confirmed || freshConsentA === null || freshConsentB === null) {
      overturned += 1;
      continue;
    }

    const rulesA = readHardRules(item.a.candidate.profileSnapshot);
    const rulesB = readHardRules(item.b.candidate.profileSnapshot);
    if (!rulesA.ok || !rulesB.ok) {
      overturned += 1;
      continue;
    }

    // Load-balance evenly across tied equal-commute venues in the region
    let minBookings = Number.POSITIVE_INFINITY;
    for (const v of item.topTiedVenues) {
      const count = venueBookingsInCycle.get(v.id) ?? 0;
      if (count < minBookings) minBookings = count;
    }
    const leastLoaded = item.topTiedVenues.filter(
      (v) => (venueBookingsInCycle.get(v.id) ?? 0) === minBookings,
    );
    const selectedVenue = leastLoaded[pairHash % leastLoaded.length] ?? item.venue;

    const safeSlot = findSafeDateSlot(
      intersectVenueSafeHours(rulesA.rules.availability, selectedVenue),
      intersectVenueSafeHours(rulesB.rules.availability, selectedVenue),
      dateLengthMinutes,
    );
    if (
      safeSlot === null ||
      !isSafeDateSlot(safeSlot.startMinute, safeSlot.endMinute - safeSlot.startMinute)
    ) {
      overturned += 1;
      continue;
    }

    const timeZone = timeZoneForRegion(selectedVenue.region);
    const utcRange = localSlotToUtcRange(safeSlot, now, timeZone, LEAD_TIME_DAYS);
    if (!isSafeDateTimeWindow(utcRange.start, utcRange.end, timeZone)) {
      overturned += 1;
      continue;
    }

    const venueCategory: SafeVenueCategory = isSafeVenueCategory(selectedVenue.category)
      ? selectedVenue.category
      : "public_cafe";
    const baseMeetingPlan =
      selectedVenue.id === item.venue.id
        ? item.meeting
        : planMeeting(venueCategory, item.signalsA, item.signalsB, item.sharedDomains);
    const venueSlotKey = `${selectedVenue.id}:${utcRange.start.toISOString()}`;
    const uniqueMeetingPlan = allocateUniqueMeetingPlan(
      baseMeetingPlan,
      pairUuid,
      venueSlotKey,
      usedPhrasesByVenueSlot,
    );

    const baseReasons = buildMatchReasons(item.a, item.b, selectedVenue);
    const matchReasons: readonly [string, string, string] =
      item.chemistryArchetype === "unexpected_soulmate" ||
      item.chemistryArchetype === "complementary_spark"
        ? [baseReasons[0], item.soulReasons[0], item.soulReasons[1]]
        : baseReasons;

    const auraA = resolvePersonalAura({
      facts: item.a.facts,
      subtext: item.a.subtext,
      latentVector: item.soulA.latentVector,
      posterior: item.a.posterior,
      aestheticHint: item.a.aestheticHint,
    });
    const auraB = resolvePersonalAura({
      facts: item.b.facts,
      subtext: item.b.subtext,
      latentVector: item.soulB.latentVector,
      posterior: item.b.posterior,
      aestheticHint: item.b.aestheticHint,
    });

    const persistedId = await store.persistMatch(
      {
        userA: item.a.candidate.id,
        userB: item.b.candidate.id,
        meeting: uniqueMeetingPlan,
        paidBooking: options.paidBooking === true,
        policyVersionA: item.a.policyVersion,
        policyVersionB: item.b.policyVersion,
        consentVersionA: freshConsentA,
        consentVersionB: freshConsentB,
        venueId: selectedVenue.id,
        venueCategory,
        isPublicSpace: true,
        startsAt: utcRange.start,
        endsAt: utcRange.end,
        timeZone,
        localStartMinute: safeSlot.startMinute,
        localEndMinute: safeSlot.endMinute,
        safeHoursVerified: true,
        matchReasons,
        chemistryArchetype: item.chemistryArchetype,
        icebreakerQuestion: item.icebreakerQuestion,
        auraA,
        auraB,
        latentVectorA: item.soulA.latentVector,
        latentVectorB: item.soulB.latentVector,
        negotiationOutcomeJson: item.negotiationOutcomeJson,
        amountMinor: selectedVenue.amountMinor,
        currency: selectedVenue.currency,
        protocolVersion: PROTOCOL_VERSION,
        verdict: item.verdict,
      },
      now,
    );
    if (persistedId === null) {
      overturned += 1;
      continue;
    }
    venueBookingsInCycle.set(
      selectedVenue.id,
      (venueBookingsInCycle.get(selectedVenue.id) ?? 0) + 1,
    );
    if (options.pushNotifier !== undefined) {
      await options.pushNotifier.notifyUsers(
        [item.a.candidate.id, item.b.candidate.id],
        options.paidBooking === true ? "invitation" : "date_confirmed",
      );
    }
    if (options.telemetry !== undefined) {
      await options.telemetry.record(
        {
          eventName: "date_arranged",
          region: selectedVenue.region,
          spyDomain: uniqueMeetingPlan.domain ?? null,
        },
        now,
      );
    }
    busyUsers.add(item.a.candidate.id);
    busyUsers.add(item.b.candidate.id);
    createdDates += 1;
  }

  return { evaluatedPairs, createdDates, overturned };
}

export function arrangeVerifiedDate(paidBooking: boolean): DateRecord {
  let record = createDate();
  const r1 = transition(record, { type: "VERIFIER_PASSED" }, VERIFIER_ACTOR);
  if (!r1.ok) throw new Error(r1.error.message);
  record = r1.date;
  const r2 = transition(record, { type: "MATCH_ARRANGED", paidBooking }, BOOKING_ACTOR);
  if (!r2.ok) throw new Error(r2.error.message);
  return r2.date;
}

function parseVectorLiteral(raw: string | null | undefined): readonly number[] | null {
  if (typeof raw !== "string" || !raw.startsWith("[") || !raw.endsWith("]")) return null;
  const nums = raw
    .slice(1, -1)
    .split(",")
    .map((part) => Number(part.trim()));
  return nums.length > 0 && nums.every((n) => Number.isFinite(n)) ? nums : null;
}

function parseDietaryArray(
  raw: readonly string[] | null | undefined,
): readonly DietaryRestriction[] {
  if (raw === null || raw === undefined) return [];
  const allowed = new Set<string>(DIETARY_RESTRICTIONS);
  return raw.filter((item): item is DietaryRestriction => allowed.has(item));
}

export function pgMatchingStore(
  pool: TransactionPool & pg.Pool,
  options: { readonly allowFakeIdentity?: boolean; readonly requireKyc?: boolean } = {},
): MatchingStore {
  const allowFakeIdentity = options.allowFakeIdentity ?? true;
  const requireKyc = options.requireKyc ?? true;
  return {
    async loadMatchable(now) {
      const recentCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1_000);
      const { rows: userRows } = await pool.query<{
        id: string;
        status: Candidate["accountStatus"];
        version_id: string;
        structured_json: unknown;
        consent_version: number | null;
        has_dietary: boolean;
        has_active_date: boolean;
        blocked_ids: string[] | null;
        recent_exposures: number;
        checkin_count: number;
        positive_feedback_count: number;
        embedding_text: string | null;
      }>(
        `SELECT u.id, u.status,
                pv.id AS version_id, pv.structured_json,
                (SELECT max(cg.version) FROM app.consent_grants cg
                 WHERE cg.user_id = u.id AND cg.scope = 'profile_matching' AND cg.revoked_at IS NULL) AS consent_version,
                EXISTS (
                  SELECT 1 FROM app.consent_grants cg
                  WHERE cg.user_id = u.id AND cg.scope = 'dietary_restrictions' AND cg.revoked_at IS NULL
                ) AS has_dietary,
                (
                  EXISTS (
                    SELECT 1 FROM app.date_participants dp
                    WHERE dp.user_id = u.id AND dp.holds_time
                  )
                  OR EXISTS (
                    SELECT 1 FROM app.dates d
                    WHERE (d.user_a = u.id OR d.user_b = u.id)
                      AND d.status IN ('ELIGIBLE', 'INVITED')
                  )
                ) AS has_active_date,
                ARRAY(
                  SELECT CASE WHEN ub.blocker_id = u.id THEN ub.blocked_id ELSE ub.blocker_id END
                  FROM app.user_blocks ub
                  WHERE ub.blocker_id = u.id OR ub.blocked_id = u.id
                ) AS blocked_ids,
                (
                  SELECT count(*)::int FROM app.dates d
                  WHERE (d.user_a = u.id OR d.user_b = u.id) AND d.created_at >= $3
                ) AS recent_exposures,
                (
                  SELECT count(*)::int FROM app.checkins c
                  WHERE c.user_id = u.id
                ) AS checkin_count,
                (
                  SELECT count(*)::int FROM app.post_date_feedback f
                  JOIN app.dates d ON d.id = f.date_id
                  WHERE (d.user_a = u.id OR d.user_b = u.id)
                    AND f.user_id <> u.id
                    AND f.safety_flag = false
                    AND coalesce(f.comfort_rating, 3) >= 4
                ) AS positive_feedback_count,
                (
                  SELECT pe.embedding::text FROM app.recall_entries pe
                  WHERE pe.user_id = u.id AND pe.profile_version_id = pv.id
                  LIMIT 1
                ) AS embedding_text
         FROM app.users u
         JOIN app.profile_versions pv ON pv.user_id = u.id AND pv.approval_state = 'approved'
         WHERE u.status = 'active'
           AND u.match_hold_at IS NULL
           AND EXISTS (SELECT 1 FROM app.consent_grants cg
                       WHERE cg.user_id = u.id AND cg.scope = 'venue_booking' AND cg.revoked_at IS NULL)
           AND (
             NOT $4::boolean
             OR EXISTS (
               SELECT 1 FROM app.identity_attestations ia
               WHERE ia.user_id = u.id
                 AND ia.age_verified
                 AND ia.real_person_verified
                 AND (ia.expires_at IS NULL OR ia.expires_at > $1)
                 AND ($2::boolean OR ia.provider <> 'fake')
             )
           )
         LIMIT 200`,
        [now, allowFakeIdentity, recentCutoff, requireKyc],
      );

      const versionIds = userRows.map((u) => u.version_id);
      const factsByVersion = new Map<string, Map<FactKey, Fact>>();
      if (versionIds.length > 0) {
        const { rows: factRows } = await pool.query<{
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

      const userIds = userRows.map((u) => u.id);
      const posteriorsByUser = new Map<string, PreferencePosteriorState>();
      const subtextByUser = new Map<string, SubtextSignal[]>();
      const aestheticHintByUser = new Map<string, string>();

      if (userIds.length > 0) {
        const toVec8 = (arr: readonly number[], fallback: number): LatentVector8D => [
          arr[0] ?? fallback,
          arr[1] ?? fallback,
          arr[2] ?? fallback,
          arr[3] ?? fallback,
          arr[4] ?? fallback,
          arr[5] ?? fallback,
          arr[6] ?? fallback,
          arr[7] ?? fallback,
        ];
        const [postRes, subRes] = await Promise.all([
          pool.query<{
            user_id: string;
            stated_mean: number[];
            posterior_mean: number[];
            posterior_variance: number[];
            observation_count: number;
            divergence_score: string | number;
            divergence_insight: string | null;
          }>(
            `SELECT user_id, stated_mean, posterior_mean, posterior_variance,
                    observation_count, divergence_score, divergence_insight
             FROM app.preference_posteriors
             WHERE user_id = ANY($1::uuid[])`,
            [userIds],
          ),
          pool.query<{
            user_id: string;
            tier: string;
            axis: string;
            summary_redacted: string;
            signal_weight: string | number;
            confidence: string | number;
          }>(
            `SELECT DISTINCT ON (user_id,tier,axis) user_id, tier, axis, summary_redacted, signal_weight, confidence
             FROM app.agent_memories
             WHERE user_id = ANY($1::uuid[]) AND tier IN ('semantic', 'subtext')
             ORDER BY user_id,tier,axis,created_at DESC,id DESC`,
            [userIds],
          ),
        ]);

        for (const p of postRes.rows) {
          posteriorsByUser.set(p.user_id, {
            statedMean: toVec8(p.stated_mean, 0),
            posteriorMean: toVec8(p.posterior_mean, 0),
            posteriorVariance: toVec8(p.posterior_variance, 0.5),
            observationCount: p.observation_count,
            divergenceScore: Number(p.divergence_score),
            divergenceInsight: p.divergence_insight,
          });
        }

        const allowedAxes = new Set<string>(LATENT_AXES);
        for (const s of subRes.rows) {
          if (s.tier === "semantic" && s.axis === "personal_aura") {
            if (!aestheticHintByUser.has(s.user_id)) {
              aestheticHintByUser.set(s.user_id, s.summary_redacted);
            }
            continue;
          }
          if (s.tier !== "subtext" || !allowedAxes.has(s.axis)) continue;
          let arr = subtextByUser.get(s.user_id);
          if (arr === undefined) {
            arr = [];
            subtextByUser.set(s.user_id, arr);
          }
          if (arr.length < 8) {
            arr.push({
              axis: s.axis as LatentAxis,
              signalWeight: Number(s.signal_weight),
              confidence: Number(s.confidence),
            });
          }
        }
      }

      const people: MatchablePerson[] = [];
      for (const u of userRows) {
        const facts = factsByVersion.get(u.version_id) ?? new Map<FactKey, Fact>();
        const subtext = subtextByUser.get(u.id) ?? [];
        const posterior = posteriorsByUser.get(u.id);
        const latentVector = encodePersonLatentVector(facts, subtext);

        const regionVal = facts.get("self.city_region")?.value;
        const budgetVal: unknown = facts.get("date.budget_per_person")?.value;
        const budgetCur =
          typeof budgetVal === "object" && budgetVal !== null && "currency" in budgetVal
            ? (budgetVal as { currency?: unknown }).currency
            : undefined;
        const region =
          typeof regionVal === "string"
            ? regionVal
            : budgetCur === "CNY"
              ? "GZ_CORE"
              : budgetCur === "CAD"
                ? "CA_TOR"
                : "US_NYC";
        const homeAreaVal = facts.get("self.home_area")?.value;
        const commuteVal = facts.get("date.max_commute_minutes")?.value;

        const smokingVal = facts.get("self.smoking")?.value;
        const drinkingVal = facts.get("self.drinking")?.value;

        const confirmedSelfTags = [
          ...readStringTags(facts, "self.interests"),
          ...readStringTags(facts, "self.lifestyle"),
          ...readStringTags(facts, "self.communication_style"),
          ...(smokingVal === "regular" || smokingVal === "occasionally"
            ? ["smoker", "smoking"]
            : []),
          ...(drinkingVal === "regular" ? ["regular_drinker"] : []),
        ];

        const grantedFactScopes: GrantedScopes = u.has_dietary
          ? new Set(["dietary_restrictions"])
          : new Set();

        const age = deriveCandidateAge(facts, now);
        if (age === null || missingForScheduling(facts).length > 0) continue;
        const chemistryBonus = Math.min(
          0.04,
          u.checkin_count * 0.005 + u.positive_feedback_count * 0.01,
        );

        people.push({
          candidate: {
            id: u.id,
            accountStatus: u.status,
            identityEligible: true,
            age,
            profileSnapshot: u.structured_json,
            confirmedSelfTags,
            hasActiveDate: u.has_active_date,
            blockedIds: u.blocked_ids ?? [],
          },
          rankProfile: buildRankProfile(u.id, facts),
          facts,
          grantedFactScopes,
          consentVersion: u.consent_version,
          policyVersion: u.consent_version ?? CONSENT_POLICY_VERSION,
          region,
          traveller: {
            area: typeof homeAreaVal === "string" ? homeAreaVal : null,
            maxCommuteMinutes: typeof commuteVal === "number" ? commuteVal : null,
          },
          recentExposures: u.recent_exposures,
          embedding: parseVectorLiteral(u.embedding_text),
          chemistryBonus,
          posterior,
          subtext,
          latentVector,
          aestheticHint: aestheticHintByUser.get(u.id),
        });
      }
      return people;
    },

    async loadVenues() {
      const { rows } = await pool.query<{
        id: string;
        name: string;
        region: string;
        category: string;
        neighborhood: string | null;
        is_public_space: boolean;
        safe_start_minute: number;
        safe_end_minute: number;
        amount_minor: number;
        currency: string;
        accommodates: string[] | null;
        cultural_tags: string[] | null;
        safe_hours_by_day: Record<string, readonly [number, number] | null> | null;
      }>(
        `SELECT id, name, region, category, neighborhood, is_public_space,
                safe_start_minute, safe_end_minute, amount_minor, currency, accommodates,
                cultural_tags, safe_hours_by_day
         FROM app.venues
         WHERE status = 'active' AND is_public_space = true
         ORDER BY created_at ASC
         LIMIT 250`,
      );
      return rows.map((row) => {
        const isZhRegion = /^(GZ|SH|BJ|SZ|HZ|CD)_/.test(row.region);
        const resolvedCurrency =
          row.currency || (isZhRegion ? "CNY" : row.region.startsWith("CA_") ? "CAD" : "USD");
        return {
          id: row.id,
          name: row.name,
          region: row.region,
          category: isSafeVenueCategory(row.category) ? row.category : "public_cafe",
          neighborhood: row.neighborhood,
          isPublicSpace: row.is_public_space,
          safeStartMinute: row.safe_start_minute,
          safeEndMinute: row.safe_end_minute,
          amountMinor:
            row.amount_minor ?? (resolvedCurrency === "CNY" ? 8_800 : 1_800),
          currency: resolvedCurrency,
          accommodates: parseDietaryArray(row.accommodates),
          culturalTags: Array.isArray(row.cultural_tags) ? row.cultural_tags : [],
          safeHoursByDay:
            row.safe_hours_by_day !== null && typeof row.safe_hours_by_day === "object"
              ? row.safe_hours_by_day
              : undefined,
        };
      });
    },

    async freshConsentVersion(userId) {
      const { rows } = await pool.query<{ version: number | null }>(
        `SELECT max(version) AS version FROM app.consent_grants
         WHERE user_id = $1 AND scope = 'profile_matching' AND revoked_at IS NULL`,
        [userId],
      );
      return rows[0]?.version ?? null;
    },

    persistMatch: (match, now) =>
      inAuditedTransaction(pool, async (tx) => {
        const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
        const [first, second] =
          match.userA < match.userB ? [match.userA, match.userB] : [match.userB, match.userA];

        // Lock both people in canonical UUID order so concurrent workers/API mutations cannot deadlock or double-book.
        const { rows: lockedUsers } = await tx.db.query<{
          id: string;
          status: string;
          match_hold_at: Date | null;
        }>(
          `SELECT id, status, match_hold_at FROM app.users
           WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`,
          [first, second],
        );
        if (
          lockedUsers.length !== 2 ||
          lockedUsers.some((u) => u.status !== "active" || u.match_hold_at !== null)
        ) {
          await tx.audit({
            actorType: "system",
            actorId: null,
            action: "match.date.skipped_inactive",
            objectType: "user",
            objectId: first,
          });
          return null;
        }

        const { rowCount: conflictCount } = await tx.db.query(
          `SELECT 1
           WHERE EXISTS (
             SELECT 1 FROM app.date_participants dp
             WHERE dp.user_id IN ($1, $2) AND dp.holds_time
           )
           OR EXISTS (
             SELECT 1 FROM app.dates d
             WHERE (d.user_a IN ($1, $2) OR d.user_b IN ($1, $2))
               AND d.status IN ('ELIGIBLE', 'INVITED')
           )
           OR EXISTS (
             SELECT 1 FROM app.dates d
             WHERE d.user_a = $1 AND d.user_b = $2 AND d.start_at = $10
           )
           OR NOT EXISTS (
             SELECT 1 FROM app.venues v WHERE v.id = $3 AND v.status = 'active'
               AND v.is_public_space AND v.safe_start_minute <= $4 AND v.safe_end_minute >= $5
           )
           OR (SELECT count(DISTINCT cg.user_id) FROM app.consent_grants cg
               WHERE cg.user_id IN ($1, $2) AND cg.scope = 'venue_booking' AND cg.revoked_at IS NULL) <> 2
           OR (SELECT count(DISTINCT cg.user_id) FROM app.consent_grants cg
               WHERE cg.scope = 'profile_matching' AND cg.revoked_at IS NULL
                 AND ((cg.user_id = $6 AND cg.version = $7) OR (cg.user_id = $8 AND cg.version = $9))) <> 2
           OR EXISTS (
             SELECT 1 FROM app.user_blocks ub
             WHERE (ub.blocker_id = $1 AND ub.blocked_id = $2)
                OR (ub.blocker_id = $2 AND ub.blocked_id = $1)
           )`,
          [
            first,
            second,
            match.venueId,
            match.localStartMinute,
            match.localEndMinute,
            match.userA,
            match.consentVersionA,
            match.userB,
            match.consentVersionB,
            match.startsAt,
          ],
        );
        if ((conflictCount ?? 0) > 0) {
          await tx.audit({
            actorType: "system",
            actorId: null,
            action: "match.date.skipped_busy",
            objectType: "user",
            objectId: first,
          });
          return null;
        }
        const { rows: pairRows } = await tx.db.query<{ id: string }>(
          `INSERT INTO app.candidate_pairs
             (user_a, user_b, policy_version_a, policy_version_b, safety_eligibility, retrieval_version, expires_at)
           VALUES ($1, $2, $3, $4, 'eligible', $5, $6)
           ON CONFLICT (user_a, user_b, retrieval_version) DO UPDATE SET expires_at = EXCLUDED.expires_at
           RETURNING id`,
          [
            first,
            second,
            match.policyVersionA,
            match.policyVersionB,
            `worker-v2-${now.toISOString().slice(0, 10)}`,
            expiresAt,
          ],
        );
        const pairId = pairRows[0]?.id;
        if (pairId === undefined) throw new Error("worker: candidate_pair insert failed");

        if (match.verdict === "PASS") {
          await tx.db.query(
            `INSERT INTO app.negotiations
               (candidate_pair_id, status, protocol_version, outcome_json, completed_at)
             VALUES ($1, 'PASS', $2, $3::jsonb, $4)`,
            [
              pairId,
              match.protocolVersion,
              JSON.stringify(
                match.negotiationOutcomeJson ?? {
                  chemistry_archetype: match.chemistryArchetype ?? "deep_resonance",
                },
              ),
              now,
            ],
          );
        }

        const firstIsA = match.userA <= match.userB;
        const latentA = firstIsA ? match.latentVectorA : match.latentVectorB;
        const latentB = firstIsA ? match.latentVectorB : match.latentVectorA;
        const auraA = firstIsA ? match.auraA : match.auraB;
        const auraB = firstIsA ? match.auraB : match.auraA;

        const dateRecord = arrangeVerifiedDate(match.paidBooking);
        const machineContext = {
          meeting_plan: {
            thread: match.meeting.thread,
            tips: firstIsA
              ? match.meeting.tips
              : { A: match.meeting.tips.B, B: match.meeting.tips.A },
          },
          accepted: dateRecord.accepted,
          paymentsOpened: dateRecord.paymentsOpened,
          paid: dateRecord.paid,
          venueConfirmed: dateRecord.venueConfirmed,
          checkedIn: dateRecord.checkedIn,
          heldFrom: dateRecord.heldFrom,
          amount_minor: match.amountMinor,
          currency: match.currency,
          time_zone: match.timeZone,
          local_start_minute: match.localStartMinute,
          local_end_minute: match.localEndMinute,
          safe_hours_verified: match.safeHoursVerified,
          venue_category: match.venueCategory,
          is_public_space: match.isPublicSpace,
          match_reasons: match.matchReasons,
          ...(match.chemistryArchetype === undefined
            ? {}
            : { chemistry_archetype: match.chemistryArchetype }),
          ...(match.icebreakerQuestion === undefined
            ? {}
            : { icebreaker_question: match.icebreakerQuestion }),
          ...(auraA !== undefined && auraB !== undefined ? { auras: { A: auraA, B: auraB } } : {}),
          ...(latentA !== undefined && latentB !== undefined
            ? { latent_vectors: { A: latentA, B: latentB } }
            : {}),
        };

        const { rows: dateRows } = await tx.db.query<{ id: string }>(
          `INSERT INTO app.dates
             (user_a, user_b, candidate_pair_id, venue_id, status, machine_version, revision,
              machine_context, start_at, end_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [
            first,
            second,
            pairId,
            match.venueId,
            dateRecord.state,
            dateRecord.machineVersion,
            dateRecord.revision,
            JSON.stringify(machineContext),
            match.startsAt,
            match.endsAt,
          ],
        );
        const dateId = dateRows[0]?.id;
        if (dateId === undefined) throw new Error("worker: date insert failed");

        await tx.audit({
          actorType: "system",
          actorId: null,
          action: "match.date.arranged",
          objectType: "date",
          objectId: dateId,
          metadata: {
            verdict: match.verdict,
            protocol_version: match.protocolVersion,
            venue_category: match.venueCategory,
            safe_hours_verified: match.safeHoursVerified,
          },
        });
        return dateId;
      }),
  };
}
