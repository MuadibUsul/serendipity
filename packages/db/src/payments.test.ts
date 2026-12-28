import type { PaymentProvider, PaymentWebhookEvent } from "@serendipity/payments";
import type pg from "pg";
import { describe, expect, it } from "vitest";

import type { TransactionPool } from "./audit.js";
import { pgPaymentRepository } from "./payments.js";
import type { Queryable } from "./queryable.js";

const NOW = new Date("2026-11-21T10:00:00Z");
const DATE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildMockDb(initial: {
  dateStatus: string;
  dateContext?: Record<string, unknown>;
  orderState: string;
  orderAmountMinor?: string;
  orderCurrency?: string;
  idempotencyKey?: string;
  refundState?: string;
  refundAmountMinor?: string;
}) {
  let dateStatus = initial.dateStatus;
  let revision = 3;
  let machineContext: Record<string, unknown> = initial.dateContext ?? {
    accepted: { A: true, B: true },
    paymentsOpened: true,
    paid: { A: false, B: false },
    venueConfirmed: false,
    checkedIn: { A: false, B: false },
    heldFrom: null,
    amount_minor: 8800,
    currency: "CNY",
  };
  let orderState = initial.orderState;
  const orderAmountMinor = initial.orderAmountMinor ?? "8800";
  const orderCurrency = initial.orderCurrency ?? "CNY";
  let refundState = initial.refundState ?? "PENDING";
  const refundAmountMinor = initial.refundAmountMinor ?? "8800";
  const audits: string[] = [];

  const query = (sql: string, values: readonly unknown[] = []) => {
    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
      return Promise.resolve({ rows: [], rowCount: 0 });
    }
    if (sql.includes("INSERT INTO app.audit_events")) {
      audits.push(String(values[2]));
      return Promise.resolve({ rows: [{ id: `aud-${String(audits.length)}` }], rowCount: 1 });
    }
    if (sql.includes("INSERT INTO app.payment_webhook_events")) {
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (sql.includes("UPDATE app.payment_webhook_events")) {
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (sql.includes("FROM app.dates d") && sql.includes("FOR UPDATE OF d")) {
      return Promise.resolve({
        rows: [
          {
            id: DATE_ID,
            user_a: USER_A,
            user_b: USER_B,
            status: dateStatus,
            machine_version: 1,
            revision,
            machine_context: machineContext,
            start_at: new Date("2026-11-25T10:00:00Z"),
            venue_name: "测试咖啡馆",
          },
        ],
        rowCount: 1,
      });
    }
    if (sql.includes("FROM app.payment_orders") && sql.includes("FOR UPDATE")) {
      return Promise.resolve({
        rows: [
          {
            id: "ord-1",
            date_id: DATE_ID,
            user_id: USER_A,
            amount_minor: orderAmountMinor,
            currency: orderCurrency,
            state: orderState,
            provider: "http-pay",
            provider_order_id: "prov_ord_1",
            idempotency_key: initial.idempotencyKey ?? "idem-key-1",
            paid_at: orderState === "PAID" || orderState === "REFUND_REQUESTED" ? NOW : null,
            created_at: NOW,
          },
        ],
        rowCount: 1,
      });
    }
    if (sql.includes("UPDATE app.payment_orders")) {
      if (sql.includes("SET state = 'PAID'")) orderState = "PAID";
      else if (typeof values[1] === "string") orderState = values[1];
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (sql.includes("FROM app.refunds") && sql.includes("FOR UPDATE")) {
      return Promise.resolve({
        rows: [
          {
            id: "ref-1",
            amount_minor: refundAmountMinor,
            state: refundState,
            reason: "user_cancel",
            settled_at: null,
          },
        ],
        rowCount: 1,
      });
    }
    if (sql.includes("UPDATE app.refunds")) {
      if (typeof values[1] === "string") refundState = values[1];
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (sql.includes("sum(amount_minor)")) {
      return Promise.resolve({
        rows: [{ total_minor: refundState === "SUCCEEDED" ? refundAmountMinor : "0" }],
        rowCount: 1,
      });
    }
    if (sql.includes("r.state IN ('REQUESTED', 'PENDING')")) {
      const pending = refundState === "REQUESTED" || refundState === "PENDING" ? 1 : 0;
      return Promise.resolve({ rows: pending ? [{ "?column?": 1 }] : [], rowCount: pending });
    }
    if (sql.includes("state = 'REFUND_REQUESTED'")) {
      const pending = orderState === "REFUND_REQUESTED" ? 1 : 0;
      return Promise.resolve({ rows: pending ? [{ "?column?": 1 }] : [], rowCount: pending });
    }
    if (sql.includes("UPDATE app.dates")) {
      dateStatus = String(values[1]);
      revision = Number(values[2]);
      machineContext = JSON.parse(String(values[3])) as Record<string, unknown>;
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  };

  const client = {
    query,
    release: () => undefined,
  } as unknown as pg.PoolClient;

  const pool: TransactionPool & Queryable = {
    query: query as Queryable["query"],
    connect: () => Promise.resolve(client),
  };

  return {
    pool,
    state: () => ({ dateStatus, orderState, refundState, audits }),
  };
}

describe("pgPaymentRepository production hardening", () => {
  it("re-fetches real provider checkoutUrl via stored idempotency key on order reuse (never .invalid)", async () => {
    const mock = buildMockDb({
      dateStatus: "PAYMENT_PENDING",
      orderState: "REQUIRES_ACTION",
      idempotencyKey: "stored-idem-99",
    });
    const seenKeys: string[] = [];
    const provider: PaymentProvider = {
      name: "http-pay",
      createOrder: (req) => {
        seenKeys.push(req.idempotencyKey);
        return Promise.resolve({
          providerOrderId: "prov_ord_1",
          state: "REQUIRES_ACTION",
          checkoutUrl: "https://checkout.stripe.example/pay/prov_ord_1",
        });
      },
      queryOrder: () => Promise.reject(new Error("unused")),
      requestRefund: () => Promise.reject(new Error("unused")),
      parseWebhook: () => {
        throw new Error("unused");
      },
    };

    const repo = pgPaymentRepository(mock.pool);
    const outcome = await repo.createOrder(USER_A, DATE_ID, provider, NOW);

    expect(outcome).toMatchObject({
      kind: "created",
      checkoutUrl: "https://checkout.stripe.example/pay/prov_ord_1",
    });
    expect(seenKeys).toEqual(["stored-idem-99"]);
  });

  it("rejects payment.succeeded webhooks whose amount or currency mismatches the order", async () => {
    const mock = buildMockDb({
      dateStatus: "PAYMENT_PENDING",
      orderState: "REQUIRES_ACTION",
      orderAmountMinor: "8800",
      orderCurrency: "CNY",
    });
    const repo = pgPaymentRepository(mock.pool);
    const tamperedEvent: PaymentWebhookEvent = {
      eventId: "evt_tampered_1",
      eventType: "payment.succeeded",
      providerOrderId: "prov_ord_1",
      providerRefundId: null,
      amountMinor: 100, // paid 1 CNY instead of 88 CNY!
      currency: "CNY",
      occurredAt: NOW,
      payloadRedacted: {},
    };

    const outcome = await repo.recordWebhookAndSettle("http-pay", tamperedEvent, true, NOW);
    expect(outcome).toEqual({ kind: "mismatch" });
    expect(mock.state().orderState).toBe("REQUIRES_ACTION");
    expect(mock.state().audits).toContain("payment.webhook.amount_mismatch");
  });

  it("settles async refund.succeeded webhooks across refund, order, and date state machines", async () => {
    const mock = buildMockDb({
      dateStatus: "CANCELLED_REFUND_PENDING",
      dateContext: {
        accepted: { A: true, B: true },
        paymentsOpened: true,
        paid: { A: true, B: false },
        venueConfirmed: false,
        checkedIn: { A: false, B: false },
        heldFrom: null,
        amount_minor: 8800,
        currency: "CNY",
      },
      orderState: "REFUND_REQUESTED",
      orderAmountMinor: "8800",
      refundState: "PENDING",
      refundAmountMinor: "8800",
    });
    const repo = pgPaymentRepository(mock.pool);
    const refundEvent: PaymentWebhookEvent = {
      eventId: "evt_ref_ok_1",
      eventType: "refund.succeeded",
      providerOrderId: "prov_ord_1",
      providerRefundId: "prov_ref_1",
      amountMinor: 8800,
      currency: "CNY",
      occurredAt: NOW,
      payloadRedacted: {},
    };

    const outcome = await repo.recordWebhookAndSettle("http-pay", refundEvent, true, NOW);
    expect(outcome).toEqual({
      kind: "processed",
      orderState: "REFUNDED",
      dateState: "CLOSED",
    });
    expect(mock.state().refundState).toBe("SUCCEEDED");
    expect(mock.state().orderState).toBe("REFUNDED");
    expect(mock.state().dateStatus).toBe("CLOSED");
  });
});
