import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { DATE_STATES, createDate, mayDispatch, transition } from "@serendipity/domain";
import type {
  Actor,
  DateEvent,
  DateRecord,
  DateState,
  MoneyResolution,
  Party,
  SafetyResolution,
  SystemSource,
} from "@serendipity/domain";
import {
  PAYMENT_LIFECYCLE,
  REFUND_LIFECYCLE,
  createHttpPaymentProvider,
  decideRefundPolicy,
  idempotencyKey,
  signPaymentWebhook,
} from "@serendipity/payments";
import type { RefundReason, WebhookEventType } from "@serendipity/payments";

import { DEV_CALLER_HEADER } from "../../services/api/src/callers.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";

const partyArb: fc.Arbitrary<Party> = fc.constantFrom("A", "B");
const systemSourceArb: fc.Arbitrary<SystemSource> = fc.constantFrom(
  "verifier",
  "booking",
  "payments",
  "scheduler",
  "risk",
);
const moneyResArb: fc.Arbitrary<MoneyResolution> = fc.constantFrom(
  "refund",
  "partial_refund",
  "no_refund",
);
const safetyResArb: fc.Arbitrary<SafetyResolution> = fc.constantFrom(
  "resume",
  "cancel",
  "partial_refund",
  "close",
);

const actorArb: fc.Arbitrary<Actor> = fc.oneof(
  partyArb.map((party): Actor => ({ kind: "user", party })),
  fc.constant<Actor>({ kind: "merchant" }),
  fc
    .constantFrom("ops" as const, "safety" as const)
    .map((role): Actor => ({ kind: "staff", role })),
  systemSourceArb.map((source): Actor => ({ kind: "system", source })),
  fc.constant<Actor>({ kind: "agent" }),
);

const dateEventArb: fc.Arbitrary<DateEvent> = fc.oneof(
  fc.constant<DateEvent>({ type: "VERIFIER_PASSED" }),
  fc.constant<DateEvent>({ type: "VERIFIER_REJECTED" }),
  fc.constant<DateEvent>({ type: "INVITES_SENT" }),
  fc.boolean().map((paidBooking): DateEvent => ({ type: "MATCH_ARRANGED", paidBooking })),
  partyArb.map((party): DateEvent => ({ type: "PARTY_ACCEPTED", party })),
  fc.constant<DateEvent>({ type: "PAYMENTS_OPENED" }),
  partyArb.map((party): DateEvent => ({ type: "PARTY_PAID", party })),
  fc.constant<DateEvent>({ type: "VENUE_CONFIRMED" }),
  fc.constant<DateEvent>({ type: "VENUE_FAILED" }),
  fc.constant<DateEvent>({ type: "BOOKING_CONFIRMED" }),
  partyArb.map((party): DateEvent => ({ type: "PARTY_CHECKED_IN", party })),
  fc.constant<DateEvent>({ type: "REVEAL" }),
  fc.constant<DateEvent>({ type: "DATE_ENDED" }),
  fc.constant<DateEvent>({ type: "FEEDBACK_OPENED" }),
  fc.constant<DateEvent>({ type: "FEEDBACK_CLOSED" }),
  fc.constant<DateEvent>({ type: "EXPIRE" }),
  fc.constant<DateEvent>({ type: "CANCEL" }),
  fc.constant<DateEvent>({ type: "NO_SHOW_REPORTED" }),
  fc.constant<DateEvent>({ type: "SAFETY_HOLD_PLACED" }),
  safetyResArb.map((resolution): DateEvent => ({ type: "SAFETY_RESOLVED", resolution })),
  moneyResArb.map((resolution): DateEvent => ({ type: "REVIEW_RESOLVED", resolution })),
  fc.constant<DateEvent>({ type: "DISPUTE_OPENED" }),
  moneyResArb.map((resolution): DateEvent => ({ type: "DISPUTE_RESOLVED", resolution })),
  fc.constant<DateEvent>({ type: "REFUND_SETTLED" }),
);

