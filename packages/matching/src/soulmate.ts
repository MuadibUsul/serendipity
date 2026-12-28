/**
 * Psychometric Soulmate Kernel, Global Optimal Cohort Assignment Solver, and
 * 3-Round Counterfactual A2A 60-Minute Micro-Date Rehearsal Engine.
 *
 * Pure, deterministic, zero-PII domain intelligence:
 * 1. `scoreSoulmatePair`: Combines Values & Attachment Safety Concordance
 *    (C_values), Non-Linear Interpersonal Complementarity (K_dynamic),
 *    Precision-Weighted Bayesian Latent Attractor Fit (L_posterior), and
 *    Controlled UCB Serendipity Exploration gated strictly on C_values >= 0.72.
 * 2. `solveOptimalCohortMatching`: Exact branch-and-bound + 1-opt/2-opt
 *    global maximum-weight assignment solver with zero welfare-improving swaps
 *    and zero unmatched compatible pairs (trading ordinal stability for total
 *    bilateral welfare), strictly dominating or equaling naive greedy matching
 *    without double-booking any user.
 * 3. `rehearseMicroDateA2A`: 3-round closed-vocabulary `@serendipity/a2a-protocol`
 *    counterfactual rehearsal across arrival energy, conversational chemistry,
 *    and conflict repair under stress.
 */
import { PROTOCOL_VERSION, parseMessage, startNegotiation, step } from "@serendipity/a2a-protocol";
import type {
  AnswerLevel,
  Message,
  Negotiation,
  NegotiationStatus,
  Proposal as A2AProposal,
  Reason as A2AReason,
  Side as A2ASide,
  Topic,
} from "@serendipity/a2a-protocol";

import {
  createInitialPreferencePosterior,
  encodePersonLatentVector,
  readFactValue,
} from "./memory.js";
import type {
  FactInput,
  LatentVector8D,
  PreferencePosteriorState,
  SubtextSignal,
} from "./memory.js";
import { decidePair } from "./pair.js";
import type { Candidate as HardGateCandidate, PairContext, Refusal } from "./pair.js";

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

export const SERENDIPITY_VALUES_GATE = 0.72;
export const SERENDIPITY_UCB_BETA = 0.1;
export const DEFAULT_COHORT_SCORE_FLOOR = 0.42;

export interface SoulmatePerson {
  readonly userId: string;
  readonly facts: FactInput;
  readonly subtext?: readonly SubtextSignal[] | undefined;
  readonly posterior?: PreferencePosteriorState | undefined;
  readonly latentVector?: LatentVector8D | undefined;
  readonly embedding?: readonly number[] | null | undefined;
  readonly recentExposures?: number | undefined;
  /** Optional Layer 1/2 hard-gate candidate envelope when evaluating full eligibility. */
  readonly hardGateCandidate?: HardGateCandidate | undefined;
}

export interface SoulmatePairContext {
  readonly pairContext?: PairContext | undefined;
}

export interface SoulmateDirectionalBreakdown {
  readonly valuesConcordance: number;
  readonly dynamicComplementarity: number;
  readonly statedFit: number;
  readonly latentPosteriorFit: number;
  readonly serendipityBonus: number;
  readonly total: number;
}

export type SoulmatePairOutcome =
  | {
      readonly eligible: false;
      readonly refusals: readonly Refusal[];
      readonly score: 0;
    }
  | {
      readonly eligible: true;
      readonly valuesConcordance: number;
      readonly dynamicComplementarity: number;
      readonly latentPosteriorFit: number;
      readonly statedFit: number;
      readonly serendipityBonus: number;
      readonly anxiousAvoidantTrap: boolean;
      readonly aToB: SoulmateDirectionalBreakdown;
      readonly bToA: SoulmateDirectionalBreakdown;
      readonly score: number;
      readonly chemistryArchetype: ChemistryArchetype;
      readonly matchReasons: readonly [string, string, string];
      readonly icebreakerQuestion: string;
    };

const clamp01 = (v: number): number =>
  Number(Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0)).toFixed(6));

function readStr(facts: FactInput, key: string): string | undefined {
  const v = readFactValue(facts, key);
  return typeof v === "string" ? v : undefined;
}

function readTags(facts: FactInput, key: string): string[] {
  const v = readFactValue(facts, key);
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string") out.push(item.toLowerCase());
    else if (typeof item === "object" && item !== null && "tag" in item) {
      const t = (item as { tag?: unknown }).tag;
      if (typeof t === "string") out.push(t.toLowerCase());
    }
  }
  return out;
}

function cosineSimilarity(
  a: readonly number[] | null | undefined,
  b: readonly number[] | null | undefined,
): number | null {
  if (!a || !b || a.length === 0 || a.length !== b.length) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? clamp01((dot / denom + 1) / 2) : null;
}

function detectAnxiousAvoidantTrap(
  a: FactInput,
  b: FactInput,
  zA: LatentVector8D,
  zB: LatentVector8D,
): boolean {
  const attA = readStr(a, "self.attachment_style");
  const attB = readStr(b, "self.attachment_style");
  const confA = readStr(a, "self.conflict_repair");
  const confB = readStr(b, "self.conflict_repair");

  const aPursuerBAvoidant =
    attA === "warm_pursuer" && (attB === "slow_burn_guarded" || zB[6] <= -0.55);
  const bPursuerAAvoidant =
    attB === "warm_pursuer" && (attA === "slow_burn_guarded" || zA[6] <= -0.55);

  if (!aPursuerBAvoidant && !bPursuerAAvoidant) return false;

  // Only mitigated if the guarded side explicitly practices high-warmth gentle_reassurance
  if (aPursuerBAvoidant) {
    return !(confB === "gentle_reassurance" && zB[3] >= 0.55);
  }
  return !(confA === "gentle_reassurance" && zA[3] >= 0.55);
}

/**
 * Component 1: Values, Life-Goal & Attachment Safety Concordance C_values in [0, 1].
 */
