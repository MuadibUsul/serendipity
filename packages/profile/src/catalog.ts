/**
 * The profile fact catalog (PRD-001 §4.2, ARCH-001 §6.1): every fact a
 * profile may hold, what its value looks like, whether it must be confirmed
 * before the person can be matched, and whether it may become a hard rule.
 *
 * Only keys listed here exist. Sensitive categories (ethnicity, religion,
 * health, sexual orientation, …; PRD-001 §1.8, §8.2) are left out by design:
 * adding one is a catalog change that needs compliance review and its own
 * consent, never something an extractor can do.
 *
 * "About me" (`self.*`) and "looking for" (`seeking.*`) are kept strictly
 * apart; `date.*` holds the terms of a date.
 */
export const PROFILE_SCHEMA_VERSION = 1;

/**
 * Where a fact came from (PRD-001 §4.2):
 * - `explicit`: the person said it; the extractor recorded it.
 * - `confirmed`: the person confirmed it on the review screen.
 * - `inferred`: the agent's assumption.
 * - `outdated`: due to be checked again.
 * Only `confirmed` facts can become hard rules.
 */
export const PROVENANCES = ["explicit", "confirmed", "inferred", "outdated"] as const;
export type Provenance = (typeof PROVENANCES)[number];

/** How reliable the record of a fact is: never a forecast of romantic success. */
export const CERTAINTIES = ["high", "medium", "low"] as const;
export type Certainty = (typeof CERTAINTIES)[number];

/**
 * Who may use a fact, at most; the consent engine still decides each use.
 * - `private`: the person and their own agent only.
 * - `matching`: also the matching service, to filter and rank.
 * - `signal`: also reduced to a coarse compatibility signal for a candidate's
 *   agent. Never the fact itself (packages/consent).
 */
