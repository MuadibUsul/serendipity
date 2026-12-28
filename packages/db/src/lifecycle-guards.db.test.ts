// The lifecycle guards (migration 0009) against their TypeScript tables:
// for every table, every ordered pair of distinct states is tried as the
// application role, and the database must allow exactly the declared edges.
import { CHALLENGE_LIFECYCLE, SESSION_LIFECYCLE } from "@serendipity/auth";
import type { Lifecycle } from "@serendipity/domain";
import { ACCOUNT_LIFECYCLE } from "@serendipity/identity";
import { INVITE_LIFECYCLE } from "@serendipity/invitations";
import { MEDIA_LIFECYCLE } from "@serendipity/media";
import { PAYMENT_LIFECYCLE, REFUND_LIFECYCLE } from "@serendipity/payments";
import { DELETION_LIFECYCLE } from "@serendipity/privacy";
import { VERSION_LIFECYCLE } from "@serendipity/profile";
import { REPORT_LIFECYCLE } from "@serendipity/safety";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate } from "./migrations.js";
import { createLoginRole, createTestDatabase, urlFor } from "./test-db.js";
import type { TestDatabase } from "./test-db.js";

let db: TestDatabase;
let role: Awaited<ReturnType<typeof createLoginRole>>;
let admin: pg.Pool;
let app: pg.Pool;

beforeAll(async () => {
  db = await createTestDatabase();
  await migrate(db.url, "up");
  role = await createLoginRole("serendipity_app");
  admin = new pg.Pool({ connectionString: db.url });
  app = new pg.Pool({ connectionString: urlFor(db.name, role) });
});

afterAll(async () => {
  await app.end();
  await admin.end();
  await db.drop();
  await role.drop();
});

async function newUser(): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    "INSERT INTO app.users (status) VALUES ('active') RETURNING id",
  );
  return rows[0]?.id ?? "";
}

/** How to put a row in a state, and how to try moving it. */
interface Table<S extends string> {
  readonly lifecycle: Lifecycle<S>;
  insert(state: S): Promise<string>;
  update(id: string, to: S): Promise<unknown>;
}

const RESPONDED = new Set(["accepted", "declined"]);

