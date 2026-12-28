import { afterEach, describe, expect, it } from "vitest";

import { IllegalTransition, createDate, transition } from "@serendipity/domain";
import {
  PAYMENT_LIFECYCLE,
  REFUND_LIFECYCLE,
  createHttpPaymentProvider,
  createSandboxPaymentProvider,
  decideRefundPolicy,
  idempotencyKey,
  signPaymentWebhook,
} from "@serendipity/payments";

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

describe("payment chaos, idempotency & refund policies", () => {
  it("computes deterministic, collision-isolated idempotency keys", () => {
    const k1 = idempotencyKey("date-101", "user-a", "create_order", 1);
    const k2 = idempotencyKey("date-101", "user-a", "create_order", 1);
    const kDifferentUser = idempotencyKey("date-101", "user-b", "create_order", 1);
    const kDifferentOp = idempotencyKey("date-101", "user-a", "refund", 1);
    const kDifferentVersion = idempotencyKey("date-101", "user-a", "create_order", 2);

    expect(k1).toBe(k2);
    expect(k1).toHaveLength(64);
    expect(new Set([k1, kDifferentUser, kDifferentOp, kDifferentVersion]).size).toBe(4);
  });

  it("sandbox payment returns the same providerOrderId across duplicate order retries and refuses prod/staging", async () => {
    expect(() =>
      createSandboxPaymentProvider({ env: "prod", secret: "not-allowed-in-prod" }),
    ).toThrow(/must not run in prod/);
    expect(() =>
      createSandboxPaymentProvider({ env: "staging", secret: "not-allowed-in-staging" }),
    ).toThrow(/must not run in staging/);

    const provider = createSandboxPaymentProvider({ env: "test", secret: "sandbox-secret" });
    const key = idempotencyKey("date-101", "user-a", "create_order");

    const first = await provider.createOrder({
      dateId: "date-101",
      userId: "user-a",
      amountMinor: 8800,
      currency: "CNY",
      idempotencyKey: key,
      description: "Serendipity AA",
    });
    const duplicate = await provider.createOrder({
      dateId: "date-101",
      userId: "user-a",
      amountMinor: 8800,
      currency: "CNY",
      idempotencyKey: key,
      description: "Serendipity AA",
    });

    expect(duplicate.providerOrderId).toBe(first.providerOrderId);

    const now = new Date("2026-11-20T12:00:00Z");
    const hook = provider.simulateWebhook(first.providerOrderId, "payment.succeeded", now);
    const event1 = provider.parseWebhook(hook.headers, hook.body, now);
    const event2 = provider.parseWebhook(hook.headers, hook.body, now);
    expect(event1.providerOrderId).toBe(first.providerOrderId);
    expect(event2.eventId).toBe(event1.eventId);
  });

  it("rejects out-of-order and illegal state transitions on PAYMENT_LIFECYCLE and REFUND_LIFECYCLE", () => {
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("PAYMENT_CREATED", "REQUIRES_ACTION");
    }).not.toThrow();
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("REQUIRES_ACTION", "PAID");
    }).not.toThrow();
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("PAID", "REFUNDED");
    }).not.toThrow();
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("PAID", "PARTIALLY_REFUNDED");
    }).not.toThrow();
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("REFUND_REQUESTED", "PARTIALLY_REFUNDED");
    }).not.toThrow();

    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("FAILED", "PAID");
    }).toThrow(IllegalTransition);
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("EXPIRED", "PAID");
    }).toThrow(IllegalTransition);
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("REFUNDED", "PAID");
    }).toThrow(IllegalTransition);
    expect(() => {
      PAYMENT_LIFECYCLE.assertCan("PAYMENT_CREATED", "REFUNDED");
    }).toThrow(IllegalTransition);

    expect(() => {
      REFUND_LIFECYCLE.assertCan("REQUESTED", "SUCCEEDED");
    }).not.toThrow();
    expect(() => {
      REFUND_LIFECYCLE.assertCan("REQUESTED", "PENDING");
    }).not.toThrow();
    expect(() => {
      REFUND_LIFECYCLE.assertCan("PENDING", "SUCCEEDED");
    }).not.toThrow();
    expect(() => {
      REFUND_LIFECYCLE.assertCan("SUCCEEDED", "FAILED");
    }).toThrow(IllegalTransition);
    expect(() => {
      REFUND_LIFECYCLE.assertCan("FAILED", "SUCCEEDED");
    }).toThrow(IllegalTransition);
  });

  it("enforces exact tiered cancellation and force-majeure refund policy boundaries", () => {
    const startsAt = new Date("2026-11-21T15:00:00Z");

    // 25h ahead -> 100%
    expect(
      decideRefundPolicy({
        amountMinor: 8801,
        startsAt,
        cancelledAt: new Date("2026-11-20T14:00:00Z"),
        reason: "user_cancel",
      }),
    ).toEqual({ refundMinor: 8801, percentage: 100, tier: "full_24h" });

    // Exactly 24h -> 50% (must be >24h for full refund)
    expect(
      decideRefundPolicy({
        amountMinor: 8801,
        startsAt,
        cancelledAt: new Date("2026-11-20T15:00:00Z"),
        reason: "user_cancel",
      }),
    ).toEqual({ refundMinor: 4400, percentage: 50, tier: "half_2h_to_24h" });

    // Exactly 2h -> 50%
    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-21T13:00:00Z"),
        reason: "user_cancel",
      }),
    ).toEqual({ refundMinor: 4400, percentage: 50, tier: "half_2h_to_24h" });

    // Under 2h -> 0%
    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-21T13:01:00Z"),
        reason: "user_cancel",
      }),
    ).toEqual({ refundMinor: 0, percentage: 0, tier: "none_under_2h" });

    // Force majeure / safety hold -> 100% even 1 minute before
    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-21T14:59:00Z"),
        reason: "venue_unavailable",
      }),
    ).toEqual({ refundMinor: 8800, percentage: 100, tier: "full_force_majeure" });

    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-21T14:59:00Z"),
        reason: "safety_hold",
      }),
    ).toEqual({ refundMinor: 8800, percentage: 100, tier: "full_force_majeure" });

    expect(() =>
      decideRefundPolicy({
        amountMinor: -100,
        startsAt,
        cancelledAt: startsAt,
        reason: "user_cancel",
      }),
    ).toThrow(/non-negative integer/);
  });

  it("handles duplicate webhook replays, unknown orders, and out-of-order failed/expired callbacks safely over HTTP", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/accept`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/accept`,
      headers: { [DEV_CALLER_HEADER]: BOB },
    });

    // Duplicate POST /payment reuses active order idempotently
    const create1 = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const create2 = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(create1.statusCode).toBe(200);
    expect(create2.statusCode).toBe(200);
    const ordA1 = create1.json<{ order: { id: string; provider_order_id: string } }>().order;
    const ordA2 = create2.json<{ order: { id: string; provider_order_id: string } }>().order;
    expect(ordA2.id).toBe(ordA1.id);
    expect(ordA2.provider_order_id).toBe(ordA1.provider_order_id);

    // Order fails first -> retry creates a fresh order (attempt #2)
    const failBody = JSON.stringify({
      event_id: "evt_chaos_fail_1",
      event_type: "payment.failed",
      provider_order_id: ordA1.provider_order_id,
      amount_minor: 8800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const failRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/payments/webhook/${h.paymentProvider.name}`,
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(h.webhookSecret, failBody, h.now()),
      },
      payload: failBody,
    });
    expect(failRes.statusCode).toBe(200);
    expect(failRes.json()).toMatchObject({ order_state: "FAILED" });

    const retryA = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const ordARetry = retryA.json<{ order: { id: string; provider_order_id: string } }>().order;
    expect(ordARetry.id).not.toBe(ordA1.id);
    expect(ordARetry.provider_order_id).not.toBe(ordA1.provider_order_id);

    // Validly signed webhook with mismatched amount_minor (1 vs 8800) must be rejected with 400 and never mark PAID
    const mismatchBody = JSON.stringify({
      event_id: "evt_chaos_amount_mismatch",
      event_type: "payment.succeeded",
      provider_order_id: ordARetry.provider_order_id,
      amount_minor: 1,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const mismatchRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/payments/webhook/${h.paymentProvider.name}`,
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(h.webhookSecret, mismatchBody, h.now()),
      },
      payload: mismatchBody,
    });
    expect(mismatchRes.statusCode).toBe(400);

    // Replay the exact same payment.succeeded webhook 4 times
    const succeedBody = JSON.stringify({
      event_id: "evt_chaos_succ_replay",
      event_type: "payment.succeeded",
      provider_order_id: ordARetry.provider_order_id,
      amount_minor: 8800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const succeedSig = signPaymentWebhook(h.webhookSecret, succeedBody, h.now());

    const firstDelivery = await h.api.app.inject({
      method: "POST",
      url: `/v1/payments/webhook/${h.paymentProvider.name}`,
      headers: { "content-type": "application/json", "x-signature": succeedSig },
      payload: succeedBody,
    });
    expect(firstDelivery.statusCode).toBe(200);
    expect(firstDelivery.json()).toEqual({
      status: "processed",
      date_state: "PAYMENT_PENDING",
      order_state: "PAID",
    });

    const revAfterFirst = h.getDate(seeded.id)?.record.revision;

    for (let i = 0; i < 3; i += 1) {
      const replay = await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: { "content-type": "application/json", "x-signature": succeedSig },
        payload: succeedBody,
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toEqual({ status: "duplicate" });
    }
    expect(h.getDate(seeded.id)?.record.revision).toBe(revAfterFirst);

    // Out-of-order late payment.expired arriving AFTER order is already PAID does not downgrade PAID
    const lateExpireBody = JSON.stringify({
      event_id: "evt_chaos_late_expired",
      event_type: "payment.expired",
      provider_order_id: ordARetry.provider_order_id,
      amount_minor: 8800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const lateExpireRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/payments/webhook/${h.paymentProvider.name}`,
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(h.webhookSecret, lateExpireBody, h.now()),
      },
      payload: lateExpireBody,
    });
    expect(lateExpireRes.statusCode).toBe(200);
    expect(lateExpireRes.json()).toMatchObject({ order_state: "PAID" });

    // Unknown order returns 404; unknown provider returns 404
    const unknownOrderBody = JSON.stringify({
      event_id: "evt_chaos_unknown_ord",
      event_type: "payment.succeeded",
      provider_order_id: "ord_does_not_exist_999",
      amount_minor: 8800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const unknownRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/payments/webhook/${h.paymentProvider.name}`,
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(h.webhookSecret, unknownOrderBody, h.now()),
      },
      payload: unknownOrderBody,
    });
    expect(unknownRes.statusCode).toBe(404);

    const wrongProviderRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/payments/webhook/unknown-gateway",
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(h.webhookSecret, unknownOrderBody, h.now()),
      },
      payload: unknownOrderBody,
    });
    expect(wrongProviderRes.statusCode).toBe(404);
  });

  it("never loses late funds: payment clearing after timeout moves EXPIRED date to CANCELLED_REFUND_PENDING", () => {
    let d = createDate();
    const sys = { kind: "system", source: "verifier" } as const;
    const booking = { kind: "system", source: "booking" } as const;
    const sched = { kind: "system", source: "scheduler" } as const;
    const pay = { kind: "system", source: "payments" } as const;

    const stepDate = (
      rec: typeof d,
      ev: Parameters<typeof transition>[1],
      act: Parameters<typeof transition>[2],
    ) => {
      const r = transition(rec, ev, act);
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error(r.error.message);
      return r.date;
    };

    d = stepDate(d, { type: "VERIFIER_PASSED" }, sys);
    d = stepDate(d, { type: "INVITES_SENT" }, booking);
    d = stepDate(d, { type: "PARTY_ACCEPTED", party: "A" }, { kind: "user", party: "A" });
    d = stepDate(d, { type: "PARTY_ACCEPTED", party: "B" }, { kind: "user", party: "B" });
    d = stepDate(d, { type: "PAYMENTS_OPENED" }, booking);
    d = stepDate(d, { type: "EXPIRE" }, sched);
    expect(d.state).toBe("EXPIRED");

    // Late gateway webhook settles Party A's charge after expiry -> must queue refund!
    d = stepDate(d, { type: "PARTY_PAID", party: "A" }, pay);
    expect(d.state).toBe("CANCELLED_REFUND_PENDING");
    expect(d.paid.A).toBe(true);
  });

  it("settles async PENDING refunds via refund.succeeded webhook, 50% partial refunds, and chargeback disputes", async () => {
    const webhookSecret = "async-pay-webhook-secret-at-least-32b";
    let ordCounter = 0;
    let refundCounter = 0;
    const asyncProvider = createHttpPaymentProvider({
      name: "async-gateway",
      endpoint: "https://async-pay.serendipity.test/v1",
      apiKey: "async-pay-key",
      webhookSecret,
      fetchImpl: (url) => {
        const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
        if (href.endsWith("/orders")) {
          ordCounter += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                provider_order_id: `async_ord_${String(ordCounter)}`,
                state: "REQUIRES_ACTION",
                checkout_url: `https://async-pay.serendipity.test/pay/${String(ordCounter)}`,
              }),
              { status: 201 },
            ),
          );
        }
        refundCounter += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              provider_refund_id: `async_ref_${String(refundCounter)}`,
              state: "PENDING",
              settled_at: null,
            }),
            { status: 201 },
          ),
        );
      },
    });

    const initialNow = new Date("2026-11-21T10:00:00Z");
    harness = await createFullStackHarness({
      env: "test",
      initialNow,
      paymentProvider: asyncProvider,
    });
    const h = harness;

    // Starts in 10 hours -> 50% partial refund tier (`half_2h_to_24h`)
    const seeded = h.seedInvitedDate({
      userA: ALICE,
      userB: BOB,
      startsAt: new Date(initialNow.getTime() + 10 * 3_600_000),
      amountMinor: 8_800,
    });

    for (const user of [ALICE, BOB]) {
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
    }

    const pA = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const pB = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: BOB },
    });
    const ordIdA = pA.json<{ order: { provider_order_id: string } }>().order.provider_order_id;
    const ordIdB = pB.json<{ order: { provider_order_id: string } }>().order.provider_order_id;

    for (const [idx, ordId] of [ordIdA, ordIdB].entries()) {
      const body = JSON.stringify({
        event_id: `evt_async_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ordId,
        amount_minor: 8_800,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      await h.api.app.inject({
        method: "POST",
        url: "/v1/payments/webhook/async-gateway",
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(webhookSecret, body, h.now()),
        },
        payload: body,
      });
    }

    expect(h.getDate(seeded.id)?.record.state).toBe("CONFIRMED");

    // Cancel 10h before start -> 50% refund (4400 minor), gateway returns PENDING -> CANCELLED_REFUND_PENDING
    const cancelRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/cancel`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json()).toEqual({
      date_state: "CANCELLED_REFUND_PENDING",
      refund_minor: 4_400,
      percentage: 50,
      tier: "half_2h_to_24h",
    });

    // Double cancellation is rejected cleanly with 409 conflict
    const cancelAgain = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/cancel`,
      headers: { [DEV_CALLER_HEADER]: BOB },
    });
    expect(cancelAgain.statusCode).toBe(409);

    // Async refund.succeeded webhooks settle both orders to PARTIALLY_REFUNDED and date to CLOSED
    for (const [idx, ordId] of [ordIdA, ordIdB].entries()) {
      const refBody = JSON.stringify({
        event_id: `evt_async_ref_done_${String(idx)}`,
        event_type: "refund.succeeded",
        provider_order_id: ordId,
        provider_refund_id: `async_ref_${String(idx + 1)}`,
        amount_minor: 4_400,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      const res = await h.api.app.inject({
        method: "POST",
        url: "/v1/payments/webhook/async-gateway",
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(webhookSecret, refBody, h.now()),
        },
        payload: refBody,
      });
      expect(res.statusCode).toBe(200);
    }

    const finalPayStatusA = await h.api.app.inject({
      method: "GET",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(finalPayStatusA.json()).toMatchObject({
      date_state: "CLOSED",
      order: { state: "PARTIALLY_REFUNDED" },
      refund: { amount_minor: 4_400, state: "SUCCEEDED" },
    });

    // Dispute webhook on a second confirmed date transitions order & date to DISPUTED
    const date2 = h.seedInvitedDate({ userA: ALICE, userB: BOB });
    for (const user of [ALICE, BOB]) {
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${date2.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
    }
    const d2OrderRes = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${date2.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const d2OrdId = d2OrderRes.json<{ order: { provider_order_id: string } }>().order
      .provider_order_id;
    const d2PaidBody = JSON.stringify({
      event_id: "evt_d2_paid_a",
      event_type: "payment.succeeded",
      provider_order_id: d2OrdId,
      amount_minor: 8_800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    await h.api.app.inject({
      method: "POST",
      url: "/v1/payments/webhook/async-gateway",
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(webhookSecret, d2PaidBody, h.now()),
      },
      payload: d2PaidBody,
    });

    const disputeBody = JSON.stringify({
      event_id: "evt_d2_dispute_a",
      event_type: "dispute.opened",
      provider_order_id: d2OrdId,
      amount_minor: 8_800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const disputeRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/payments/webhook/async-gateway",
      headers: {
        "content-type": "application/json",
        "x-signature": signPaymentWebhook(webhookSecret, disputeBody, h.now()),
      },
      payload: disputeBody,
    });
    expect(disputeRes.statusCode).toBe(200);
    expect(disputeRes.json()).toEqual({
      status: "processed",
      date_state: "DISPUTED",
      order_state: "DISPUTED",
    });
  });
});
