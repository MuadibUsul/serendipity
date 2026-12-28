import { afterEach, describe, expect, it } from "vitest";

import { PROTOCOL_VERSION, signalsFor, startNegotiation, step } from "@serendipity/a2a-protocol";
import { createLocalInterviewProvider } from "@serendipity/ai-adapters";
import { createDate, transition } from "@serendipity/domain";
import type { Actor, DateEvent, DateRecord } from "@serendipity/domain";
import { feedbackView, parseFeedback } from "@serendipity/feedback";
import { signCallback } from "@serendipity/identity";
import { decidePair, scorePair } from "@serendipity/matching";
import {
  createSandboxPaymentProvider,
  idempotencyKey,
  signPaymentWebhook,
} from "@serendipity/payments";
import {
  FACT_KEYS,
  NO_FACTS,
  applyProposals,
  confirmFact,
  missingRequired,
  snapshotOf,
} from "@serendipity/profile";
import type { Facts } from "@serendipity/profile";
import { dietaryNeedsOf, fairVenues, suitableVenues } from "@serendipity/venues";

import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { Session } from "../../apps/mobile/src/shell/state";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

function advance(record: DateRecord, event: DateEvent, actor: Actor): DateRecord {
  const result = transition(record, event, actor);
  if (!result.ok) {
    throw new Error(
      `transition failed (${event.type} in ${record.state}): ${result.error.message}`,
    );
  }
  return result.date;
}

async function runOnboarding(utterance: string, now: Date): Promise<Facts> {
  const ai = createLocalInterviewProvider();
  const started = await ai.startSession(NO_FACTS, "text");
  expect(started.complete).toBe(false);

  const reply = await ai.reply([], utterance, NO_FACTS);
  const applied = applyProposals(NO_FACTS, reply.proposals, now, new Set(["dietary_restrictions"]));
  let facts = applied.facts;

  for (const key of FACT_KEYS) {
    if (facts.has(key)) {
      const confirmed = confirmFact(facts, key, now, undefined, new Set(["dietary_restrictions"]));
      expect(confirmed.ok).toBe(true);
      if (confirmed.ok) facts = confirmed.facts;
    }
  }
  expect(missingRequired(facts)).toEqual([]);
  return facts;
}

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

