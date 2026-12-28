import { createHmac } from "node:crypto";

import { createDate, transition } from "@serendipity/domain";
import type { Actor, DateEvent, DateRecord, DateState, Party } from "@serendipity/domain";

import { inAuditedTransaction } from "./audit.js";
import type { TransactionPool } from "./audit.js";
import type { Queryable } from "./queryable.js";

export type CheckinMethod = "qr" | "staff_manual" | "sms_fallback" | "paper_fallback";

export interface CheckinPassView {
  readonly dateId: string;
  readonly dateState: DateState;
  readonly myCheckedIn: boolean;
  readonly bothCheckedIn: boolean;
  readonly revealed: boolean;
  readonly checkinCode: string;
  readonly startsAt: Date | null;
  readonly venueName: string | null;
  readonly venueAddress: string | null;
}

export type CheckinOutcome =
  | { readonly kind: "checked_in"; readonly pass: CheckinPassView }
  | { readonly kind: "not_found" }
  | { readonly kind: "wrong_state"; readonly dateState: DateState };

export interface CheckinRepository {
  passForUserDate(userId: string, dateId: string, secret: string): Promise<CheckinPassView | null>;
  checkIn(
    userId: string,
    dateId: string,
    method: CheckinMethod,
    secret: string,
    now: Date,
    context?: { traceId?: string },
  ): Promise<CheckinOutcome>;
  advanceEndedDates(now: Date, limit?: number): Promise<number>;
}

interface DateRow {
  id: string;
  user_a: string;
  user_b: string;
  status: DateState;
  machine_version: number;
  revision: number;
  machine_context: Partial<DateRecord> & { meeting_plan?: unknown };
  start_at: Date | null;
  end_at: Date | null;
  venue_name: string | null;
  venue_address: string | null;
}

const MERCHANT_ACTOR: Actor = { kind: "merchant" };
const SCHEDULER_ACTOR: Actor = { kind: "system", source: "scheduler" };
const OPS_ACTOR: Actor = { kind: "staff", role: "ops" };

