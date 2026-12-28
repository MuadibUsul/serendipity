/**
 * AI-Memory-Driven Curated Personal Aura & Counterpart Harmonic Aura Resolver.
 *
 * Aesthetic & Safety Laws:
 * 1. Arbitrary raw RGB/hex codes and displeasing/polarizing hue zones (swampy
 *    yellow-green/olive, muddy brown, harsh hospital cyan, neon lime/magenta)
 *    are strictly forbidden and ignored/snapped to a safe curated band.
 * 2. Pre-connect unauthenticated / fresh profiles default to neutral
 *    `"gallery_ivory"` (zero pink bias).
 * 3. Connected profiles resolve deterministically into one of the 8 proven
 *    architectural/natural `CURATED_AURA_IDS`, with `"rose_quartz"` assigned
 *    only when dusty-rose/blush is explicitly requested or strongly matched.
 */
import { encodePersonLatentVector, readFactValue } from "./memory.js";
import type {
  FactInput,
  LatentVector8D,
  PreferencePosteriorState,
  SubtextSignal,
} from "./memory.js";
import type { ChemistryArchetype } from "./soulmate.js";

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

const CURATED_SET = new Set<string>(CURATED_AURA_IDS);

export function isCuratedAuraId(value: unknown): value is CuratedAuraId {
  return typeof value === "string" && CURATED_SET.has(value);
}

export function isPersonalAuraId(value: unknown): value is PersonalAuraId {
  return value === PRE_CONNECT_AURA || isCuratedAuraId(value);
}

