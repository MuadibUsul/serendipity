import type { Queryable } from "./queryable.js";

export interface StoredOnboardingSessionPayload {
  readonly user_id: string;
  readonly new_account: boolean;
  readonly access_token: string;
  readonly access_expires_at: string;
  readonly refresh_token: string;
  readonly refresh_expires_at: string;
}

export interface StoredPairCodeRow {
  readonly code: string;
  readonly status: "pending" | "completed";
  readonly initiatorUserId: string | null;
  readonly completedUserId: string | null;
  readonly agentName: string | null;
  readonly personalAura: string | null;
  readonly session: StoredOnboardingSessionPayload | null;
  readonly expiresAt: Date;
}

export type PairCodeLookupResult =
  | { readonly kind: "not_found" }
  | { readonly kind: "expired" }
  | { readonly kind: "found"; readonly row: StoredPairCodeRow };

export interface AgentOnboardingCodeRepository {
  createClaimCode(input: {
    readonly code: string;
    readonly completedUserId: string | null;
    readonly agentName: string;
    readonly personalAura: string;
    readonly session: StoredOnboardingSessionPayload;
    readonly expiresAt: Date;
    readonly now: Date;
  }): Promise<boolean>;

  consumeClaimCode(code: string, now: Date): Promise<StoredOnboardingSessionPayload | null>;

  createPairCode(input: {
    readonly code: string;
    readonly initiatorUserId: string | null;
    readonly expiresAt: Date;
    readonly now: Date;
  }): Promise<boolean>;

  getPairCode(code: string, now: Date): Promise<PairCodeLookupResult>;

  completePairCode(input: {
    readonly code: string;
    readonly completedUserId: string | null;
    readonly agentName: string;
    readonly personalAura: string;
    readonly session: StoredOnboardingSessionPayload;
    readonly now: Date;
  }): Promise<"ok" | "not_found" | "expired" | "conflict">;

  pollPairCode(code: string, now: Date): Promise<PairCodeLookupResult>;
}

const MAX_IN_MEMORY_CODES = 4_000;

function parseSessionPayload(raw: unknown): StoredOnboardingSessionPayload | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec["user_id"] !== "string" ||
    typeof rec["new_account"] !== "boolean" ||
    typeof rec["access_token"] !== "string" ||
    typeof rec["access_expires_at"] !== "string" ||
    typeof rec["refresh_token"] !== "string" ||
    typeof rec["refresh_expires_at"] !== "string"
  ) {
    return null;
  }
  return {
    user_id: rec["user_id"],
    new_account: rec["new_account"],
    access_token: rec["access_token"],
    access_expires_at: rec["access_expires_at"],
    refresh_token: rec["refresh_token"],
    refresh_expires_at: rec["refresh_expires_at"],
  };
}