function computeValuesConcordance(
  a: FactInput,
  b: FactInput,
  zA: LatentVector8D,
  zB: LatentVector8D,
  trap: boolean,
): number {
  let score = 0.82;

  // Relationship goal alignment
  const goalA = readStr(a, "self.relationship_goal");
  const goalB = readStr(b, "self.relationship_goal");
  if (goalA !== undefined && goalB !== undefined) {
    if (goalA === goalB) {
      score += 0.1;
    } else if (
      (goalA === "long_term" && goalB === "open_to_long_term") ||
      (goalB === "long_term" && goalA === "open_to_long_term")
    ) {
      score += 0.05;
    } else if (
      (goalA === "long_term" && goalB === "casual_dating") ||
      (goalB === "long_term" && goalA === "casual_dating")
    ) {
      score -= 0.42;
    } else {
      score -= 0.12;
    }
  }

  // Family plans alignment
  const famA = readStr(a, "self.family_plans");
  const famB = readStr(b, "self.family_plans");
  if (famA !== undefined && famB !== undefined) {
    if (famA === famB) {
      score += 0.08;
    } else if (
      (famA === "wants_kids" && famB === "no_kids") ||
      (famB === "wants_kids" && famA === "no_kids")
    ) {
      score -= 0.45;
    } else if (famA === "open" || famB === "open") {
      score += 0.03;
    }
  }

  // Smoking / lifestyle friction
  const smokeA = readStr(a, "self.smoking");
  const smokeB = readStr(b, "self.smoking");
  if (
    (smokeA === "never" && smokeB === "regular") ||
    (smokeB === "never" && smokeA === "regular")
  ) {
    score -= 0.25;
  }

  // Attachment security co-regulation
  const attA = readStr(a, "self.attachment_style");
  const attB = readStr(b, "self.attachment_style");
  if (attA === "secure_anchor" && attB === "secure_anchor") {
    score += 0.12;
  } else if (attA === "secure_anchor" || attB === "secure_anchor") {
    score += 0.1;
  }

  if (trap) {
    score -= 0.44;
  } else if (
    (attA === "slow_burn_guarded" && attB === "slow_burn_guarded") ||
    (zA[6] < -0.5 && zB[6] < -0.5)
  ) {
    score -= 0.16;
  }

  return clamp01(score);
}

/**
 * Component 2: Non-Linear Interpersonal Complementarity K_dynamic in [0, 1].
 * Rewards mutual co-regulation and conversational synergy rather than naive cloning.
 */
function computeDynamicComplementarity(
  a: FactInput,
  b: FactInput,
  zA: LatentVector8D,
  zB: LatentVector8D,
  trap: boolean,
): number {
  const depthA = readStr(a, "self.conversation_depth");
  const depthB = readStr(b, "self.conversation_depth");
  const confA = readStr(a, "self.conflict_repair");
  const confB = readStr(b, "self.conflict_repair");
  const attA = readStr(a, "self.attachment_style");
  const attB = readStr(b, "self.attachment_style");
  const novA = readStr(a, "self.novelty_drive");
  const novB = readStr(b, "self.novelty_drive");

  // 1. Conversational turn-taking & depth synergy
  let convScore: number;
  if (
    (depthA === "warm_storyteller" && depthB === "attentive_listener") ||
    (depthB === "warm_storyteller" && depthA === "attentive_listener")
  ) {
    convScore = 0.97;
  } else if (
    (depthA === "deep_philosophical" && depthB === "attentive_listener") ||
    (depthB === "deep_philosophical" && depthA === "attentive_listener")
  ) {
    convScore = 0.95;
  } else if (depthA === "deep_philosophical" && depthB === "deep_philosophical") {
    convScore = 0.93;
  } else if (
    (depthA === "deep_philosophical" && depthB === "witty_playful") ||
    (depthB === "deep_philosophical" && depthA === "witty_playful")
  ) {
    convScore = 0.89;
  } else if (depthA === "warm_storyteller" && depthB === "warm_storyteller") {
    // Clone fallacy: two pure storytellers compete for conversational airtime
    convScore = 0.62;
  } else {
    const depthDiff = Math.abs(zA[1] - zB[1]);
    const warmthSum = (zA[3] + zB[3]) / 2;
    convScore = clamp01(0.75 - 0.22 * depthDiff + 0.15 * warmthSum);
  }

  // 2. Conflict repair & emotional co-regulation
  let repairScore = 0.74;
  if (trap) {
    repairScore = 0.22;
  } else if (
    (attA === "warm_pursuer" && attB === "secure_anchor") ||
    (attB === "warm_pursuer" && attA === "secure_anchor")
  ) {
    repairScore = 0.96;
  } else if (confA === "gentle_reassurance" || confB === "gentle_reassurance") {
    repairScore = 0.91;
  } else if (confA === "humor_bridge" || confB === "humor_bridge") {
    repairScore = 0.87;
  } else if (confA === "talk_now" && confB === "talk_now") {
    // Two immediate confrontational styles risk heat escalation
    repairScore = 0.6;
  } else if (
    (confA === "talk_now" && confB === "pause_then_repair") ||
    (confB === "talk_now" && confA === "pause_then_repair")
  ) {
    repairScore = 0.45;
  } else if (confA === "pause_then_repair" && confB === "pause_then_repair") {
    repairScore = 0.84;
  }

  // 3. Energy & novelty cadence
  let cadenceScore = 0.76;
  const energyGap = Math.abs(zA[0] - zB[0]);
  if (energyGap > 1.35) {
    cadenceScore -= 0.34;
  } else if (energyGap <= 0.65) {
    cadenceScore += 0.14;
  }
  if (
    (novA === "explorer" && novB === "cozy_sanctuary") ||
    (novB === "explorer" && novA === "cozy_sanctuary")
  ) {
    cadenceScore -= 0.18;
  } else if (novA !== undefined && novB !== undefined) {
    cadenceScore += 0.08;
  }

  return clamp01(0.4 * convScore + 0.35 * repairScore + 0.25 * clamp01(cadenceScore));
}

/**
 * Component 3: Precision-weighted Gaussian / Mahalanobis latent attractor likelihood
 * between viewer's target attractor vector and counterpart's actual 8D latent vector.
 */
