import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  LATENT_AXES,
  MAX_POSTERIOR_VARIANCE,
  MIN_POSTERIOR_VARIANCE,
  createInitialPreferencePosterior,
  detectPreferenceDivergence,
  encodePersonLatentVector,
  updatePreferencePosterior,
} from "./memory.js";
import type { LatentVector8D, PosteriorObservation } from "./memory.js";
import {
  CHEMISTRY_ARCHETYPES,
  rehearseMicroDateA2A,
  scoreSoulmatePair,
  solveOptimalCohortMatching,
} from "./soulmate.js";
import type { SoulmatePerson } from "./soulmate.js";

describe("8D Bayesian preference posterior & Soul Mirror divergence", () => {
  it("shifts Alice's posterior away from a misleading high-energy checklist toward her true calm deep-listener soulmate", () => {
    const aliceFacts = {
      "self.relationship_goal": "long_term",
      "self.family_plans": "wants_kids",
      "self.social_energy": "calm_intimate",
      "self.attachment_style": "warm_pursuer",
      "self.conflict_repair": "gentle_reassurance",
      "self.conversation_depth": "deep_philosophical",
      "self.novelty_drive": "balanced_rhythm",
      "self.interests": ["reading", "art", "coffee"],
      // Consciously misleading stated checklist: thinks she wants a high-energy party extrovert!
      "seeking.interests": [
        { tag: "party", weight: 3 },
        { tag: "nightlife", weight: 3 },
      ],
      "seeking.communication_style": [{ tag: "extrovert", weight: 3 }],
      "date.atmosphere": ["lively"],
    };

    const candidateAvoidantParty: SoulmatePerson = {
      userId: "22222222-2222-4222-8222-222222222222",
      facts: {
        "self.relationship_goal": "long_term",
        "self.family_plans": "wants_kids",
        "self.social_energy": "high_energy",
        "self.attachment_style": "slow_burn_guarded",
        "self.conflict_repair": "pause_then_repair",
        "self.conversation_depth": "witty_playful",
        "self.interests": ["party", "nightlife"],
      },
    };

    const candidateSecureAnchor: SoulmatePerson = {
      userId: "33333333-3333-4333-8333-333333333333",
      facts: {
        "self.relationship_goal": "long_term",
        "self.family_plans": "wants_kids",
        "self.social_energy": "calm_intimate",
        "self.attachment_style": "secure_anchor",
        "self.conflict_repair": "gentle_reassurance",
        "self.conversation_depth": "attentive_listener",
        "self.novelty_drive": "balanced_rhythm",
        "self.interests": ["reading", "coffee", "art"],
      },
    };

    // Day 1 protection: Anxious-Avoidant trap is flagged and rejected by 3-Round A2A Rehearsal!
    const aliceDay1: SoulmatePerson = {
      userId: "11111111-1111-4111-8111-111111111111",
      facts: aliceFacts,
    };
    const trapRehearsal = rehearseMicroDateA2A(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      aliceDay1,
      candidateAvoidantParty,
    );
    expect(trapRehearsal.status).toBe("REJECT");

    const secureRehearsal = rehearseMicroDateA2A(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      aliceDay1,
      candidateSecureAnchor,
    );
    expect(secureRehearsal.status).toBe("PASS");
    expect(CHEMISTRY_ARCHETYPES).toContain(secureRehearsal.chemistryArchetype);
    expect(secureRehearsal.matchReasons).toHaveLength(3);
    expect(secureRehearsal.icebreakerQuestion).toBeTruthy();

    // Post-date Bayesian learning across 2 dates:
    // Date 1: Surface-checklist non-avoidant party extrovert leaves Alice drained
    const surfaceCloneFacts = {
      "self.relationship_goal": "long_term",
      "self.family_plans": "wants_kids",
      "self.social_energy": "high_energy",
      "self.attachment_style": "calm_independent",
      "self.conflict_repair": "humor_bridge",
      "self.conversation_depth": "witty_playful",
      "self.interests": ["party", "nightlife"],
      "date.atmosphere": ["lively"],
    };
    const surfaceCloneLatent = encodePersonLatentVector(surfaceCloneFacts);
    const secureLatent = encodePersonLatentVector(candidateSecureAnchor.facts);

    let posterior = createInitialPreferencePosterior(aliceFacts);
    expect(posterior.statedMean[0]).toBeGreaterThan(0.6); // Stated: high social energy

    posterior = updatePreferencePosterior(posterior, {
      kind: "post_date_feedback",
      counterpartLatent: surfaceCloneLatent,
      feltSafe: true,
      comfort: 2,
      wantsToContinue: false,
      energyAfter: "drained",
      feltUnexpectedSpark: false,
    });

    posterior = updatePreferencePosterior(posterior, {
      kind: "post_date_feedback",
      counterpartLatent: secureLatent,
      feltSafe: true,
      comfort: 5,
      wantsToContinue: true,
      energyAfter: "energized",
      feltUnexpectedSpark: true,
    });

    expect(posterior.posteriorMean[0]).toBeLessThan(-0.3);
    const divergence = detectPreferenceDivergence(posterior);
    expect(divergence.diverged).toBe(true);
    expect(divergence.dominantAxis).toBe("social_energy");
    expect(divergence.insight).toContain("灵魂镜像");
    expect(divergence.insight).toContain("recharge");

    // Candidate Z (true latent soulmate) now beats a 100% superficial tag-clone decisively!
    const aliceLearned: SoulmatePerson = {
      userId: "11111111-1111-4111-8111-111111111111",
      facts: aliceFacts,
      posterior,
    };
    const candidateSurfaceClone: SoulmatePerson = {
      userId: "44444444-4444-4444-8444-444444444444",
      facts: surfaceCloneFacts,
    };
    const candidateTrueSoulmateZ: SoulmatePerson = {
      userId: "55555555-5555-4555-8555-555555555555",
      facts: {
        "self.relationship_goal": "long_term",
        "self.family_plans": "wants_kids",
        "self.social_energy": "calm_intimate",
        "self.attachment_style": "secure_anchor",
        "self.conflict_repair": "gentle_reassurance",
        "self.conversation_depth": "attentive_listener",
        "self.novelty_drive": "cozy_sanctuary",
        "self.interests": ["reading", "art"],
      },
    };

    const scoreClone = scoreSoulmatePair(aliceLearned, candidateSurfaceClone);
    const scoreSoulmateZ = scoreSoulmatePair(aliceLearned, candidateTrueSoulmateZ);
    expect(scoreClone.eligible).toBe(true);
    expect(scoreSoulmateZ.eligible).toBe(true);
    if (scoreClone.eligible && scoreSoulmateZ.eligible) {
      expect(scoreSoulmateZ.score).toBeGreaterThan(scoreClone.score + 0.15);
      expect(["unexpected_soulmate", "complementary_spark"]).toContain(
        scoreSoulmateZ.chemistryArchetype,
      );
    }
  });

  it("maintains [-1, 1]^8 mean bounds and monotonic variance reduction across arbitrary observation streams", () => {
    const vec8Arb = fc.tuple(
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: -1, max: 1, noNaN: true }),
    ) as fc.Arbitrary<LatentVector8D>;

    const obsArb: fc.Arbitrary<PosteriorObservation> = fc.oneof(
      fc.record({
        kind: fc.constant("invite_response" as const),
        decision: fc.constantFrom("accept" as const, "decline" as const),
        counterpartLatent: vec8Arb,
      }),
      fc.record({
        kind: fc.constant("post_date_feedback" as const),
        counterpartLatent: vec8Arb,
        feltSafe: fc.boolean(),
        comfort: fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const, 5 as const),
        wantsToContinue: fc.boolean(),
        energyAfter: fc.constantFrom("energized" as const, "calm" as const, "drained" as const),
        feltUnexpectedSpark: fc.boolean(),
      }),
    );

    fc.assert(
      fc.property(fc.array(obsArb, { minLength: 1, maxLength: 15 }), (stream) => {
        let state = createInitialPreferencePosterior({});
        expect(LATENT_AXES).toHaveLength(8);

        for (const obs of stream) {
          const prevVar = state.posteriorVariance;
          state = updatePreferencePosterior(state, obs);
          for (let d = 0; d < 8; d += 1) {
            expect(state.posteriorMean[d]).toBeGreaterThanOrEqual(-1);
            expect(state.posteriorMean[d]).toBeLessThanOrEqual(1);
            expect(state.posteriorVariance[d]).toBeGreaterThanOrEqual(MIN_POSTERIOR_VARIANCE);
            expect(state.posteriorVariance[d]).toBeLessThanOrEqual(MAX_POSTERIOR_VARIANCE);
            expect(state.posteriorVariance[d]).toBeLessThanOrEqual((prevVar[d] ?? 1) + 1e-9);
          }
        }
      }),
      { numRuns: 120 },
    );
  });
});

