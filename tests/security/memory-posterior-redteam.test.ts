import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import {
  DIVERGENCE_THRESHOLD,
  LATENT_AXES,
  MAX_POSTERIOR_VARIANCE,
  MIN_POSTERIOR_VARIANCE,
  createInitialPreferencePosterior,
  detectPreferenceDivergence,
  encodePersonLatentVector,
  updatePreferencePosterior,
} from "@serendipity/matching";
import type {
  LatentVector8D,
  PosteriorObservation,
  PreferencePosteriorState,
  SubtextSignal,
} from "@serendipity/matching";
import { signPaymentWebhook } from "@serendipity/payments";

import { DEV_CALLER_HEADER } from "../../services/api/src/callers.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const hostileNumberArb = fc.oneof(
  { weight: 12, arbitrary: fc.double({ min: -3, max: 3, noNaN: true }) },
  { weight: 1, arbitrary: fc.constantFrom(Number.NaN, Infinity, -Infinity, 1e9, -1e9) },
);

const latentArb: fc.Arbitrary<LatentVector8D> = fc.tuple(
  hostileNumberArb,
  hostileNumberArb,
  hostileNumberArb,
  hostileNumberArb,
  hostileNumberArb,
  hostileNumberArb,
  hostileNumberArb,
  hostileNumberArb,
);

const observationArb: fc.Arbitrary<PosteriorObservation> = fc.oneof(
  fc.record({
    kind: fc.constant("invite_response" as const),
    decision: fc.constantFrom("accept" as const, "decline" as const),
    counterpartLatent: latentArb,
  }),
  fc.record({
    kind: fc.constant("post_date_feedback" as const),
    counterpartLatent: latentArb,
    feltSafe: fc.boolean(),
    comfort: fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const, 5 as const),
    wantsToContinue: fc.boolean(),
    energyAfter: fc.constantFrom(
      "energized" as const,
      "calm" as const,
      "drained" as const,
      undefined,
    ),
    feltUnexpectedSpark: fc.constantFrom(true, false, undefined),
  }),
);

const factsArb = fc.record(
  {
    "self.social_energy": fc.constantFrom("calm_intimate", "balanced", "high_energy"),
    "self.attachment_style": fc.constantFrom(
      "secure_anchor",
      "warm_pursuer",
      "calm_independent",
      "slow_burn_guarded",
    ),
    "self.conflict_repair": fc.constantFrom(
      "talk_now",
      "pause_then_repair",
      "humor_bridge",
      "gentle_reassurance",
    ),
    "self.conversation_depth": fc.constantFrom(
      "deep_philosophical",
      "witty_playful",
      "warm_storyteller",
      "attentive_listener",
    ),
    "self.novelty_drive": fc.constantFrom("explorer", "balanced_rhythm", "cozy_sanctuary"),
    "self.interests": fc.subarray(["reading", "art", "party", "nightlife", "travel", "hiking"]),
    "seeking.interests": fc.subarray([
      { tag: "party", weight: 3 },
      { tag: "travel", weight: 2 },
      { tag: "reading", weight: 3 },
      { tag: "cooking", weight: 1 },
    ]),
  },
  { requiredKeys: [] },
);

const subtextArb: fc.Arbitrary<SubtextSignal[]> = fc.array(
  fc.record({
    axis: fc.constantFrom(...LATENT_AXES),
    signalWeight: fc.double({ min: -5, max: 5, noNaN: true }),
    confidence: fc.double({ min: -1, max: 2, noNaN: true }),
  }),
  { maxLength: 6 },
);

function assertPosteriorBounds(state: PreferencePosteriorState): void {
  for (let d = 0; d < 8; d += 1) {
    const mu = state.posteriorMean[d];
    const s2 = state.posteriorVariance[d];
    const stated = state.statedMean[d];
    expect(Number.isFinite(mu)).toBe(true);
    expect(Number.isFinite(s2)).toBe(true);
    expect(Number.isFinite(stated)).toBe(true);
    expect(mu).toBeGreaterThanOrEqual(-1);
    expect(mu).toBeLessThanOrEqual(1);
    expect(stated).toBeGreaterThanOrEqual(-1);
    expect(stated).toBeLessThanOrEqual(1);
    expect(s2).toBeGreaterThanOrEqual(MIN_POSTERIOR_VARIANCE);
    expect(s2).toBeLessThanOrEqual(MAX_POSTERIOR_VARIANCE);
  }
  expect(state.divergenceScore).toBeGreaterThanOrEqual(0);
  expect(state.divergenceScore).toBeLessThanOrEqual(1);
}

