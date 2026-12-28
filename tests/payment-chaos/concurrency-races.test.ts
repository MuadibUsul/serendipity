import { setTimeout as delay } from "node:timers/promises";

import { afterEach, describe, expect, it } from "vitest";

import { createHttpPaymentProvider, signPaymentWebhook } from "@serendipity/payments";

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

function createDelayedPaymentGateway(webhookSecret: string) {
  let orderCalls = 0;
  let refundCalls = 0;
  const refundedOrderIds: string[] = [];

  const provider = createHttpPaymentProvider({
    name: "race-gateway",
    endpoint: "https://race-pay.serendipity.test/v1",
    apiKey: "race-pay-key",
    webhookSecret,
    fetchImpl: async (url, init) => {
      // Inject realistic 2-8ms async network jitter to maximize interleaving across Promise.all
      await delay(2 + ((orderCalls + refundCalls) % 7));
      const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (href.endsWith("/orders")) {
        orderCalls += 1;
        const ordId = `race_ord_${String(orderCalls)}`;
        return new Response(
          JSON.stringify({
            provider_order_id: ordId,
            state: "REQUIRES_ACTION",
            checkout_url: `https://race-pay.serendipity.test/pay/${ordId}`,
          }),
          { status: 201 },
        );
      }
      refundCalls += 1;
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as { provider_order_id?: string })
          : {};
      if (body.provider_order_id !== undefined) {
        refundedOrderIds.push(body.provider_order_id);
      }
      return new Response(
        JSON.stringify({
          provider_refund_id: `race_ref_${String(refundCalls)}`,
          state: "SUCCEEDED",
          settled_at: new Date().toISOString(),
        }),
        { status: 201 },
      );
    },
  });

  return {
    provider,
    getOrderCalls: () => orderCalls,
    getRefundCalls: () => refundCalls,
    refundedOrderIds,
  };
}

