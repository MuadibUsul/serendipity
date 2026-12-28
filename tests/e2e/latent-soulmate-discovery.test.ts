import { afterEach, describe, expect, it } from "vitest";

import {
  CHEMISTRY_ARCHETYPES,
  DIVERGENCE_THRESHOLD,
  LATENT_AXES,
  encodePersonLatentVector,
  rehearseMicroDateA2A,
  scoreSoulmatePair,
} from "@serendipity/matching";
import type { PreferencePosteriorState, SoulmatePerson } from "@serendipity/matching";
import { signPaymentWebhook } from "@serendipity/payments";

import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { Api as MobileApi } from "../../apps/mobile/src/api/types";
import type { Session as MobileSession } from "../../apps/mobile/src/shell/state";
import { DEV_CALLER_HEADER } from "../../services/api/src/callers.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const SHARED_VALUES = {
  "self.relationship_goal": "long_term",
  "self.family_plans": "wants_kids",
  "self.smoking": "never",
} as const;

/**
 * Alice CONSCIOUSLY states she wants a high-energy, party-loving extrovert,
 * while she herself is a calm, deep-philosophical warm pursuer who is drained
 * by shallow small talk.
 */
const ALICE_FACTS = {
  ...SHARED_VALUES,
  "self.social_energy": "calm_intimate",
  "self.conversation_depth": "deep_philosophical",
  "self.attachment_style": "warm_pursuer",
  "self.conflict_repair": "gentle_reassurance",
  "self.novelty_drive": "balanced_rhythm",
  "self.interests": ["reading", "art", "coffee"],
  "seeking.interests": [
    { tag: "party", weight: 3 },
    { tag: "nightlife", weight: 3 },
  ],
  "seeking.communication_style": [
    { tag: "extrovert", weight: 3 },
    { tag: "outgoing", weight: 2 },
  ],
} as const;

/** Candidate X: matches the superficial checklist but is a guarded avoidant -> anxious-avoidant trap. */
const X_FACTS = {
  ...SHARED_VALUES,
  "self.social_energy": "high_energy",
  "self.conversation_depth": "witty_playful",
  "self.attachment_style": "slow_burn_guarded",
  "self.conflict_repair": "talk_now",
  "self.novelty_drive": "explorer",
  "self.interests": ["party", "nightlife"],
} as const;

/** Candidate S: safe, but a pure surface-checklist extrovert -> socially draining for Alice. */
const S_FACTS = {
  ...SHARED_VALUES,
  "self.social_energy": "high_energy",
  "self.conversation_depth": "witty_playful",
  "self.attachment_style": "calm_independent",
  "self.conflict_repair": "talk_now",
  "self.novelty_drive": "explorer",
  "self.interests": ["party", "nightlife", "clubbing"],
} as const;

/** Candidate Y: secure, attentive deep listener -> gentle complement. */
const Y_FACTS = {
  ...SHARED_VALUES,
  "self.social_energy": "balanced",
  "self.conversation_depth": "attentive_listener",
  "self.attachment_style": "secure_anchor",
  "self.conflict_repair": "pause_then_repair",
  "self.novelty_drive": "balanced_rhythm",
  "self.interests": ["reading", "art"],
} as const;

/** Candidate Z: Alice's true latent soulmate (calm secure anchor who receives deep thought). */
const Z_FACTS = {
  ...SHARED_VALUES,
  "self.social_energy": "calm_intimate",
  "self.conversation_depth": "attentive_listener",
  "self.attachment_style": "secure_anchor",
  "self.conflict_repair": "gentle_reassurance",
  "self.novelty_drive": "cozy_sanctuary",
  "self.interests": ["reading", "philosophy", "museum"],
} as const;

/** Candidate C: a 100% superficial tag-clone of Alice's STATED checklist (secure, no trap). */
const CLONE_FACTS = {
  ...SHARED_VALUES,
  "self.social_energy": "high_energy",
  "self.conversation_depth": "witty_playful",
  "self.attachment_style": "secure_anchor",
  "self.conflict_repair": "talk_now",
  "self.novelty_drive": "explorer",
  "self.interests": ["party", "nightlife", "clubbing", "festivals"],
  "self.communication_style": ["extrovert", "outgoing"],
} as const;

const IDS = {
  S: "33333333-3333-4333-8333-333333333333",
  Y: "44444444-4444-4444-8444-444444444444",
  Z: "55555555-5555-4555-8555-555555555555",
  X: "66666666-6666-4666-8666-666666666666",
  C: "77777777-7777-4777-8777-777777777777",
} as const;