function validActorFor(event: DateEvent): Actor {
  switch (event.type) {
    case "VERIFIER_PASSED":
    case "VERIFIER_REJECTED":
      return { kind: "system", source: "verifier" };
    case "MATCH_ARRANGED":
    case "INVITES_SENT":
    case "PAYMENTS_OPENED":
    case "BOOKING_CONFIRMED":
      return { kind: "system", source: "booking" };
    case "PARTY_ACCEPTED":
      return { kind: "user", party: event.party };
    case "PARTY_PAID":
    case "REFUND_SETTLED":
      return { kind: "system", source: "payments" };
    case "VENUE_CONFIRMED":
    case "VENUE_FAILED":
    case "PARTY_CHECKED_IN":
    case "REVEAL":
      return { kind: "merchant" };
    case "DATE_ENDED":
    case "NO_SHOW_REPORTED":
    case "FEEDBACK_OPENED":
    case "FEEDBACK_CLOSED":
    case "EXPIRE":
      return { kind: "system", source: "scheduler" };
    case "CANCEL":
      return { kind: "user", party: "A" };
    case "SAFETY_HOLD_PLACED":
    case "SAFETY_RESOLVED":
      return { kind: "staff", role: "safety" };
    case "REVIEW_RESOLVED":
    case "DISPUTE_RESOLVED":
    case "DISPUTE_OPENED":
      return { kind: "staff", role: "ops" };
  }
}

const BOTH_PAID_STATES = new Set<DateState>([
  "BOTH_PAID",
  "VENUE_RESERVED",
  "CONFIRMED",
  "VENUE_UNAVAILABLE",
  "CHECKIN_PARTIAL",
  "BOTH_CHECKED_IN",
  "REVEALED",
  "COMPLETED",
  "POST_DATE_FEEDBACK",
  "NO_SHOW_UNDER_REVIEW",
]);

const VENUE_CONFIRMED_STATES = new Set<DateState>([
  "VENUE_RESERVED",
  "CONFIRMED",
  "CHECKIN_PARTIAL",
  "BOTH_CHECKED_IN",
  "REVEALED",
  "COMPLETED",
  "POST_DATE_FEEDBACK",
  "NO_SHOW_UNDER_REVIEW",
]);

const REVEALED_OR_BEYOND_STATES = new Set<DateState>([
  "BOTH_CHECKED_IN",
  "REVEALED",
  "COMPLETED",
  "POST_DATE_FEEDBACK",
]);

function assertDateInvariants(record: DateRecord, arrangement?: "free" | "paid"): void {
  expect(DATE_STATES).toContain(record.state);
  expect(Number.isInteger(record.revision)).toBe(true);
  expect(record.revision).toBeGreaterThanOrEqual(0);

  // Track the successful booking event independently of the flags under test.
  if (arrangement !== undefined) {
    expect(record.accepted).toEqual({ A: false, B: false });
    expect(record.paymentsOpened).toBe(arrangement === "paid");
    if (arrangement === "free") {
      expect(record.paid).toEqual({ A: false, B: false });
      expect(record.venueConfirmed).toBe(false);
      expect([
        "BOTH_PAID",
        "VENUE_RESERVED",
        "PAYMENT_PENDING",
        "CANCELLED_REFUND_PENDING",
      ]).not.toContain(record.state);
    }
  }
  // Money & payment-gate invariants:
  if (record.paid.A || record.paid.B) {
    expect(record.paymentsOpened).toBe(true);
    if (!arrangement) expect(record.accepted.A && record.accepted.B).toBe(true);
    // Once any money is captured, the date can never rest in EXPIRED or CANCELLED_BEFORE_PAYMENT
    // (must route to CANCELLED_REFUND_PENDING so money is never stranded).
    expect(record.state).not.toBe("EXPIRED");
    expect(record.state).not.toBe("CANCELLED_BEFORE_PAYMENT");
  }

  if (record.paymentsOpened && !arrangement) {
    expect(record.accepted.A && record.accepted.B).toBe(true);
  }

  if (BOTH_PAID_STATES.has(record.state) && arrangement !== "free") {
    if (!arrangement) expect(record.accepted).toEqual({ A: true, B: true });
    expect(record.paymentsOpened).toBe(true);
    expect(record.paid).toEqual({ A: true, B: true });
  }

  if (VENUE_CONFIRMED_STATES.has(record.state) && arrangement !== "free") {
    expect(record.venueConfirmed).toBe(true);
  }

  if (record.state === "CHECKIN_PARTIAL") {
    expect(record.checkedIn.A || record.checkedIn.B).toBe(true);
    expect(record.checkedIn.A && record.checkedIn.B).toBe(false);
  }

  if (REVEALED_OR_BEYOND_STATES.has(record.state)) {
    expect(record.checkedIn).toEqual({ A: true, B: true });
  }

  if (record.state === "DISPUTED") {
    expect(record.paid.A || record.paid.B).toBe(true);
  }

  if (record.state === "SAFETY_HOLD") {
    expect(record.heldFrom).not.toBeNull();
    expect(record.heldFrom).not.toBe("SAFETY_HOLD");
  } else {
    expect(record.heldFrom).toBeNull();
  }
}