describe("concurrency & race-condition bursts (Promise.all)", () => {
  it("resolves 20 simultaneous Party A + Party B accept requests deterministically to BOTH_ACCEPTED with zero 500s", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });
    const initialRev = seeded.record.revision;

    const burst = Array.from({ length: 20 }, (_, i) =>
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: i % 2 === 0 ? ALICE : BOB },
      }),
    );
    const responses = await Promise.all(burst);

    for (const res of responses) {
      expect(res.statusCode).toBe(200);
    }

    const updated = h.getDate(seeded.id);
    expect(updated?.record.state).toBe("BOTH_ACCEPTED");
    expect(updated?.record.accepted).toEqual({ A: true, B: true });
    // Exactly two state mutations occurred: first party accept -> second party accept
    expect(updated?.record.revision).toBe(initialRev + 2);
  });

  it("resolves simultaneous accept-vs-decline races cleanly without 500s or half-accepted leaks", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    const responses = await Promise.all([
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/decline`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/decline`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
    ]);

    for (const res of responses) {
      expect(res.statusCode).toBeLessThan(500);
    }
    // Decline by Party B always cancels the pre-payment invitation deterministically
    expect(h.getDate(seeded.id)?.record.state).toBe("CANCELLED_BEFORE_PAYMENT");
  });

  it("prevents duplicate payment order creation under 16 concurrent POST /payment bursts with async gateway latency", async () => {
    const webhookSecret = "race-payment-webhook-secret-at-least-32b";
    const gateway = createDelayedPaymentGateway(webhookSecret);
    harness = await createFullStackHarness({
      env: "test",
      paymentProvider: gateway.provider,
    });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    await Promise.all([
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
    ]);

    // 8 concurrent payment creations for Alice + 8 concurrent payment creations for Bob
    const paymentBurst = Array.from({ length: 16 }, (_, i) =>
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/payment`,
        headers: { [DEV_CALLER_HEADER]: i < 8 ? ALICE : BOB },
      }),
    );
    const responses = await Promise.all(paymentBurst);

    for (const res of responses) {
      expect(res.statusCode).toBe(200);
    }

    const aliceOrders = new Set(
      responses
        .slice(0, 8)
        .map((r) => r.json<{ order: { id: string; provider_order_id: string } }>().order.id),
    );
    const bobOrders = new Set(
      responses
        .slice(8)
        .map((r) => r.json<{ order: { id: string; provider_order_id: string } }>().order.id),
    );

    expect(aliceOrders.size).toBe(1);
    expect(bobOrders.size).toBe(1);
    expect(gateway.getOrderCalls()).toBe(2);
    expect(h.getOrdersForDate(seeded.id)).toHaveLength(2);
    expect(h.getDate(seeded.id)?.record.state).toBe("PAYMENT_PENDING");
  });

  it("handles 12 simultaneous Party A + Party B duplicate webhook settlements and 12 simultaneous venue check-ins (CONFIRMED -> CHECKIN_PARTIAL -> REVEALED)", async () => {
    const webhookSecret = "race-payment-webhook-secret-at-least-32b";
    const gateway = createDelayedPaymentGateway(webhookSecret);
    harness = await createFullStackHarness({
      env: "test",
      paymentProvider: gateway.provider,
    });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB, amountMinor: 8_800 });

    await Promise.all([
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
    ]);

    const [payA, payB] = await Promise.all([
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/payment`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/payment`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
    ]);
    const ordA = payA.json<{ order: { provider_order_id: string } }>().order.provider_order_id;
    const ordB = payB.json<{ order: { provider_order_id: string } }>().order.provider_order_id;

    const hookBodyA = JSON.stringify({
      event_id: "evt_race_paid_a",
      event_type: "payment.succeeded",
      provider_order_id: ordA,
      amount_minor: 8_800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const hookBodyB = JSON.stringify({
      event_id: "evt_race_paid_b",
      event_type: "payment.succeeded",
      provider_order_id: ordB,
      amount_minor: 8_800,
      currency: "CNY",
      occurred_at: h.now().toISOString(),
    });
    const sigA = signPaymentWebhook(webhookSecret, hookBodyA, h.now());
    const sigB = signPaymentWebhook(webhookSecret, hookBodyB, h.now());

    // Fire 6 duplicate webhooks for Alice + 6 duplicate webhooks for Bob simultaneously
    const webhookBurst = Array.from({ length: 12 }, (_, i) => {
      const isA = i % 2 === 0;
      return h.api.app.inject({
        method: "POST",
        url: "/v1/payments/webhook/race-gateway",
        headers: {
          "content-type": "application/json",
          "x-signature": isA ? sigA : sigB,
        },
        payload: isA ? hookBodyA : hookBodyB,
      });
    });
    const whResponses = await Promise.all(webhookBurst);
    for (const res of whResponses) {
      expect(res.statusCode).toBe(200);
    }
    const processedCount = whResponses.filter(
      (r) => r.json<{ status: string }>().status === "processed",
    ).length;
    const duplicateCount = whResponses.filter(
      (r) => r.json<{ status: string }>().status === "duplicate",
    ).length;
    expect(processedCount).toBe(2);
    expect(duplicateCount).toBe(10);
    expect(h.getDate(seeded.id)?.record.state).toBe("CONFIRMED");

    // Fetch each party's cryptographic check-in code
    const [passARes, passBRes] = await Promise.all([
      h.api.app.inject({
        method: "GET",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "GET",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
    ]);
    const codeA = passARes.json<{ checkin_code: string }>().checkin_code;
    const codeB = passBRes.json<{ checkin_code: string }>().checkin_code;

    // Fire 12 concurrent check-ins across Party A & Party B simultaneously
    // Exercises CONFIRMED -> CHECKIN_PARTIAL -> BOTH_CHECKED_IN -> REVEALED atomically!
    const checkinBurst = Array.from({ length: 12 }, (_, i) => {
      const isA = i % 2 === 0;
      return h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: isA ? ALICE : BOB },
        payload: { code: isA ? codeA : codeB, method: "qr" },
      });
    });
    const checkinResponses = await Promise.all(checkinBurst);
    for (const res of checkinResponses) {
      expect(res.statusCode).toBe(200);
    }

    const finalDate = h.getDate(seeded.id);
    expect(finalDate?.record.state).toBe("REVEALED");
    expect(finalDate?.record.checkedIn).toEqual({ A: true, B: true });
  });

  it("allows at most one winning cancellation and never double-refunds under 10 concurrent POST /cancel bursts", async () => {
    const webhookSecret = "race-payment-webhook-secret-at-least-32b";
    const gateway = createDelayedPaymentGateway(webhookSecret);
    const initialNow = new Date("2026-11-21T10:00:00Z");
    harness = await createFullStackHarness({
      env: "test",
      initialNow,
      paymentProvider: gateway.provider,
    });
    const h = harness;
    // Starts 48h in the future -> 100% refund tier
    const seeded = h.seedInvitedDate({
      userA: ALICE,
      userB: BOB,
      startsAt: new Date(initialNow.getTime() + 48 * 3_600_000),
      amountMinor: 8_800,
    });

    for (const user of [ALICE, BOB]) {
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
    }
    const payA = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const payB = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: BOB },
    });
    for (const [idx, res] of [payA, payB].entries()) {
      const ordId = res.json<{ order: { provider_order_id: string } }>().order.provider_order_id;
      const payload = JSON.stringify({
        event_id: `evt_cancel_race_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ordId,
        amount_minor: 8_800,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      await h.api.app.inject({
        method: "POST",
        url: "/v1/payments/webhook/race-gateway",
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(webhookSecret, payload, h.now()),
        },
        payload,
      });
    }
    expect(h.getDate(seeded.id)?.record.state).toBe("CONFIRMED");

    // 5 concurrent cancel requests from Alice + 5 concurrent cancel requests from Bob
    const cancelBurst = Array.from({ length: 10 }, (_, i) =>
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/cancel`,
        headers: { [DEV_CALLER_HEADER]: i % 2 === 0 ? ALICE : BOB },
      }),
    );
    const cancelResponses = await Promise.all(cancelBurst);

    const okResponses = cancelResponses.filter((r) => r.statusCode === 200);
    const conflictResponses = cancelResponses.filter((r) => r.statusCode === 409);

    expect(okResponses).toHaveLength(1);
    expect(conflictResponses).toHaveLength(9);
    // Gateway refunded Alice's order once and Bob's order once (2 total, never >2)
    expect(gateway.getRefundCalls()).toBe(2);
    expect(new Set(gateway.refundedOrderIds).size).toBe(2);
    expect(h.getRefundsForDate(seeded.id)).toHaveLength(2);
    expect(h.getDate(seeded.id)?.record.state).toBe("CLOSED");
  });

  it("maintains contact-swap atomicity and post-swap withdraw immutability under concurrent offer/withdraw bursts", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    for (const user of [ALICE, BOB]) {
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
    }
    const payA = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const payB = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/payment`,
      headers: { [DEV_CALLER_HEADER]: BOB },
    });
    for (const [idx, res] of [payA, payB].entries()) {
      const ordId = res.json<{ order: { provider_order_id: string } }>().order.provider_order_id;
      const hook = h.sandboxPayment?.simulateWebhook(ordId, "payment.succeeded", h.now());
      expect(hook).toBeDefined();
      await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: {
          "content-type": "application/json",
          "x-signature": hook?.headers["x-signature"] ?? "",
        },
        payload: hook?.body ?? "",
      });
      expect(idx).toBeGreaterThanOrEqual(0);
    }

    for (const user of [ALICE, BOB]) {
      const pass = await h.api.app.inject({
        method: "GET",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
      const code = pass.json<{ checkin_code: string }>().checkin_code;
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: user },
        payload: { code },
      });
    }

    h.endDateAndOpenFeedback(seeded.id);

    await Promise.all([
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/feedback`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
        payload: { felt_safe: true, comfort: 5, wants_to_continue: true },
      }),
      h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/feedback`,
        headers: { [DEV_CALLER_HEADER]: BOB },
        payload: { felt_safe: true, comfort: 5, wants_to_continue: true },
      }),
    ]);

    const relListRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/relationships",
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const rels = relListRes.json<{ relationships: { id: string }[] }>().relationships;
    expect(rels).toHaveLength(1);
    const relId = rels[0]?.id ?? "";

    // Phase 1: Alice offers & withdraws concurrently before Bob offers -> zero 500s, consistent view
    const singleSideBurst = await Promise.all([
      h.api.app.inject({
        method: "PUT",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
        payload: { kind: "wechat", value: "alice_wx_01" },
      }),
      h.api.app.inject({
        method: "DELETE",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "PUT",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
        payload: { kind: "wechat", value: "alice_wx_final" },
      }),
    ]);
    for (const res of singleSideBurst) {
      expect(res.statusCode).toBeLessThan(500);
    }

    // Phase 2: Alice & Bob both offer concurrently; once swapped, concurrent DELETE withdraws must be refused (409)
    const concurrentOfferBurst = await Promise.all([
      h.api.app.inject({
        method: "PUT",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
        payload: { kind: "wechat", value: "alice_wx_swap" },
      }),
      h.api.app.inject({
        method: "PUT",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: BOB },
        payload: { kind: "wechat", value: "bob_wx_swap" },
      }),
      h.api.app.inject({
        method: "PUT",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
        payload: { kind: "wechat", value: "alice_wx_swap" },
      }),
      h.api.app.inject({
        method: "PUT",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: BOB },
        payload: { kind: "wechat", value: "bob_wx_swap" },
      }),
    ]);
    for (const res of concurrentOfferBurst) {
      expect(res.statusCode).toBeLessThan(500);
    }

    const postSwapWithdrawBurst = await Promise.all([
      h.api.app.inject({
        method: "DELETE",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "DELETE",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
    ]);
    for (const res of postSwapWithdrawBurst) {
      expect(res.statusCode).toBe(409);
    }

    // Once swapped, both values remain permanently locked-in and visible to both parties
    const [viewA, viewB] = await Promise.all([
      h.api.app.inject({
        method: "GET",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: ALICE },
      }),
      h.api.app.inject({
        method: "GET",
        url: `/v1/relationships/${relId}/contact`,
        headers: { [DEV_CALLER_HEADER]: BOB },
      }),
    ]);
    expect(viewA.statusCode).toBe(200);
    expect(viewB.statusCode).toBe(200);
    expect(viewA.json()).toMatchObject({
      status: "swapped",
      mine: { kind: "wechat", value: "alice_wx_swap" },
      theirs: { kind: "wechat", value: "bob_wx_swap" },
    });
    expect(viewB.json()).toMatchObject({
      status: "swapped",
      mine: { kind: "wechat", value: "bob_wx_swap" },
      theirs: { kind: "wechat", value: "alice_wx_swap" },
    });
  });

  it("serializes 8 concurrent operator report-resolution requests cleanly (1 winner 200, 7 conflicts 409, zero 500s)", async () => {
    const OP_TOKEN_1 = "op_race_token_one_high_entropy_32_bytes_01";
    const OP_TOKEN_2 = "op_race_token_two_high_entropy_32_bytes_02";
    harness = await createFullStackHarness({
      env: "test",
      operatorTokens: [OP_TOKEN_1, OP_TOKEN_2],
    });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    const filed = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/report`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: { category: "harassment", details: "现场言语冒犯需要立刻处理" },
    });
    expect(filed.statusCode).toBe(202);
    const mineRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/me/reports",
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    const reportId = mineRes.json<{ reports: { id: string }[] }>().reports[0]?.id ?? "";
    expect(reportId).toBeTruthy();

    // 8 concurrent operators try to finalize-decide the exact same open safety report simultaneously
    const resolveBurst = Array.from({ length: 8 }, (_, idx) =>
      h.api.app.inject({
        method: "POST",
        url: `/v1/admin/reports/${reportId}/resolve`,
        headers: {
          authorization: `Bearer ${idx % 2 === 0 ? OP_TOKEN_1 : OP_TOKEN_2}`,
        },
        payload: {
          decision: idx % 2 === 0 ? "uphold" : "dismiss",
          reason: `并发审核工单决议记录 #${String(idx + 1)}`,
        },
      }),
    );
    const responses = await Promise.all(resolveBurst);

    for (const res of responses) {
      expect(res.statusCode).toBeLessThan(500);
    }
    const winners = responses.filter((r) => r.statusCode === 200);
    const conflicts = responses.filter((r) => r.statusCode === 409);

    expect(winners).toHaveLength(1);
    expect(conflicts).toHaveLength(7);

    const listRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/admin/reports",
      headers: { authorization: `Bearer ${OP_TOKEN_1}` },
    });
    expect(listRes.statusCode).toBe(200);
    const decided = listRes
      .json<{ reports: { id: string; status: string; review_stage: string }[] }>()
      .reports.find((r) => r.id === reportId);
    expect(decided?.review_stage).toBe("resolved");
    expect(["actioned", "dismissed"]).toContain(decided?.status);
  });
});