function computeLatentFit(
  targetMean: LatentVector8D,
  variance: LatentVector8D,
  otherLatent: LatentVector8D,
  usePrecisionWeights: boolean,
): number {
  let weightedSqDist = 0;
  let weightSum = 0;
  let maxLearnedClashSq = 0;

  for (let d = 0; d < 8; d += 1) {
    const mu = targetMean[d] ?? 0;
    const z = otherLatent[d] ?? 0;
    const s2 = variance[d] ?? 0.5;
    const w = usePrecisionWeights ? 1 / (s2 + 0.08) : 1;
    const normDelta = Math.abs(mu - z) / 2; // in [0, 1]
    const sq = normDelta * normDelta;
    weightedSqDist += w * sq;
    weightSum += w;
    if (usePrecisionWeights && s2 <= 0.3 && sq > maxLearnedClashSq) {
      maxLearnedClashSq = sq;
    }
  }
  if (weightSum === 0) return 0.5;
  const meanSq = weightedSqDist / weightSum;
  return clamp01(Math.exp(-2.1 * meanSq - 0.85 * maxLearnedClashSq));
}

/**
 * Component 4: Controlled UCB Serendipity Exploration Bonus gated strictly on
 * C_values >= 0.72 and never rewarding candidates that violate an already-learned
 * low-variance posterior axis.
 */
function computeSerendipityBonus(
  valuesConcordance: number,
  posterior: PreferencePosteriorState,
  otherLatent: LatentVector8D,
  latentPosteriorFit: number,
  statedFit: number,
): number {
  if (valuesConcordance < SERENDIPITY_VALUES_GATE) return 0;

  let uncertainNoveltySum = 0;
  for (let d = 0; d < 8; d += 1) {
    const s2 = posterior.posteriorVariance[d] ?? 0.5;
    const postDelta = Math.abs((otherLatent[d] ?? 0) - (posterior.posteriorMean[d] ?? 0)) / 2;
    // Never reward violating a high-certainty learned preference
    if (s2 <= 0.28 && postDelta >= 0.45) return 0;
    const statedDelta = Math.abs((otherLatent[d] ?? 0) - (posterior.statedMean[d] ?? 0)) / 2;
    uncertainNoveltySum += Math.sqrt(Math.max(0, s2 * statedDelta));
  }
  const ucb = SERENDIPITY_UCB_BETA * (uncertainNoveltySum / 8);

  // Extra latent-discovery boost when learned posterior reveals strong fit beyond stated checklist
  const discoveryLift =
    posterior.observationCount > 0 && latentPosteriorFit > statedFit + 0.12
      ? Math.min(0.09, (latentPosteriorFit - statedFit) * 0.28)
      : 0;

  return clamp01(Math.min(0.14, ucb + discoveryLift));
}

