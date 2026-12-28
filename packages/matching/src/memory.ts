/**
 * Hierarchical Long-Term Agent Memory & 8D Bayesian Preference Posterior Engine.
 *
 * Pure, deterministic mathematics (zero I/O, zero PII):
 * - Encodes a person's confirmed facts + Socratic subtext signals into an 8D
 *   latent psychological vector z in [-1, 1]^8.
 * - Initializes a user's Bayesian partner-attractor prior (mu_0, sigma_0^2)
 *   preserving their consciously stated checklist vector mu_stated alongside
 *   evolving posterior beliefs.
 * - Updates (mu, sigma^2) via precision-weighted Kalman filtering across weak
 *   invitation accept/decline signals and rich post-date somatic reflections
 *   (energized / calm / drained + unexpected spark), guaranteeing monotonic
 *   variance reduction on observed axes and strict [-1, 1]^8 bounds.
 * - Detects preference divergence ("beyond human self-understanding") when real
 *   experiential chemistry diverges from conscious checklists, emitting a
 *   zero-PII bilingual Soul Mirror insight.
 */
import type { Facts } from "@serendipity/profile";

export const LATENT_AXES = [
  "social_energy",
  "conversation_depth",
  "novelty_drive",
  "emotional_warmth",
  "conflict_directness",
  "humor_playfulness",
  "attachment_security",
  "intellectual_curiosity",
] as const;

export type LatentAxis = (typeof LATENT_AXES)[number];

export type LatentVector8D = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export const MIN_POSTERIOR_VARIANCE = 0.04;
export const MAX_POSTERIOR_VARIANCE = 1.0;
export const DIVERGENCE_THRESHOLD = 0.35;
export const INVITE_NUDGE_RATE = 0.1;

export type MemoryTier = "semantic" | "subtext" | "episodic_outcome";

export type MemorySourceType =
  "interview" | "byo_ai_import" | "invite_response" | "post_date_feedback" | "system_reflection";

export interface SubtextSignal {
  readonly axis: LatentAxis;
  readonly signalWeight: number;
  readonly confidence: number;
  readonly observation?: string;
}

export interface PreferencePosteriorState {
  readonly statedMean: LatentVector8D;
  readonly posteriorMean: LatentVector8D;
  readonly posteriorVariance: LatentVector8D;
  readonly observationCount: number;
  readonly divergenceScore: number;
  readonly divergenceInsight: string | null;
}

export type EnergyAfterDate = "energized" | "calm" | "drained";

export type PosteriorObservation =
  | {
      readonly kind: "invite_response";
      readonly decision: "accept" | "decline";
      readonly counterpartLatent: LatentVector8D;
    }
  | {
      readonly kind: "post_date_feedback";
      readonly counterpartLatent: LatentVector8D;
      readonly feltSafe: boolean;
      readonly comfort: 1 | 2 | 3 | 4 | 5;
      readonly wantsToContinue: boolean;
      readonly energyAfter?: EnergyAfterDate | undefined;
      readonly feltUnexpectedSpark?: boolean | undefined;
    };

export interface DivergenceAssessment {
  readonly diverged: boolean;
  /** Normalized divergence score in [0, 1] suitable for numeric(5,4). */
  readonly score: number;
  /** Raw L-infinity shift max_d |posteriorMean[d] - statedMean[d]| in [0, 2]. */
  readonly maxAxisShift: number;
  readonly dominantAxis: LatentAxis | null;
  readonly direction: "higher" | "lower" | null;
  readonly insight: string | null;
}

/**
 * Accepts either a `@serendipity/profile` `Facts` Map, a `ProfileSnapshot`
 * (`{ facts: { ... } }`), or a plain `{ "self.social_energy": ... }` record.
 */
export type FactInput = Facts | Readonly<Record<string, unknown>> | null | undefined;

const clampMean = (v: number): number =>
  Number(Math.min(1, Math.max(-1, Number.isFinite(v) ? v : 0)).toFixed(6));

const clampVariance = (v: number): number =>
  Number(
    Math.min(
      MAX_POSTERIOR_VARIANCE,
      Math.max(MIN_POSTERIOR_VARIANCE, Number.isFinite(v) ? v : 0.6),
    ).toFixed(6),
  );