describe("solveOptimalCohortMatching", () => {
  it("strictly beats naive greedy on the classic 4-person greedy trap (1.69 vs 0.96)", () => {
    const nodes = [{ userId: "A" }, { userId: "B" }, { userId: "C" }, { userId: "D" }];
    const matrix: Record<string, number> = {
      "A:B": 0.86,
      "A:C": 0.84,
      "B:D": 0.85,
      "C:D": 0.1,
    };
    const keyOf = (x: string, y: string) => (x < y ? `${x}:${y}` : `${y}:${x}`);

    const solved = solveOptimalCohortMatching(nodes, {
      scoreFloor: 0.05,
      scorePairFn: (u, v) => matrix[keyOf(u.userId, v.userId)] ?? null,
    });

    expect(solved.greedyUtility).toBeCloseTo(0.96, 5);
    expect(solved.totalUtility).toBeCloseTo(1.69, 5);
    expect(solved.totalUtility).toBeGreaterThan(solved.greedyUtility);
    expect(solved.blockingPairsRemaining).toBe(0);
    expect(solved.pairs.map((p) => `${p.userA.userId}:${p.userB.userId}`).sort()).toEqual([
      "A:C",
      "B:D",
    ]);
  });

  it("dominates or equals greedy utility and never double-books across random cohorts", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 12 }),
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 66, maxLength: 66 }),
        (n, weights) => {
          const people = Array.from({ length: n }, (_, i) => ({ userId: `u_${String(i)}` }));
          const idxMap = new Map(people.map((p, i) => [p.userId, i]));
          let cursor = 0;
          const mat: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(0));
          for (let i = 0; i < n; i += 1) {
            for (let j = i + 1; j < n; j += 1) {
              const w = weights[cursor % weights.length] ?? 0;
              cursor += 1;
              const rowI = mat[i];
              const rowJ = mat[j];
              if (rowI !== undefined) rowI[j] = w;
              if (rowJ !== undefined) rowJ[i] = w;
            }
          }

          const res = solveOptimalCohortMatching(people, {
            scoreFloor: 0.25,
            scorePairFn: (a, b) => {
              const ia = idxMap.get(a.userId) ?? 0;
              const ib = idxMap.get(b.userId) ?? 0;
              return mat[ia]?.[ib] ?? null;
            },
          });

          expect(res.totalUtility).toBeGreaterThanOrEqual(res.greedyUtility - 1e-6);
          expect(res.blockingPairsRemaining).toBe(0);

          const matched = new Set<string>();
          for (const pair of res.pairs) {
            expect(matched.has(pair.userA.userId)).toBe(false);
            expect(matched.has(pair.userB.userId)).toBe(false);
            matched.add(pair.userA.userId);
            matched.add(pair.userB.userId);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