const invites: Table<(typeof INVITE_LIFECYCLE.states)[number]> = {
  lifecycle: INVITE_LIFECYCLE,
  async insert(state) {
    const [a, b] = [await newUser(), await newUser()];
    const { rows } = await admin.query<{ id: string }>(
      "INSERT INTO app.dates (user_a, user_b) VALUES ($1, $2) RETURNING id",
      [a, b],
    );
    const invite = await admin.query<{ id: string }>(
      `INSERT INTO app.date_invites (date_id, user_id, status, responded_at, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '1 day') RETURNING id`,
      [rows[0]?.id, a, state, RESPONDED.has(state) ? new Date() : null],
    );
    return invite.rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.date_invites
       SET status = $2, responded_at = CASE WHEN $3 THEN coalesce(responded_at, now()) END
       WHERE id = $1`,
      [id, to, RESPONDED.has(to)],
    ),
};

const versions: Table<(typeof VERSION_LIFECYCLE.states)[number]> = {
  lifecycle: VERSION_LIFECYCLE,
  async insert(state) {
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.profile_versions (user_id, version, approval_state, approved_at)
       VALUES ($1, 1, $2, now()) RETURNING id`,
      [await newUser(), state],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query("UPDATE app.profile_versions SET approval_state = $2 WHERE id = $1", [id, to]),
};

const media: Table<(typeof MEDIA_LIFECYCLE.states)[number]> = {
  lifecycle: MEDIA_LIFECYCLE,
  async insert(state) {
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.media_assets (owner_user_id, object_key, purpose, retention_until, status)
       VALUES ($1, 'photos/' || gen_random_uuid(), 'visual_matching', now() + interval '1 day', $2)
       RETURNING id`,
      [await newUser(), state],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) => app.query("UPDATE app.media_assets SET status = $2 WHERE id = $1", [id, to]),
};

const accounts: Table<(typeof ACCOUNT_LIFECYCLE.states)[number]> = {
  lifecycle: ACCOUNT_LIFECYCLE,
  async insert(state) {
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.users (status, deleted_at) VALUES ($1, CASE WHEN $1 = 'deleted' THEN now() END)
       RETURNING id`,
      [state],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.users SET status = $2,
         deleted_at = CASE WHEN $2 = 'deleted' THEN coalesce(deleted_at, now()) END
       WHERE id = $1`,
      [id, to],
    ),
};

const deletions: Table<(typeof DELETION_LIFECYCLE.states)[number]> = {
  lifecycle: DELETION_LIFECYCLE,
  async insert(state) {
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.account_deletion_requests (user_id, status, completed_at, failure_stage)
       VALUES ($1, $2, CASE WHEN $2 = 'completed' THEN now() END,
               CASE WHEN $2 = 'failed' THEN 'database' END)
       RETURNING id`,
      [await newUser(), state],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.account_deletion_requests SET status = $2,
         completed_at = CASE WHEN $2 = 'completed' THEN coalesce(completed_at, now()) END,
         failure_stage = CASE WHEN $2 = 'failed' THEN coalesce(failure_stage, 'database') END
       WHERE id = $1`,
      [id, to],
    ),
};

const ENDED = (state: string, open: string) => (state === open ? null : new Date());

const challenges: Table<(typeof CHALLENGE_LIFECYCLE.states)[number]> = {
  lifecycle: CHALLENGE_LIFECYCLE,
  async insert(state) {
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.auth_challenges
         (phone_hash, ip_hash, code_hash, status, expires_at, created_at, ended_at)
       VALUES (gen_random_uuid()::text, 'ip', 'code', $1, now() + interval '5 minutes', now(), $2)
       RETURNING id`,
      [state, ENDED(state, "pending")],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.auth_challenges SET status = $2,
         ended_at = CASE WHEN $2 = 'pending' THEN NULL ELSE coalesce(ended_at, now()) END
       WHERE id = $1`,
      [id, to],
    ),
};

const sessions: Table<(typeof SESSION_LIFECYCLE.states)[number]> = {
  lifecycle: SESSION_LIFECYCLE,
  async insert(state) {
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.auth_sessions
         (family_id, user_id, status, access_hash, access_expires_at, refresh_hash,
          refresh_expires_at, created_at, ended_at)
       VALUES (gen_random_uuid(), $1, $2, gen_random_uuid()::text, now(), gen_random_uuid()::text,
               now(), now(), $3)
       RETURNING id`,
      [await newUser(), state, ENDED(state, "active")],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.auth_sessions SET status = $2,
         ended_at = CASE WHEN $2 = 'active' THEN NULL ELSE coalesce(ended_at, now()) END
       WHERE id = $1`,
      [id, to],
    ),
};

const reports: Table<(typeof REPORT_LIFECYCLE.states)[number]> = {
  lifecycle: REPORT_LIFECYCLE,
  async insert(state) {
    const [a, b] = [await newUser(), await newUser()];
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.safety_reports (reporter_id, subject_id, category, risk, status, decided_at)
       VALUES ($1, $2, 'other', 'standard', $3, CASE WHEN $3 = 'open' THEN NULL ELSE now() END)
       RETURNING id`,
      [a, b, state],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.safety_reports SET status = $2,
         decided_at = CASE WHEN $2 = 'open' THEN NULL ELSE coalesce(decided_at, now()) END
       WHERE id = $1`,
      [id, to],
    ),
};

const PAID_STATES = new Set([
  "PAID",
  "REFUND_REQUESTED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
  "DISPUTED",
]);

const paymentOrders: Table<(typeof PAYMENT_LIFECYCLE.states)[number]> = {
  lifecycle: PAYMENT_LIFECYCLE,
  async insert(state) {
    const [a, b] = [await newUser(), await newUser()];
    const { rows: dRows } = await admin.query<{ id: string }>(
      "INSERT INTO app.dates (user_a, user_b) VALUES ($1, $2) RETURNING id",
      [a, b],
    );
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.payment_orders
         (date_id, user_id, amount_minor, currency, state, provider, idempotency_key, paid_at)
       VALUES ($1, $2, 8800, 'CNY', $3, 'sandbox-pay', gen_random_uuid()::text,
               CASE WHEN $4 THEN now() ELSE NULL END)
       RETURNING id`,
      [dRows[0]?.id, a, state, PAID_STATES.has(state)],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.payment_orders SET state = $2,
         paid_at = CASE WHEN $3 THEN coalesce(paid_at, now()) ELSE paid_at END
       WHERE id = $1`,
      [id, to, PAID_STATES.has(to)],
    ),
};

const SETTLED_REFUND = new Set(["SUCCEEDED", "FAILED"]);

const refunds: Table<(typeof REFUND_LIFECYCLE.states)[number]> = {
  lifecycle: REFUND_LIFECYCLE,
  async insert(state) {
    const orderId = await paymentOrders.insert("PAID");
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO app.refunds
         (payment_order_id, amount_minor, state, reason, requested_by, idempotency_key, settled_at)
       VALUES ($1, 8800, $2, 'user_cancel', 'user', gen_random_uuid()::text,
               CASE WHEN $3 THEN now() ELSE NULL END)
       RETURNING id`,
      [orderId, state, SETTLED_REFUND.has(state)],
    );
    return rows[0]?.id ?? "";
  },
  update: (id, to) =>
    app.query(
      `UPDATE app.refunds SET state = $2,
         settled_at = CASE WHEN $3 THEN coalesce(settled_at, now()) ELSE NULL END
       WHERE id = $1`,
      [id, to, SETTLED_REFUND.has(to)],
    ),
};

async function attempt(update: () => Promise<unknown>): Promise<"allowed" | "refused"> {
  try {
    await update();
    return "allowed";
  } catch (error) {
    // Only the guard's refusal counts; any other failure is a broken test.
    if ((error as { code?: string }).code !== "23514") throw error;
    expect((error as Error).message).toMatch(/is not an allowed move/);
    return "refused";
  }
}

describe.each([
  ["app.date_invites.status", invites],
  ["app.profile_versions.approval_state", versions],
  ["app.media_assets.status", media],
  ["app.users.status", accounts],
  ["app.account_deletion_requests.status", deletions],
  ["app.auth_challenges.status", challenges],
  ["app.auth_sessions.status", sessions],
  ["app.safety_reports.status", reports],
  ["app.payment_orders.state", paymentOrders],
  ["app.refunds.state", refunds],
] as const)("%s", (_name, table: Table<string>) => {
  it("allows exactly the moves its lifecycle declares", async () => {
    const { lifecycle } = table;
    const seen: Record<string, "allowed" | "refused"> = {};
    const want: Record<string, "allowed" | "refused"> = {};
    for (const from of lifecycle.states) {
      for (const to of lifecycle.states) {
        if (from === to) continue;
        const id = await table.insert(from);
        seen[`${from}>${to}`] = await attempt(() => table.update(id, to));
        want[`${from}>${to}`] = lifecycle.can(from, to) ? "allowed" : "refused";
      }
    }
    expect(seen).toEqual(want);
  });

  it("never refuses staying in the same state", async () => {
    for (const state of table.lifecycle.states) {
      const id = await table.insert(state);
      expect(await attempt(() => table.update(id, state))).toBe("allowed");
    }
  });
});