function toTuple8(values: readonly number[], clampFn: (v: number) => number): LatentVector8D {
  return [
    clampFn(values[0] ?? 0),
    clampFn(values[1] ?? 0),
    clampFn(values[2] ?? 0),
    clampFn(values[3] ?? 0),
    clampFn(values[4] ?? 0),
    clampFn(values[5] ?? 0),
    clampFn(values[6] ?? 0),
    clampFn(values[7] ?? 0),
  ];
}

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Reads a fact value uniformly across `Facts` Map, `ProfileSnapshot`, or plain objects. */
export function readFactValue(input: FactInput, key: string): unknown {
  if (input === null || input === undefined) return undefined;
  if (input instanceof Map) {
    const entry: unknown = (input as ReadonlyMap<string, unknown>).get(key);
    return isRecord(entry) && "value" in entry ? entry["value"] : entry;
  }
  if (!isRecord(input)) return undefined;
  const factsField = Object.hasOwn(input, "facts") ? input["facts"] : undefined;
  if (isRecord(factsField) && Object.hasOwn(factsField, key)) {
    const entry = factsField[key];
    return isRecord(entry) && Object.hasOwn(entry, "value") ? entry["value"] : entry;
  }
  if (Object.hasOwn(input, key)) {
    const entry = input[key];
    return isRecord(entry) && Object.hasOwn(entry, "value") && Object.hasOwn(entry, "provenance")
      ? entry["value"]
      : entry;
  }
  return undefined;
}

function readStringFact(input: FactInput, key: string): string | undefined {
  const val = readFactValue(input, key);
  return typeof val === "string" ? val : undefined;
}

function readTagList(input: FactInput, key: string): string[] {
  const val = readFactValue(input, key);
  if (!Array.isArray(val)) return [];
  const tags: string[] = [];
  for (const item of val) {
    if (typeof item === "string") {
      tags.push(item.toLowerCase());
    } else if (isRecord(item) && typeof item["tag"] === "string") {
      tags.push(item["tag"].toLowerCase());
    }
  }
  return tags;
}

function readWeightedTagMap(input: FactInput, key: string): Map<string, number> {
  const val = readFactValue(input, key);
  const out = new Map<string, number>();
  if (!Array.isArray(val)) return out;
  for (const item of val) {
    if (typeof item === "string") {
      out.set(item.toLowerCase(), 2);
    } else if (isRecord(item) && typeof item["tag"] === "string") {
      const w = typeof item["weight"] === "number" ? Math.min(3, Math.max(1, item["weight"])) : 2;
      out.set(item["tag"].toLowerCase(), w);
    }
  }
  return out;
}

const AXIS_INDEX: Readonly<Record<LatentAxis, number>> = {
  social_energy: 0,
  conversation_depth: 1,
  novelty_drive: 2,
  emotional_warmth: 3,
  conflict_directness: 4,
  humor_playfulness: 5,
  attachment_security: 6,
  intellectual_curiosity: 7,
};

export function axisIndexOf(axis: LatentAxis): number {
  return AXIS_INDEX[axis];
}

/**
 * Encodes who a person actually is in the 8D latent psychological space [-1, 1]^8
 * from their profile facts and any Socratic subtext signals.
 */