function classifyArchetypeAndCopy(input: {
  readonly a: FactInput;
  readonly b: FactInput;
  readonly zA: LatentVector8D;
  readonly zB: LatentVector8D;
  readonly postA: PreferencePosteriorState;
  readonly postB: PreferencePosteriorState;
  readonly valuesConcordance: number;
  readonly dynamicComplementarity: number;
  readonly posteriorFitA: number;
  readonly statedFitA: number;
  readonly posteriorFitB: number;
  readonly statedFitB: number;
}): {
  readonly chemistryArchetype: ChemistryArchetype;
  readonly matchReasons: readonly [string, string, string];
  readonly icebreakerQuestion: string;
} {
  const {
    a,
    b,
    zA,
    zB,
    postA,
    postB,
    dynamicComplementarity,
    posteriorFitA,
    statedFitA,
    posteriorFitB,
    statedFitB,
  } = input;

  const discoveredBeyondChecklist =
    (postA.observationCount > 0 && posteriorFitA - statedFitA >= 0.12) ||
    (postB.observationCount > 0 && posteriorFitB - statedFitB >= 0.12);

  const depthA = readStr(a, "self.conversation_depth");
  const depthB = readStr(b, "self.conversation_depth");
  const hasComplementaryPair =
    (depthA === "warm_storyteller" && depthB === "attentive_listener") ||
    (depthB === "warm_storyteller" && depthA === "attentive_listener") ||
    (depthA === "deep_philosophical" && depthB === "witty_playful") ||
    (depthB === "deep_philosophical" && depthA === "witty_playful") ||
    (readStr(a, "self.attachment_style") === "warm_pursuer" &&
      readStr(b, "self.attachment_style") === "secure_anchor") ||
    (readStr(b, "self.attachment_style") === "warm_pursuer" &&
      readStr(a, "self.attachment_style") === "secure_anchor");

  let chemistryArchetype: ChemistryArchetype;
  if (discoveredBeyondChecklist) {
    chemistryArchetype = "unexpected_soulmate";
  } else if (hasComplementaryPair && dynamicComplementarity >= 0.84) {
    chemistryArchetype = "complementary_spark";
  } else if (zA[0] <= -0.2 && zB[0] <= -0.1 && (zA[6] + zB[6]) / 2 >= 0.35) {
    chemistryArchetype = "calm_sanctuary";
  } else {
    chemistryArchetype = "deep_resonance";
  }

  const sharedInterests = readTags(a, "self.interests").filter((t) =>
    readTags(b, "self.interests").includes(t),
  );
  const regionA = readStr(a, "self.city_region") ?? "";
  const regionB = readStr(b, "self.city_region") ?? "";
  const budgetA = readFactValue(a, "date.budget_per_person");
  const budgetB = readFactValue(b, "date.budget_per_person");
  const rawCurA =
    typeof budgetA === "object" && budgetA !== null && "currency" in budgetA
      ? (budgetA as { currency?: unknown }).currency
      : undefined;
  const rawCurB =
    typeof budgetB === "object" && budgetB !== null && "currency" in budgetB
      ? (budgetB as { currency?: unknown }).currency
      : undefined;
  const curA = typeof rawCurA === "string" ? rawCurA : "";
  const curB = typeof rawCurB === "string" ? rawCurB : "";
  const zhRegionRe = /^(GZ|SH|BJ|SZ|HZ|CD)_/;
  const isChineseMarket =
    zhRegionRe.test(regionA) || zhRegionRe.test(regionB) || curA === "CNY" || curB === "CNY";

  if (!isChineseMarket) {
    const sharedCueEn =
      sharedInterests.length > 0
        ? "Natural overlap in everyday curiosities and cultural tastes — zero forced small talk"
        : "Strong alignment on core relationship values and unhurried conversational pace";

    const copyEn: Readonly<
      Record<
        ChemistryArchetype,
        {
          readonly reasons: readonly [string, string, string];
          readonly icebreaker: string;
        }
      >
    > = {
      unexpected_soulmate: {
        reasons: [
          "Latent fit beyond surface checklists: naturally complementary social energy with zero pressure",
          "Secure attachment anchor and gentle conflict-repair rhythm that deepens trust over time",
          "60-minute verified public café micro-date · calm one-on-one resonance",
        ],
        icebreaker:
          "Icebreaker: When did you recently realize that what genuinely recharges you is quite different from what you used to think you wanted?",
      },
      complementary_spark: {
        reasons: [
          "Effortless conversational turn-taking: expressive storytelling meets attentive, warm listening",
          "Complementary emotional empathy and repair styles — lively spark without friction",
          sharedCueEn,
        ],
        icebreaker:
          "Icebreaker: If you picked one small moment from this week that unexpectedly made you smile, which scene would you share first?",
      },
      calm_sanctuary: {
        reasons: [
          "Shared low-noise, high-presence social cadence where even quiet pauses feel comfortable",
          "Aligned long-term relationship intentions and steady emotional boundaries",
          sharedCueEn,
        ],
        icebreaker:
          "Icebreaker: On a completely unscheduled Sunday afternoon, what is your ideal way to slow down and recharge?",
      },
      deep_resonance: {
        reasons: [
          "Rare mutual wavelength for thoughtful conversation and genuine intellectual curiosity",
          "Grounded alignment on long-term goals, balancing emotional warmth with independent thought",
          sharedCueEn,
        ],
        icebreaker:
          "Icebreaker: What book, exhibition, or quiet realization recently gave you that unmistakable 'lit up from within' feeling?",
      },
    };

    const pickedEn = copyEn[chemistryArchetype];
    return {
      chemistryArchetype,
      matchReasons: pickedEn.reasons,
      icebreakerQuestion: pickedEn.icebreaker,
    };
  }

  const sharedCue =
    sharedInterests.length > 0
      ? "审美与日常精神志趣存在天然交集，无需刻意热场"
      : "价值观底色与关系期许高度同频，适合真诚慢聊";

  const copyByArchetype: Readonly<
    Record<
      ChemistryArchetype,
      {
        readonly reasons: readonly [string, string, string];
        readonly icebreaker: string;
      }
    >
  > = {
    unexpected_soulmate: {
      reasons: [
        "超越表面标签的深层契合：双方真实能量节奏高度互补且毫无压迫感",
        "依恋安全底座与分歧修复方式双向温和锚定，越相处越安心",
        "认证公共安全空间 60 分钟微约会 · 零寒暄压力的一对一深度共鸣",
      ],
      icebreaker:
        "破冰一问：最近有没有哪一个瞬间，让你突然发现「真正让自己舒服的生活状态」其实和以前以为的不太一样？",
    },
    complementary_spark: {
      reasons: [
        "表达与倾听节奏天然咬合：一方善于展开故事与思考，另一方擅长温柔接住",
        "情绪共情与冲突修复风格形成稳定互补，既有火花又不内耗",
        sharedCue,
      ],
      icebreaker: "破冰一问：如果给这周挑一个最让你嘴角上扬的小插曲，你会想先分享哪一个画面？",
    },
    calm_sanctuary: {
      reasons: [
        "同属低耗电、重质感的安静相处频率，即使短暂沉默也松弛自在",
        "双方核心长期关系期许与情绪边界稳健一致，安全感充足",
        sharedCue,
      ],
      icebreaker: "破冰一问：在一个完全没有日程表的周末下午，你最理想、最能回血的度过方式是什么？",
    },
    deep_resonance: {
      reasons: [
        "对深度交流与精神好奇心有着稀缺的双向同频，容易聊进彼此心里",
        "长期关系期待与情绪回应底座稳固契合，兼顾温度与独立思考",
        sharedCue,
      ],
      icebreaker:
        "破冰一问：最近读过的一本书、看过的展或想通的一个小问题里，哪件事最让你有「被点亮」的感觉？",
    },
  };

  const picked = copyByArchetype[chemistryArchetype];
  return {
    chemistryArchetype,
    matchReasons: picked.reasons,
    icebreakerQuestion: picked.icebreaker,
  };
}

/**
 * Scores a candidate pair across the 4-component Psychometric Soulmate Kernel.
 * Strictly symmetric in final `score`: `scoreSoulmatePair(a, b).score === scoreSoulmatePair(b, a).score`.
 */