function person(
  userId: string,
  facts: Readonly<Record<string, unknown>>,
  posterior?: PreferencePosteriorState,
): SoulmatePerson {
  return { userId, facts, ...(posterior === undefined ? {} : { posterior }) };
}

async function driveDateToFeedback(
  h: FullStackHarness,
  dateId: string,
  alice: MobileSession,
  aliceClient: Required<MobileApi>,
  counterpartId: string,
  tag: string,
): Promise<void> {
  await aliceClient.acceptDate(alice, dateId);
  const accB = await h.api.app.inject({
    method: "POST",
    url: `/v1/dates/${dateId}/accept`,
    headers: { [DEV_CALLER_HEADER]: counterpartId },
  });
  expect(accB.statusCode).toBe(200);

  await aliceClient.createPayment(alice, dateId);
  const payB = await h.api.app.inject({
    method: "POST",
    url: `/v1/dates/${dateId}/payment`,
    headers: { [DEV_CALLER_HEADER]: counterpartId },
  });
  expect(payB.statusCode).toBe(200);

  for (const [idx, ord] of h.getOrdersForDate(dateId).entries()) {
    const body = JSON.stringify({
      event_id: `evt_latent_${tag}_${String(idx)}`,
      event_type: "payment.succeeded",
      provider_order_id: ord.providerOrderId,
      amount_minor: ord.amountMinor,
      currency: ord.currency,
      occurred_at: h.now().toISOString(),
    });
    const wh = await h.api.app.inject({
      method: "POST",
      url: `/v1/payments/webhook/${h.paymentProvider.name}`,
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(h.webhookSecret, body, h.now()),
      },
      payload: body,
    });
    expect(wh.statusCode).toBe(200);
  }

  const stage = await aliceClient.getDateStage(alice, dateId);
  expect(stage.dateState).toBe("CONFIRMED");
  await aliceClient.submitCheckin(alice, dateId, stage.checkinCode ?? "");
  const passB = await h.api.app.inject({
    method: "GET",
    url: `/v1/dates/${dateId}/checkin`,
    headers: { [DEV_CALLER_HEADER]: counterpartId },
  });
  const codeB = passB.json<{ checkin_code: string }>().checkin_code;
  const checkB = await h.api.app.inject({
    method: "POST",
    url: `/v1/dates/${dateId}/checkin`,
    headers: { [DEV_CALLER_HEADER]: counterpartId },
    payload: { code: codeB },
  });
  expect(checkB.statusCode).toBe(200);
  expect(h.getDate(dateId)?.record.state).toBe("REVEALED");
  h.endDateAndOpenFeedback(dateId);
}