export function encodePersonLatentVector(
  facts: FactInput,
  subtext: readonly SubtextSignal[] = [],
): LatentVector8D {
  const socialEnergy = readStringFact(facts, "self.social_energy");
  const attachment = readStringFact(facts, "self.attachment_style");
  const conflict = readStringFact(facts, "self.conflict_repair");
  const convDepth = readStringFact(facts, "self.conversation_depth");
  const novelty = readStringFact(facts, "self.novelty_drive");

  const interests = new Set(readTagList(facts, "self.interests"));
  const comm = new Set(readTagList(facts, "self.communication_style"));
  const lifestyle = new Set(readTagList(facts, "self.lifestyle"));
  const atmosphere = new Set(readTagList(facts, "date.atmosphere"));

  let z0 = 0;
  let z1 = 0;
  let z2 = 0;
  let z3 = 0.2;
  let z4 = 0;
  let z5 = 0;
  let z6 = 0.25;
  let z7 = 0;

  // 0: social_energy
  if (socialEnergy === "high_energy") z0 = 0.82;
  else if (socialEnergy === "calm_intimate") z0 = -0.8;
  else if (socialEnergy === "balanced") z0 = 0.0;
  if (atmosphere.has("lively")) z0 += 0.25;
  if (atmosphere.has("quiet") || atmosphere.has("cozy")) z0 -= 0.22;
  if (lifestyle.has("homebody") || lifestyle.has("slow_living")) z0 -= 0.22;
  if (interests.has("party") || interests.has("nightlife") || interests.has("clubbing")) {
    z0 += 0.35;
  }

  // 1: conversation_depth
  if (convDepth === "deep_philosophical") z1 = 0.9;
  else if (convDepth === "attentive_listener") z1 = 0.62;
  else if (convDepth === "warm_storyteller") z1 = 0.45;
  else if (convDepth === "witty_playful") z1 = 0.1;
  if (comm.has("thoughtful") || comm.has("deep")) z1 += 0.45;
  if (interests.has("reading") || interests.has("philosophy")) z1 += 0.2;

  // 2: novelty_drive
  if (novelty === "explorer") z2 = 0.85;
  else if (novelty === "cozy_sanctuary") z2 = -0.8;
  else if (novelty === "balanced_rhythm") z2 = 0.05;
  if (interests.has("travel") || interests.has("hiking") || interests.has("adventure")) {
    z2 += 0.32;
  }
  if (lifestyle.has("homebody") || lifestyle.has("slow_living")) z2 -= 0.32;

  // 3: emotional_warmth
  if (convDepth === "attentive_listener" || convDepth === "warm_storyteller") z3 += 0.48;
  if (conflict === "gentle_reassurance") z3 += 0.45;
  if (attachment === "secure_anchor") z3 += 0.35;
  else if (attachment === "warm_pursuer") z3 += 0.3;
  else if (attachment === "slow_burn_guarded") z3 -= 0.55;
  if (comm.has("warm") || comm.has("empathetic")) z3 += 0.4;

  // 4: conflict_directness
  if (conflict === "talk_now") z4 = 0.85;
  else if (conflict === "pause_then_repair") z4 = -0.72;
  else if (conflict === "gentle_reassurance") z4 = -0.15;
  else if (conflict === "humor_bridge") z4 = 0.05;
  if (comm.has("direct")) z4 += 0.35;

  // 5: humor_playfulness
  if (convDepth === "witty_playful") z5 = 0.85;
  if (conflict === "humor_bridge") z5 += 0.65;
  if (comm.has("playful") || comm.has("witty")) z5 += 0.6;

  // 6: attachment_security
  if (attachment === "secure_anchor") z6 = 0.92;
  else if (attachment === "calm_independent") z6 = 0.38;
  else if (attachment === "warm_pursuer") z6 = 0.1;
  else if (attachment === "slow_burn_guarded") z6 = -0.78;

  // 7: intellectual_curiosity
  if (convDepth === "deep_philosophical") z7 += 0.65;
  for (const tag of ["reading", "art", "cinema", "photography", "music", "museum", "philosophy"]) {
    if (interests.has(tag)) z7 += 0.25;
  }

  const z = [z0, z1, z2, z3, z4, z5, z6, z7];

  // Blend self-subtext cues
  for (const item of subtext) {
    const idx = AXIS_INDEX[item.axis];
    const conf = Math.min(1, Math.max(0, item.confidence));
    const weight = Math.min(1, Math.max(-1, item.signalWeight));
    const prev = z[idx] ?? 0;
    z[idx] = prev * (1 - 0.35 * conf) + weight * (0.55 * conf);
  }

  return toTuple8(z, clampMean);
}

/**
 * Derives a user's consciously stated partner checklist vector mu_stated in [-1, 1]^8
 * and initializes their Bayesian partner-attractor posterior (mu_0, sigma_0^2).
 */
