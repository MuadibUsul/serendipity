import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { solveOptimalCohortMatching } from "@serendipity/matching";

interface Node {
  readonly userId: string;
}

type Weights = ReadonlyMap<string, number>;

const key = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

function weightOf(weights: Weights, a: string, b: string): number | null {
  return weights.get(key(a, b)) ?? null;
}

/** Exhaustive maximum-weight general matching (n <= 8) as an independent oracle. */
function bruteForceOptimum(ids: readonly string[], weights: Weights): number {
  const go = (remaining: readonly string[]): number => {
    const [head, ...rest] = remaining;
    if (head === undefined) return 0;
    let best = go(rest); // leave `head` unmatched
    for (let k = 0; k < rest.length; k += 1) {
      const partner = rest[k];
      if (partner === undefined) continue;
      const w = weightOf(weights, head, partner);
      if (w === null) continue;
      const others = rest.filter((_, idx) => idx !== k);
      best = Math.max(best, w + go(others));
    }
    return best;
  };
  return go(ids);
}

function solve(ids: readonly string[], weights: Weights) {
  const people: Node[] = ids.map((userId) => ({ userId }));
  return solveOptimalCohortMatching<Node>(people, {
    scorePairFn: (a, b) => weightOf(weights, a.userId, b.userId),
  });
}

describe("Round 4 Proof 2: global cohort assignment optimality vs. greedy failure", () => {
  it("beats naive greedy on the classic 4-person greedy trap (1.69 vs 0.96) and documents the utilitarian-vs-ordinal-stability trade-off", () => {
    const weights = new Map<string, number>([
      [key("a", "b"), 0.86],
      [key("a", "c"), 0.84],
      [key("d", "b"), 0.85],
      [key("d", "c"), 0.1],
    ]);
    const result = solve(["a", "b", "c", "d"], weights);

    expect(result.greedyUtility).toBeCloseTo(0.96, 6);
    expect(result.totalUtility).toBeCloseTo(1.69, 6);
    expect(result.totalUtility).toBeGreaterThan(result.greedyUtility);
    const pairs = result.pairs.map((p) => key(p.userA.userId, p.userB.userId)).sort();
    expect(pairs).toEqual([key("a", "c"), key("b", "d")]);
    expect(result.unmatchedUserIds).toEqual([]);
    expect(result.blockingPairsRemaining).toBe(0);

    // Mathematical note: the welfare-optimal assignment {a-c, b-d} still leaves (a, b) as an
    // ORDINAL mutual blocking pair (0.86 > 0.84 for a, 0.86 > 0.85 for b). Maximum total
    // utility and Gale-Shapley ordinal stability are provably in tension; the solver
    // guarantees zero welfare-improving swaps and zero unmatched compatible pairs.
    const partnerOf = new Map<string, string>();
    for (const p of result.pairs) {
      partnerOf.set(p.userA.userId, p.userB.userId);
      partnerOf.set(p.userB.userId, p.userA.userId);
    }
    const utilityOf = (u: string) => weightOf(weights, u, partnerOf.get(u) ?? "") ?? 0;
    expect(0.86).toBeGreaterThan(utilityOf("a"));
    expect(0.86).toBeGreaterThan(utilityOf("b"));
  });

  it("across 300 randomized cohorts: never double-books, equals the brute-force global optimum, dominates greedy, and leaves zero welfare-improving or unmatched blocking pairs", () => {
    const cohortArb = fc.integer({ min: 2, max: 8 }).chain((n) => {
      const pairCount = (n * (n - 1)) / 2;
      return fc.tuple(
        fc.constant(n),
        fc.array(fc.option(fc.double({ min: 0.01, max: 1, noNaN: true }), { nil: null }), {
          minLength: pairCount,
          maxLength: pairCount,
        }),
      );
    });

    fc.assert(
      fc.property(cohortArb, ([n, rawWeights]) => {
        const ids = Array.from({ length: n }, (_, i) => `u${String(i)}`);
        const weights = new Map<string, number>();
        let cursor = 0;
        for (let i = 0; i < n; i += 1) {
          for (let j = i + 1; j < n; j += 1) {
            const w = rawWeights[cursor];
            cursor += 1;
            const left = ids[i];
            const right = ids[j];
            if (w !== null && w !== undefined && left !== undefined && right !== undefined) {
              weights.set(key(left, right), w);
            }
          }
        }

        const result = solve(ids, weights);

        // 1. Never double-books: every user appears exactly once across pairs + unmatched
        const seen: string[] = [];
        for (const p of result.pairs) seen.push(p.userA.userId, p.userB.userId);
        seen.push(...result.unmatchedUserIds);
        expect(seen.sort()).toEqual([...ids].sort());

        // 2. Every pair is a real compatible edge whose utility matches its weight
        let recomputed = 0;
        const partnerOf = new Map<string, string>();
        for (const p of result.pairs) {
          const w = weightOf(weights, p.userA.userId, p.userB.userId);
          expect(w).not.toBeNull();
          expect(p.utility).toBeCloseTo(w ?? -1, 5);
          recomputed += w ?? 0;
          partnerOf.set(p.userA.userId, p.userB.userId);
          partnerOf.set(p.userB.userId, p.userA.userId);
        }
        expect(result.totalUtility).toBeCloseTo(recomputed, 5);

        // 3. Strictly dominates-or-equals greedy and equals the independent brute-force optimum
        expect(result.totalUtility).toBeGreaterThanOrEqual(result.greedyUtility - 1e-6);
        expect(result.totalUtility).toBeCloseTo(bruteForceOptimum(ids, weights), 5);

        // 4. Zero unmatched blocking pairs: no two unmatched users share a compatible edge
        const unmatched = new Set(result.unmatchedUserIds);
        for (const u of unmatched) {
          for (const v of unmatched) {
            if (u < v) expect(weightOf(weights, u, v)).toBeNull();
          }
        }
        expect(result.blockingPairsRemaining).toBe(0);

        // 5. Zero welfare-improving swaps (1-opt & 2-opt local optimality)
        const w0 = (a: string, b: string) => weightOf(weights, a, b) ?? 0;
        for (const u of unmatched) {
          for (const v of ids) {
            const p = partnerOf.get(v);
            if (p === undefined || u === v) continue;
            expect(w0(u, v)).toBeLessThanOrEqual(w0(v, p) + 1e-6);
          }
        }
        const matched = result.pairs.map((p) => [p.userA.userId, p.userB.userId] as const);
        for (let x = 0; x < matched.length; x += 1) {
          for (let y = x + 1; y < matched.length; y += 1) {
            const pairX = matched[x];
            const pairY = matched[y];
            if (pairX === undefined || pairY === undefined) continue;
            const [a, b] = pairX;
            const [c, d] = pairY;
            const current = w0(a, b) + w0(c, d);
            expect(w0(a, c) + w0(b, d)).toBeLessThanOrEqual(current + 1e-6);
            expect(w0(a, d) + w0(b, c)).toBeLessThanOrEqual(current + 1e-6);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("deduplicates repeated userIds and never pairs a user with themselves", () => {
    const weights = new Map<string, number>([[key("a", "b"), 0.9]]);
    const people: Node[] = [{ userId: "a" }, { userId: "a" }, { userId: "b" }];
    const result = solveOptimalCohortMatching<Node>(people, {
      scorePairFn: (x, y) => (x.userId === y.userId ? 1 : weightOf(weights, x.userId, y.userId)),
    });
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]?.userA.userId).not.toBe(result.pairs[0]?.userB.userId);
    expect(result.totalUtility).toBeCloseTo(0.9, 6);
  });
});