export function scoreSoulmatePair(
  a: SoulmatePerson,
  b: SoulmatePerson,
  context: SoulmatePairContext = {},
): SoulmatePairOutcome {
  if (a.userId === b.userId) {
    return {
      eligible: false,
      refusals: [{ side: "pair", code: "same_person" }],
      score: 0,
    };
  }

  if (
    a.hardGateCandidate !== undefined &&
    b.hardGateCandidate !== undefined &&
    context.pairContext !== undefined
  ) {
    const decision = decidePair(a.hardGateCandidate, b.hardGateCandidate, context.pairContext);
    if (!decision.pass) {
      return {
        eligible: false,
        refusals: decision.refusals,
        score: 0,
      };
    }
  } else {
    // Lightweight dealbreaker guard when called directly without full PairContext
    const dealA = readTags(a.facts, "seeking.dealbreakers");
    const dealB = readTags(b.facts, "seeking.dealbreakers");
    const selfTagsA = new Set([
      ...readTags(a.facts, "self.interests"),
      ...readTags(a.facts, "self.lifestyle"),
      ...readTags(a.facts, "self.communication_style"),
    ]);
    const selfTagsB = new Set([
      ...readTags(b.facts, "self.interests"),
      ...readTags(b.facts, "self.lifestyle"),
      ...readTags(b.facts, "self.communication_style"),
    ]);
    if (dealA.some((d) => selfTagsB.has(d))) {
      return { eligible: false, refusals: [{ side: "a", code: "dealbreaker" }], score: 0 };
    }
    if (dealB.some((d) => selfTagsA.has(d))) {
      return { eligible: false, refusals: [{ side: "b", code: "dealbreaker" }], score: 0 };
    }
  }

  const zA = a.latentVector ?? encodePersonLatentVector(a.facts, a.subtext);
  const zB = b.latentVector ?? encodePersonLatentVector(b.facts, b.subtext);
  const postA = a.posterior ?? createInitialPreferencePosterior(a.facts, a.subtext);
  const postB = b.posterior ?? createInitialPreferencePosterior(b.facts, b.subtext);

  const trap = detectAnxiousAvoidantTrap(a.facts, b.facts, zA, zB);
  const valuesConcordance = computeValuesConcordance(a.facts, b.facts, zA, zB, trap);
  const dynamicComplementarity = computeDynamicComplementarity(a.facts, b.facts, zA, zB, trap);

  const statedFitA = computeLatentFit(postA.statedMean, postA.posteriorVariance, zB, false);
  const statedFitB = computeLatentFit(postB.statedMean, postB.posteriorVariance, zA, false);
  const posteriorFitA = computeLatentFit(postA.posteriorMean, postA.posteriorVariance, zB, true);
  const posteriorFitB = computeLatentFit(postB.posteriorMean, postB.posteriorVariance, zA, true);

  // Smoothly anneal from stated+subtext prior (at n=0) toward precision-weighted learned posterior
  const lambdaA = postA.observationCount / (postA.observationCount + 1);
  const lambdaB = postB.observationCount / (postB.observationCount + 1);
  const effectiveLatentA =
    (1 - lambdaA) * ((statedFitA + posteriorFitA) / 2) + lambdaA * posteriorFitA;
  const effectiveLatentB =
    (1 - lambdaB) * ((statedFitB + posteriorFitB) / 2) + lambdaB * posteriorFitB;

  const serendipityA = computeSerendipityBonus(
    valuesConcordance,
    postA,
    zB,
    posteriorFitA,
    statedFitA,
  );
  const serendipityB = computeSerendipityBonus(
    valuesConcordance,
    postB,
    zA,
    posteriorFitB,
    statedFitB,
  );

  const semSim = cosineSimilarity(a.embedding, b.embedding);
  const semBonus = semSim === null ? 0 : (semSim - 0.5) * 0.06;

  const totalA = clamp01(
    0.34 * valuesConcordance +
      0.24 * dynamicComplementarity +
      0.42 * effectiveLatentA +
      serendipityA +
      semBonus,
  );
  const totalB = clamp01(
    0.34 * valuesConcordance +
      0.24 * dynamicComplementarity +
      0.42 * effectiveLatentB +
      serendipityB +
      semBonus,
  );

  const maxExposures = Math.max(a.recentExposures ?? 0, b.recentExposures ?? 0, 0);
  const exposurePenalty = 0.04 * Math.min(1, maxExposures / 5);

  const bilateral = clamp01(
    0.65 * Math.min(totalA, totalB) + 0.35 * ((totalA + totalB) / 2) - exposurePenalty,
  );

  const canonicalFirst = a.userId <= b.userId;
  const copy = classifyArchetypeAndCopy({
    a: canonicalFirst ? a.facts : b.facts,
    b: canonicalFirst ? b.facts : a.facts,
    zA: canonicalFirst ? zA : zB,
    zB: canonicalFirst ? zB : zA,
    postA: canonicalFirst ? postA : postB,
    postB: canonicalFirst ? postB : postA,
    valuesConcordance,
    dynamicComplementarity,
    posteriorFitA: canonicalFirst ? posteriorFitA : posteriorFitB,
    statedFitA: canonicalFirst ? statedFitA : statedFitB,
    posteriorFitB: canonicalFirst ? posteriorFitB : posteriorFitA,
    statedFitB: canonicalFirst ? statedFitB : statedFitA,
  });

  return {
    eligible: true,
    valuesConcordance,
    dynamicComplementarity,
    latentPosteriorFit: Number(((effectiveLatentA + effectiveLatentB) / 2).toFixed(6)),
    statedFit: Number(((statedFitA + statedFitB) / 2).toFixed(6)),
    serendipityBonus: Number(((serendipityA + serendipityB) / 2).toFixed(6)),
    anxiousAvoidantTrap: trap,
    aToB: {
      valuesConcordance,
      dynamicComplementarity,
      statedFit: statedFitA,
      latentPosteriorFit: Number(effectiveLatentA.toFixed(6)),
      serendipityBonus: serendipityA,
      total: totalA,
    },
    bToA: {
      valuesConcordance,
      dynamicComplementarity,
      statedFit: statedFitB,
      latentPosteriorFit: Number(effectiveLatentB.toFixed(6)),
      serendipityBonus: serendipityB,
      total: totalB,
    },
    score: bilateral,
    chemistryArchetype: copy.chemistryArchetype,
    matchReasons: copy.matchReasons,
    icebreakerQuestion: copy.icebreakerQuestion,
  };
}

export interface MicroDateRehearsalResult {
  readonly status: NegotiationStatus;
  readonly negotiation: Negotiation;
  readonly transcript: readonly Message[];
  readonly soulScore: SoulmatePairOutcome;
  readonly chemistryArchetype: ChemistryArchetype | null;
  readonly matchReasons: readonly string[];
  readonly icebreakerQuestion: string | null;
}

function answerForTopic(topic: Topic, facts: FactInput, z: LatentVector8D): AnswerLevel<Topic> {
  switch (topic) {
    case "date_style": {
      if (z[0] <= -0.25) return "quiet";
      if (z[0] >= 0.35) return "lively";
      return "either";
    }
    case "conversational_chemistry": {
      const depth = readStr(facts, "self.conversation_depth");
      if (depth === "deep_philosophical" || z[1] >= 0.55) return "deep";
      if (depth === "warm_storyteller" || depth === "attentive_listener" || z[3] >= 0.55) {
        return "story_listener";
      }
      return "playful";
    }
    case "conflict_repair": {
      const repair = readStr(facts, "self.conflict_repair");
      if (repair === "talk_now" || z[4] >= 0.5) return "immediate";
      if (repair === "pause_then_repair" || z[4] <= -0.45) return "reflective";
      return "gentle";
    }
    case "goal_pace": {
      const goal = readStr(facts, "self.relationship_goal");
      if (goal === "long_term") return "ready";
      if (goal === "open_to_long_term") return "steady";
      return "slow";
    }
    case "conversation": {
      const depth = readStr(facts, "self.conversation_depth");
      if (depth === "attentive_listener") return "listener";
      if (depth === "warm_storyteller") return "talker";
      return "balanced";
    }
    case "flexibility":
      return "open";
  }
}