describe("Round 4 Proof 3: Bayesian posterior convergence, monotonic variance reduction & GDPR memory purge", () => {
  it("keeps mu in [-1,1]^8 and sigma^2 in [MIN,1]^8, never increases variance on any axis, and keeps Soul Mirror insights consistent across 400 hostile observation sequences", () => {
    fc.assert(
      fc.property(
        factsArb,
        subtextArb,
        fc.array(observationArb, { minLength: 1, maxLength: 25 }),
        (facts, subtext, observations) => {
          let state = createInitialPreferencePosterior(facts, subtext);
          assertPosteriorBounds(state);
          expect(state.observationCount).toBe(0);
          expect(state.divergenceInsight).toBeNull();
          const stated = state.statedMean;

          for (const obs of observations) {
            const next = updatePreferencePosterior(state, obs);
            assertPosteriorBounds(next);
            expect(next.observationCount).toBe(state.observationCount + 1);
            expect(next.statedMean).toEqual(stated);
            for (let d = 0; d < 8; d += 1) {
              expect(next.posteriorVariance[d] ?? 0).toBeLessThanOrEqual(
                (state.posteriorVariance[d] ?? 0) + 1e-9,
              );
            }

            const div = detectPreferenceDivergence(next);
            expect(next.divergenceScore).toBe(div.score);
            expect(next.divergenceInsight).toBe(div.insight);
            if (div.maxAxisShift >= DIVERGENCE_THRESHOLD) {
              expect(div.diverged).toBe(true);
              expect(div.insight).toMatch(/灵魂镜像/);
              expect(div.insight).toMatch(/\([A-Za-z].+\)/);
              expect(LATENT_AXES).toContain(div.dominantAxis);
            } else {
              expect(div.diverged).toBe(false);
              expect(div.insight).toBeNull();
            }
            state = next;
          }
        },
      ),
      { numRuns: 400 },
    );
  }, 25_000);

  it("converges the posterior mean onto a consistently energizing partner archetype and contracts uncertainty to the floor across 200 random targets", () => {
    fc.assert(
      fc.property(
        factsArb,
        fc.tuple(
          fc.double({ min: -1, max: 1, noNaN: true }),
          fc.double({ min: -1, max: 1, noNaN: true }),
          fc.double({ min: -1, max: 1, noNaN: true }),
          fc.double({ min: -1, max: 1, noNaN: true }),
          fc.double({ min: -1, max: 1, noNaN: true }),
          fc.double({ min: -1, max: 1, noNaN: true }),
          fc.double({ min: -1, max: 1, noNaN: true }),
          fc.double({ min: -1, max: 1, noNaN: true }),
        ),
        (facts, target) => {
          let state = createInitialPreferencePosterior(facts, []);
          for (let i = 0; i < 15; i += 1) {
            state = updatePreferencePosterior(state, {
              kind: "post_date_feedback",
              counterpartLatent: target,
              feltSafe: true,
              comfort: 5,
              wantsToContinue: true,
              energyAfter: "energized",
              feltUnexpectedSpark: true,
            });
          }
          for (let d = 0; d < 8; d += 1) {
            expect(Math.abs((state.posteriorMean[d] ?? 0) - (target[d] ?? 0))).toBeLessThan(0.05);
            expect(state.posteriorVariance[d]).toBeLessThanOrEqual(MIN_POSTERIOR_VARIANCE + 0.01);
          }
        },
      ),
      { numRuns: 200 },
    );
  }, 25_000);

  it("writes zero-counterpart-PII episodic memories over HTTP feedback, exports agentMemories + preferencePosterior via POST /v1/privacy/export, and purges both on account deletion without touching other users", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    h.ensureUser(ALICE);
    h.ensureUser(BOB);

    const aliceFacts = {
      "self.social_energy": "calm_intimate",
      "self.conversation_depth": "deep_philosophical",
      "self.attachment_style": "warm_pursuer",
      "seeking.interests": [{ tag: "party", weight: 3 }],
    };
    const bobFacts = {
      "self.social_energy": "high_energy",
      "self.conversation_depth": "witty_playful",
      "self.attachment_style": "calm_independent",
    };
    await h.agentMemory.initializeOrSyncFromProfile(ALICE, aliceFacts, [], h.now());
    await h.agentMemory.initializeOrSyncFromProfile(BOB, bobFacts, [], h.now());

    const seeded = h.seedInvitedDate({
      userA: ALICE,
      userB: BOB,
      latentVectorA: encodePersonLatentVector(aliceFacts),
      latentVectorB: encodePersonLatentVector(bobFacts),
    });
    for (const user of [ALICE, BOB]) {
      const acc = await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
      expect(acc.statusCode).toBe(200);
    }
    for (const user of [ALICE, BOB]) {
      const pay = await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/payment`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
      expect(pay.statusCode).toBe(200);
    }
    for (const [idx, ord] of h.getOrdersForDate(seeded.id).entries()) {
      const body = JSON.stringify({
        event_id: `evt_mem_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ord.providerOrderId,
        amount_minor: ord.amountMinor,
        currency: ord.currency,
        occurred_at: h.now().toISOString(),
      });
      await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(h.webhookSecret, body, h.now()),
        },
        payload: body,
      });
    }
    for (const user of [ALICE, BOB]) {
      const pass = await h.api.app.inject({
        method: "GET",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: user },
        payload: { code: pass.json<{ checkin_code: string }>().checkin_code },
      });
    }
    expect(h.getDate(seeded.id)?.record.state).toBe("REVEALED");
    h.endDateAndOpenFeedback(seeded.id);

    // Shorthand micro-reflection payload (decision + energy_after + felt_unexpected_spark)
    const fbA = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/feedback`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: { decision: "no", energy_after: "drained" },
    });
    expect(fbA.statusCode).toBe(200);
    const fbB = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/feedback`,
      headers: { [DEV_CALLER_HEADER]: BOB },
      payload: {
        felt_safe: true,
        comfort: 5,
        wants_to_continue: true,
        energy_after: "energized",
        felt_unexpected_spark: true,
      },
    });
    expect(fbB.statusCode).toBe(200);

    // Hostile micro-reflection values are rejected cleanly (never 500)
    const hostile = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/feedback`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: { decision: "maybe", energy_after: "ecstatic", felt_unexpected_spark: "yes" },
    });
    expect(hostile.statusCode).toBeGreaterThanOrEqual(400);
    expect(hostile.statusCode).toBeLessThan(500);

    const alicePosterior = h.agentMemory.peekPosterior(ALICE);
    const bobPosterior = h.agentMemory.peekPosterior(BOB);
    expect(alicePosterior?.observationCount).toBe(1);
    expect(bobPosterior?.observationCount).toBe(1);
    const aliceEpisodic = h.agentMemory
      .peekMemories(ALICE)
      .filter((m) => m.tier === "episodic_outcome");
    expect(aliceEpisodic).toHaveLength(1);
    expect(aliceEpisodic[0]?.signalWeight).toBeLessThan(0);
    expect(JSON.stringify(aliceEpisodic)).not.toContain(BOB);

    // GDPR/CCPA self-service export includes own memories & posterior, zero counterpart PII
    const exportRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/privacy/export",
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(exportRes.statusCode).toBe(200);
    const exported = exportRes.json<{
      agentMemories?: { tier: string; summary: string }[];
      preferencePosterior?: { posteriorMean: number[]; observationCount: number } | null;
    }>();
    expect(exported.agentMemories?.some((m) => m.tier === "episodic_outcome")).toBe(true);
    expect(exported.preferencePosterior?.observationCount).toBe(1);
    expect(exported.preferencePosterior?.posteriorMean).toHaveLength(8);
    const memorySection = JSON.stringify({
      m: exported.agentMemories,
      p: exported.preferencePosterior,
    });
    expect(memorySection).not.toContain(BOB);

    // Account deletion purges 100% of Alice's long-term memory vault, Bob's stays intact
    const del = await h.api.app.inject({
      method: "POST",
      url: "/v1/privacy/delete",
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(del.statusCode).toBeLessThan(300);
    const receipts = await h.processPendingDeletions();
    expect(receipts.some((r) => r.status === "completed")).toBe(true);
    expect(h.agentMemory.peekPosterior(ALICE)).toBeNull();
    expect(h.agentMemory.peekMemories(ALICE)).toEqual([]);
    expect(h.agentMemory.peekPosterior(BOB)?.observationCount).toBe(1);
    expect(h.agentMemory.peekMemories(BOB).length).toBeGreaterThan(0);
  });

  it("audits the PostgreSQL vault: pgPrivacyRepository exports & purges both memory tables, and 0022 enforces 8D cardinality, bounded weights, and first-party-only CHECK constraints", () => {
    const root = resolve(import.meta.dirname, "../..");
    const privacySql = readFileSync(resolve(root, "packages/db/src/privacy.ts"), "utf8");
    expect(privacySql).toContain("FROM app.agent_memories WHERE user_id = $1");
    expect(privacySql).toContain("FROM app.preference_posteriors WHERE user_id = $1");
    expect(privacySql).toContain("DELETE FROM app.agent_memories WHERE user_id = $1");
    expect(privacySql).toContain("DELETE FROM app.preference_posteriors WHERE user_id = $1");

    const migration = readFileSync(
      resolve(root, "infra/migrations/0022_agent_long_term_memory.sql"),
      "utf8",
    );
    expect(migration).toContain("-- Up Migration");
    expect(migration).toContain("-- Down Migration");
    expect(migration).toContain("CHECK (cardinality(stated_mean) = 8)");
    expect(migration).toContain("CHECK (cardinality(posterior_mean) = 8)");
    expect(migration).toContain("CHECK (cardinality(posterior_variance) = 8)");
    expect(migration).toContain("CHECK (signal_weight BETWEEN -1 AND 1)");
    expect(migration).toContain("CHECK (confidence BETWEEN 0 AND 1)");
    expect(migration).toContain("CHECK (char_length(summary_redacted) BETWEEN 1 AND 500)");
    expect(migration).not.toMatch(/ON DELETE CASCADE/i);
    expect(migration).toContain("DROP TABLE app.preference_posteriors;");
    expect(migration).toContain("DROP TABLE app.agent_memories;");
  });
});
