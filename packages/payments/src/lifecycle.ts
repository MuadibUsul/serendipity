import { defineLifecycle } from "@serendipity/domain";

export const PAYMENT_STATES = [
  "PAYMENT_CREATED",
  "REQUIRES_ACTION",
  "PAID",
  "FAILED",
  "EXPIRED",
  "REFUND_REQUESTED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
  "DISPUTED",
] as const;

export type PaymentState = (typeof PAYMENT_STATES)[number];

/**
 * Payment order lifecycle (`app.payment_orders.state` in migration 0005).
 * Failed and expired orders are terminal; a retry creates a new order row.
 */
export const PAYMENT_LIFECYCLE = defineLifecycle({
  name: "app.payment_orders.state",
  states: PAYMENT_STATES,
  initial: "PAYMENT_CREATED",
  transitions: {
    PAYMENT_CREATED: ["REQUIRES_ACTION", "PAID", "FAILED", "EXPIRED"],
    REQUIRES_ACTION: ["PAID", "FAILED", "EXPIRED"],
    PAID: ["REFUND_REQUESTED", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"],
    FAILED: [],
    EXPIRED: [],
    REFUND_REQUESTED: ["PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"],
    PARTIALLY_REFUNDED: ["REFUNDED", "DISPUTED"],
    REFUNDED: [],
    DISPUTED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  },
});

export const REFUND_STATES = ["REQUESTED", "PENDING", "SUCCEEDED", "FAILED"] as const;
export type RefundState = (typeof REFUND_STATES)[number];

/** Refund lifecycle (`app.refunds.state` in migration 0005). */
export const REFUND_LIFECYCLE = defineLifecycle({
  name: "app.refunds.state",
  states: REFUND_STATES,
  initial: "REQUESTED",
  transitions: {
    REQUESTED: ["PENDING", "SUCCEEDED", "FAILED"],
    PENDING: ["SUCCEEDED", "FAILED"],
    SUCCEEDED: [],
    FAILED: [],
  },
});
