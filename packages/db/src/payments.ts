import { createDate, transition } from "@serendipity/domain";
import type { Actor, DateEvent, DateRecord, DateState, Party } from "@serendipity/domain";
import {
  PAYMENT_LIFECYCLE,
  REFUND_LIFECYCLE,
  cancellationRuleSummary,
  decideRefundPolicy,
  idempotencyKey,
} from "@serendipity/payments";
import type {
  PaymentProvider,
  PaymentState,
  PaymentWebhookEvent,
  RefundReason,
  RefundState,
  RefundTier,
} from "@serendipity/payments";

import { inAuditedTransaction } from "./audit.js";
import type { TransactionPool } from "./audit.js";
import type { Queryable } from "./queryable.js";

export interface PaymentOrderSummary {
  readonly id: string;
  readonly dateId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly state: PaymentState;
  readonly provider: string;
  readonly providerOrderId: string | null;
  readonly paidAt: Date | null;
  readonly createdAt: Date;
}

export interface RefundSummary {
  readonly id: string;
  readonly amountMinor: number;
  readonly state: RefundState;
  readonly reason: string;
  readonly settledAt: Date | null;
}

export interface PaymentStatusView {
  readonly dateId: string;
  readonly dateState: DateState;
  readonly startsAt: Date | null;
  readonly amountMinor: number;
  readonly currency: string;
  readonly cancelRule: string;
  readonly order: PaymentOrderSummary | null;
  readonly refund: RefundSummary | null;
}

export type CreatePaymentOutcome =
  | {
      readonly kind: "created";
      readonly order: PaymentOrderSummary;
      readonly checkoutUrl: string | null;
    }
  | { readonly kind: "not_found" }
  | { readonly kind: "wrong_state"; readonly dateState: DateState };

export type FreeBookingOutcome =
  | { readonly kind: "confirmed"; readonly dateState: DateState }
  | { readonly kind: "not_found" }
  | { readonly kind: "wrong_state"; readonly dateState: DateState };

export type CancelOutcome =
  | {
      readonly kind: "cancelled";
      readonly dateState: DateState;
      readonly refundMinor: number;
      readonly percentage: 0 | 50 | 100;
      readonly tier: RefundTier | null;
    }
  | { readonly kind: "not_found" }
  | { readonly kind: "wrong_state"; readonly dateState: DateState };

export type WebhookProcessOutcome =
  | { readonly kind: "duplicate" }
  | { readonly kind: "not_found" }
  | { readonly kind: "mismatch" }
  | {
      readonly kind: "processed";
      readonly dateState: DateState;
      readonly orderState: PaymentState;
    };

export interface PaymentRepository {
  forUserDate(userId: string, dateId: string): Promise<PaymentStatusView | null>;
  createOrder(
    userId: string,
    dateId: string,
    provider: PaymentProvider,
    now: Date,
    context?: { traceId?: string },
  ): Promise<CreatePaymentOutcome>;
  confirmFreeBooking(
    userId: string,
    dateId: string,
    now: Date,
    context?: { traceId?: string },
  ): Promise<FreeBookingOutcome>;
  recordWebhookAndSettle(
    provider: string,
    event: PaymentWebhookEvent,
    signatureValid: boolean,
    now: Date,
    context?: { traceId?: string },
  ): Promise<WebhookProcessOutcome>;
  cancelAndRefund(
    userId: string,
    dateId: string,
    reason: RefundReason,
    provider: PaymentProvider,
    now: Date,
    context?: { traceId?: string },
  ): Promise<CancelOutcome>;
  expireDueOrders(cutoff: Date, limit?: number): Promise<number>;
}

const DEFAULT_DATE_AMOUNT_MINOR = 1_800;
const DEFAULT_CURRENCY = "USD";

interface DateLockRow {
  id: string;
  user_a: string;
  user_b: string;
  status: DateState;
  machine_version: number;
  revision: number;
  machine_context: Partial<DateRecord> & { amount_minor?: number; currency?: string };
  start_at: Date | null;
  venue_name: string | null;
  venue_amount_minor?: number | null;
  venue_currency?: string | null;
  venue_region?: string | null;
}