describe("Round 4 Proof 1: misleading stated checklist vs. true latent soulmate discovery", () => {
  it("protects Alice from the anxious-avoidant checklist trap on Day 1 via the soulmate kernel + 3-round A2A counterfactual rehearsal", () => {
    const alice = person("11111111-1111-4111-8111-111111111111", ALICE_FACTS);
    const trapX = person(IDS.X, X_FACTS);
    const listenerY = person(IDS.Y, Y_FACTS);

    const outX = scoreSoulmatePair(alice, trapX);
    const outY = scoreSoulmatePair(alice, listenerY);
    expect(outX.eligible).toBe(true);
    expect(outY.eligible).toBe(true);
    if (!outX.eligible || !outY.eligible) throw new Error("expected eligible outcomes");

    // Kernel detects the warm_pursuer <-> slow_burn_guarded anxious-avoidant trap
    expect(outX.anxiousAvoidantTrap).toBe(true);
    expect(outY.anxiousAvoidantTrap).toBe(false);
    expect(outY.valuesConcordance).toBeGreaterThan(outX.valuesConcordance);
    expect(outY.dynamicComplementarity).toBeGreaterThan(outX.dynamicComplementarity);
    expect(outY.score).toBeGreaterThan(outX.score);

    // 3-round counterfactual micro-date rehearsal vetoes the trap and passes the secure listener
    const rehearsalX = rehearseMicroDateA2A("pair-alice-x", alice, trapX, 1_000);
    const rehearsalY = rehearseMicroDateA2A("pair-alice-y", alice, listenerY, 1_000);
    expect(rehearsalX.status).toBe("REJECT");
    expect(rehearsalX.chemistryArchetype).toBeNull();
    expect(rehearsalX.matchReasons).toEqual([]);
    expect(rehearsalY.status).toBe("PASS");
    expect(CHEMISTRY_ARCHETYPES).toContain(rehearsalY.chemistryArchetype);
    expect(rehearsalY.matchReasons).toHaveLength(3);
    expect(typeof rehearsalY.icebreakerQuestion).toBe("string");
  });

  it("learns from real post-date reflections over Mobile createHttpApi, triggers a bilingual Soul Mirror insight, ranks latent soulmate Z #1 above a 100% tag-clone, and surfaces archetype + match_reasons + icebreaker on home()", async () => {
    harness = await createFullStackHarness({
      env: "test",
      initialNow: new Date("2026-12-22T02:00:00Z"),
    });
    const h = harness;

    // Alice signs in through the real Mobile HTTP client
    const aliceClient = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
    }) as Required<MobileApi>;
    expect(await aliceClient.requestCode("13800010088")).toEqual({ ok: true });
    const otp = h.sentSms.find((s) => s.phoneE164 === "+8613800010088")?.code ?? "";
    const signIn = await aliceClient.signIn("13800010088", otp);
    expect(signIn.ok).toBe(true);
    if (!signIn.ok) throw new Error("Alice sign-in failed");
    const alice = signIn.session;
    for (const id of Object.values(IDS)) h.ensureUser(id);

    // Long-term memory vault seeded from her confirmed (misleading) stated checklist
    const prior = await h.agentMemory.initializeOrSyncFromProfile(
      alice.userId,
      ALICE_FACTS,
      [],
      h.now(),
    );
    const socialIdx = LATENT_AXES.indexOf("social_energy");
    expect(prior.statedMean[socialIdx]).toBeGreaterThanOrEqual(0.6); // wants a high-energy extrovert
    expect(prior.observationCount).toBe(0);
    expect(prior.divergenceInsight).toBeNull();

    const aliceLatent = encodePersonLatentVector(ALICE_FACTS);

    // Before learning: score the 100% tag-clone and the latent soulmate on the stated prior only
    const beforeClone = scoreSoulmatePair(
      person(alice.userId, ALICE_FACTS, prior),
      person(IDS.C, CLONE_FACTS),
    );
    const beforeZ = scoreSoulmatePair(
      person(alice.userId, ALICE_FACTS, prior),
      person(IDS.Z, Z_FACTS),
    );
    expect(beforeClone.eligible && beforeZ.eligible).toBe(true);
    if (!beforeClone.eligible || !beforeZ.eligible) throw new Error("expected eligible");

    // Date 1: surface-checklist extrovert S -> Alice reports "drained" and "no"
    const date1 = h.seedInvitedDate({
      userA: alice.userId,
      userB: IDS.S,
      latentVectorA: aliceLatent,
      latentVectorB: encodePersonLatentVector(S_FACTS),
    });
    await driveDateToFeedback(h, date1.id, alice, aliceClient, IDS.S, "s");
    const fb1 = await aliceClient.submitFeedback(alice, date1.id, {
      feltSafe: true,
      comfort: 2,
      wantsToContinue: false,
      decision: "no",
      energyAfter: "drained",
    });
    expect(["thanks", "closed"]).toContain(fb1.status);

    // Date 2: secure deep listener Y -> Alice reports "energized" + unexpected spark + "yes"
    const date2 = h.seedInvitedDate({
      userA: alice.userId,
      userB: IDS.Y,
      latentVectorA: aliceLatent,
      latentVectorB: encodePersonLatentVector(Y_FACTS),
    });
    await driveDateToFeedback(h, date2.id, alice, aliceClient, IDS.Y, "y");
    const fb2 = await aliceClient.submitFeedback(alice, date2.id, {
      feltSafe: true,
      comfort: 5,
      wantsToContinue: true,
      decision: "yes",
      energyAfter: "energized",
      feltUnexpectedSpark: true,
    });
    expect(["thanks", "mutual"]).toContain(fb2.status);

    // 8D Bayesian posterior shifted decisively away from the misleading stated prior
    const learned = h.agentMemory.peekPosterior(alice.userId);
    expect(learned).not.toBeNull();
    if (learned === null) throw new Error("posterior missing");
    expect(learned.observationCount).toBe(2);
    expect(learned.statedMean).toEqual(prior.statedMean);
    const socialShift =
      (learned.statedMean[socialIdx] ?? 0) - (learned.posteriorMean[socialIdx] ?? 0);
    expect(socialShift).toBeGreaterThanOrEqual(DIVERGENCE_THRESHOLD);
    for (let d = 0; d < 8; d += 1) {
      expect(learned.posteriorVariance[d] ?? 1).toBeLessThanOrEqual(
        prior.posteriorVariance[d] ?? 1,
      );
    }
    expect(learned.divergenceInsight).not.toBeNull();
    expect(learned.divergenceInsight).toMatch(/灵魂镜像/);
    expect(learned.divergenceInsight).toMatch(/\([A-Za-z].+\)/);

    // Episodic outcome memories are zero-PII (never reference the counterpart's identity)
    const episodic = h.agentMemory
      .peekMemories(alice.userId)
      .filter((m) => m.tier === "episodic_outcome");
    expect(episodic).toHaveLength(2);
    const memoryJson = JSON.stringify(episodic.map((m) => ({ s: m.summaryRedacted, a: m.axis })));
    for (const id of Object.values(IDS)) expect(memoryJson).not.toContain(id);

    // Mobile home() surfaces the Soul Mirror insight from long-term memory
    const homeAfterLearning = await aliceClient.home(alice);
    expect(homeAfterLearning.soulMirrorInsight).toBe(learned.divergenceInsight);

    // Ranking with the learned posterior: latent soulmate Z is #1, above the 100% tag-clone
    const aliceLearned = person(alice.userId, ALICE_FACTS, learned);
    const ranked = [
      { id: "Z", out: scoreSoulmatePair(aliceLearned, person(IDS.Z, Z_FACTS)) },
      { id: "C", out: scoreSoulmatePair(aliceLearned, person(IDS.C, CLONE_FACTS)) },
      { id: "S", out: scoreSoulmatePair(aliceLearned, person(IDS.S, S_FACTS)) },
      { id: "X", out: scoreSoulmatePair(aliceLearned, person(IDS.X, X_FACTS)) },
    ].sort((p, q) => q.out.score - p.out.score);
    expect(ranked[0]?.id).toBe("Z");

    const afterZ = ranked.find((r) => r.id === "Z")?.out;
    const afterClone = ranked.find((r) => r.id === "C")?.out;
    if (afterZ?.eligible !== true || afterClone?.eligible !== true)
      throw new Error("expected eligible");
    expect(afterZ.score).toBeGreaterThan(afterClone.score);
    expect(afterZ.latentPosteriorFit).toBeGreaterThan(afterClone.latentPosteriorFit);
    // Learning demoted the clone's latent fit and promoted Z's
    expect(afterClone.latentPosteriorFit).toBeLessThan(beforeClone.latentPosteriorFit);
    expect(afterZ.latentPosteriorFit).toBeGreaterThan(beforeZ.latentPosteriorFit);
    expect(["unexpected_soulmate", "complementary_spark"]).toContain(afterZ.chemistryArchetype);

    // 3-round counterfactual rehearsal with Z passes and yields zero-PII insights + icebreaker
    const rehearsalZ = rehearseMicroDateA2A(
      "pair-alice-z",
      aliceLearned,
      person(IDS.Z, Z_FACTS),
      2_000,
    );
    expect(rehearsalZ.status).toBe("PASS");
    expect(rehearsalZ.matchReasons).toHaveLength(3);
    const icebreaker = rehearsalZ.icebreakerQuestion ?? "";
    expect(icebreaker.trim().length).toBeGreaterThan(8);
    const archetype = rehearsalZ.chemistryArchetype;
    if (archetype === null) throw new Error("archetype missing");

    // Date 3 (Alice + Z) surfaces archetype + 3 match_reasons + icebreaker on Mobile home() / getDateStage()
    const date3 = h.seedInvitedDate({
      userA: alice.userId,
      userB: IDS.Z,
      latentVectorA: aliceLatent,
      latentVectorB: encodePersonLatentVector(Z_FACTS),
      matchReasons: rehearsalZ.matchReasons,
      chemistryArchetype: archetype,
      icebreakerQuestion: icebreaker,
    });
    const home3 = await aliceClient.home(alice);
    expect(home3.upcoming?.id).toBe(date3.id);
    expect(home3.upcoming?.chemistryArchetype).toBe(archetype);
    expect(home3.upcoming?.icebreakerQuestion).toBe(icebreaker);
    expect(home3.upcoming?.matchReasons).toEqual([...rehearsalZ.matchReasons]);
    expect(home3.upcoming?.isPublicSpace).toBe(true);
    expect(home3.upcoming?.safeHoursVerified).toBe(true);
    expect(home3.soulMirrorInsight).toBe(learned.divergenceInsight);

    const stage3 = await aliceClient.getDateStage(alice, date3.id);
    expect(stage3.chemistryArchetype).toBe(archetype);
    expect(stage3.icebreakerQuestion).toBe(icebreaker);
    expect(stage3.matchReasons).toHaveLength(3);

    const surfaced = JSON.stringify([
      home3.upcoming?.matchReasons,
      icebreaker,
      home3.soulMirrorInsight,
    ]);
    for (const id of [...Object.values(IDS), alice.userId]) expect(surfaced).not.toContain(id);
    expect(surfaced).not.toMatch(/1[3-9]\d{9}/);
  });
});