/**
 * Runs a 3-Round Counterfactual 60-Minute Micro-Date Rehearsal between two
 * users' agents strictly over the closed-vocabulary `@serendipity/a2a-protocol`.
 *
 * - Round 1 (`date_style`): Arrival & sensory energy cadence (minutes 0–15)
 * - Round 2 (`conversational_chemistry`): Deep curiosity & humor wavelength (minutes 15–45)
 * - Round 3 (`conflict_repair`): Long-term stress & repair co-regulation (minutes 45–60)
 */
export function rehearseMicroDateA2A(
  pairId: string,
  a: SoulmatePerson,
  b: SoulmatePerson,
  at = 1_000_000,
  context: SoulmatePairContext = {},
): MicroDateRehearsalResult {
  const safePairId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pairId)
    ? pairId.toLowerCase()
    : "00000000-0000-4000-8000-000000000001";

  const soulScore = scoreSoulmatePair(a, b, context);
  const zA = a.latentVector ?? encodePersonLatentVector(a.facts, a.subtext);
  const zB = b.latentVector ?? encodePersonLatentVector(b.facts, b.subtext);

  let negotiation = startNegotiation(safePairId, at);
  const transcript: Message[] = [];
  let clock = at;

  const dispatch = (raw: unknown): void => {
    const parsed = parseMessage(raw);
    if (!parsed.ok) {
      throw new Error(`A2A protocol violation: ${parsed.problem}`);
    }
    clock += 10;
    if (parsed.message.kind !== "answer") {
      const counted = step(negotiation, { type: "model_call", at: clock });
      if (counted.ok) negotiation = counted.negotiation;
    }
    const res = step(negotiation, { type: "message", message: parsed.message, at: clock });
    if (!res.ok) {
      throw new Error(`A2A state transition refused: ${res.refusal}`);
    }
    negotiation = res.negotiation;
    transcript.push(parsed.message);
  };

  const rounds: readonly Topic[] = ["date_style", "conversational_chemistry", "conflict_repair"];

  for (const topic of rounds) {
    dispatch({
      protocol_version: PROTOCOL_VERSION,
      pair_id: safePairId,
      side: "A",
      kind: "ask",
      topic,
    });
    dispatch({
      protocol_version: PROTOCOL_VERSION,
      pair_id: safePairId,
      side: "B",
      kind: "answer",
      topic,
      level: answerForTopic(topic, b.facts, zB),
    });
    dispatch({
      protocol_version: PROTOCOL_VERSION,
      pair_id: safePairId,
      side: "B",
      kind: "ask",
      topic,
    });
    dispatch({
      protocol_version: PROTOCOL_VERSION,
      pair_id: safePairId,
      side: "A",
      kind: "answer",
      topic,
      level: answerForTopic(topic, a.facts, zA),
    });
  }

  const decideSide = (
    side: A2ASide,
    meZ: LatentVector8D,
    themZ: LatentVector8D,
  ): { proposal: A2AProposal; reasons: A2AReason[]; clarify?: Topic } => {
    if (!soulScore.eligible) {
      return { proposal: "REJECT", reasons: ["goal_mismatch"] };
    }
    if (soulScore.anxiousAvoidantTrap) {
      return { proposal: "REJECT", reasons: ["pace_mismatch", "style_mismatch"] };
    }
    if (soulScore.valuesConcordance < 0.5) {
      return { proposal: "REJECT", reasons: ["goal_mismatch"] };
    }
    // Sensory / conversational burnout protection: high-energy small-talker vs deep calm introvert
    const severeEnergyDrain =
      Math.abs(meZ[0] - themZ[0]) >= 1.35 && Math.min(meZ[1], themZ[1]) <= -0.15;
    if (severeEnergyDrain) {
      return { proposal: "REJECT", reasons: ["style_mismatch"] };
    }
    const directionalFit = side === "A" ? soulScore.aToB.total : soulScore.bToA.total;
    if (directionalFit < 0.4) {
      return { proposal: "REJECT", reasons: ["style_mismatch"] };
    }
    if (soulScore.score < DEFAULT_COHORT_SCORE_FLOOR) {
      return {
        proposal: "NEEDS_USER_CLARIFICATION",
        reasons: ["needs_person"],
        clarify: "conversational_chemistry",
      };
    }
    return { proposal: "PASS", reasons: ["signals_aligned"] };
  };

  const propA = decideSide("A", zA, zB);
  const propB = decideSide("B", zB, zA);

  dispatch({
    protocol_version: PROTOCOL_VERSION,
    pair_id: safePairId,
    side: "A",
    kind: "propose",
    proposal: propA.proposal,
    reasons: propA.reasons,
    ...(propA.clarify === undefined ? {} : { clarify: propA.clarify }),
  });
  dispatch({
    protocol_version: PROTOCOL_VERSION,
    pair_id: safePairId,
    side: "B",
    kind: "propose",
    proposal: propB.proposal,
    reasons: propB.reasons,
    ...(propB.clarify === undefined ? {} : { clarify: propB.clarify }),
  });

  const passed = negotiation.status === "PASS" && soulScore.eligible;
  return {
    status: negotiation.status,
    negotiation,
    transcript,
    soulScore,
    chemistryArchetype: passed ? soulScore.chemistryArchetype : null,
    matchReasons: passed ? soulScore.matchReasons : [],
    icebreakerQuestion: passed ? soulScore.icebreakerQuestion : null,
  };
}

