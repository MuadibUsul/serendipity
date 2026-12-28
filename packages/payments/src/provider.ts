import { createHmac, timingSafeEqual } from "node:crypto";

import { REDACTED, redactFields } from "@serendipity/redact";

import type { PaymentState, RefundState } from "./lifecycle.js";

export interface PaymentOrderRequest {
  readonly dateId: string;
  readonly userId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly idempotencyKey: string;
  readonly description: string;
}

export interface PaymentOrderResult {
  readonly providerOrderId: string;
  readonly state: Extract<PaymentState, "PAYMENT_CREATED" | "REQUIRES_ACTION" | "PAID">;
  readonly checkoutUrl: string | null;
}

export interface PaymentQueryResult {
  readonly providerOrderId: string;
  readonly state: PaymentState;
  readonly paidAt: Date | null;
}

export interface RefundRequest {
  readonly providerOrderId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly idempotencyKey: string;
  readonly reason: string;
}

export interface RefundResult {
  readonly providerRefundId: string;
  readonly state: RefundState;
  readonly settledAt: Date | null;
}

export const WEBHOOK_EVENT_TYPES = [
  "payment.succeeded",
  "payment.failed",
  "payment.expired",
  "refund.succeeded",
  "refund.failed",
  "dispute.opened",
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export interface PaymentWebhookEvent {
  readonly eventId: string;
  readonly eventType: WebhookEventType;
  readonly providerOrderId: string;
  readonly providerRefundId: string | null;
  readonly amountMinor: number | null;
  readonly currency: string | null;
  readonly occurredAt: Date;
  readonly payloadRedacted: Readonly<Record<string, unknown>>;
}

export type PaymentCallbackRejection =
  "missing_signature" | "bad_signature" | "stale" | "malformed";

export class PaymentCallbackRejected extends Error {
  override readonly name = "PaymentCallbackRejected";
  constructor(readonly reason: PaymentCallbackRejection) {
    super(`payment webhook rejected: ${reason}`);
  }
}

export interface PaymentProvider {
  readonly name: string;
  createOrder(request: PaymentOrderRequest): Promise<PaymentOrderResult>;
  queryOrder(providerOrderId: string): Promise<PaymentQueryResult>;
  requestRefund(request: RefundRequest): Promise<RefundResult>;
  parseWebhook(
    headers: Readonly<Record<string, string | undefined>>,
    rawBody: string,
    now: Date,
  ): PaymentWebhookEvent;
}

export const PAYMENT_WEBHOOK_TOLERANCE_S = 300;

export function signPaymentWebhook(secret: string, rawBody: string, at: Date): string {
  const t = Math.floor(at.getTime() / 1000);
  const v1 = createHmac("sha256", secret)
    .update(`${String(t)}.${rawBody}`)
    .digest("hex");
  return `t=${String(t)},v1=${v1}`;
}

export function verifyPaymentWebhookSignature(
  secret: string,
  header: string | undefined,
  rawBody: string,
  now: Date,
  toleranceSeconds = PAYMENT_WEBHOOK_TOLERANCE_S,
): void {
  if (header === undefined || header === "") {
    throw new PaymentCallbackRejected("missing_signature");
  }
  const parts = new Map(
    header.split(",").map((part) => {
      const [key = "", ...rest] = part.trim().split("=");
      return [key, rest.join("=")] as const;
    }),
  );
  const t = Number(parts.get("t"));
  const given = parts.get("v1") ?? "";
  if (!Number.isInteger(t) || !/^[0-9a-f]{64}$/.test(given)) {
    throw new PaymentCallbackRejected("bad_signature");
  }
  const expected = createHmac("sha256", secret)
    .update(`${String(t)}.${rawBody}`)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(given, "hex"))) {
    throw new PaymentCallbackRejected("bad_signature");
  }
  if (Math.abs(now.getTime() / 1000 - t) > toleranceSeconds) {
    throw new PaymentCallbackRejected("stale");
  }
}

const SENSITIVE_PAYMENT_KEYS = new Set([
  "card",
  "card_number",
  "pan",
  "cvv",
  "cvc",
  "bank_account",
  "account_number",
  "payer_name",
  "payer_account",
  "openid",
  "buyer_id",
]);

/** Strips card numbers, bank accounts and personal details before webhook persistence. */
export function redactWebhookPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (SENSITIVE_PAYMENT_KEYS.has(key.toLowerCase())) {
      scrubbed[key] = REDACTED;
    } else {
      scrubbed[key] = value;
    }
  }
  return redactFields(scrubbed);
}

const ID = /^[A-Za-z0-9._-]{4,128}$/;
const CURRENCY = /^[A-Z]{3}$/;

export function parseWebhookBody(rawBody: string): PaymentWebhookEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new PaymentCallbackRejected("malformed");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new PaymentCallbackRejected("malformed");
  }
  const fields = parsed as Record<string, unknown>;
  const eventId = fields["event_id"];
  const eventType = fields["event_type"];
  const providerOrderId = fields["provider_order_id"];
  const providerRefundId = fields["provider_refund_id"];
  const amountMinor = fields["amount_minor"];
  const currency = fields["currency"];
  const rawOccurredAt = fields["occurred_at"];

  if (
    typeof eventId !== "string" ||
    !ID.test(eventId) ||
    typeof eventType !== "string" ||
    !(WEBHOOK_EVENT_TYPES as readonly string[]).includes(eventType) ||
    typeof providerOrderId !== "string" ||
    !ID.test(providerOrderId) ||
    typeof rawOccurredAt !== "string"
  ) {
    throw new PaymentCallbackRejected("malformed");
  }
  const occurredAt = new Date(rawOccurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    throw new PaymentCallbackRejected("malformed");
  }
  if (
    providerRefundId !== undefined &&
    providerRefundId !== null &&
    (typeof providerRefundId !== "string" || !ID.test(providerRefundId))
  ) {
    throw new PaymentCallbackRejected("malformed");
  }
  if (
    amountMinor !== undefined &&
    amountMinor !== null &&
    (!Number.isInteger(amountMinor) || (amountMinor as number) <= 0)
  ) {
    throw new PaymentCallbackRejected("malformed");
  }
  if (
    currency !== undefined &&
    currency !== null &&
    (typeof currency !== "string" || !CURRENCY.test(currency))
  ) {
    throw new PaymentCallbackRejected("malformed");
  }

  return {
    eventId,
    eventType: eventType as WebhookEventType,
    providerOrderId,
    providerRefundId: typeof providerRefundId === "string" ? providerRefundId : null,
    amountMinor: typeof amountMinor === "number" ? amountMinor : null,
    currency: typeof currency === "string" ? currency : null,
    occurredAt,
    payloadRedacted: redactWebhookPayload(fields),
  };
}