function toDateRecord(row: DateRow): DateRecord {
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

function applyDomain(record: DateRecord, event: DateEvent, actor: Actor): DateRecord {
  const result = transition(record, event, actor);
  if (!result.ok) {
    throw new Error(
      `checkins: domain refused ${event.type} in ${record.state}: ${result.error.message}`,
    );
  }
  return result.date;
}

export function deriveCheckinCode(dateId: string, userId: string, secret: string): string {
  const digest = createHmac("sha256", secret).update(`checkin:${dateId}:${userId}`).digest();
  const num = ((digest[0] ?? 0) << 16) | ((digest[1] ?? 0) << 8) | (digest[2] ?? 0);
  return String(num % 1_000_000).padStart(6, "0");
}

function toPassView(
  row: DateRow,
  record: DateRecord,
  userId: string,
  secret: string,
): CheckinPassView {
  const party: Party = row.user_a === userId ? "A" : "B";
  const myCheckedIn = record.checkedIn[party];
  const bothCheckedIn = record.checkedIn.A && record.checkedIn.B;
  const revealed =
    record.state === "REVEALED" ||
    record.state === "COMPLETED" ||
    record.state === "POST_DATE_FEEDBACK" ||
    record.state === "CLOSED";
  return {
    dateId: row.id,
    dateState: record.state,
    myCheckedIn,
    bothCheckedIn,
    revealed,
    checkinCode: deriveCheckinCode(row.id, userId, secret),
    startsAt: row.start_at,
    venueName: row.venue_name,
    venueAddress: row.venue_address,
  };
}

const SELECT_DATE = `
  SELECT d.id, d.user_a, d.user_b, d.status, d.machine_version, d.revision,
         d.machine_context, d.start_at, d.end_at,
         v.name AS venue_name, v.address AS venue_address
  FROM app.dates d
  LEFT JOIN app.venues v ON v.id = d.venue_id
  WHERE d.id = $1 AND (d.user_a = $2 OR d.user_b = $2)`;

export function pgCheckinRepository(pool: TransactionPool & Queryable): CheckinRepository {
  return {
    async passForUserDate(userId, dateId, secret) {
      const { rows } = await pool.query<DateRow>(SELECT_DATE, [dateId, userId]);
      const row = rows[0];
      if (row === undefined) return null;
      return toPassView(row, toDateRecord(row), userId, secret);
    },

    checkIn: (userId, dateId, method, secret, now, context = {}) =>
      inAuditedTransaction(
        pool,
        async (tx): Promise<CheckinOutcome> => {
          const { rows } = await tx.db.query<DateRow>(`${SELECT_DATE} FOR UPDATE OF d`, [
            dateId,
            userId,
          ]);
          const row = rows[0];
          if (row === undefined) {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "date.checkin.not_found",
              objectType: "date",
              objectId: dateId,
            });
            return { kind: "not_found" };
          }
          let record = toDateRecord(row);
          const expectedRev = record.revision;
          const party: Party = row.user_a === userId ? "A" : "B";

          if (
            record.state === "REVEALED" ||
            record.state === "COMPLETED" ||
            record.state === "POST_DATE_FEEDBACK"
          ) {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "date.checkin.already_revealed",
              objectType: "date",
              objectId: dateId,
            });
            return { kind: "checked_in", pass: toPassView(row, record, userId, secret) };
          }

          if (record.state !== "CONFIRMED" && record.state !== "CHECKIN_PARTIAL") {
            await tx.audit({
              actorType: "user",
              actorId: userId,
              action: "date.checkin.refused",
              objectType: "date",
              objectId: dateId,
              metadata: { state: record.state },
            });
            return { kind: "wrong_state", dateState: record.state };
          }

          await tx.db.query(
            `INSERT INTO app.checkins (date_id, user_id, method, verified_at, venue_attested)
             VALUES ($1, $2, $3, $4, true)
             ON CONFLICT (date_id, user_id) DO NOTHING`,
            [dateId, userId, method, now],
          );

          record = applyDomain(record, { type: "PARTY_CHECKED_IN", party }, MERCHANT_ACTOR);
          if (record.state === "BOTH_CHECKED_IN") {
            record = applyDomain(record, { type: "REVEAL" }, MERCHANT_ACTOR);
          }

          if (record.revision !== expectedRev) {
            const nextContext = {
              ...row.machine_context,
              accepted: record.accepted,
              paymentsOpened: record.paymentsOpened,
              paid: record.paid,
              venueConfirmed: record.venueConfirmed,
              checkedIn: record.checkedIn,
              heldFrom: record.heldFrom,
            };
            const { rowCount } = await tx.db.query(
              `UPDATE app.dates
                 SET status = $2, revision = $3, machine_context = $4, updated_at = $5
               WHERE id = $1 AND revision = $6`,
              [
                dateId,
                record.state,
                record.revision,
                JSON.stringify(nextContext),
                now,
                expectedRev,
              ],
            );
            if (rowCount !== 1) throw new Error("checkins: date modified concurrently");
          }

          await tx.audit({
            actorType: "user",
            actorId: userId,
            action: "date.checkin.recorded",
            objectType: "date",
            objectId: dateId,
            metadata: { party, method, date_state: record.state },
          });

          return { kind: "checked_in", pass: toPassView(row, record, userId, secret) };
        },
        context,
      ),

    async advanceEndedDates(now, limit = 100) {
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM app.dates
         WHERE end_at <= $1 AND (status IN ('REVEALED', 'COMPLETED')
           OR (machine_context ? 'meeting_plan' AND (
             (status IN ('CONFIRMED','CHECKIN_PARTIAL') AND machine_context->>'paymentsOpened' = 'false')
             OR (status = 'PAYMENT_PENDING' AND machine_context->'paid' = '{"A":false,"B":false}'::jsonb)
           )))
         LIMIT $2`,
        [now, limit],
      );
      let advanced = 0;
      for (const { id } of rows) {
        const done = await inAuditedTransaction(pool, async (tx) => {
          const locked = await tx.db.query<DateRow>(
            `SELECT id, user_a, user_b, status, machine_version, revision, machine_context,
                    start_at, end_at, NULL::text AS venue_name, NULL::text AS venue_address
             FROM app.dates WHERE id = $1 FOR UPDATE SKIP LOCKED`,
            [id],
          );
          const row = locked.rows[0];
          if (row === undefined) {
            await tx.audit({
              actorType: "system",
              actorId: null,
              action: "date.feedback.advance_skipped",
              objectType: "date",
              objectId: id,
            });
            return false;
          }
          let record = toDateRecord(row);
          const expectedRev = record.revision;
          // Release an unused slot without manufacturing a check-in, feedback or a refund.
          if (
            row.machine_context.meeting_plan !== undefined &&
            row.end_at !== null &&
            row.end_at <= now &&
            ((record.state === "PAYMENT_PENDING" && !record.paid.A && !record.paid.B) ||
              (!record.paymentsOpened &&
                (record.state === "CONFIRMED" || record.state === "CHECKIN_PARTIAL")))
          ) {
            record = applyDomain(record, { type: "EXPIRE" }, SCHEDULER_ACTOR);
          }
          if (record.state === "REVEALED") {
            record = applyDomain(record, { type: "DATE_ENDED" }, OPS_ACTOR);
          }
          if (record.state === "COMPLETED") {
            record = applyDomain(record, { type: "FEEDBACK_OPENED" }, SCHEDULER_ACTOR);
          }
          if (record.revision === expectedRev) {
            await tx.audit({
              actorType: "system",
              actorId: null,
              action: "date.feedback.advance_noop",
              objectType: "date",
              objectId: id,
            });
            return false;
          }
          const nextContext = {
            ...row.machine_context,
            accepted: record.accepted,
            paymentsOpened: record.paymentsOpened,
            paid: record.paid,
            venueConfirmed: record.venueConfirmed,
            checkedIn: record.checkedIn,
            heldFrom: record.heldFrom,
          };
          await tx.db.query(
            `UPDATE app.dates SET status = $2, revision = $3, machine_context = $4, updated_at = $5
             WHERE id = $1 AND revision = $6`,
            [id, record.state, record.revision, JSON.stringify(nextContext), now, expectedRev],
          );
          await tx.audit({
            actorType: "system",
            actorId: null,
            action:
              record.state === "EXPIRED" ? "date.arrangement.expired" : "date.feedback.opened",
            objectType: "date",
            objectId: id,
          });
          return true;
        });
        if (done) advanced += 1;
      }
      return advanced;
    },
  };
}
