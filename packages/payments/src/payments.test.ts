import { REDACTED } from "@serendipity/redact";
import { describe, expect, it, vi } from "vitest";

import {
  PAYMENT_LIFECYCLE,
  REFUND_LIFECYCLE,
  PaymentCallbackRejected,
  createHttpPaymentProvider,
  createSandboxPaymentProvider,
  decideRefundPolicy,
  idempotencyKey,
  signPaymentWebhook,
} from "./index.js";

describe("payment lifecycles", () => {
  it("declares valid payment and refund graphs", () => {
    expect(PAYMENT_LIFECYCLE.can("PAYMENT_CREATED", "PAID")).toBe(true);
    expect(PAYMENT_LIFECYCLE.can("FAILED", "PAID")).toBe(false);
    expect(REFUND_LIFECYCLE.can("REQUESTED", "SUCCEEDED")).toBe(true);
    expect(REFUND_LIFECYCLE.can("SUCCEEDED", "FAILED")).toBe(false);
  });
});

describe("refund policy and idempotency", () => {
  it("produces deterministic sha-256 idempotency keys", () => {
    const a = idempotencyKey("d1", "u1", "create", 1);
    const b = idempotencyKey("d1", "u1", "create", 1);
    const c = idempotencyKey("d1", "u1", "create", 2);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("enforces tiered cancellation refund percentages", () => {
    const startsAt = new Date("2026-11-25T18:00:00Z");
    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-24T17:00:00Z"), // 25h before
        reason: "user_cancel",
      }),
    ).toEqual({ refundMinor: 8800, percentage: 100, tier: "full_24h" });

    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-25T10:00:00Z"), // 8h before
        reason: "user_cancel",
      }),
    ).toEqual({ refundMinor: 4400, percentage: 50, tier: "half_2h_to_24h" });

    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-25T17:00:00Z"), // 1h before
        reason: "user_cancel",
      }),
    ).toEqual({ refundMinor: 0, percentage: 0, tier: "none_under_2h" });

    expect(
      decideRefundPolicy({
        amountMinor: 8800,
        startsAt,
        cancelledAt: new Date("2026-11-25T17:50:00Z"), // 10m before, venue issue
        reason: "venue_unavailable",
      }),
    ).toEqual({ refundMinor: 8800, percentage: 100, tier: "full_force_majeure" });
  });
});

describe("sandbox payment provider", () => {
  it("refuses deployed environments", () => {
    expect(() => createSandboxPaymentProvider({ env: "prod", secret: "secret" })).toThrow();
    expect(() => createSandboxPaymentProvider({ env: "staging", secret: "secret" })).toThrow();
  });

  it("creates idempotent orders, signs webhooks and redacts sensitive fields", async () => {
    const provider = createSandboxPaymentProvider({ env: "dev", secret: "sandbox-secret" });
    const req = {
      dateId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      amountMinor: 8800,
      currency: "CNY",
      idempotencyKey: idempotencyKey("d1", "u1", "pay", 1),
      description: "双人下午茶套餐",
    };
    const first = await provider.createOrder(req);
    const second = await provider.createOrder(req);
    expect(second.providerOrderId).toBe(first.providerOrderId);

    const now = new Date("2026-11-21T12:00:00Z");
    const hook = provider.simulateWebhook(first.providerOrderId, "payment.succeeded", now);
    const parsed = provider.parseWebhook(hook.headers, hook.body, now);
    expect(parsed.eventType).toBe("payment.succeeded");
    expect(parsed.providerOrderId).toBe(first.providerOrderId);

    const dirtyBody = JSON.stringify({
      event_id: "evt_dirty_1234",
      event_type: "payment.succeeded",
      provider_order_id: first.providerOrderId,
      occurred_at: now.toISOString(),
      card_number: "6222021234567890",
      payer_name: "Secret Name",
    });
    const dirtySig = signPaymentWebhook("sandbox-secret", dirtyBody, now);
    const parsedDirty = provider.parseWebhook({ "x-signature": dirtySig }, dirtyBody, now);
    expect(parsedDirty.payloadRedacted["card_number"]).toBe(REDACTED);
    expect(parsedDirty.payloadRedacted["payer_name"]).toBe(REDACTED);
  });
});

describe("http payment provider", () => {
  it("sends idempotency headers and verifies signed callbacks", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            provider_order_id: "wx_ord_123456",
            state: "REQUIRES_ACTION",
            checkout_url: "https://pay.example.test/checkout/wx_ord_123456",
          }),
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            provider_refund_id: "wx_ref_987654",
            state: "SUCCEEDED",
            settled_at: "2026-11-21T13:00:00.000Z",
          }),
          { status: 200 },
        ),
      );

    const provider = createHttpPaymentProvider({
      name: "wechat-pay",
      endpoint: "https://pay.example.test/v1",
      apiKey: "pay-key",
      webhookSecret: "webhook-secret-0123456789",
      fetchImpl: fetchMock,
    });

    const created = await provider.createOrder({
      dateId: "d1",
      userId: "u1",
      amountMinor: 8800,
      currency: "CNY",
      idempotencyKey: "idem-1",
      description: "Dinner",
    });
    expect(created.providerOrderId).toBe("wx_ord_123456");
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      "idempotency-key": "idem-1",
    });

    const refund = await provider.requestRefund({
      providerOrderId: "wx_ord_123456",
      amountMinor: 8800,
      currency: "CNY",
      idempotencyKey: "idem-ref-1",
      reason: "user_cancel",
    });
    expect(refund.state).toBe("SUCCEEDED");

    expect(() => provider.parseWebhook({}, "{}", new Date())).toThrow(PaymentCallbackRejected);
  });
});