interface OrderRow {
  id: string;
  date_id: string;
  user_id: string;
  amount_minor: string;
  currency: string;
  state: PaymentState;
  provider: string;
  provider_order_id: string | null;
  idempotency_key?: string;
  paid_at: Date | null;
  created_at: Date;
}

interface RefundRow {
  id: string;
  amount_minor: string;
  state: RefundState;
  reason: string;
  settled_at: Date | null;
}

function toDateRecord(row: DateLockRow): DateRecord {
  const defaults = createDate();
  const ctx = row.machine_context;
  return {
    machineVersion: row.machine_version,
    state: row.status,
    revision: row.revision,
    accepted: ctx.accepted ?? defaults.accepted,
    paymentsOpened: ctx.paymentsOpened ?? defaults.paymentsOpened,
    paid: ctx.paid ?? defaults.paid,
    venueConfirmed: ctx.venueConfirmed ?? defaults.venueConfirmed,
    checkedIn: ctx.checkedIn ?? defaults.checkedIn,
    heldFrom: ctx.heldFrom ?? defaults.heldFrom,
  };
}

function toOrderSummary(row: OrderRow): PaymentOrderSummary {
  return {
    id: row.id,
    dateId: row.date_id,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    state: row.state,
    provider: row.provider,
    providerOrderId: row.provider_order_id,
    paidAt: row.paid_at,
    createdAt: row.created_at,
  };
}

function toRefundSummary(row: RefundRow): RefundSummary {
  return {
    id: row.id,
    amountMinor: Number(row.amount_minor),
    state: row.state,
    reason: row.reason,
    settledAt: row.settled_at,
  };
}

function applyDomain(record: DateRecord, event: DateEvent, actor: Actor): DateRecord {
  const result = transition(record, event, actor);
  if (!result.ok) {
    throw new Error(
      `payments: domain refused ${event.type} in ${record.state}: ${result.error.message}`,
    );
  }
  return result.date;
}

async function saveDate(
  db: Queryable,
  dateId: string,
  next: DateRecord,
  expectedRevision: number,
  extraContext: Record<string, unknown>,
): Promise<void> {
  const mergedContext = {
    ...extraContext,
    accepted: next.accepted,
    paymentsOpened: next.paymentsOpened,
    paid: next.paid,
    venueConfirmed: next.venueConfirmed,
    checkedIn: next.checkedIn,
    heldFrom: next.heldFrom,
  };
  const { rowCount } = await db.query(
    `UPDATE app.dates
       SET status = $2, revision = $3, machine_context = $4, updated_at = now()
     WHERE id = $1 AND revision = $5`,
    [dateId, next.state, next.revision, JSON.stringify(mergedContext), expectedRevision],
  );
  if (rowCount !== 1) throw new Error("payments: date modified concurrently");
}

function quoteOf(row: DateLockRow): { amountMinor: number; currency: string } {
  const rawAmount = row.machine_context.amount_minor;
  const rawCurrency = row.machine_context.currency;
  const isZhRegion =
    typeof row.venue_region === "string" && /^(GZ|SH|BJ|SZ|HZ|CD)_/.test(row.venue_region);
  const isCaRegion = typeof row.venue_region === "string" && row.venue_region.startsWith("CA_");
  const resolvedCurrency =
    typeof rawCurrency === "string" && /^[A-Z]{3}$/.test(rawCurrency)
      ? rawCurrency
      : typeof row.venue_currency === "string" && /^[A-Z]{3}$/.test(row.venue_currency)
        ? row.venue_currency
        : isZhRegion
          ? "CNY"
          : isCaRegion
            ? "CAD"
            : DEFAULT_CURRENCY;
  const resolvedAmount =
    typeof rawAmount === "number" && Number.isInteger(rawAmount) && rawAmount > 0
      ? rawAmount
      : typeof row.venue_amount_minor === "number" &&
          Number.isInteger(row.venue_amount_minor) &&
          row.venue_amount_minor > 0
        ? row.venue_amount_minor
        : resolvedCurrency === "CNY"
          ? 8_800
          : resolvedCurrency === "CAD"
            ? 2_000
            : DEFAULT_DATE_AMOUNT_MINOR;
  return {
    amountMinor: resolvedAmount,
    currency: resolvedCurrency,
  };
}