export function createInitialPreferencePosterior(
  facts: FactInput,
  subtext: readonly SubtextSignal[] = [],
): PreferencePosteriorState {
  const selfVec = encodePersonLatentVector(facts, []);
  const seekingInterests = readWeightedTagMap(facts, "seeking.interests");
  const seekingComm = readWeightedTagMap(facts, "seeking.communication_style");
  const atmosphere = new Set(readTagList(facts, "date.atmosphere"));
  const attachment = readStringFact(facts, "self.attachment_style");
  const conflict = readStringFact(facts, "self.conflict_repair");

  // Default partner prior: mildly resonant with self on lifestyle/curiosity, steady security.
  const stated = [
    selfVec[0] * 0.5,
    selfVec[1] * 0.65,
    selfVec[2] * 0.55,
    0.5,
    0.0,
    selfVec[5] * 0.5,
    0.65,
    selfVec[7] * 0.6,
  ];
  const variance = [0.65, 0.6, 0.65, 0.55, 0.65, 0.65, 0.5, 0.6];

  const hasSeekingTag = (map: Map<string, number>, candidates: readonly string[]): number => {
    let best = 0;
    for (const c of candidates) {
      const w = map.get(c);
      if (w !== undefined && w > best) best = w;
    }
    return best;
  };

  // Explicit stated checklist overrides on social_energy (axis 0)
  const highEnergyWish = Math.max(
    hasSeekingTag(seekingInterests, [
      "party",
      "nightlife",
      "social",
      "extrovert",
      "high_energy",
      "clubbing",
      "festivals",
    ]),
    hasSeekingTag(seekingComm, ["extrovert", "outgoing", "high_energy", "lively", "talkative"]),
  );
  const calmEnergyWish = Math.max(
    hasSeekingTag(seekingInterests, ["quiet_cafe", "meditation", "tea"]),
    hasSeekingTag(seekingComm, ["calm", "quiet", "gentle", "introvert"]),
  );
  if (highEnergyWish > 0) {
    stated[0] = 0.45 + 0.15 * highEnergyWish; // up to +0.90
    variance[0] = 0.48;
  } else if (calmEnergyWish > 0) {
    stated[0] = -(0.4 + 0.15 * calmEnergyWish);
    variance[0] = 0.48;
  } else if (atmosphere.has("lively") && !atmosphere.has("quiet")) {
    stated[0] = Math.max(stated[0] ?? 0, 0.55);
    variance[0] = 0.52;
  } else if (atmosphere.has("quiet") && !atmosphere.has("lively")) {
    stated[0] = Math.min(stated[0] ?? 0, -0.45);
    variance[0] = 0.52;
  }

  // Explicit stated checklist on conversation_depth (axis 1)
  const deepCommWish = Math.max(
    hasSeekingTag(seekingComm, ["thoughtful", "deep", "philosophical", "reflective"]),
    hasSeekingTag(seekingInterests, ["philosophy", "reading", "books"]),
  );
  const surfaceFunWish = hasSeekingTag(seekingComm, ["casual", "small_talk", "banter_only"]);
  if (deepCommWish > 0) {
    stated[1] = 0.45 + 0.15 * deepCommWish;
    variance[1] = 0.45;
  } else if (surfaceFunWish > 0) {
    stated[1] = -0.5;
    variance[1] = 0.5;
  }

  // Explicit stated checklist on novelty_drive (axis 2)
  const adventureWish = hasSeekingTag(seekingInterests, [
    "travel",
    "adventure",
    "hiking",
    "surfing",
    "exploring",
  ]);
  const cozyWish = hasSeekingTag(seekingInterests, ["cooking", "homebody", "baking", "gardening"]);
  if (adventureWish > cozyWish && adventureWish > 0) {
    stated[2] = 0.4 + 0.15 * adventureWish;
    variance[2] = 0.5;
  } else if (cozyWish > adventureWish && cozyWish > 0) {
    stated[2] = -(0.35 + 0.12 * cozyWish);
    variance[2] = 0.5;
  }

  // Explicit stated checklist on emotional_warmth (axis 3) & conflict_directness (axis 4)
  const warmWish = hasSeekingTag(seekingComm, ["warm", "empathetic", "listener", "gentle"]);
  if (warmWish > 0) {
    stated[3] = 0.45 + 0.15 * warmWish;
    variance[3] = 0.45;
  }
  const directWish = hasSeekingTag(seekingComm, ["direct", "honest", "straightforward"]);
  if (directWish > 0) {
    stated[4] = 0.35 + 0.15 * directWish;
    variance[4] = 0.48;
  } else if (conflict === "pause_then_repair") {
    stated[4] = -0.35;
  }

  // Explicit stated checklist on humor_playfulness (axis 5)
  const humorWish = hasSeekingTag(seekingComm, ["playful", "witty", "humorous", "funny"]);
  if (humorWish > 0) {
    stated[5] = 0.4 + 0.15 * humorWish;
    variance[5] = 0.48;
  }

  // Attachment security prior: warm_pursuer especially benefits from secure_anchor (+0.85)
  if (attachment === "warm_pursuer") {
    stated[6] = 0.82;
    variance[6] = 0.42;
  }

  // Intellectual curiosity (axis 7)
  const curiosityWish = hasSeekingTag(seekingInterests, [
    "reading",
    "art",
    "cinema",
    "museum",
    "music",
    "photography",
  ]);
  if (curiosityWish > 0) {
    stated[7] = Math.max(stated[7] ?? 0, 0.35 + 0.15 * curiosityWish);
    variance[7] = 0.48;
  }

  const statedMean = toTuple8(stated, clampMean);
  const posterior = [...statedMean];
  const postVar = [...variance];

  // Subtext signals nudge initial posterior mean away from blind spots before any date is wasted.
  for (const s of subtext) {
    const idx = AXIS_INDEX[s.axis];
    const conf = Math.min(1, Math.max(0, s.confidence));
    const target = Math.min(1, Math.max(-1, s.signalWeight));
    const gain = 0.32 * conf;
    const prevP = posterior[idx] ?? 0;
    const prevV = postVar[idx] ?? 0.6;
    posterior[idx] = prevP + gain * (target - prevP);
    postVar[idx] = prevV * (1 - 0.18 * conf);
  }

  const baseState: PreferencePosteriorState = {
    statedMean,
    posteriorMean: toTuple8(posterior, clampMean),
    posteriorVariance: toTuple8(postVar, clampVariance),
    observationCount: 0,
    divergenceScore: 0,
    divergenceInsight: null,
  };
  return baseState;
}