describe("property-based fuzzing: date state machine & payment/refund invariants", () => {
  it("preserves purity, ADR-003 agent prohibition, revision monotonicity, and money/reveal guards across arbitrary event-actor sequences", () => {
    const stepArb = fc.tuple(dateEventArb, fc.boolean(), actorArb);

    fc.assert(
      fc.property(fc.array(stepArb, { minLength: 1, maxLength: 50 }), (steps) => {
        let current = createDate();
        let arrangement: "free" | "paid" | undefined;
        assertDateInvariants(current);

        for (const [event, useAuthorizedActor, randomActor] of steps) {
          const actor = useAuthorizedActor ? validActorFor(event) : randomActor;
          const snapshotBefore = structuredClone(current);

          const result = transition(current, event, actor);

          // Pure & non-mutating
          expect(current).toEqual(snapshotBefore);

          // ADR-003: AI/agent actors may never authorize any state transition
          if (actor.kind === "agent") {
            expect(mayDispatch(actor, event)).toBe(false);
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.error.code).toBe("FORBIDDEN_ACTOR");
            }
          }

          // Party A may never accept on behalf of Party B and vice versa
          if (
            event.type === "PARTY_ACCEPTED" &&
            actor.kind === "user" &&
            actor.party !== event.party
          ) {
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.error.code).toBe("FORBIDDEN_ACTOR");
            }
          }

          if (result.ok) {
            if (result.changed) {
              expect(result.date.revision).toBe(current.revision + 1);
            } else {
              expect(result.date).toBe(current);
              expect(result.date.revision).toBe(current.revision);
            }
            // Monotonicity of bilateral acceptance and payment facts: once recorded, never erased
            if (current.accepted.A) expect(result.date.accepted.A).toBe(true);
            if (current.accepted.B) expect(result.date.accepted.B).toBe(true);
            if (current.paymentsOpened) expect(result.date.paymentsOpened).toBe(true);
            if (current.paid.A) expect(result.date.paid.A).toBe(true);
            if (current.paid.B) expect(result.date.paid.B).toBe(true);
            if (current.checkedIn.A) expect(result.date.checkedIn.A).toBe(true);
            if (current.checkedIn.B) expect(result.date.checkedIn.B).toBe(true);

            current = result.date;
            if (event.type === "MATCH_ARRANGED") arrangement = event.paidBooking ? "paid" : "free";
            assertDateInvariants(current, arrangement);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("enforces mathematical bounds, lead-time monotonicity, and force-majeure 100% guarantee in decideRefundPolicy", () => {
    const reasonArb: fc.Arbitrary<RefundReason> = fc.constantFrom(
      "user_cancel",
      "venue_unavailable",
      "safety_hold",
      "dispute_resolved",
      "expired",
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: -7 * 24 * 60, max: 30 * 24 * 60 }),
        fc.integer({ min: -7 * 24 * 60, max: 30 * 24 * 60 }),
        reasonArb,
        (amountMinor, leadMinutesA, leadMinutesB, reason) => {
          const startsAt = new Date("2026-12-01T12:00:00Z");
          const cancelledAtA = new Date(startsAt.getTime() - leadMinutesA * 60_000);
          const decision = decideRefundPolicy({
            amountMinor,
            startsAt,
            cancelledAt: cancelledAtA,
            reason,
          });

          // Never negative, never > 100%, always an integer minor unit
          expect(Number.isInteger(decision.refundMinor)).toBe(true);
          expect(decision.refundMinor).toBeGreaterThanOrEqual(0);
          expect(decision.refundMinor).toBeLessThanOrEqual(amountMinor);
          expect([0, 50, 100]).toContain(decision.percentage);

          if (reason === "venue_unavailable" || reason === "safety_hold") {
            expect(decision.refundMinor).toBe(amountMinor);
            expect(decision.percentage).toBe(100);
            expect(decision.tier).toBe("full_force_majeure");
          }

          // Lead-time monotonicity for user cancellations: cancelling earlier never refunds less
          const earlierLead = Math.max(leadMinutesA, leadMinutesB);
          const laterLead = Math.min(leadMinutesA, leadMinutesB);
          const dEarlier = decideRefundPolicy({
            amountMinor,
            startsAt,
            cancelledAt: new Date(startsAt.getTime() - earlierLead * 60_000),
            reason: "user_cancel",
          });
          const dLater = decideRefundPolicy({
            amountMinor,
            startsAt,
            cancelledAt: new Date(startsAt.getTime() - laterLead * 60_000),
            reason: "user_cancel",
          });
          expect(dEarlier.refundMinor).toBeGreaterThanOrEqual(dLater.refundMinor);
          expect(dEarlier.percentage).toBeGreaterThanOrEqual(dLater.percentage);
        },
      ),
      { numRuns: 400 },
    );
  });

  it("guarantees domain collision resistance and determinism in idempotencyKey and payment/refund lifecycles", () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.stringMatching(/^[a-z_]{3,24}$/),
        fc.integer({ min: 1, max: 1000 }),
        (dateId, userId, op, ver) => {
          const k1 = idempotencyKey(dateId, userId, op, ver);
          const k2 = idempotencyKey(dateId, userId, op, ver);
          const kNextVer = idempotencyKey(dateId, userId, op, ver + 1);
          expect(k1).toBe(k2);
          expect(k1).toMatch(/^[0-9a-f]{64}$/);
          expect(k1).not.toBe(kNextVer);
        },
      ),
      { numRuns: 250 },
    );

    // Terminal refund states never transition backward
    for (const target of ["REQUESTED", "PENDING", "SUCCEEDED", "FAILED"] as const) {
      expect(REFUND_LIFECYCLE.can("SUCCEEDED", target)).toBe(false);
      expect(REFUND_LIFECYCLE.can("FAILED", target)).toBe(false);
    }
    // Failed/expired/refunded payment orders can never resurrect to PAID
    for (const terminal of ["FAILED", "EXPIRED", "REFUNDED", "PARTIALLY_REFUNDED"] as const) {
      expect(PAYMENT_LIFECYCLE.can(terminal, "PAID")).toBe(false);
    }
  });

  it("never over-refunds >100% or confirms an unpaid/underpaid date under arbitrary HTTP webhook & cancel chaos sequences", async () => {
    type ChaosOp =
      | { readonly kind: "create_order"; readonly party: Party }
      | {
          readonly kind: "webhook";
          readonly party: Party;
          readonly eventType: WebhookEventType;
          readonly duplicateSlot: number;
          readonly amountKind: "exact" | "underpaid" | "overpaid";
          readonly currencyKind: "CNY" | "USD";
        }
      | { readonly kind: "cancel"; readonly party: Party; readonly leadHours: number };

    const opArb: fc.Arbitrary<ChaosOp> = fc.oneof(
      partyArb.map((party): ChaosOp => ({ kind: "create_order", party })),
      fc.record({
        kind: fc.constant("webhook" as const),
        party: partyArb,
        eventType: fc.constantFrom<WebhookEventType>(
          "payment.succeeded",
          "payment.failed",
          "payment.expired",
          "refund.succeeded",
          "dispute.opened",
        ),
        duplicateSlot: fc.integer({ min: 0, max: 5 }),
        amountKind: fc.constantFrom("exact" as const, "underpaid" as const, "overpaid" as const),
        currencyKind: fc.constantFrom("CNY" as const, "USD" as const),
      }),
      fc.record({
        kind: fc.constant("cancel" as const),
        party: partyArb,
        leadHours: fc.constantFrom(1, 3, 12, 30),
      }),
    );

    const webhookSecret = "fuzz-pay-webhook-secret-at-least-32-bytes";

    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.array(opArb, { minLength: 4, maxLength: 22 }),
        async (asyncRefundMode, ops) => {
          let ordSeq = 0;
          let refSeq = 0;
          const gatewayRefundCalls = new Map<string, number>();

          const provider = createHttpPaymentProvider({
            name: "fuzz-gateway",
            endpoint: "https://fuzz-pay.serendipity.test/v1",
            apiKey: "fuzz-pay-key",
            webhookSecret,
            fetchImpl: (url, init) => {
              const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
              if (href.endsWith("/orders")) {
                ordSeq += 1;
                const ordId = `fuzz_ord_${String(ordSeq)}`;
                return Promise.resolve(
                  new Response(
                    JSON.stringify({
                      provider_order_id: ordId,
                      state: "REQUIRES_ACTION",
                      checkout_url: `https://fuzz-pay.serendipity.test/pay/${ordId}`,
                    }),
                    { status: 201 },
                  ),
                );
              }
              const parsed =
                typeof init?.body === "string"
                  ? (JSON.parse(init.body) as {
                      provider_order_id?: string;
                      amount_minor?: number;
                    })
                  : {};
              const pOrdId = parsed.provider_order_id ?? "unknown";
              const amt = parsed.amount_minor ?? 0;
              gatewayRefundCalls.set(pOrdId, (gatewayRefundCalls.get(pOrdId) ?? 0) + amt);
              refSeq += 1;
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    provider_refund_id: `fuzz_ref_${String(refSeq)}`,
                    state: asyncRefundMode ? "PENDING" : "SUCCEEDED",
                    settled_at: asyncRefundMode ? null : new Date().toISOString(),
                  }),
                  { status: 201 },
                ),
              );
            },
          });

          const initialNow = new Date("2026-11-21T10:00:00Z");
          const startsAt = new Date("2026-11-23T10:00:00Z");
          const h = await createFullStackHarness({
            env: "test",
            initialNow,
            paymentProvider: provider,
          });

          try {
            const quotedMinor = 8_800;
            const seeded = h.seedInvitedDate({
              userA: ALICE,
              userB: BOB,
              startsAt,
              amountMinor: quotedMinor,
            });

            // Both users accept so payment & webhook sequences can exercise full state space
            for (const user of [ALICE, BOB]) {
              const acc = await h.api.app.inject({
                method: "POST",
                url: `/v1/dates/${seeded.id}/accept`,
                headers: { [DEV_CALLER_HEADER]: user },
              });
              expect(acc.statusCode).toBe(200);
            }

            const latestProviderOrdId: Record<Party, string | null> = { A: null, B: null };
            const validPaidDelivered: Record<Party, boolean> = { A: false, B: false };

            for (const [idx, op] of ops.entries()) {
              const userId = op.party === "A" ? ALICE : BOB;

              if (op.kind === "create_order") {
                const res = await h.api.app.inject({
                  method: "POST",
                  url: `/v1/dates/${seeded.id}/payment`,
                  headers: { [DEV_CALLER_HEADER]: userId },
                });
                expect(res.statusCode).toBeLessThan(500);
                if (res.statusCode === 200) {
                  const body = res.json<{ order: { provider_order_id: string } }>();
                  latestProviderOrdId[op.party] = body.order.provider_order_id;
                }
              } else if (op.kind === "cancel") {
                h.setNow(new Date(startsAt.getTime() - op.leadHours * 3_600_000));
                const res = await h.api.app.inject({
                  method: "POST",
                  url: `/v1/dates/${seeded.id}/cancel`,
                  headers: { [DEV_CALLER_HEADER]: userId },
                });
                expect(res.statusCode).toBeLessThan(500);
              } else {
                const targetOrdId = latestProviderOrdId[op.party] ?? `fuzz_missing_${op.party}`;
                const amountMinor =
                  op.amountKind === "exact"
                    ? quotedMinor
                    : op.amountKind === "underpaid"
                      ? 1
                      : quotedMinor + 500;
                const eventId =
                  op.duplicateSlot === 0
                    ? `evt_unique_${String(idx)}`
                    : `evt_slot_${op.party}_${op.eventType}_${String(op.duplicateSlot)}`;

                // Track whether this webhook could legitimately mark the party PAID
                const matchingOrder = h
                  .getOrdersForDate(seeded.id)
                  .find((o) => o.providerOrderId === targetOrdId);
                const canLegitimatelySettlePaid =
                  op.eventType === "payment.succeeded" &&
                  op.amountKind === "exact" &&
                  op.currencyKind === "CNY" &&
                  matchingOrder !== undefined &&
                  (matchingOrder.state === "PAYMENT_CREATED" ||
                    matchingOrder.state === "REQUIRES_ACTION");

                const payload = JSON.stringify({
                  event_id: eventId,
                  event_type: op.eventType,
                  provider_order_id: targetOrdId,
                  ...(op.eventType === "refund.succeeded"
                    ? { provider_refund_id: `fuzz_ref_wh_${String(idx)}` }
                    : {}),
                  amount_minor: amountMinor,
                  currency: op.currencyKind,
                  occurred_at: h.now().toISOString(),
                });
                const res = await h.api.app.inject({
                  method: "POST",
                  url: "/v1/payments/webhook/fuzz-gateway",
                  headers: {
                    "content-type": "application/json",
                    "x-signature": signPaymentWebhook(webhookSecret, payload, h.now()),
                  },
                  payload,
                });
                expect(res.statusCode).toBeLessThan(500);

                if (canLegitimatelySettlePaid && res.statusCode === 200) {
                  const json = res.json<{ status?: string; order_state?: string }>();
                  if (json.status === "processed" && json.order_state === "PAID") {
                    validPaidDelivered[op.party] = true;
                  }
                }
              }

              // Assert invariants after EVERY single chaos step!
              const dateSnap = h.getDate(seeded.id);
              expect(dateSnap).toBeDefined();
              if (dateSnap === undefined) continue;
              assertDateInvariants(dateSnap.record);

              // Invariant A: Never CONFIRMED (or any BOTH_PAID state) unless BOTH parties had an
              // exact-amount, exact-currency payment.succeeded settled!
              if (BOTH_PAID_STATES.has(dateSnap.record.state)) {
                expect(validPaidDelivered.A).toBe(true);
                expect(validPaidDelivered.B).toBe(true);
              }

              // Invariant B: Conservation of money across all orders and refunds!
              const dateOrders = h.getOrdersForDate(seeded.id);
              const dateRefunds = h.getRefundsForDate(seeded.id);

              for (const u of [ALICE, BOB]) {
                const activeNonTerminal = dateOrders.filter(
                  (o) => o.userId === u && o.state !== "FAILED" && o.state !== "EXPIRED",
                );
                expect(activeNonTerminal.length).toBeLessThanOrEqual(1);
              }

              for (const ord of dateOrders) {
                const ordRefunds = dateRefunds.filter((r) => r.orderId === ord.id);
                const refundedMinor = ordRefunds.reduce((sum, r) => sum + r.amountMinor, 0);
                const gatewayMinor =
                  ord.providerOrderId === null
                    ? 0
                    : (gatewayRefundCalls.get(ord.providerOrderId) ?? 0);

                if (ord.paidAt === null) {
                  // Unpaid / underpaid order can NEVER receive a refund!
                  expect(ordRefunds).toHaveLength(0);
                  expect(gatewayMinor).toBe(0);
                } else {
                  // Paid order can NEVER be refunded > 100% of paid amountMinor!
                  expect(ord.amountMinor).toBe(quotedMinor);
                  expect(refundedMinor).toBeLessThanOrEqual(ord.amountMinor);
                  expect(gatewayMinor).toBeLessThanOrEqual(ord.amountMinor);
                  expect(ordRefunds.length).toBeLessThanOrEqual(1);
                }
              }
            }
          } finally {
            await h.close();
          }
        },
      ),
      { numRuns: 45 },
    );
  });
});