const BOOKING_ACTOR: Actor = { kind: "system", source: "booking" };
const PAYMENTS_ACTOR: Actor = { kind: "system", source: "payments" };
const OPS_ACTOR: Actor = { kind: "staff", role: "ops" };

const SELECT_DATE = `
  SELECT d.id, d.user_a, d.user_b, d.status, d.machine_version, d.revision,
         d.machine_context, d.start_at, v.name AS venue_name,
         v.amount_minor AS venue_amount_minor, v.currency AS venue_currency, v.region AS venue_region
  FROM app.dates d
  LEFT JOIN app.venues v ON v.id = d.venue_id
  WHERE d.id = $1 AND (d.user_a = $2 OR d.user_b = $2)`;

export function pgPaymentRepository(pool: TransactionPool & Queryable): PaymentRepository {
  return {
    async forUserDate(userId, dateId) {
      const { rows } = await pool.query<DateLockRow>(SELECT_DATE, [dateId, userId]);
      const dateRow = rows[0];
      if (dateRow === undefined) return null;
      const quote = quoteOf(dateRow);

      const { rows: orders } = await pool.query<OrderRow>(
        `SELECT id, date_id, user_id, amount_minor, currency, state, provider,
                provider_order_id, paid_at, created_at
         FROM app.payment_orders
         WHERE date_id = $1 AND user_id = $2
         ORDER BY created_at DESC LIMIT 1`,
        [dateId, userId],
      );
      const order = orders[0] === undefined ? null : toOrderSummary(orders[0]);

      let refund: RefundSummary | null = null;
      if (order !== null) {
        const { rows: refunds } = await pool.query<RefundRow>(
          `SELECT id, amount_minor, state, reason, settled_at
           FROM app.refunds
           WHERE payment_order_id = $1
           ORDER BY created_at DESC LIMIT 1`,
          [order.id],
        );
        if (refunds[0] !== undefined) refund = toRefundSummary(refunds[0]);
      }

      return {
        dateId,
        dateState: dateRow.status,
        startsAt: dateRow.start_at,
        amountMinor: order?.amountMinor ?? quote.amountMinor,
        currency: order?.currency ?? quote.currency,
        cancelRule: cancellationRuleSummary(order?.currency ?? quote.currency),
        order,
        refund,
      };
    },

    createOrder: (userId, dateId, provider, now, context = {}) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<CreatePaymentOutcome> => {
          const { rows } = await tx.db.query<DateLockRow>(`${SELECT_DATE} FOR UPDATE OF d`, [
            dateId,
            userId,
          ]);
          const dateRow = rows[0];
          if (dateRow === undefined) {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "payment.order.not_found",
              objectType: "date",
              objectId: dateId,
            });
            return { kind: "not_found" };
          }
          let record = toDateRecord(dateRow);
          const expectedRev = record.revision;

          if (record.state === "BOTH_ACCEPTED") {
            record = applyDomain(record, { type: "PAYMENTS_OPENED" }, BOOKING_ACTOR);
          } else if (record.state !== "PAYMENT_PENDING") {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "payment.order.refused",
              objectType: "date",
              objectId: dateId,
              metadata: { state: record.state },
            });
            return { kind: "wrong_state", dateState: record.state };
          }

          const { rows: existingRows } = await tx.db.query<OrderRow>(
            `SELECT id, date_id, user_id, amount_minor, currency, state, provider,
                    provider_order_id, idempotency_key, paid_at, created_at
             FROM app.payment_orders
             WHERE date_id = $1 AND user_id = $2 AND state NOT IN ('FAILED', 'EXPIRED')
             FOR UPDATE`,
            [dateId, userId],
          );
          const existing = existingRows[0];
          if (existing !== undefined) {
            let checkoutUrl: string | null = null;
            if (
              (existing.state === "PAYMENT_CREATED" || existing.state === "REQUIRES_ACTION") &&
              existing.provider === provider.name &&
              existing.idempotency_key !== undefined
            ) {
              const quote = quoteOf(dateRow);
              const resumed = await provider.createOrder({
                dateId,
                userId,
                amountMinor: Number(existing.amount_minor) || quote.amountMinor,
                currency: existing.currency,
                idempotencyKey: existing.idempotency_key,
                description: dateRow.venue_name ?? "不期约会套餐 AA 预付",
              });
              checkoutUrl = resumed.checkoutUrl;
            }
            if (record.revision !== expectedRev) {
              await saveDate(tx.db, dateId, record, expectedRev, dateRow.machine_context);
            }
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "payment.order.reused",
              objectType: "payment_order",
              objectId: existing.id,
            });
            return {
              kind: "created",
              order: toOrderSummary(existing),
              checkoutUrl,
            };
          }

          const { rows: attempts } = await tx.db.query<{ count: string }>(
            `SELECT count(*)::text AS count FROM app.payment_orders WHERE date_id = $1 AND user_id = $2`,
            [dateId, userId],
          );
          const attemptVersion = Number(attempts[0]?.count ?? "0") + 1;
          const quote = quoteOf(dateRow);
          const key = idempotencyKey(dateId, userId, "create_order", attemptVersion);

          const created = await provider.createOrder({
            dateId,
            userId,
            amountMinor: quote.amountMinor,
            currency: quote.currency,
            idempotencyKey: key,
            description: dateRow.venue_name ?? "不期约会套餐 AA 预付",
          });

          const { rows: inserted } = await tx.db.query<OrderRow>(
            `INSERT INTO app.payment_orders
               (date_id, user_id, amount_minor, currency, state, provider, provider_order_id,
                idempotency_key, paid_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $5 = 'PAID' THEN $9 ELSE NULL END, $9, $9)
             RETURNING id, date_id, user_id, amount_minor, currency, state, provider,
                       provider_order_id, paid_at, created_at`,
            [
              dateId,
              userId,
              quote.amountMinor,
              quote.currency,
              created.state,
              provider.name,
              created.providerOrderId,
              key,
              now,
            ],
          );
          const orderRow = inserted[0];
          if (orderRow === undefined) throw new Error("payments: order insert returned no row");

          if (created.state === "PAID") {
            const party: Party = dateRow.user_a === userId ? "A" : "B";
            record = applyDomain(record, { type: "PARTY_PAID", party }, PAYMENTS_ACTOR);
            if (record.state === "BOTH_PAID") {
              record = applyDomain(record, { type: "VENUE_CONFIRMED" }, OPS_ACTOR);
              record = applyDomain(record, { type: "BOOKING_CONFIRMED" }, BOOKING_ACTOR);
            }
          }

          if (record.revision !== expectedRev) {
            await saveDate(tx.db, dateId, record, expectedRev, dateRow.machine_context);
          }

          await tx.audit({
            actorType: "user",
            actorId: userId,
            action: "payment.order.created",
            objectType: "payment_order",
            objectId: orderRow.id,
            metadata: {
              date_id: dateId,
              provider: provider.name,
              state: created.state,
            },
          });

          return {
            kind: "created",
            order: toOrderSummary(orderRow),
            checkoutUrl: created.checkoutUrl,
          };
        },
        context,
      ),

    confirmFreeBooking: (userId, dateId, _now, context = {}) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<FreeBookingOutcome> => {
          const { rows } = await tx.db.query<DateLockRow>(`${SELECT_DATE} FOR UPDATE OF d`, [
            dateId,
            userId,
          ]);
          const dateRow = rows[0];
          if (dateRow === undefined) {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "payment.free.not_found",
              objectType: "date",
              objectId: dateId,
            });
            return { kind: "not_found" };
          }
          let record = toDateRecord(dateRow);
          const expectedRev = record.revision;

          if (record.state === "BOTH_ACCEPTED") {
            record = applyDomain(record, { type: "PAYMENTS_OPENED" }, BOOKING_ACTOR);
          }
          if (record.state !== "PAYMENT_PENDING") {
            if (record.state === "CONFIRMED") {
              await tx.audit({
                actorType: "user",
                actorId: userId,
                action: "payment.free.already_confirmed",
                objectType: "date",
                objectId: dateId,
              });
              return { kind: "confirmed", dateState: record.state };
            }
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "payment.free.refused",
              objectType: "date",
              objectId: dateId,
              metadata: { state: record.state },
            });
            return { kind: "wrong_state", dateState: record.state };
          }

          const party: Party = dateRow.user_a === userId ? "A" : "B";
          record = applyDomain(record, { type: "PARTY_PAID", party }, PAYMENTS_ACTOR);
          if (record.state === "BOTH_PAID") {
            record = applyDomain(record, { type: "VENUE_CONFIRMED" }, OPS_ACTOR);
            record = applyDomain(record, { type: "BOOKING_CONFIRMED" }, BOOKING_ACTOR);
          }

          if (record.revision !== expectedRev) {
            await saveDate(tx.db, dateId, record, expectedRev, dateRow.machine_context);
          }
          await tx.audit({
            actorType: "user",
            actorId: userId,
            action: "payment.free.confirmed",
            objectType: "date",
            objectId: dateId,
            metadata: { party, date_state: record.state },
          });
          return { kind: "confirmed", dateState: record.state };
        },
        context,
      ),

    recordWebhookAndSettle: (provider, event, signatureValid, now, context = {}) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<WebhookProcessOutcome> => {
          const { rowCount: insertedCount } = await tx.db.query(
            `INSERT INTO app.payment_webhook_events
               (provider, event_id, event_type, signature_valid, payload_redacted, received_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (provider, event_id) DO NOTHING`,
            [
              provider,
              event.eventId,
              event.eventType,
              signatureValid,
              JSON.stringify(event.payloadRedacted),
              now,
            ],
          );
          if (insertedCount !== 1) {
            await tx.audit({
              actorType: "system",
              actorId: null,
              action: "payment.webhook.duplicate",
              objectType: "payment_webhook",
              objectId: null,
              metadata: { provider, event_id: event.eventId },
            });
            return { kind: "duplicate" };
          }

          const { rows: orderRows } = await tx.db.query<OrderRow>(
            `SELECT id, date_id, user_id, amount_minor, currency, state, provider,
                    provider_order_id, paid_at, created_at
             FROM app.payment_orders
             WHERE provider = $1 AND provider_order_id = $2
             FOR UPDATE`,
            [provider, event.providerOrderId],
          );
          const orderRow = orderRows[0];
          if (orderRow === undefined) {
            await tx.audit({
              actorType: "system",
              actorId: null,
              action: "payment.webhook.unknown_order",
              objectType: "payment_webhook",
              objectId: null,
              metadata: { provider, event_id: event.eventId },
            });
            return { kind: "not_found" };
          }

          const { rows: dateRows } = await tx.db.query<DateLockRow>(
            `SELECT d.id, d.user_a, d.user_b, d.status, d.machine_version, d.revision,
                    d.machine_context, d.start_at, v.name AS venue_name
             FROM app.dates d LEFT JOIN app.venues v ON v.id = d.venue_id
             WHERE d.id = $1 FOR UPDATE OF d`,
            [orderRow.date_id],
          );
          const dateRow = dateRows[0];
          if (dateRow === undefined) throw new Error("payments: order references missing date");

          let record = toDateRecord(dateRow);
          const expectedRev = record.revision;
          let nextOrderState: PaymentState = orderRow.state;
          const orderAmountMinor = Number(orderRow.amount_minor);

          if (event.eventType === "payment.succeeded") {
            if (
              (event.amountMinor !== null && event.amountMinor !== orderAmountMinor) ||
              (event.currency !== null && event.currency !== orderRow.currency)
            ) {
              await tx.db.query(
                `UPDATE app.payment_webhook_events SET processed_at = $3
                 WHERE provider = $1 AND event_id = $2`,
                [provider, event.eventId, now],
              );
              await tx.audit({
                actorType: "system",
                actorId: null,
                action: "payment.webhook.amount_mismatch",
                objectType: "payment_order",
                objectId: orderRow.id,
                metadata: {
                  expected_minor: orderAmountMinor,
                  received_minor: event.amountMinor,
                  expected_currency: orderRow.currency,
                  received_currency: event.currency,
                },
              });
              return { kind: "mismatch" };
            }
            if (orderRow.state === "PAYMENT_CREATED" || orderRow.state === "REQUIRES_ACTION") {
              PAYMENT_LIFECYCLE.assertCan(orderRow.state, "PAID");
              nextOrderState = "PAID";
              await tx.db.query(
                `UPDATE app.payment_orders SET state = 'PAID', paid_at = $2, updated_at = $2
                 WHERE id = $1`,
                [orderRow.id, now],
              );
              if (record.state === "BOTH_ACCEPTED") {
                const opened = transition(record, { type: "PAYMENTS_OPENED" }, BOOKING_ACTOR);
                if (opened.ok) record = opened.date;
              }
              const party: Party = dateRow.user_a === orderRow.user_id ? "A" : "B";
              const paidRes = transition(record, { type: "PARTY_PAID", party }, PAYMENTS_ACTOR);
              if (paidRes.ok) {
                record = paidRes.date;
                if (record.state === "BOTH_PAID") {
                  record = applyDomain(record, { type: "VENUE_CONFIRMED" }, OPS_ACTOR);
                  record = applyDomain(record, { type: "BOOKING_CONFIRMED" }, BOOKING_ACTOR);
                }
              }
            }
          } else if (event.eventType === "payment.failed") {
            if (orderRow.state === "PAYMENT_CREATED" || orderRow.state === "REQUIRES_ACTION") {
              PAYMENT_LIFECYCLE.assertCan(orderRow.state, "FAILED");
              nextOrderState = "FAILED";
              await tx.db.query(
                `UPDATE app.payment_orders SET state = 'FAILED', updated_at = $2 WHERE id = $1`,
                [orderRow.id, now],
              );
            }
          } else if (event.eventType === "payment.expired") {
            if (orderRow.state === "PAYMENT_CREATED" || orderRow.state === "REQUIRES_ACTION") {
              PAYMENT_LIFECYCLE.assertCan(orderRow.state, "EXPIRED");
              nextOrderState = "EXPIRED";
              await tx.db.query(
                `UPDATE app.payment_orders SET state = 'EXPIRED', updated_at = $2 WHERE id = $1`,
                [orderRow.id, now],
              );
            }
          } else if (
            event.eventType === "refund.succeeded" ||
            event.eventType === "refund.failed"
          ) {
            const { rows: refundRows } = await tx.db.query<RefundRow>(
              event.providerRefundId !== null
                ? `SELECT id, amount_minor, state, reason, settled_at
                   FROM app.refunds
                   WHERE payment_order_id = $1 AND (provider_refund_id = $2 OR provider_refund_id IS NULL)
                   ORDER BY (provider_refund_id = $2) DESC NULLS LAST, created_at DESC
                   LIMIT 1 FOR UPDATE`
                : `SELECT id, amount_minor, state, reason, settled_at
                   FROM app.refunds
                   WHERE payment_order_id = $1 AND state IN ('REQUESTED', 'PENDING')
                   ORDER BY created_at DESC
                   LIMIT 1 FOR UPDATE`,
              event.providerRefundId !== null
                ? [orderRow.id, event.providerRefundId]
                : [orderRow.id],
            );
            const refundRow = refundRows[0];
            if (refundRow !== undefined) {
              if (
                event.eventType === "refund.succeeded" &&
                event.amountMinor !== null &&
                event.amountMinor !== Number(refundRow.amount_minor)
              ) {
                await tx.db.query(
                  `UPDATE app.payment_webhook_events SET processed_at = $3
                   WHERE provider = $1 AND event_id = $2`,
                  [provider, event.eventId, now],
                );
                await tx.audit({
                  actorType: "system",
                  actorId: null,
                  action: "payment.webhook.refund_amount_mismatch",
                  objectType: "payment_order",
                  objectId: orderRow.id,
                  metadata: {
                    expected_minor: Number(refundRow.amount_minor),
                    received_minor: event.amountMinor,
                  },
                });
                return { kind: "mismatch" };
              }
              const targetRefundState: RefundState =
                event.eventType === "refund.succeeded" ? "SUCCEEDED" : "FAILED";
              if (REFUND_LIFECYCLE.can(refundRow.state, targetRefundState)) {
                await tx.db.query(
                  `UPDATE app.refunds
                   SET state = $2, settled_at = $3, provider_refund_id = coalesce(provider_refund_id, $4)
                   WHERE id = $1`,
                  [refundRow.id, targetRefundState, now, event.providerRefundId],
                );
              }
            }
            if (event.eventType === "refund.succeeded") {
              const { rows: totals } = await tx.db.query<{ total_minor: string }>(
                `SELECT coalesce(sum(amount_minor), 0)::text AS total_minor
                 FROM app.refunds WHERE payment_order_id = $1 AND state = 'SUCCEEDED'`,
                [orderRow.id],
              );
              const totalRefunded = Number(totals[0]?.total_minor ?? "0");
              if (totalRefunded > 0) {
                const candidateOrderState: PaymentState =
                  totalRefunded >= orderAmountMinor ? "REFUNDED" : "PARTIALLY_REFUNDED";
                if (PAYMENT_LIFECYCLE.can(orderRow.state, candidateOrderState)) {
                  nextOrderState = candidateOrderState;
                  await tx.db.query(
                    `UPDATE app.payment_orders SET state = $2, updated_at = $3 WHERE id = $1`,
                    [orderRow.id, candidateOrderState, now],
                  );
                }
              }
              if (
                record.state === "CANCELLED_REFUND_PENDING" ||
                record.state === "PARTIAL_REFUND"
              ) {
                const { rowCount: pendingRefunds } = await tx.db.query(
                  `SELECT 1 FROM app.refunds r
                   JOIN app.payment_orders p ON p.id = r.payment_order_id
                   WHERE p.date_id = $1 AND r.state IN ('REQUESTED', 'PENDING')
                   LIMIT 1`,
                  [dateRow.id],
                );
                const { rowCount: pendingOrders } = await tx.db.query(
                  `SELECT 1 FROM app.payment_orders
                   WHERE date_id = $1 AND state = 'REFUND_REQUESTED'
                   LIMIT 1`,
                  [dateRow.id],
                );
                if ((pendingRefunds ?? 0) === 0 && (pendingOrders ?? 0) === 0) {
                  const settled = transition(record, { type: "REFUND_SETTLED" }, PAYMENTS_ACTOR);
                  if (settled.ok) record = settled.date;
                }
              }
            }
          } else {
            // Exhaustive finalWebhookEventType === "dispute.opened"
            if (PAYMENT_LIFECYCLE.can(orderRow.state, "DISPUTED")) {
              nextOrderState = "DISPUTED";
              await tx.db.query(
                `UPDATE app.payment_orders SET state = 'DISPUTED', updated_at = $2 WHERE id = $1`,
                [orderRow.id, now],
              );
              if (record.state !== "DISPUTED") {
                const disputed = transition(record, { type: "DISPUTE_OPENED" }, PAYMENTS_ACTOR);
                if (disputed.ok) record = disputed.date;
              }
            }
          }

          if (record.revision !== expectedRev) {
            await saveDate(tx.db, dateRow.id, record, expectedRev, dateRow.machine_context);
          }

          await tx.db.query(
            `UPDATE app.payment_webhook_events SET processed_at = $3
             WHERE provider = $1 AND event_id = $2`,
            [provider, event.eventId, now],
          );

          await tx.audit({
            actorType: "system",
            actorId: null,
            action: "payment.webhook.settled",
            objectType: "payment_order",
            objectId: orderRow.id,
            metadata: {
              event_type: event.eventType,
              order_state: nextOrderState,
              date_state: record.state,
            },
          });

          return { kind: "processed", dateState: record.state, orderState: nextOrderState };
        },
        context,
      ),

    cancelAndRefund: (userId, dateId, reason, provider, now, context = {}) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<CancelOutcome> => {
          const { rows } = await tx.db.query<DateLockRow>(`${SELECT_DATE} FOR UPDATE OF d`, [
            dateId,
            userId,
          ]);
          const dateRow = rows[0];
          if (dateRow === undefined) {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "date.booking.cancel_not_found",
              objectType: "date",
              objectId: dateId,
            });
            return { kind: "not_found" };
          }
          let record = toDateRecord(dateRow);
          const expectedRev = record.revision;
          const party: Party = dateRow.user_a === userId ? "A" : "B";
          const cancelResult = transition(record, { type: "CANCEL" }, { kind: "user", party });
          if (!cancelResult.ok) {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "date.booking.cancel_refused",
              objectType: "date",
              objectId: dateId,
              metadata: { state: record.state },
            });
            return { kind: "wrong_state", dateState: record.state };
          }
          record = cancelResult.date;

          const { rows: paidOrders } = await tx.db.query<OrderRow>(
            `SELECT id, date_id, user_id, amount_minor, currency, state, provider,
                    provider_order_id, paid_at, created_at
             FROM app.payment_orders
             WHERE date_id = $1 AND state = 'PAID'
             FOR UPDATE`,
            [dateId],
          );

          let callerRefundMinor = 0;
          let callerPercentage: 0 | 50 | 100 = 0;
          let callerTier: RefundTier | null = null;
          let allSettled = true;

          for (const order of paidOrders) {
            const amountMinor = Number(order.amount_minor);
            const decision = decideRefundPolicy({
              amountMinor,
              startsAt: dateRow.start_at ?? now,
              cancelledAt: now,
              reason,
            });
            if (order.user_id === userId) {
              callerRefundMinor = decision.refundMinor;
              callerPercentage = decision.percentage;
              callerTier = decision.tier;
            }
            if (decision.refundMinor > 0 && order.provider_order_id !== null) {
              const key = idempotencyKey(dateId, order.user_id, `refund_${reason}`, 1);
              const res = await provider.requestRefund({
                providerOrderId: order.provider_order_id,
                amountMinor: decision.refundMinor,
                currency: order.currency,
                idempotencyKey: key,
                reason,
              });
              REFUND_LIFECYCLE.assertCan("REQUESTED", res.state);
              await tx.db.query(
                `INSERT INTO app.refunds
                   (payment_order_id, amount_minor, state, reason, requested_by, provider_refund_id,
                    idempotency_key, created_at, settled_at)
                 VALUES ($1, $2, $3, $4, 'user', $5, $6, $7, $8)
                 ON CONFLICT (idempotency_key) DO NOTHING`,
                [
                  order.id,
                  decision.refundMinor,
                  res.state,
                  reason,
                  res.providerRefundId,
                  key,
                  now,
                  res.settledAt,
                ],
              );
              const targetOrderState: PaymentState =
                res.state === "SUCCEEDED"
                  ? decision.refundMinor >= amountMinor
                    ? "REFUNDED"
                    : "PARTIALLY_REFUNDED"
                  : "REFUND_REQUESTED";
              PAYMENT_LIFECYCLE.assertCan(order.state, targetOrderState);
              await tx.db.query(
                `UPDATE app.payment_orders SET state = $2, updated_at = $3 WHERE id = $1`,
                [order.id, targetOrderState, now],
              );
              if (res.state !== "SUCCEEDED") allSettled = false;
            }
          }

          if (
            allSettled &&
            (record.state === "CANCELLED_REFUND_PENDING" || record.state === "PARTIAL_REFUND")
          ) {
            record = applyDomain(record, { type: "REFUND_SETTLED" }, PAYMENTS_ACTOR);
          }

          if (record.revision !== expectedRev) {
            await saveDate(tx.db, dateId, record, expectedRev, dateRow.machine_context);
          }

          await tx.audit({
            actorType: "user",
            actorId: userId,
            action: "date.booking.cancelled",
            objectType: "date",
            objectId: dateId,
            metadata: {
              reason,
              date_state: record.state,
              refund_percentage: callerPercentage,
            },
          });

          return {
            kind: "cancelled",
            dateState: record.state,
            refundMinor: callerRefundMinor,
            percentage: callerPercentage,
            tier: callerTier,
          };
        },
        context,
      ),

    async expireDueOrders(cutoff, limit = 100) {
      const { rows } = await pool.query<{ id: string; state: PaymentState }>(
        `SELECT id, state FROM app.payment_orders
         WHERE state IN ('PAYMENT_CREATED', 'REQUIRES_ACTION') AND created_at <= $1
         LIMIT $2`,
        [cutoff, limit],
      );
      let count = 0;
      for (const row of rows) {
        if (!PAYMENT_LIFECYCLE.can(row.state, "EXPIRED")) continue;
        const { rowCount } = await pool.query(
          `UPDATE app.payment_orders SET state = 'EXPIRED', updated_at = now()
           WHERE id = $1 AND state = $2`,
          [row.id, row.state],
        );
        if (rowCount === 1) count += 1;
      }
      return count;
    },
  };
}