export function inMemoryAgentOnboardingCodeRepository(): AgentOnboardingCodeRepository {
  interface InMemoryRow {
    readonly code: string;
    readonly kind: "pair" | "claim";
    status: "pending" | "completed" | "claimed";
    readonly initiatorUserId: string | null;
    completedUserId: string | null;
    agentName: string | null;
    personalAura: string | null;
    session: StoredOnboardingSessionPayload | null;
    readonly expiresAtMs: number;
  }

  const rows = new Map<string, InMemoryRow>();

  const evictExpiredOrOldest = (nowMs: number): void => {
    for (const [k, v] of rows) {
      if (v.expiresAtMs <= nowMs) rows.delete(k);
    }
    while (rows.size >= MAX_IN_MEMORY_CODES) {
      const oldest = rows.keys().next().value;
      if (oldest === undefined) break;
      rows.delete(oldest);
    }
  };

  return {
    createClaimCode(input) {
      const nowMs = input.now.getTime();
      evictExpiredOrOldest(nowMs);
      const existing = rows.get(input.code);
      if (existing !== undefined && existing.expiresAtMs > nowMs) {
        return Promise.resolve(false);
      }
      rows.set(input.code, {
        code: input.code,
        kind: "claim",
        status: "pending",
        initiatorUserId: null,
        completedUserId: input.completedUserId,
        agentName: input.agentName,
        personalAura: input.personalAura,
        session: input.session,
        expiresAtMs: input.expiresAt.getTime(),
      });
      return Promise.resolve(true);
    },

    consumeClaimCode(code, now) {
      const entry = rows.get(code);
      if (entry?.kind !== "claim") return Promise.resolve(null);
      if (entry.status !== "pending" || entry.expiresAtMs <= now.getTime()) {
        rows.delete(code);
        return Promise.resolve(null);
      }
      const session = entry.session;
      rows.delete(code);
      return Promise.resolve(session);
    },

    createPairCode(input) {
      const nowMs = input.now.getTime();
      evictExpiredOrOldest(nowMs);
      const existing = rows.get(input.code);
      if (existing !== undefined && existing.expiresAtMs > nowMs) {
        return Promise.resolve(false);
      }
      rows.set(input.code, {
        code: input.code,
        kind: "pair",
        status: "pending",
        initiatorUserId: input.initiatorUserId,
        completedUserId: null,
        agentName: null,
        personalAura: null,
        session: null,
        expiresAtMs: input.expiresAt.getTime(),
      });
      return Promise.resolve(true);
    },

    getPairCode(code, now) {
      const entry = rows.get(code);
      if (entry?.kind !== "pair") return Promise.resolve({ kind: "not_found" });
      if (entry.expiresAtMs <= now.getTime()) {
        rows.delete(code);
        return Promise.resolve({ kind: "expired" });
      }
      return Promise.resolve({
        kind: "found",
        row: {
          code: entry.code,
          status: entry.status === "completed" ? "completed" : "pending",
          initiatorUserId: entry.initiatorUserId,
          completedUserId: entry.completedUserId,
          agentName: entry.agentName,
          personalAura: entry.personalAura,
          session: entry.session,
          expiresAt: new Date(entry.expiresAtMs),
        },
      });
    },

    completePairCode(input) {
      const entry = rows.get(input.code);
      if (entry?.kind !== "pair") return Promise.resolve("not_found");
      if (entry.expiresAtMs <= input.now.getTime()) {
        rows.delete(input.code);
        return Promise.resolve("expired");
      }
      if (entry.status !== "pending") return Promise.resolve("conflict");
      entry.status = "completed";
      entry.completedUserId = input.completedUserId;
      entry.agentName = input.agentName;
      entry.personalAura = input.personalAura;
      entry.session = input.session;
      return Promise.resolve("ok");
    },

    pollPairCode(code, now) {
      const entry = rows.get(code);
      if (entry?.kind !== "pair") return Promise.resolve({ kind: "not_found" });
      if (entry.expiresAtMs <= now.getTime()) {
        rows.delete(code);
        return Promise.resolve({ kind: "expired" });
      }
      const deliveredSession = entry.session;
      if (entry.status === "completed") {
        entry.session = null;
      }
      return Promise.resolve({
        kind: "found",
        row: {
          code: entry.code,
          status: entry.status === "completed" ? "completed" : "pending",
          initiatorUserId: entry.initiatorUserId,
          completedUserId: entry.completedUserId,
          agentName: entry.agentName,
          personalAura: entry.personalAura,
          session: deliveredSession,
          expiresAt: new Date(entry.expiresAtMs),
        },
      });
    },
  };
}

interface DbCodeRow {
  code: string;
  kind: "pair" | "claim";
  status: "pending" | "completed" | "claimed";
  initiator_user_id: string | null;
  completed_user_id: string | null;
  agent_name: string | null;
  personal_aura: string | null;
  session_json: unknown;
  expires_at: Date;
}