export const VISIBILITIES = ["private", "matching", "signal"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const SUBJECTS = ["self", "seeking", "date"] as const;
export type Subject = (typeof SUBJECTS)[number];

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const RELATIONSHIP_GOALS = [
  "long_term",
  "open_to_long_term",
  "casual_dating",
  "unsure",
] as const;

export const GENDERS = ["woman", "man", "non_binary"] as const;
export type Gender = (typeof GENDERS)[number];

export const SOCIAL_ENERGIES = ["calm_intimate", "balanced", "high_energy"] as const;
export type SocialEnergy = (typeof SOCIAL_ENERGIES)[number];

export const DRINKING_HABITS = ["never", "social", "regular"] as const;
export type DrinkingHabit = (typeof DRINKING_HABITS)[number];

export const SMOKING_HABITS = ["never", "occasionally", "regular"] as const;
export type SmokingHabit = (typeof SMOKING_HABITS)[number];

export const FAMILY_PLANS = ["wants_kids", "open", "no_kids", "has_kids"] as const;
export type FamilyPlan = (typeof FAMILY_PLANS)[number];

export const ATTACHMENT_STYLES = [
  "secure_anchor",
  "warm_pursuer",
  "calm_independent",
  "slow_burn_guarded",
] as const;
export type AttachmentStyle = (typeof ATTACHMENT_STYLES)[number];

export const CONFLICT_REPAIR_STYLES = [
  "talk_now",
  "pause_then_repair",
  "humor_bridge",
  "gentle_reassurance",
] as const;
export type ConflictRepairStyle = (typeof CONFLICT_REPAIR_STYLES)[number];

export const CONVERSATION_DEPTHS = [
  "deep_philosophical",
  "witty_playful",
  "warm_storyteller",
  "attentive_listener",
] as const;
export type ConversationDepth = (typeof CONVERSATION_DEPTHS)[number];

export const NOVELTY_DRIVES = ["explorer", "balanced_rhythm", "cozy_sanctuary"] as const;
export type NoveltyDrive = (typeof NOVELTY_DRIVES)[number];

export const CURRENCIES = ["CNY", "USD", "CAD"] as const;
export type SupportedCurrency = (typeof CURRENCIES)[number];

export const SUPPORTED_REGIONS = [
  "GZ_CORE",
  "SH_CORE",
  "BJ_CORE",
  "SZ_CORE",
  "HZ_CORE",
  "CD_CORE",
  "US_SV",
  "US_SF",
  "US_NYC",
  "US_LA",
  "US_SEA",
  "US_BOS",
  "CA_TOR",
  "CA_VAN",
] as const;

/** Food the person enjoys on a date (CHG-001 D4): soft, for ranking and choosing a venue. */
export const TASTES = ["spicy", "mild", "light", "rich", "sweet", "sour", "savory"] as const;
export const ATMOSPHERES = ["quiet", "lively", "cozy", "outdoor", "elegant", "casual"] as const;
export const PRICE_BANDS = ["budget", "moderate", "upscale"] as const;

/**
 * What the person cannot or will not eat. These can reveal religion or
 * health (PRD-001 §1.8, §8.2), so they are used ONLY to filter venues, never
 * people: they are private, never a hard rule, never in the matching snapshot,
 * stored only with the `dietary_restrictions` consent, and never guessed.
 */
export const DIETARY_RESTRICTIONS = [
  "vegetarian",
  "vegan",
  "halal",
  "kosher",
  "no_pork",
  "no_beef",
  "no_alcohol",
  "gluten_free",
  "lactose_free",
  "nut_allergy",
  "shellfish_allergy",
  "seafood_allergy",
  "egg_allergy",
] as const;
export type DietaryRestriction = (typeof DIETARY_RESTRICTIONS)[number];

/** Consent scopes a fact can depend on (see `@serendipity/consent` SCOPES). */
export const FACT_CONSENT_SCOPES = ["dietary_restrictions"] as const;
export type FactConsentScope = (typeof FACT_CONSENT_SCOPES)[number];

export type ValueSpec =
  | { readonly kind: "choice"; readonly options: readonly string[] }
  | { readonly kind: "choices"; readonly options: readonly string[]; readonly maxItems: number }
  | { readonly kind: "tags"; readonly maxItems: number }
  | { readonly kind: "weighted_tags"; readonly maxItems: number }
  | { readonly kind: "region"; readonly pattern: RegExp }
  | { readonly kind: "int"; readonly min: number; readonly max: number; readonly unit: string }
  | { readonly kind: "range"; readonly min: number; readonly max: number; readonly unit: string }
  | { readonly kind: "weekly_windows"; readonly maxItems: number }
  | { readonly kind: "money"; readonly currencies: readonly string[]; readonly maxMinor: number };

export interface FactSpec {
  readonly subject: Subject;
  readonly value: ValueSpec;
  /** Must be confirmed before a profile version can be approved (made matchable). */
  readonly required: boolean;
  /** May become a hard rule, once confirmed: a bilateral filter (PRD-001 §5.1 layer 2). */
  readonly hard: boolean;
  /** Allowed visibilities; the first is the default for a new fact. */
  readonly visibilities: readonly Visibility[];
  /**
   * A sensitive fact: stored and read only while the person holds this
   * consent scope, and only ever from the person (never `inferred`).
   */
  readonly consent?: FactConsentScope;
  readonly about: string;
}

const MATCHING_FIRST: readonly Visibility[] = ["matching", "private", "signal"];
const PRIVATE_FIRST: readonly Visibility[] = ["private", "matching"];

export const FACTS = {
  "self.city_region": {
    subject: "self",
    value: { kind: "region", pattern: /^[A-Z]{2,4}_[A-Z0-9_]{2,16}$/ },
    required: true,
    hard: true,
    visibilities: ["matching", "private"],
    about: "The service area the person meets in, as a region code (GZ_CORE); never an address.",
  },
  "self.relationship_goal": {
    subject: "self",
    value: { kind: "choice", options: RELATIONSHIP_GOALS },
    required: true,
    hard: true,
    visibilities: MATCHING_FIRST,
    about: "What the person is looking for in a relationship.",
  },
  "self.availability": {
    subject: "self",
    value: { kind: "weekly_windows", maxItems: 14 },
    required: true,
    hard: true,
    visibilities: ["matching", "private"],
    about: "Weekly windows the person can meet in, local time.",
  },
  "self.interests": {
    subject: "self",
    value: { kind: "tags", maxItems: 20 },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Interests the person confirmed as their own.",
  },
  "self.communication_style": {
    subject: "self",
    value: { kind: "tags", maxItems: 8 },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "How the person likes to talk: thoughtful, direct, playful, …",
  },
  "self.lifestyle": {
    subject: "self",
    value: { kind: "tags", maxItems: 12 },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Rhythm of life and habits: early_riser, night_owl, homebody, …",
  },
  "self.occupation_category": {
    subject: "self",
    value: {
      kind: "choice",
      options: ["student", "employed", "self_employed", "between_jobs", "other"],
    },
    required: false,
    hard: false,
    visibilities: PRIVATE_FIRST,
    about: "A broad category only, optional; never an employer or a job title (PRD-001 §4.1 S1).",
  },
  "self.gender": {
    subject: "self",
    value: { kind: "choice", options: GENDERS },
    required: false,
    hard: true,
    visibilities: ["matching", "private"],
    about: "Gender identity used for bilateral matching once confirmed.",
  },
  "seeking.genders": {
    subject: "seeking",
    value: { kind: "choices", options: GENDERS, maxItems: GENDERS.length },
    required: false,
    hard: true,
    visibilities: ["matching", "private"],
    about: "Genders the person is open to dating once confirmed.",
  },
  "self.birth_year": {
    subject: "self",
    value: { kind: "int", min: 1930, max: 2008, unit: "year" },
    required: false,
    hard: false,
    visibilities: ["matching", "private"],
    about: "Birth year used to derive adult age for bilateral age-range filtering.",
  },
  "self.social_energy": {
    subject: "self",
    value: { kind: "choice", options: SOCIAL_ENERGIES },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Social energy and conversation tempo preference.",
  },
  "self.drinking": {
    subject: "self",
    value: { kind: "choice", options: DRINKING_HABITS },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Alcohol habit.",
  },
  "self.smoking": {
    subject: "self",
    value: { kind: "choice", options: SMOKING_HABITS },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Smoking habit.",
  },
  "self.family_plans": {
    subject: "self",
    value: { kind: "choice", options: FAMILY_PLANS },
    required: false,
    hard: false,
    visibilities: PRIVATE_FIRST,
    about: "Long-term family plans.",
  },
  "self.attachment_style": {
    subject: "self",
    value: { kind: "choice", options: ATTACHMENT_STYLES },
    required: false,
    hard: false,
    visibilities: PRIVATE_FIRST,
    about: "Relational security and emotional closeness cadence.",
  },
  "self.conflict_repair": {
    subject: "self",
    value: { kind: "choice", options: CONFLICT_REPAIR_STYLES },
    required: false,
    hard: false,
    visibilities: PRIVATE_FIRST,
    about: "How the person repairs friction and misunderstanding.",
  },
  "self.conversation_depth": {
    subject: "self",
    value: { kind: "choice", options: CONVERSATION_DEPTHS },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Natural conversational wavelength and storytelling/listening balance.",
  },
  "self.novelty_drive": {
    subject: "self",
    value: { kind: "choice", options: NOVELTY_DRIVES },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Appetite for novelty, spontaneity, and shared adventure vs sanctuary.",
  },
  "seeking.age_range": {
    subject: "seeking",
    value: { kind: "range", min: 18, max: 99, unit: "years" },
    required: true,
    hard: true,
    visibilities: ["matching", "private"],
    about: "The ages the person would date, both ends included.",
  },
  "seeking.relationship_goals": {
    subject: "seeking",
    value: { kind: "choices", options: RELATIONSHIP_GOALS, maxItems: RELATIONSHIP_GOALS.length },
    required: true,
    hard: true,
    visibilities: MATCHING_FIRST,
    about: "Relationship goals the person can accept in someone else.",
  },
  "seeking.max_distance_km": {
    subject: "seeking",
    value: { kind: "int", min: 1, max: 100, unit: "km" },
    required: false,
    hard: false,
    visibilities: ["private"],
    about:
      "Retired (ADR-0017): distance is no longer a hard rule. Kept so older profiles still read; use self.home_area and date.max_commute_minutes.",
  },
  "self.home_area": {
    subject: "self",
    value: { kind: "region", pattern: /^[A-Z]{2,4}_[A-Z0-9_]{2,24}$/ },
    required: false,
    hard: false,
    visibilities: ["private"],
    about:
      "The district or business area the person usually spends time in (GZ_TIANHE), picked from a list; never an address. Only their own agent uses it.",
  },
  "date.max_commute_minutes": {
    subject: "date",
    value: { kind: "int", min: 10, max: 120, unit: "minutes" },
    required: false,
    hard: false,
    visibilities: ["private"],
    about:
      "How long the person is happy to travel to a date. Soft: it can stretch for a pair that fits well (ADR-0017).",
  },
  "seeking.dealbreakers": {
    subject: "seeking",
    value: { kind: "tags", maxItems: 10 },
    required: false,
    hard: true,
    visibilities: ["matching", "private"],
    about: "Non-negotiables (PRD-001 §4.1 S3). Hard once confirmed; a guess never is.",
  },
  "seeking.interests": {
    subject: "seeking",
    value: { kind: "weighted_tags", maxItems: 20 },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Interests the person hopes to share, each weighted 1 (nice) to 3 (important).",
  },
  "seeking.communication_style": {
    subject: "seeking",
    value: { kind: "weighted_tags", maxItems: 8 },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Ways of talking the person gets on with, weighted.",
  },
  "seeking.appearance_style": {
    subject: "seeking",
    value: { kind: "weighted_tags", maxItems: 10 },
    required: false,
    hard: false,
    visibilities: PRIVATE_FIRST,
    about:
      "Style preferences the person stated (natural_style, short_hair, …), soft only and private by default (PRD-001 §4.3).",
  },
  "date.budget_per_person": {
    subject: "date",
    value: { kind: "money", currencies: CURRENCIES, maxMinor: 100_000 },
    required: true,
    hard: true,
    visibilities: ["matching", "private"],
    about: "The most the person will pay for one date, in minor units (fen/cents).",
  },
  "date.cuisines": {
    subject: "date",
    value: { kind: "weighted_tags", maxItems: 12 },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Cuisines the person enjoys (cantonese, sichuan, japanese, …), weighted; soft only.",
  },
  "date.tastes": {
    subject: "date",
    value: { kind: "choices", options: TASTES, maxItems: TASTES.length },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "Flavours the person likes; soft only.",
  },
  "date.atmosphere": {
    subject: "date",
    value: { kind: "choices", options: ATMOSPHERES, maxItems: ATMOSPHERES.length },
    required: false,
    hard: false,
    visibilities: MATCHING_FIRST,
    about: "The kind of place the person feels at ease in; soft only.",
  },
  "date.price_band": {
    subject: "date",
    value: { kind: "choice", options: PRICE_BANDS },
    required: false,
    hard: false,
    visibilities: ["matching", "private"],
    about: "The price level the person prefers; soft. The budget ceiling stays the hard rule.",
  },
  "date.dietary_restrictions": {
    subject: "date",
    value: {
      kind: "choices",
      options: DIETARY_RESTRICTIONS,
      maxItems: DIETARY_RESTRICTIONS.length,
    },
    required: false,
    hard: false,
    visibilities: ["private"],
    consent: "dietary_restrictions",
    about:
      "What the person cannot eat. Filters venues only, never people; private; needs its own consent.",
  },
} as const satisfies Record<string, FactSpec>;

export type FactKey = keyof typeof FACTS;

export const FACT_KEYS = Object.keys(FACTS) as FactKey[];

export function isFactKey(key: string): key is FactKey {
  return Object.hasOwn(FACTS, key);
}

export function specOf(key: FactKey): FactSpec {
  return FACTS[key];
}

/** Keys that need a consent scope of their own, and which. */
export function consentFor(key: FactKey): FactConsentScope | undefined {
  const spec: FactSpec = FACTS[key];
  return spec.consent;
}