/**
 * Precision-weighted Bayesian / Kalman filter update for one experiential observation.
 *
 * Guarantees:
 * 1. posteriorMean remains strictly within [-1, 1]^8.
 * 2. posteriorVariance remains strictly within [MIN_POSTERIOR_VARIANCE, 1]^8 and is
 *    monotonically non-increasing on every observed axis.
 * 3. Automatically recomputes preference divergence & bilingual Soul Mirror insight.
 */
export function updatePreferencePosterior(
  posterior: PreferencePosteriorState,
  observation: PosteriorObservation,
): PreferencePosteriorState {
  const mu = [...posterior.posteriorMean];
  const sigma2 = [...posterior.posteriorVariance];
  const z = observation.counterpartLatent;

  if (observation.kind === "invite_response") {
    // Weak signal (eta = 0.10 equivalent via large observation noise tau^2 = 4.5)
    const tau2 = 4.5;
    for (let d = 0; d < 8; d += 1) {
      const s2 = clampVariance(sigma2[d] ?? 0.5);
      const zd = clampMean(z[d] ?? 0);
      const mud = mu[d] ?? 0;
      if (Math.abs(zd) < 0.1) continue;
      const gain = Math.min(INVITE_NUDGE_RATE, s2 / (s2 + tau2));
      const target = observation.decision === "accept" ? zd : clampMean(mud - 0.45 * (zd - mud));
      mu[d] = clampMean(mud + gain * (target - mud));
      sigma2[d] = clampVariance((1 - gain * 0.5) * s2);
    }
  } else {
    const spark = observation.feltUnexpectedSpark === true;
    const energy = observation.energyAfter;
    const positive =
      observation.feltSafe &&
      (observation.wantsToContinue || spark || (observation.comfort >= 4 && energy !== "drained"));
    const drainingOrNegative =
      !observation.feltSafe ||
      energy === "drained" ||
      (!observation.wantsToContinue && observation.comfort <= 2);

    if (positive) {
      // High-precision positive resonance update toward counterpart's true latent profile
      const baseTau2 =
        spark && energy === "energized"
          ? 0.14
          : spark || energy === "energized" || observation.comfort === 5
            ? 0.2
            : 0.32;
      for (let d = 0; d < 8; d += 1) {
        const s2 = clampVariance(sigma2[d] ?? 0.5);
        const zd = clampMean(z[d] ?? 0);
        const mud = mu[d] ?? 0;
        const gain = s2 / (s2 + baseTau2);
        mu[d] = clampMean(mud + gain * (zd - mud));
        sigma2[d] = clampVariance((1 - gain) * s2);
      }
    } else if (drainingOrNegative) {
      // Counterfactual repulsion from draining traits + heightened safety/warmth anchor need
      const baseTau2 = energy === "drained" || !observation.feltSafe ? 0.22 : 0.38;
      for (let d = 0; d < 8; d += 1) {
        const s2 = clampVariance(sigma2[d] ?? 0.5);
        const zd = clampMean(z[d] ?? 0);
        const mud = mu[d] ?? 0;
        let target: number;
        if (d === 6 || d === 3) {
          // attachment_security & emotional_warmth: draining/unsafe experiences reveal higher need for secure warmth
          target = zd < 0.35 ? 0.88 : clampMean(mud + 0.25 * (0.8 - mud));
        } else if (Math.abs(zd) >= 0.18) {
          target = clampMean(-0.85 * zd);
        } else {
          // Mild variance contraction even when counterpart was neutral on this axis
          const mildGain = s2 / (s2 + 1.8);
          sigma2[d] = clampVariance((1 - mildGain) * s2);
          continue;
        }
        const gain = s2 / (s2 + baseTau2);
        mu[d] = clampMean(mud + gain * (target - mud));
        sigma2[d] = clampVariance((1 - gain) * s2);
      }
    } else {
      // Lukewarm / polite no (comfort === 3, calm, wantsToContinue === false)
      const tau2 = 1.1;
      for (let d = 0; d < 8; d += 1) {
        const s2 = clampVariance(sigma2[d] ?? 0.5);
        const zd = clampMean(z[d] ?? 0);
        const mud = mu[d] ?? 0;
        if (Math.abs(zd) < 0.2) continue;
        const gain = s2 / (s2 + tau2);
        const target = clampMean(mud - 0.35 * (zd - mud));
        mu[d] = clampMean(mud + gain * (target - mud));
        sigma2[d] = clampVariance((1 - gain) * s2);
      }
    }
  }

  const draft: PreferencePosteriorState = {
    statedMean: posterior.statedMean,
    posteriorMean: toTuple8(mu, clampMean),
    posteriorVariance: toTuple8(sigma2, clampVariance),
    observationCount: posterior.observationCount + 1,
    divergenceScore: 0,
    divergenceInsight: null,
  };
  const divergence = detectPreferenceDivergence(draft);
  return {
    ...draft,
    divergenceScore: divergence.score,
    divergenceInsight: divergence.insight,
  };
}