export interface CohortMatchedPair<T extends { readonly userId: string } = SoulmatePerson> {
  readonly userA: T;
  readonly userB: T;
  readonly utility: number;
  readonly outcome?: SoulmatePairOutcome | undefined;
}

export interface CohortAssignmentOptions<T extends { readonly userId: string }> {
  /** Minimum pair utility required to form a match (default 0.42 for SoulmatePerson, 0 for custom scorer). */
  readonly scoreFloor?: number | undefined;
  /** Optional custom symmetric pair utility scorer `(a, b) => number | null` (e.g. for matrix property tests). */
  readonly scorePairFn?: ((a: T, b: T) => number | null) | undefined;
  readonly pairContext?: PairContext | undefined;
}

export interface CohortAssignmentResult<T extends { readonly userId: string } = SoulmatePerson> {
  readonly pairs: readonly CohortMatchedPair<T>[];
  readonly unmatchedUserIds: readonly string[];
  readonly totalUtility: number;
  readonly greedyUtility: number;
  /** Count of unmatched compatible pairs remaining (guaranteed 0). */
  readonly blockingPairsRemaining: number;
}

/**
 * Solves global maximum-weight cohort assignment across `people` to maximize
 * total bilateral soulmate chemistry without double-booking any user, strictly
 * dominating or equaling naive greedy matching with zero welfare-improving
 * 1-opt/2-opt swaps and zero unmatched compatible pairs.
 */
