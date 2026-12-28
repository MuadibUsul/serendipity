import { randomUUID } from "node:crypto";

import { DEPLOYED } from "@serendipity/config";
import type { Environment } from "@serendipity/config";

import type { PaymentState, RefundState } from "./lifecycle.js";
import { parseWebhookBody, signPaymentWebhook, verifyPaymentWebhookSignature } from "./provider.js";
import type {
  PaymentOrderRequest,
  PaymentOrderResult,
  PaymentProvider,
  PaymentQueryResult,
  PaymentWebhookEvent,
  RefundRequest,
  RefundResult,
  WebhookEventType,
} from "./provider.js";

export const SANDBOX_PAYMENT_PROVIDER = "sandbox-pay";

interface StoredOrder {
  readonly providerOrderId: string;
  readonly amountMinor: number;
  readonly currency: string;
  state: PaymentState;
  paidAt: Date | null;
}

interface StoredRefund {
  readonly providerRefundId: string;
  state: RefundState;
  settledAt: Date | null;
}

export interface SandboxPaymentProvider extends PaymentProvider {
  simulateWebhook(
    providerOrderId: string,
    eventType: WebhookEventType,
    at: Date,
    providerRefundId?: string,
  ): { headers: Record<string, string>; body: string };
}

function signatureHeader(
  headers: Readonly<Record<string, string | undefined>>,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "x-signature") return value;
  }
  return undefined;
}

/**
 * Zero-config in-memory payment sandbox for `dev` and `test`.
 * Refuses to start in `staging` or `prod`.
 */
export function createSandboxPaymentProvider(options: {
  readonly env: Environment;
  readonly secret: string;
}): SandboxPaymentProvider {
  if (DEPLOYED.includes(options.env)) {
    throw new Error(`sandbox payment provider must not run in ${options.env}`);
  }
  const ordersByKey = new Map<string, StoredOrder>();
  const ordersById = new Map<string, StoredOrder>();
  const refundsByKey = new Map<string, StoredRefund>();

  return {
    name: SANDBOX_PAYMENT_PROVIDER,

    createOrder(request: PaymentOrderRequest): Promise<PaymentOrderResult> {
      const existing = ordersByKey.get(request.idempotencyKey);
      if (existing !== undefined) {
        return Promise.resolve({
          providerOrderId: existing.providerOrderId,
          state: "REQUIRES_ACTION",
          checkoutUrl: `https://sandbox.pay.invalid/checkout/${existing.providerOrderId}`,
        });
      }
      const providerOrderId = `sb_ord_${randomUUID().replaceAll("-", "")}`;
      const stored: StoredOrder = {
        providerOrderId,
        amountMinor: request.amountMinor,
        currency: request.currency,
        state: "REQUIRES_ACTION",
        paidAt: null,
      };
      ordersByKey.set(request.idempotencyKey, stored);
      ordersById.set(providerOrderId, stored);
      return Promise.resolve({
        providerOrderId,
        state: "REQUIRES_ACTION",
        checkoutUrl: `https://sandbox.pay.invalid/checkout/${providerOrderId}`,
      });
    },

    queryOrder(providerOrderId: string): Promise<PaymentQueryResult> {
      const stored = ordersById.get(providerOrderId);
      if (stored === undefined) {
        return Promise.reject(new Error(`unknown sandbox order ${providerOrderId}`));
      }
      return Promise.resolve({
        providerOrderId: stored.providerOrderId,
        state: stored.state,
        paidAt: stored.paidAt,
      });
    },

    requestRefund(request: RefundRequest): Promise<RefundResult> {
      const existing = refundsByKey.get(request.idempotencyKey);
      if (existing !== undefined) {
        return Promise.resolve({ ...existing });
      }
      const providerRefundId = `sb_ref_${randomUUID().replaceAll("-", "")}`;
      const now = new Date();
      const stored: StoredRefund = {
        providerRefundId,
        state: "SUCCEEDED",
        settledAt: now,
      };
      refundsByKey.set(request.idempotencyKey, stored);
      const order = ordersById.get(request.providerOrderId);
      if (order?.state === "PAID") {
        order.state = request.amountMinor >= order.amountMinor ? "REFUNDED" : "PARTIALLY_REFUNDED";
      }
      return Promise.resolve({ ...stored });
    },

    parseWebhook(headers, rawBody, now): PaymentWebhookEvent {
      verifyPaymentWebhookSignature(options.secret, signatureHeader(headers), rawBody, now);
      return parseWebhookBody(rawBody);
    },

    simulateWebhook(providerOrderId, eventType, at, providerRefundId) {
      const order = ordersById.get(providerOrderId);
      if (order !== undefined) {
        if (eventType === "payment.succeeded") {
          order.state = "PAID";
          order.paidAt = at;
        } else if (eventType === "payment.failed") {
          order.state = "FAILED";
        } else if (eventType === "payment.expired") {
          order.state = "EXPIRED";
        }
      }
      const body = JSON.stringify({
        event_id: `sb_evt_${randomUUID().replaceAll("-", "")}`,
        event_type: eventType,
        provider_order_id: providerOrderId,
        provider_refund_id: providerRefundId ?? null,
        amount_minor: order?.amountMinor ?? null,
        currency: order?.currency ?? null,
        occurred_at: at.toISOString(),
      });
      return {
        headers: { "x-signature": signPaymentWebhook(options.secret, body, at) },
        body,
      };
    },
  };
}