export function pgAgentOnboardingCodeRepository(db: Queryable): AgentOnboardingCodeRepository {
  return {
    async createClaimCode(input) {
      await db.query(`DELETE FROM app.agent_onboarding_codes WHERE expires_at <= $1`, [input.now]);
      const res = await db.query<{ code: string }>(
        `INSERT INTO app.agent_onboarding_codes (
           code, kind, status, completed_user_id, agent_name, personal_aura, session_json, expires_at, created_at
         )
         VALUES ($1, 'claim', 'pending', $2, $3, $4, $5::jsonb, $6, $7)
         ON CONFLICT (code) DO NOTHING
         RETURNING code`,
        [
          input.code,
          input.completedUserId,
          input.agentName,
          input.personalAura,
          JSON.stringify(input.session),
          input.expiresAt,
          input.now,
        ],
      );
      return res.rowCount === 1;
    },

    async consumeClaimCode(code, now) {
      const res = await db.query<{ session_json: unknown }>(
        `DELETE FROM app.agent_onboarding_codes
         WHERE code = $1 AND kind = 'claim' AND status = 'pending' AND expires_at > $2
         RETURNING session_json`,
        [code, now],
      );
      await db.query(
        `DELETE FROM app.agent_onboarding_codes WHERE code = $1 AND kind = 'claim' AND expires_at <= $2`,
        [code, now],
      );
      return parseSessionPayload(res.rows[0]?.session_json);
    },

    async createPairCode(input) {
      await db.query(`DELETE FROM app.agent_onboarding_codes WHERE expires_at <= $1`, [input.now]);
      const res = await db.query<{ code: string }>(
        `INSERT INTO app.agent_onboarding_codes (
           code, kind, status, initiator_user_id, expires_at, created_at
         )
         VALUES ($1, 'pair', 'pending', $2, $3, $4)
         ON CONFLICT (code) DO NOTHING
         RETURNING code`,
        [input.code, input.initiatorUserId, input.expiresAt, input.now],
      );
      return res.rowCount === 1;
    },

    async getPairCode(code, now) {
      const { rows } = await db.query<DbCodeRow>(
        `SELECT code, kind, status, initiator_user_id, completed_user_id,
                agent_name, personal_aura, session_json, expires_at
         FROM app.agent_onboarding_codes
         WHERE code = $1 AND kind = 'pair'`,
        [code],
      );
      const row = rows[0];
      if (row === undefined) return { kind: "not_found" };
      if (row.expires_at.getTime() <= now.getTime()) {
        await db.query(`DELETE FROM app.agent_onboarding_codes WHERE code = $1 AND kind = 'pair'`, [
          code,
        ]);
        return { kind: "expired" };
      }
      return {
        kind: "found",
        row: {
          code: row.code,
          status: row.status === "completed" ? "completed" : "pending",
          initiatorUserId: row.initiator_user_id,
          completedUserId: row.completed_user_id,
          agentName: row.agent_name,
          personalAura: row.personal_aura,
          session: parseSessionPayload(row.session_json),
          expiresAt: row.expires_at,
        },
      };
    },

    async completePairCode(input) {
      const updated = await db.query<{ code: string }>(
        `UPDATE app.agent_onboarding_codes
         SET status = 'completed',
             completed_user_id = $2,
             agent_name = $3,
             personal_aura = $4,
             session_json = $5::jsonb
         WHERE code = $1 AND kind = 'pair' AND status = 'pending' AND expires_at > $6
         RETURNING code`,
        [
          input.code,
          input.completedUserId,
          input.agentName,
          input.personalAura,
          JSON.stringify(input.session),
          input.now,
        ],
      );
      if (updated.rowCount === 1) return "ok";

      const { rows } = await db.query<{ status: string; expires_at: Date }>(
        `SELECT status, expires_at FROM app.agent_onboarding_codes WHERE code = $1 AND kind = 'pair'`,
        [input.code],
      );
      const row = rows[0];
      if (row === undefined) return "not_found";
      if (row.expires_at.getTime() <= input.now.getTime()) {
        await db.query(`DELETE FROM app.agent_onboarding_codes WHERE code = $1 AND kind = 'pair'`, [
          input.code,
        ]);
        return "expired";
      }
      return "conflict";
    },

    async pollPairCode(code, now) {
      const { rows } = await db.query<DbCodeRow>(
        `SELECT code, kind, status, initiator_user_id, completed_user_id,
                agent_name, personal_aura, session_json, expires_at
         FROM app.agent_onboarding_codes
         WHERE code = $1 AND kind = 'pair'`,
        [code],
      );
      const row = rows[0];
      if (row === undefined) return { kind: "not_found" };
      if (row.expires_at.getTime() <= now.getTime()) {
        await db.query(`DELETE FROM app.agent_onboarding_codes WHERE code = $1 AND kind = 'pair'`, [
          code,
        ]);
        return { kind: "expired" };
      }
      if (row.status !== "completed") {
        return {
          kind: "found",
          row: {
            code: row.code,
            status: "pending",
            initiatorUserId: row.initiator_user_id,
            completedUserId: row.completed_user_id,
            agentName: row.agent_name,
            personalAura: row.personal_aura,
            session: null,
            expiresAt: row.expires_at,
          },
        };
      }

      // Atomically pop and clear `session_json` so credentials are delivered at most once
      const popped = await db.query<{ session_json: unknown }>(
        `UPDATE app.agent_onboarding_codes AS target
         SET session_json = NULL
         FROM (
           SELECT code, session_json
           FROM app.agent_onboarding_codes
           WHERE code = $1 AND kind = 'pair' AND session_json IS NOT NULL
           FOR UPDATE
         ) AS prev
         WHERE target.code = prev.code
         RETURNING prev.session_json`,
        [code],
      );

      return {
        kind: "found",
        row: {
          code: row.code,
          status: "completed",
          initiatorUserId: row.initiator_user_id,
          completedUserId: row.completed_user_id,
          agentName: row.agent_name,
          personalAura: row.personal_aura,
          session: parseSessionPayload(popped.rows[0]?.session_json),
          expiresAt: row.expires_at,
        },
      };
    },
  };
}