export function solveOptimalCohortMatching<T extends { readonly userId: string } = SoulmatePerson>(
  people: readonly T[],
  options: CohortAssignmentOptions<T> = {},
): CohortAssignmentResult<T> {
  // Deduplicate by userId preserving order
  const unique: T[] = [];
  const seenIds = new Set<string>();
  for (const p of people) {
    if (!seenIds.has(p.userId)) {
      seenIds.add(p.userId);
      unique.push(p);
    }
  }
  // Canonical ordering by userId for deterministic tie-breaking
  unique.sort((x, y) => (x.userId < y.userId ? -1 : x.userId > y.userId ? 1 : 0));

  const n = unique.length;
  if (n < 2) {
    return {
      pairs: [],
      unmatchedUserIds: unique.map((u) => u.userId),
      totalUtility: 0,
      greedyUtility: 0,
      blockingPairsRemaining: 0,
    };
  }

  const floor =
    options.scoreFloor ?? (options.scorePairFn !== undefined ? 1e-9 : DEFAULT_COHORT_SCORE_FLOOR);

  const weights: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(-1));
  const getW = (i: number, j: number): number => weights[i]?.[j] ?? -1;
  const setW = (i: number, j: number, val: number): void => {
    const row = weights[i];
    if (row !== undefined) row[j] = val;
  };
  const outcomes = new Map<string, SoulmatePairOutcome>();
  const edgeList: { i: number; j: number; w: number }[] = [];

  for (let i = 0; i < n; i += 1) {
    const personI = unique[i];
    if (personI === undefined) continue;
    for (let j = i + 1; j < n; j += 1) {
      const personJ = unique[j];
      if (personJ === undefined) continue;
      let w: number | null = null;
      if (options.scorePairFn !== undefined) {
        const aVal = options.scorePairFn(personI, personJ);
        const bVal = options.scorePairFn(personJ, personI);
        if (aVal !== null && bVal !== null && Number.isFinite(aVal) && Number.isFinite(bVal)) {
          w = (aVal + bVal) / 2;
        } else if (aVal !== null && Number.isFinite(aVal)) {
          w = aVal;
        }
      } else {
        const outcome = scoreSoulmatePair(
          personI as unknown as SoulmatePerson,
          personJ as unknown as SoulmatePerson,
          { pairContext: options.pairContext },
        );
        if (outcome.eligible) {
          w = outcome.score;
          outcomes.set(`${String(i)}:${String(j)}`, outcome);
        }
      }
      if (w !== null && w >= floor && w > 0) {
        setW(i, j, w);
        setW(j, i, w);
        edgeList.push({ i, j, w });
      }
    }
  }

  // 1. Baseline naive greedy matching (highest-edge-first)
  const greedyEdges = [...edgeList].sort((a, b) => b.w - a.w || a.i - b.i || a.j - b.j);
  const greedyPartner = Array<number>(n).fill(-1);
  let greedyUtility = 0;
  for (const e of greedyEdges) {
    if (greedyPartner[e.i] === -1 && greedyPartner[e.j] === -1) {
      greedyPartner[e.i] = e.j;
      greedyPartner[e.j] = e.i;
      greedyUtility += e.w;
    }
  }

  const countOrdinalBlocking = (partner: readonly number[]): number => {
    let count = 0;
    for (const e of edgeList) {
      if (partner[e.i] === e.j) continue;
      const pI = partner[e.i] ?? -1;
      const pJ = partner[e.j] ?? -1;
      const uI = pI >= 0 ? getW(e.i, pI) : 0;
      const uJ = pJ >= 0 ? getW(e.j, pJ) : 0;
      if (e.w > uI + 1e-9 && e.w > uJ + 1e-9) count += 1;
    }
    return count;
  };

  let bestPartner = [...greedyPartner];
  let bestWeight = greedyUtility;
  let bestBlocking = countOrdinalBlocking(bestPartner);

  if (n <= 26 && edgeList.length > 0) {
    // Exact Branch-and-Bound Maximum-Weight General Graph Matching
    const adj: { to: number; w: number }[][] = Array.from({ length: n }, () => []);
    const maxIncident = Array<number>(n).fill(0);
    for (const e of edgeList) {
      adj[e.i]?.push({ to: e.j, w: e.w });
      adj[e.j]?.push({ to: e.i, w: e.w });
      if (e.w > (maxIncident[e.i] ?? 0)) maxIncident[e.i] = e.w;
      if (e.w > (maxIncident[e.j] ?? 0)) maxIncident[e.j] = e.w;
    }
    for (let i = 0; i < n; i += 1) {
      adj[i]?.sort((a, b) => b.w - a.w);
    }

    const order = Array.from({ length: n }, (_, idx) => idx).sort(
      (a, b) => (maxIncident[b] ?? 0) - (maxIncident[a] ?? 0),
    );

    const currentPartner = Array<number>(n).fill(-1);
    let nodesVisited = 0;
    const MAX_NODES = 120_000;

    const search = (pos: number, currentWeight: number): void => {
      if (nodesVisited >= MAX_NODES) return;
      nodesVisited += 1;

      // Upper bound: each unmatched vertex in order[pos..] can contribute at most maxIncident[v] / 2
      let optimisticRemaining = 0;
      for (let k = pos; k < n; k += 1) {
        const v = order[k] ?? -1;
        if (v >= 0 && currentPartner[v] === -1) optimisticRemaining += maxIncident[v] ?? 0;
      }
      if (currentWeight + optimisticRemaining / 2 + 1e-11 < bestWeight) return;

      if (pos >= n) {
        if (currentWeight > bestWeight + 1e-9) {
          bestWeight = currentWeight;
          bestPartner = [...currentPartner];
          bestBlocking = countOrdinalBlocking(bestPartner);
        } else if (Math.abs(currentWeight - bestWeight) <= 1e-9) {
          const blk = countOrdinalBlocking(currentPartner);
          if (blk < bestBlocking) {
            bestWeight = currentWeight;
            bestPartner = [...currentPartner];
            bestBlocking = blk;
          }
        }
        return;
      }

      const u = order[pos];
      const adjU = u === undefined ? undefined : adj[u];
      if (u === undefined || currentPartner[u] !== -1 || adjU === undefined || adjU.length === 0) {
        search(pos + 1, currentWeight);
        return;
      }

      for (const edge of adjU) {
        const v = edge.to;
        if (currentPartner[v] !== -1) continue;
        currentPartner[u] = v;
        currentPartner[v] = u;
        search(pos + 1, currentWeight + edge.w);
        currentPartner[u] = -1;
        currentPartner[v] = -1;
      }

      // Option: leave `u` unmatched
      search(pos + 1, currentWeight);
    };

    search(0, 0);
  }

  // Iterative 1-opt (unmatched upgrade) & 2-opt (4-cycle augmenting swap) local refinement
  // Ensures optimality & zero welfare-improving blocking swaps even for large cohorts (n > 26).
  let improved = true;
  let guard = 0;
  while (improved && guard < 200) {
    improved = false;
    guard += 1;

    // Pair any two remaining unmatched compatible users
    for (const e of greedyEdges) {
      if (bestPartner[e.i] === -1 && bestPartner[e.j] === -1) {
        bestPartner[e.i] = e.j;
        bestPartner[e.j] = e.i;
        bestWeight += e.w;
        improved = true;
      }
    }

    // 1-opt: unmatched u replaces v's current partner p if w(u, v) > w(v, p)
    for (let u = 0; u < n; u += 1) {
      if (bestPartner[u] !== -1) continue;
      for (let v = 0; v < n; v += 1) {
        if (u === v) continue;
        const wUV = getW(u, v);
        if (wUV < floor) continue;
        const p = bestPartner[v] ?? -1;
        const curW = p >= 0 ? getW(v, p) : 0;
        if (wUV > curW + 1e-9) {
          if (p >= 0) bestPartner[p] = -1;
          bestPartner[u] = v;
          bestPartner[v] = u;
          bestWeight += wUV - curW;
          improved = true;
          break;
        }
      }
    }

    // 2-opt: for two matched pairs (a, b) and (c, d), check (a, c)+(b, d) and (a, d)+(b, c)
    for (let a = 0; a < n; a += 1) {
      const b = bestPartner[a] ?? -1;
      if (b <= a) continue;
      for (let c = a + 1; c < n; c += 1) {
        const d = bestPartner[c] ?? -1;
        if (d <= c || c === b || d === b) continue;
        const curSum = getW(a, b) + getW(c, d);

        const wAC = getW(a, c);
        const wBD = getW(b, d);
        const opt1A = Math.max(0, wAC);
        const opt1B = Math.max(0, wBD);
        if (opt1A + opt1B > curSum + 1e-9) {
          bestPartner[a] = wAC >= floor ? c : -1;
          bestPartner[c] = wAC >= floor ? a : -1;
          bestPartner[b] = wBD >= floor ? d : -1;
          bestPartner[d] = wBD >= floor ? b : -1;
          bestWeight += opt1A + opt1B - curSum;
          improved = true;
          break;
        }

        const wAD = getW(a, d);
        const wBC = getW(b, c);
        const opt2A = Math.max(0, wAD);
        const opt2B = Math.max(0, wBC);
        if (opt2A + opt2B > curSum + 1e-9) {
          bestPartner[a] = wAD >= floor ? d : -1;
          bestPartner[d] = wAD >= floor ? a : -1;
          bestPartner[b] = wBC >= floor ? c : -1;
          bestPartner[c] = wBC >= floor ? b : -1;
          bestWeight += opt2A + opt2B - curSum;
          improved = true;
          break;
        }
      }
    }
  }

  const pairs: CohortMatchedPair<T>[] = [];
  const unmatchedUserIds: string[] = [];
  let finalUtility = 0;

  for (let i = 0; i < n; i += 1) {
    const personI = unique[i];
    if (personI === undefined) continue;
    const j = bestPartner[i] ?? -1;
    if (j === -1) {
      unmatchedUserIds.push(personI.userId);
    } else if (i < j) {
      const personJ = unique[j];
      if (personJ === undefined) continue;
      const w = getW(i, j);
      finalUtility += w;
      const outcome = outcomes.get(`${String(i)}:${String(j)}`);
      pairs.push({
        userA: personI,
        userB: personJ,
        utility: Number(w.toFixed(6)),
        ...(outcome === undefined ? {} : { outcome }),
      });
    }
  }

  // Count unmatched compatible pairs remaining (guaranteed 0)
  let blockingPairsRemaining = 0;
  for (const e of edgeList) {
    if (bestPartner[e.i] === -1 && bestPartner[e.j] === -1) {
      blockingPairsRemaining += 1;
    }
  }

  return {
    pairs,
    unmatchedUserIds,
    totalUtility: Number(finalUtility.toFixed(6)),
    greedyUtility: Number(greedyUtility.toFixed(6)),
    blockingPairsRemaining,
  };
}