const UGLY_OR_RAW_COLOR_BLOCKLIST =
  /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|lab|lch)\s*\(|\b(?:neon|fluorescent|electric|radioactive|toxic|acid|cyber|hyper|laser|hot\s*pink|bubblegum|magenta|fuchsia|cyan|chartreuse|lime|puke|vomit|swamp|swampy|mud|muddy|murky|sludge|bile|hospital|highlighter|garish|loud|yellow[- ]?green|olive|khaki|mustard|poop|feces|dirt|brown)\b/i;

const AESTHETIC_HINT_PATTERNS: readonly (readonly [RegExp, CuratedAuraId])[] = [
  [
    /\b(?:dusty\s*rose|rose\s*quartz|cameo\s*rose|morandi\s*rose|blush|mauve|soft\s*rose|pale\s*rose|velvet\s*rose)\b/i,
    "rose_quartz",
  ],
  [
    /\b(?:coastal\s*mist|coastal|slate\s*blue|nordic\s*blue|mist\s*blue|sea\s*mist|powder\s*blue|sky\s*slate|fog\s*blue|ocean\s*mist|air\s*blue)\b/i,
    "coastal_mist",
  ],
  [
    /\b(?:alpine\s*sage|sage|eucalyptus|celadon|botanical|pine\s*mist|seafoam|forest\s*mist|herbal)\b/i,
    "alpine_sage",
  ],
  [
    /\b(?:warm\s*linen|linen|amber|champagne|sunlit|oat|cashmere|honey\s*sand|parchment|apricot\s*cream|golden\s*hour)\b/i,
    "warm_linen",
  ],
  [
    /\b(?:dusk\s*iris|iris|twilight|periwinkle|lavender|lilac|turrell|evening\s*violet|indigo\s*mist|wisteria)\b/i,
    "dusk_iris",
  ],
  [
    /\b(?:fjord\s*teal|fjord|mineral\s*teal|teal|glacier|aqua\s*pearl|sea\s*glass|aegean|cerulean)\b/i,
    "fjord_teal",
  ],
  [
    /\b(?:terracotta\s*clay|terracotta|clay|peach\s*clay|mediterranean|sienna|earthy\s*peach|sandstone|adobe|coral\s*clay|canyon)\b/i,
    "terracotta_clay",
  ],
  [
    /\b(?:moonlit\s*graphite|moonlit|graphite|monochrome|minimal|leica|titanium|charcoal\s*silver|silver\s*slate|ink\s*stone|architectural\s*gr[ae]y)\b/i,
    "moonlit_graphite",
  ],
];

/**
 * Parses an optional external AI `aesthetic` hint into one of the 8 curated
 * bands. Returns `null` for raw hex/RGB codes, neon/swampy/muddy/polarizing
 * colors, or unrecognized descriptions so `resolvePersonalAura` falls back to
 * clean psychometric derivation.
 */
export function parseAestheticAuraHint(rawHint: unknown): CuratedAuraId | null {
  if (typeof rawHint !== "string") return null;
  const trimmed = rawHint.trim();
  if (trimmed === "" || trimmed.length > 240) return null;

  const slug = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  if (isCuratedAuraId(slug)) return slug;

  if (UGLY_OR_RAW_COLOR_BLOCKLIST.test(trimmed)) {
    return null;
  }

  for (const [pattern, auraId] of AESTHETIC_HINT_PATTERNS) {
    if (pattern.test(trimmed)) {
      return auraId;
    }
  }
  return null;
}

function readStr(facts: FactInput | undefined, key: string): string | undefined {
  if (facts === undefined) return undefined;
  const v = readFactValue(facts, key);
  return typeof v === "string" ? v : undefined;
}

function readTagSet(facts: FactInput | undefined, key: string): Set<string> {
  const out = new Set<string>();
  if (facts === undefined) return out;
  const v = readFactValue(facts, key);
  if (!Array.isArray(v)) return out;
  for (const item of v) {
    if (typeof item === "string") out.add(item.toLowerCase());
    else if (typeof item === "object" && item !== null && "tag" in item) {
      const t = (item as { tag?: unknown }).tag;
      if (typeof t === "string") out.add(t.toLowerCase());
    }
  }
  return out;
}

function countOverlap(set: ReadonlySet<string>, candidates: readonly string[]): number {
  let hits = 0;
  for (const c of candidates) {
    if (set.has(c)) hits += 1;
  }
  return hits;
}

export interface ResolvePersonalAuraInput {
  readonly facts?: FactInput | undefined;
  readonly subtext?: readonly SubtextSignal[] | undefined;
  readonly latentVector?: LatentVector8D | null | undefined;
  readonly posterior?: PreferencePosteriorState | null | undefined;
  readonly aestheticHint?: unknown;
}

/**
 * Deterministically maps a user's AI memory context (optional aesthetic hint,
 * profile facts, subtext cues, and 8D latent / posterior state) into one of
 * the 8 universally harmonious `CURATED_AURA_IDS`.
 */
export function resolvePersonalAura(input: ResolvePersonalAuraInput = {}): CuratedAuraId {
  const explicit = parseAestheticAuraHint(input.aestheticHint);
  if (explicit !== null) return explicit;

  const facts = input.facts ?? {};
  const subtext = input.subtext ?? [];
  const baseZ = input.latentVector ?? encodePersonLatentVector(facts, subtext);
  const post = input.posterior;

  // Blend 20% experiential posterior nuance once the user has real date reflections
  const z: readonly number[] =
    post !== null && post !== undefined && post.observationCount > 0
      ? baseZ.map((val, idx) => 0.8 * val + 0.2 * (post.posteriorMean[idx] ?? val))
      : baseZ;

  const zEnergy = z[0] ?? 0;
  const zDepth = z[1] ?? 0;
  const zNovelty = z[2] ?? 0;
  const zWarmth = z[3] ?? 0.2;
  const zDirect = z[4] ?? 0;
  const zHumor = z[5] ?? 0;
  const zSecurity = z[6] ?? 0.25;
  const zCuriosity = z[7] ?? 0;

  const interests = readTagSet(facts, "self.interests");
  const comm = readTagSet(facts, "self.communication_style");
  const lifestyle = readTagSet(facts, "self.lifestyle");
  const atmosphere = readTagSet(facts, "date.atmosphere");

  const attachment = readStr(facts, "self.attachment_style");
  const conflict = readStr(facts, "self.conflict_repair");
  const convDepth = readStr(facts, "self.conversation_depth");
  const novelty = readStr(facts, "self.novelty_drive");

  // Strict gate on rose_quartz: ONLY selected for strongly matched tender romantic pursuer profiles
  if (
    attachment === "warm_pursuer" &&
    conflict === "gentle_reassurance" &&
    zWarmth >= 0.82 &&
    countOverlap(interests, ["poetry", "romance", "flowers", "music", "baking"]) >= 2
  ) {
    return "rose_quartz";
  }

  const scores: Record<Exclude<CuratedAuraId, "rose_quartz">, number> = {
    // Serene baseline anchor (Nordic fjord slate-blue — clean non-pink default for minimal profiles)
    coastal_mist:
      0.52 +
      0.22 * Math.max(0, zSecurity) +
      (convDepth === "attentive_listener" ? 0.24 : 0) +
      (novelty === "balanced_rhythm" ? 0.12 : 0) -
      0.2 * Math.abs(zEnergy),

    // Silvery eucalyptus & celadon botanical calm
    alpine_sage:
      0.34 +
      0.28 * countOverlap(interests, ["hiking", "gardening", "pets", "nature", "tea", "fitness"]) +
      0.16 * countOverlap(lifestyle, ["early_riser", "active_routine", "eco_conscious"]) +
      0.18 * Math.max(0, zSecurity) +
      (conflict === "gentle_reassurance" || conflict === "pause_then_repair" ? 0.12 : 0) -
      0.15 * Math.max(0, zEnergy - 0.35),

    // Sunlit linen, cozy bookstore & unhurried warmth
    warm_linen:
      0.36 +
      0.32 * Math.max(0, zWarmth - 0.2) +
      (novelty === "cozy_sanctuary" ? 0.32 : 0) +
      (convDepth === "warm_storyteller" ? 0.26 : 0) +
      0.14 * countOverlap(interests, ["coffee", "reading", "cooking", "baking"]) +
      0.14 * countOverlap(atmosphere, ["cozy", "warm", "quiet"]),

    // James Turrell twilight periwinkle — deep philosophy, art & nocturnal contemplation
    dusk_iris:
      0.33 +
      0.3 * Math.max(0, zDepth) +
      0.26 * Math.max(0, zCuriosity) +
      (convDepth === "deep_philosophical" ? 0.28 : 0) +
      0.15 * countOverlap(interests, ["art", "cinema", "philosophy", "museum", "poetry"]) +
      0.14 * Math.max(0, -zEnergy),

    // Mineral glaze blue-teal — curious explorer, crisp candor & fresh perspectives
    fjord_teal:
      0.32 +
      0.32 * Math.max(0, zNovelty) +
      0.22 * Math.max(0, zCuriosity) +
      0.16 * Math.max(0, zDirect) +
      (novelty === "explorer" ? 0.22 : 0) +
      0.16 * countOverlap(interests, ["travel", "photography", "surfing", "architecture"]),

    // Mediterranean limestone & soft terracotta — lively wit, spontaneous creative spark
    terracotta_clay:
      0.3 +
      0.34 * Math.max(0, zEnergy) +
      0.32 * Math.max(0, zHumor) +
      (convDepth === "witty_playful" ? 0.24 : 0) +
      (conflict === "humor_bridge" ? 0.22 : 0) +
      0.14 * countOverlap(interests, ["music", "cooking", "travel", "comedy", "festivals"]),

    // Natural titanium & Leica monochrome — composed independence & architectural precision
    moonlit_graphite:
      0.31 +
      (attachment === "calm_independent" ? 0.42 : 0) +
      (attachment === "slow_burn_guarded" ? 0.34 : 0) +
      0.2 * Math.max(0, 0.35 - zWarmth) +
      0.16 * countOverlap(comm, ["direct", "concise", "reserved"]) +
      0.16 * countOverlap(interests, ["architecture", "design", "photography", "chess"]),
  };

  const candidates: readonly Exclude<CuratedAuraId, "rose_quartz">[] = [
    "coastal_mist",
    "alpine_sage",
    "warm_linen",
    "dusk_iris",
    "fjord_teal",
    "terracotta_clay",
    "moonlit_graphite",
  ];

  let best: Exclude<CuratedAuraId, "rose_quartz"> = "coastal_mist";
  let bestScore = scores.coastal_mist;
  for (const id of candidates) {
    if (scores[id] > bestScore + 1e-9) {
      best = id;
      bestScore = scores[id];
    }
  }
  return best;
}

/**
 * Deterministic zero-PII counterpart aura fallback when a legacy or harness-seeded
 * date row does not carry an explicit stored `counterpartAura`. Picks a distinct,
 * harmonious curated band so the 2-soul Date Card blend is always rich and balanced.
 */
export function resolveCounterpartAuraFallback(input: {
  readonly dateId: string;
  readonly viewerAura?: PersonalAuraId | null | undefined;
  readonly chemistryArchetype?: ChemistryArchetype | null | undefined;
}): CuratedAuraId {
  const preferredByArchetype: Readonly<Record<ChemistryArchetype, readonly CuratedAuraId[]>> = {
    deep_resonance: ["dusk_iris", "coastal_mist", "warm_linen", "fjord_teal"],
    complementary_spark: ["warm_linen", "coastal_mist", "terracotta_clay", "alpine_sage"],
    unexpected_soulmate: ["fjord_teal", "dusk_iris", "alpine_sage", "warm_linen"],
    calm_sanctuary: ["alpine_sage", "warm_linen", "coastal_mist", "moonlit_graphite"],
  };

  const pool =
    input.chemistryArchetype !== null && input.chemistryArchetype !== undefined
      ? preferredByArchetype[input.chemistryArchetype]
      : (["coastal_mist", "warm_linen", "alpine_sage", "dusk_iris", "fjord_teal"] as const);

  let hash = 0;
  for (let i = 0; i < input.dateId.length; i += 1) {
    hash = (hash * 31 + input.dateId.charCodeAt(i)) >>> 0;
  }

  for (let offset = 0; offset < pool.length; offset += 1) {
    const candidate = pool[(hash + offset) % pool.length] ?? "coastal_mist";
    if (candidate !== input.viewerAura) return candidate;
  }
  return pool[0] ?? "coastal_mist";
}