describe("end-to-end commercial journey across domain engines and HTTP stack", () => {
  it("flows from AI interview to verified match, A2A negotiation, venue fairness, AA pay, check-in, and mutual feedback across pure domain engines", async () => {
    const now = new Date("2026-11-20T09:00:00Z");

    // 1. Both fictional users complete the onboarding AI interview & confirm facts.
    const factsA = await runOnboarding(
      "我在广州天河，希望认真寻找长期关系，周六下午有空，期待 24 到 32 岁，单次预算 200 元左右，不喝酒精、喜欢手冲咖啡和安静小馆",
      now,
    );
    const factsB = await runOnboarding(
      "我在广州越秀，期待长期稳定伴侣，周六下午可以见面，希望对方 25 到 34 岁，预算 300 元左右，喜欢咖啡和看展",
      now,
    );

    const snapshotA = snapshotOf(factsA);
    const snapshotB = snapshotOf(factsB);

    // 2. Hard-rule bilateral matching passes cleanly.
    const eligibility = decidePair(
      {
        id: "user-a",
        accountStatus: "active",
        identityEligible: true,
        age: 28,
        profileSnapshot: snapshotA,
        confirmedSelfTags: ["coffee", "quiet"],
        hasActiveDate: false,
        blockedIds: [],
      },
      {
        id: "user-b",
        accountStatus: "active",
        identityEligible: true,
        age: 27,
        profileSnapshot: snapshotB,
        confirmedSelfTags: ["coffee", "art"],
        hasActiveDate: false,
        blockedIds: [],
      },
      {
        dateLengthMinutes: 120,
        cheapestPackagePerPerson: { currency: "CNY", minor: 8_800 },
      },
    );
    expect(eligibility).toEqual({ pass: true });

    const ranked = scorePair(
      {
        userId: "user-a",
        self: { interests: ["coffee"], communication: ["balanced"], appearance: [] },
        seeking: { interests: [{ tag: "coffee", weight: 2 }], communication: [], appearance: [] },
      },
      {
        userId: "user-b",
        self: { interests: ["coffee", "art"], communication: ["balanced"], appearance: [] },
        seeking: { interests: [{ tag: "coffee", weight: 2 }], communication: [], appearance: [] },
      },
      { similarity: 0.85, recentExposures: { a: 0, b: 0 } },
    );
    expect(ranked.score).toBeGreaterThan(0.5);

    // 3. Signals & bounded A2A protocol negotiation reach PASS without exposing raw facts.
    const signals = signalsFor(
      { interests: ["coffee"], communication: ["balanced"], lifestyle: [] },
      {
        consented: true,
        facts: [{ kind: "interests", tags: ["coffee", "art"], visibility: "signal" }],
      },
    );
    expect(signals.interests).toBe("strong");

    const pairId = "11111111-1111-4111-8111-111111111111";
    let neg = startNegotiation(pairId, now.getTime());
    const askRes = step(neg, {
      type: "message",
      at: now.getTime() + 100,
      message: {
        protocol_version: PROTOCOL_VERSION,
        pair_id: pairId,
        side: "A",
        kind: "ask",
        topic: "date_style",
      },
    });
    expect(askRes.ok).toBe(true);
    neg = askRes.negotiation;

    const ansRes = step(neg, {
      type: "message",
      at: now.getTime() + 200,
      message: {
        protocol_version: PROTOCOL_VERSION,
        pair_id: pairId,
        side: "B",
        kind: "answer",
        topic: "date_style",
        level: "quiet",
      },
    });
    expect(ansRes.ok).toBe(true);
    neg = ansRes.negotiation;

    const propA = step(neg, {
      type: "message",
      at: now.getTime() + 300,
      message: {
        protocol_version: PROTOCOL_VERSION,
        pair_id: pairId,
        side: "A",
        kind: "propose",
        proposal: "PASS",
        reasons: ["signals_aligned"],
      },
    });
    expect(propA.ok).toBe(true);
    neg = propA.negotiation;

    const propB = step(neg, {
      type: "message",
      at: now.getTime() + 400,
      message: {
        protocol_version: PROTOCOL_VERSION,
        pair_id: pairId,
        side: "B",
        kind: "propose",
        proposal: "PASS",
        reasons: ["signals_aligned"],
      },
    });
    expect(propB.ok).toBe(true);
    expect(propB.negotiation.status).toBe("PASS");

    // 4. Venue selection filters dietary needs cleanly and ranks by fair commute.
    const needsA = dietaryNeedsOf(factsA, new Set(["dietary_restrictions"]));
    const needsB = dietaryNeedsOf(factsB, new Set(["dietary_restrictions"]));
    const allVenues = [
      { id: "v-bar", accommodates: [] },
      { id: "v-cafe-fair", accommodates: ["no_alcohol"] as const },
    ];
    const dietaryFit = suitableVenues(allVenues, [needsA, needsB]);
    expect(dietaryFit.map((v) => v.id)).toEqual(["v-cafe-fair"]);

    const fair = fairVenues(
      dietaryFit,
      { area: "GZ_TIANHE", maxCommuteMinutes: 40 },
      { area: "GZ_YUEXIU", maxCommuteMinutes: 40 },
      ranked.score,
      (_area, id) => (id === "v-cafe-fair" ? 20 : 50),
    );
    expect(fair[0]?.id).toBe("v-cafe-fair");

    // 5. Full Date state machine + Sandbox AA split payments + Reveal + Mutual-Yes Feedback.
    const payments = createSandboxPaymentProvider({ env: "test", secret: "e2e-pay-secret" });
    const dateId = "date-e2e-1";

    let date = createDate();
    date = advance(date, { type: "VERIFIER_PASSED" }, { kind: "system", source: "verifier" });
    date = advance(date, { type: "INVITES_SENT" }, { kind: "system", source: "booking" });
    date = advance(date, { type: "PARTY_ACCEPTED", party: "A" }, { kind: "user", party: "A" });
    date = advance(date, { type: "PARTY_ACCEPTED", party: "B" }, { kind: "user", party: "B" });
    expect(date.state).toBe("BOTH_ACCEPTED");

    date = advance(date, { type: "PAYMENTS_OPENED" }, { kind: "system", source: "booking" });

    const orderA = await payments.createOrder({
      dateId,
      userId: "user-a",
      amountMinor: 8_800,
      currency: "CNY",
      idempotencyKey: idempotencyKey(dateId, "user-a", "pay"),
      description: "E2E AA share A",
    });
    const orderB = await payments.createOrder({
      dateId,
      userId: "user-b",
      amountMinor: 8_800,
      currency: "CNY",
      idempotencyKey: idempotencyKey(dateId, "user-b", "pay"),
      description: "E2E AA share B",
    });
    const hookA = payments.simulateWebhook(orderA.providerOrderId, "payment.succeeded", now);
    const hookB = payments.simulateWebhook(orderB.providerOrderId, "payment.succeeded", now);
    expect(payments.parseWebhook(hookA.headers, hookA.body, now).eventType).toBe(
      "payment.succeeded",
    );
    expect(payments.parseWebhook(hookB.headers, hookB.body, now).eventType).toBe(
      "payment.succeeded",
    );

    date = advance(
      date,
      { type: "PARTY_PAID", party: "A" },
      { kind: "system", source: "payments" },
    );
    date = advance(
      date,
      { type: "PARTY_PAID", party: "B" },
      { kind: "system", source: "payments" },
    );
    date = advance(date, { type: "VENUE_CONFIRMED" }, { kind: "merchant" });
    date = advance(date, { type: "BOOKING_CONFIRMED" }, { kind: "system", source: "booking" });
    expect(date.state).toBe("CONFIRMED");

    date = advance(date, { type: "PARTY_CHECKED_IN", party: "A" }, { kind: "merchant" });
    date = advance(date, { type: "PARTY_CHECKED_IN", party: "B" }, { kind: "merchant" });
    date = advance(date, { type: "REVEAL" }, { kind: "merchant" });
    expect(date.state).toBe("REVEALED");

    date = advance(date, { type: "DATE_ENDED" }, { kind: "system", source: "scheduler" });
    date = advance(date, { type: "FEEDBACK_OPENED" }, { kind: "system", source: "scheduler" });
    expect(date.state).toBe("POST_DATE_FEEDBACK");

    const parsedA = parseFeedback({ felt_safe: true, comfort: 5, wants_to_continue: true });
    const parsedB = parseFeedback({ felt_safe: true, comfort: 4, wants_to_continue: true });
    expect(parsedA.ok && parsedB.ok).toBe(true);
    if (parsedA.ok && parsedB.ok) {
      const viewA = feedbackView(
        {
          dateStatus: date.state,
          dateEndedAt: now,
          mine: parsedA.answer,
          theirs: parsedB.answer,
        },
        new Date(now.getTime() + 60_000),
      );
      expect(viewA.status).toBe("mutual");
    }

    date = advance(date, { type: "FEEDBACK_CLOSED" }, { kind: "system", source: "scheduler" });
    expect(date.state).toBe("CLOSED");
  });

  it("drives the full HTTP + mobile client user journey: login -> voice/AI interview -> KYC -> invite -> AA payment -> venue check-in -> mutual feedback -> chat/cards/contact -> pause/resume -> privacy export/delete", async () => {
    harness = await createFullStackHarness({
      env: "prod",
      initialNow: new Date("2026-11-21T08:00:00Z"),
    });
    const h = harness;

    const sessionUpdates: (Session | null)[] = [];
    const aliceClient = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
      onSessionUpdated(updated) {
        sessionUpdates.push(updated);
      },
    });
    const bobUpdates: (Session | null)[] = [];
    const bobClient = createHttpApi("https://api.serendipity.test", {
      fetchImpl: h.fetchImpl,
      onSessionUpdated(updated) {
        bobUpdates.push(updated);
      },
    });

    // 1. SMS OTP sign-in for Alice and Bob
    const codeReqA = await aliceClient.requestCode("13800138001");
    expect(codeReqA).toEqual({ ok: true });
    const otpA = h.sentSms.find((s) => s.phoneE164 === "+8613800138001")?.code;
    expect(otpA).toMatch(/^\d{6}$/);

    const signInA = await aliceClient.signIn("13800138001", otpA ?? "");
    expect(signInA.ok).toBe(true);
    if (!signInA.ok) throw new Error("Alice sign-in failed");
    let alice = signInA.session;

    const codeReqB = await bobClient.requestCode("13900139002");
    expect(codeReqB).toEqual({ ok: true });
    const otpB = h.sentSms.find((s) => s.phoneE164 === "+8613900139002")?.code;
    const signInB = await bobClient.signIn("13900139002", otpB ?? "");
    expect(signInB.ok).toBe(true);
    if (!signInB.ok) throw new Error("Bob sign-in failed");
    let bob = signInB.session;

    // Exercise 401 access-token expiry & automatic refresh-token rotation in mobile client
    h.advanceTimeMs(61 * 60_000);
    const refreshedHomeA = await aliceClient.home(alice);
    expect(refreshedHomeA.state).toBe("new");
    const rotatedAlice = sessionUpdates[sessionUpdates.length - 1] ?? null;
    expect(rotatedAlice).not.toBeNull();
    expect(rotatedAlice?.tokens?.accessToken).not.toBe(alice.tokens?.accessToken);
    if (rotatedAlice !== null) alice = rotatedAlice;

    await aliceClient.registerPushToken?.(alice, "ios", "apns-prod-token-alice-001");
    await bobClient.home(bob);
    const rotatedBob = bobUpdates[bobUpdates.length - 1] ?? null;
    if (rotatedBob !== null) bob = rotatedBob;

    // 2. Grant privacy consents for dietary restrictions, relationship chat & reveal cards
    for (const scope of ["dietary_restrictions", "relationship_chat", "relationship_reveal"]) {
      const cA = await aliceClient.setConsent?.(alice, scope, true);
      const cB = await bobClient.setConsent?.(bob, scope, true);
      expect(cA?.granted).toBe(true);
      expect(cB?.granted).toBe(true);
    }

    // 3. 18+ KYC identity verification via production signed HMAC webhook
    for (const [client, session] of [
      [aliceClient, alice],
      [bobClient, bob],
    ] as const) {
      const started = await client.startIdentityVerification?.(session);
      expect(started?.providerRef).toBeTruthy();
      const rawCallback = JSON.stringify({
        provider_ref: started?.providerRef,
        subject: session.userId,
        status: "verified",
        age_verified: true,
        real_person_verified: true,
        checked_at: h.now().toISOString(),
        expires_at: new Date(h.now().getTime() + 365 * 86_400_000).toISOString(),
        full_name: "测试用户（不应落库）",
        id_number: "440101199701011234",
      });
      const sig = signCallback(h.identitySecret, rawCallback, h.now());
      const hookRes = await h.api.app.inject({
        method: "POST",
        url: "/v1/identity/webhook",
        headers: {
          "content-type": "application/json",
          "x-signature": sig,
        },
        payload: rawCallback,
      });
      expect(hookRes.statusCode).toBe(200);
      expect(hookRes.json()).toEqual({ outcome: "recorded" });
    }

    // 4. Voice interview offer + AI interview turns + profile confirmation & approval
    const voiceOffer = await aliceClient.createVoiceSession?.(alice);
    expect(voiceOffer).toMatchObject({
      supported: false,
      provider: "local-interviewer",
    });

    const utterA =
      "我在广州天河，希望认真寻找长期关系，周六下午有空，期待 24 到 32 岁，单次预算 200 元左右，不喝酒精、喜欢手冲咖啡和安静小馆";
    const utterB =
      "我在广州越秀，期待长期稳定伴侣，周六下午可以见面，希望对方 25 到 34 岁，预算 300 元左右，喜欢咖啡和看展";

    for (const [client, session, utter] of [
      [aliceClient, alice, utterA],
      [bobClient, bob, utterB],
    ] as const) {
      const ivStart = await client.startInterview?.(session, "voice");
      expect(ivStart?.mode).toBe("voice");
      expect(ivStart?.turns.length).toBeGreaterThanOrEqual(1);

      const ivTurn = await client.sendInterviewTurn?.(session, utter, "voice");
      expect(ivTurn?.appliedKeys.length).toBeGreaterThan(0);

      const prof = await client.getProfile?.(session);
      const draftFacts = prof?.draft?.facts ?? [];
      expect(draftFacts.length).toBeGreaterThan(0);

      const patches = draftFacts.map((f) => ({ key: f.key, confirm: true }));
      const patched = await client.patchProfileFacts?.(session, patches);
      expect(patched?.missingRequired).toEqual([]);

      const approved = await client.approveProfile?.(session);
      expect(approved?.approved?.state).toBe("approved");
    }

    expect((await aliceClient.home(alice)).state).toBe("matching");
    expect((await bobClient.home(bob)).state).toBe("matching");

    // 5. Seed matched date invitation & accept from both sides
    const seeded = h.seedInvitedDate({
      userA: alice.userId,
      userB: bob.userId,
      amountMinor: 8_800,
    });

    const homeInvitedA = await aliceClient.home(alice);
    expect(homeInvitedA.state).toBe("booked");
    expect(homeInvitedA.upcoming?.id).toBe(seeded.id);

    const stageAfterAcceptA = await aliceClient.acceptDate?.(alice, seeded.id);
    expect(stageAfterAcceptA?.invitationStatus).toBe("accepted");

    const stageAfterAcceptB = await bobClient.acceptDate?.(bob, seeded.id);
    expect(stageAfterAcceptB?.dateState).toBe("BOTH_ACCEPTED");

    // 6. Per-person AA payment order creation & signed payment webhook settlement
    const payOrderA = await aliceClient.createPayment?.(alice, seeded.id);
    const payOrderB = await bobClient.createPayment?.(bob, seeded.id);
    expect(payOrderA?.mode).toBe("paid");
    expect(payOrderB?.mode).toBe("paid");
    expect(payOrderA?.checkoutUrl).toContain("https://pay.serendipity.test/checkout/");

    const statusPayA = await h.api.app.inject({
      method: "GET",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { authorization: `Bearer ${alice.tokens?.accessToken ?? ""}` },
    });
    const statusPayB = await h.api.app.inject({
      method: "GET",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { authorization: `Bearer ${bob.tokens?.accessToken ?? ""}` },
    });
    const providerOrderA = statusPayA.json<{ order: { provider_order_id: string } }>().order
      .provider_order_id;
    const providerOrderB = statusPayB.json<{ order: { provider_order_id: string } }>().order
      .provider_order_id;

    for (const [idx, ordId] of [providerOrderA, providerOrderB].entries()) {
      const payload = JSON.stringify({
        event_id: `evt_e2e_pay_${String(idx + 1)}`,
        event_type: "payment.succeeded",
        provider_order_id: ordId,
        amount_minor: 8_800,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      const sig = signPaymentWebhook(h.webhookSecret, payload, h.now());
      const res = await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: { "content-type": "application/json", "x-signature": sig },
        payload,
      });
      expect(res.statusCode).toBe(200);
    }

    const stageConfirmedA = await aliceClient.getDateStage?.(alice, seeded.id);
    expect(stageConfirmedA?.dateState).toBe("CONFIRMED");
    expect(stageConfirmedA?.checkinCode).toMatch(/^\d{6}$/);

    // 7. Venue check-in: Alice first (CHECKIN_PARTIAL), then Bob (REVEALED)
    const stageConfirmedB = await bobClient.getDateStage?.(bob, seeded.id);
    const checkinA = await aliceClient.submitCheckin?.(
      alice,
      seeded.id,
      stageConfirmedA?.checkinCode ?? "",
    );
    expect(checkinA).toMatchObject({
      dateState: "CHECKIN_PARTIAL",
      myCheckedIn: true,
      bothCheckedIn: false,
      revealed: false,
    });

    const checkinB = await bobClient.submitCheckin?.(
      bob,
      seeded.id,
      stageConfirmedB?.checkinCode ?? "",
    );
    expect(checkinB).toMatchObject({
      dateState: "REVEALED",
      myCheckedIn: true,
      bothCheckedIn: true,
      revealed: true,
    });

    // 8. Date ends -> mutual-yes feedback opens relationship
    h.endDateAndOpenFeedback(seeded.id);
    const homeFeedbackA = await aliceClient.home(alice);
    expect(homeFeedbackA.pendingFeedback?.dateId).toBe(seeded.id);

    const fbA = await aliceClient.submitFeedback?.(alice, seeded.id, {
      feltSafe: true,
      comfort: 5,
      wantsToContinue: true,
    });
    expect(fbA?.status).toBe("thanks");

    const fbB = await bobClient.submitFeedback?.(bob, seeded.id, {
      feltSafe: true,
      comfort: 5,
      wantsToContinue: true,
    });
    expect(fbB?.status).toBe("mutual");

    // 9. Post-date relationship chat, daily reveal card flip, and mutual contact card swap
    const homeRelA = await aliceClient.home(alice);
    expect(homeRelA.state).toBe("in_relationship");
    const relId = homeRelA.relationships[0]?.id;
    expect(relId).toBeTruthy();
    if (relId === undefined) throw new Error("missing relationship");

    const sentMsg = await aliceClient.sendMessage?.(alice, relId, "很高兴今天在天河喝手冲咖啡！");
    expect(sentMsg?.mine).toBe(true);

    const bobMsgs = await bobClient.listMessages?.(bob, relId);
    expect(bobMsgs).toHaveLength(1);
    expect(bobMsgs?.[0]).toMatchObject({
      mine: false,
      body: "很高兴今天在天河喝手冲咖啡！",
    });

    const cardsBefore = await aliceClient.getCards?.(alice, relId);
    expect(cardsBefore?.status).toBe("open");
    expect(cardsBefore?.canFlip).toBe(true);
    const firstPile = cardsBefore?.faceDown[0];
    expect(firstPile).toBeDefined();
    if (firstPile !== undefined) {
      const flipped = await aliceClient.flipCard?.(alice, relId, firstPile.category);
      expect(flipped?.category).toBe(firstPile.category);
      const cardsAfter = await aliceClient.getCards?.(alice, relId);
      expect(cardsAfter?.seen).toHaveLength(1);
      // Daily limit prevents flipping a second card on the same day
      expect(cardsAfter?.canFlip).toBe(false);
    }

    // Contact card swap: Alice offers, withdraws, re-offers; Bob cannot see until Bob also offers
    await aliceClient.offerContact?.(alice, relId, { kind: "wechat", value: "alice_wx_2026" });
    const bobBeforeOffer = await h.api.app.inject({
      method: "GET",
      url: `/v1/relationships/${relId}/contact`,
      headers: { authorization: `Bearer ${bob.tokens?.accessToken ?? ""}` },
    });
    expect(bobBeforeOffer.json()).toEqual({ status: "invited" });
    expect(JSON.stringify(bobBeforeOffer.json())).not.toContain("alice_wx_2026");

    await aliceClient.withdrawContact?.(alice, relId);
    await aliceClient.offerContact?.(alice, relId, { kind: "wechat", value: "alice_wx_final" });
    const swapped = await bobClient.offerContact?.(bob, relId, {
      kind: "wechat",
      value: "bob_wx_final",
    });
    expect(swapped).toEqual({
      status: "swapped",
      mine: { kind: "wechat", value: "bob_wx_final" },
      theirs: { kind: "wechat", value: "alice_wx_final" },
    });

    // 10. Pause and resume matching
    const pausedMe = await aliceClient.setMatchingPaused(alice, true);
    expect(pausedMe.matchingPaused).toBe(true);
    const resumeStatus = await aliceClient.getResumeStatus?.(alice);
    expect(resumeStatus?.status).toBe("paused");
    const resumedMe = await aliceClient.resumeMatching?.(alice);
    expect(resumedMe?.matchingPaused).toBe(false);

    // 11. Personal data export (strict self-only boundary) & account deletion lifecycle
    await bobClient.sendMessage?.(bob, relId, "这是 Bob 的私密回复，不应出现在 Alice 导出中");
    const exportedA = await aliceClient.exportMyData?.(alice);
    expect(exportedA?.["schemaVersion"]).toBe(1);
    const exportJson = JSON.stringify(exportedA);
    expect(exportJson).toContain("很高兴今天在天河喝手冲咖啡！");
    expect(exportJson).toContain("alice_wx_final");
    expect(exportJson).not.toContain("这是 Bob 的私密回复");
    expect(exportJson).not.toContain("bob_wx_final");
    expect(exportJson).not.toContain(bob.userId);

    const delReceipt = await aliceClient.requestDeletion?.(alice);
    expect(delReceipt?.status).toBe("requested");
    const delPoll = await aliceClient.getDeletionStatus?.(alice);
    expect(delPoll?.id).toBe(delReceipt?.id);

    const finalized = await h.processPendingDeletions();
    expect(finalized[0]?.status).toBe("completed");

    // Deleted account's sessions are revoked immediately
    const postDeleteRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/home",
      headers: { authorization: `Bearer ${alice.tokens?.accessToken ?? ""}` },
    });
    expect(postDeleteRes.statusCode).toBe(401);

    await bobClient.logout?.(bob);
  });
});