const SOUL_MIRROR_COPY: Readonly<
  Record<LatentAxis, { readonly higher: string; readonly lower: string }>
> = {
  social_energy: {
    lower:
      "You once pictured high-energy extroverted socializing, yet your real dates show you recharge far more in calm, attentive one-on-one depth than noisy small talk (Soul Mirror · 灵魂镜像).",
    higher:
      "Compared with the quiet slow-burn pace you first imagined, lively warmth and effortless shared laughter help you drop your guard much faster in person (Soul Mirror · 灵魂镜像).",
  },
  conversation_depth: {
    higher:
      "Beyond surface checklist banter, your strongest real-world sparks ignite when conversation opens up into genuine philosophical depth and mutual vulnerability (Soul Mirror · 灵魂镜像).",
    lower:
      "Playful, grounded everyday presence and sensory moments resonate with you far more deeply than heavy abstract debate (Soul Mirror · 灵魂镜像).",
  },
  novelty_drive: {
    higher:
      "You crave more shared adventure than your initial profile suggested — exploring unfamiliar neighborhoods and fresh perspectives sparks your strongest chemistry (Soul Mirror · 灵魂镜像).",
    lower:
      "More than constant novelty, what truly nourishes you is effortless, cozy sanctuary energy where even quiet moments feel completely natural (Soul Mirror · 灵魂镜像).",
  },
  emotional_warmth: {
    higher:
      "Real-world reflections show non-judgmental empathy and attentive listening matter far more to your chemistry than surface credentials (Soul Mirror · 灵魂镜像).",
    lower:
      "Clean, unhurried emotional pacing with healthy breathing room feels safer to you than intense early sentimentality (Soul Mirror · 灵魂镜像).",
  },
  conflict_directness: {
    lower:
      "When friction arises, a partner who pauses gently before repairing keeps your nervous system far calmer than immediate confrontation (Soul Mirror · 灵魂镜像).",
    higher:
      "Clear, transparent communication without guessing games gives you the deepest peace of mind in real connections (Soul Mirror · 灵魂镜像).",
  },
  humor_playfulness: {
    higher:
      "Shared wit and easy, unforced laughter act as your strongest real-world chemistry catalyst, bridging distance faster than static traits (Soul Mirror · 灵魂镜像).",
    lower:
      "Sincere, grounded presence and steady eye contact move you far more deeply than performative rapid-fire banter (Soul Mirror · 灵魂镜像).",
  },
  attachment_security: {
    higher:
      "Your nervous system is wiser than surface checklists: a consistent, securely anchored partner unlocks your best self far more than unpredictable mystery (Soul Mirror · 灵魂镜像).",
    lower:
      "Autonomous, unhurried pacing with plenty of personal space lets your trust grow naturally without pressure (Soul Mirror · 灵魂镜像).",
  },
  intellectual_curiosity: {
    higher:
      "Independent thinkers who bring fresh curiosity and thoughtful perspectives leave a lasting afterglow long after the coffee ends (Soul Mirror · 灵魂镜像).",
    lower:
      "Warm, grounded everyday tenderness resonates more deeply with you than abstract intellectual sparring (Soul Mirror · 灵魂镜像).",
  },
};

