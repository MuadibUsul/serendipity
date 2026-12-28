import { PAYMENT_STATES, REFUND_STATES } from "./lifecycle.js";
import type { PaymentState, RefundState } from "./lifecycle.js";
import { parseWebhookBody, verifyPaymentWebhookSignature } from "./provider.js";
import type {
  PaymentOrderRequest,
  PaymentOrderResult,
  PaymentProvider,
  PaymentQueryResult,
  PaymentWebhookEvent,
  RefundRequest,
  RefundResult,
} from "./provider.js";
import { SANDBOX_PAYMENT_PROVIDER } from "./sandbox.js";

export interface HttpPaymentOptions {
  readonly name: string;
  readonly endpoint: string;
  readonly apiKey: string;
  readonly webhookSecret: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

function signatureHeader(
  headers: Readonly<Record<string, string | undefined>>,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "x-signature") return value;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Production HTTP adapter for licensed payment processors (WeChat Pay / Alipay / Stripe gateway).
 * Enforces idempotency keys on writes and HMAC signature verification on webhooks.
 */
export function createHttpPaymentProvider(options: HttpPaymentOptions): PaymentProvider {
  const name = options.name.trim();
  const root = options.endpoint.trim().replace(/\/+$/, "");
  if (name === "" || name === SANDBOX_PAYMENT_PROVIDER) {
    throw new Error("payment provider requires a licensed provider name");
  }
  if (root === "" || options.apiKey.trim() === "" || options.webhookSecret.trim() === "") {
    throw new Error("payment endpoint, apiKey and webhookSecret are required");
  }
  const timeoutMs = options.timeoutMs ?? 8_000;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    name,

    async createOrder(request: PaymentOrderRequest): Promise<PaymentOrderResult> {
      const response = await fetchImpl(`${root}/orders`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          authorization: `Bearer ${options.apiKey}`,
          "idempotency-key": request.idempotencyKey,
        },
        body: JSON.stringify({
          date_id: request.dateId,
          user_id: request.userId,
          amount_minor: request.amountMinor,
          currency: request.currency,
          description: request.description,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`payment createOrder failed with status ${String(response.status)}`);
      }
      const data: unknown = await response.json();
      if (!isRecord(data)) throw new Error("payment createOrder returned invalid json");
      const providerOrderId = data["provider_order_id"];
      const state = data["state"];
      const checkoutUrl = data["checkout_url"];
      if (
        typeof providerOrderId !== "string" ||
        providerOrderId === "" ||
        (state !== "PAYMENT_CREATED" && state !== "REQUIRES_ACTION" && state !== "PAID")
      ) {
        throw new Error("payment createOrder returned incomplete payload");
      }
      return {
        providerOrderId,
        state,
        checkoutUrl: typeof checkoutUrl === "string" ? checkoutUrl : null,
      };
    },

    async queryOrder(providerOrderId: string): Promise<PaymentQueryResult> {
      const response = await fetchImpl(`${root}/orders/${encodeURIComponent(providerOrderId)}`, {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${options.apiKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`payment queryOrder failed with status ${String(response.status)}`);
      }
      const data: unknown = await response.json();
      if (!isRecord(data)) throw new Error("payment queryOrder returned invalid json");
      const state = data["state"];
      if (typeof state !== "string" || !(PAYMENT_STATES as readonly string[]).includes(state)) {
        throw new Error("payment queryOrder returned unknown state");
      }
      const rawPaidAt = data["paid_at"];
      const paidAt = typeof rawPaidAt === "string" ? new Date(rawPaidAt) : null;
      if (paidAt !== null && Number.isNaN(paidAt.getTime())) {
        throw new Error("payment queryOrder returned invalid paid_at");
      }
      return {
        providerOrderId,
        state: state as PaymentState,
        paidAt,
      };
    },

    async requestRefund(request: RefundRequest): Promise<RefundResult> {
      const response = await fetchImpl(`${root}/refunds`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          authorization: `Bearer ${options.apiKey}`,
          "idempotency-key": request.idempotencyKey,
        },
        body: JSON.stringify({
          provider_order_id: request.providerOrderId,
          amount_minor: request.amountMinor,
          currency: request.currency,
          reason: request.reason,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`payment requestRefund failed with status ${String(response.status)}`);
      }
      const data: unknown = await response.json();
      if (!isRecord(data)) throw new Error("payment requestRefund returned invalid json");
      const providerRefundId = data["provider_refund_id"];
      const state = data["state"];
      if (
        typeof providerRefundId !== "string" ||
        providerRefundId === "" ||
        typeof state !== "string" ||
        !(REFUND_STATES as readonly string[]).includes(state)
      ) {
        throw new Error("payment requestRefund returned incomplete payload");
      }
      const rawSettled = data["settled_at"];
      const settledAt = typeof rawSettled === "string" ? new Date(rawSettled) : null;
      if (settledAt !== null && Number.isNaN(settledAt.getTime())) {
        throw new Error("payment requestRefund returned invalid settled_at");
      }
      return {
        providerRefundId,
        state: state as RefundState,
        settledAt,
      };
    },

    parseWebhook(headers, rawBody, now): PaymentWebhookEvent {
      verifyPaymentWebhookSignature(options.webhookSecret, signatureHeader(headers), rawBody, now);
      return parseWebhookBody(rawBody);
    },
  };
}