/**
 * Evaluates whether a user's learned Bayesian posterior has diverged meaningfully
 * from their consciously stated prior, surfacing a zero-PII Soul Mirror insight.
 */
export function detectPreferenceDivergence(
  posterior: Pick<PreferencePosteriorState, "statedMean" | "posteriorMean" | "observationCount">,
): DivergenceAssessment {
  let maxAxisShift = 0;
  let dominantIndex = -1;
  let signedDelta = 0;

  for (let d = 0; d < 8; d += 1) {
    const stated = posterior.statedMean[d] ?? 0;
    const learned = posterior.posteriorMean[d] ?? 0;
    const diff = learned - stated;
    const abs = Math.abs(diff);
    if (abs > maxAxisShift) {
      maxAxisShift = abs;
      dominantIndex = d;
      signedDelta = diff;
    }
  }

  const normalizedScore = Number(Math.min(1, maxAxisShift / 1.0).toFixed(4));
  const rawShift = Number(maxAxisShift.toFixed(4));

  if (posterior.observationCount < 1 || maxAxisShift < DIVERGENCE_THRESHOLD || dominantIndex < 0) {
    return {
      diverged: false,
      score: normalizedScore,
      maxAxisShift: rawShift,
      dominantAxis: null,
      direction: null,
      insight: null,
    };
  }

  const dominantAxis = LATENT_AXES[dominantIndex] ?? "social_energy";
  const direction: "higher" | "lower" = signedDelta >= 0 ? "higher" : "lower";
  const insight = SOUL_MIRROR_COPY[dominantAxis][direction];

  return {
    diverged: true,
    score: normalizedScore,
    maxAxisShift: rawShift,
    dominantAxis,
    direction,
    insight,
  };
}

/** Summarizes an episodic feedback outcome into a zero-PII long-term memory sentence. */
export function buildEpisodicOutcomeSummary(input: {
  readonly dominantAxis: LatentAxis;
  readonly positive: boolean;
  readonly energyAfter?: EnergyAfterDate | undefined;
  readonly feltUnexpectedSpark?: boolean | undefined;
}): string {
  const energyTag =
    input.energyAfter === "energized"
      ? "Left energized after the date"
      : input.energyAfter === "drained"
        ? "Felt socially drained after the date"
        : "Left calm and grounded after the date";
  const sparkTag = input.feltUnexpectedSpark === true ? ", with an unexpected spark" : "";
  const axisLabel: Readonly<Record<LatentAxis, string>> = {
    social_energy: "Social Energy Cadence",
    conversation_depth: "Conversational Depth",
    novelty_drive: "Novelty vs. Sanctuary Rhythm",
    emotional_warmth: "Emotional Warmth & Listening",
    conflict_directness: "Conflict Repair Style",
    humor_playfulness: "Playful Humor Resonance",
    attachment_security: "Attachment Security Anchor",
    intellectual_curiosity: "Intellectual Curiosity",
  };
  const directionText = input.positive
    ? "positive resonance reinforced"
    : "draining friction recalibrated";
  return `${energyTag}${sparkTag} · ${directionText} on ${axisLabel[input.dominantAxis]}.`;
}
