import type { InterviewMode, InterviewTurn } from "@serendipity/ai-adapters";

import type { Queryable } from "./queryable.js";

export interface StoredInterviewSession {
  readonly id: string;
  readonly userId: string;
  readonly mode: InterviewMode;
  readonly status: "active" | "completed" | "abandoned";
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface StoredInterviewTurn extends InterviewTurn {
  readonly id: string;
  readonly proposals: readonly unknown[];
  readonly createdAt: Date;
}

export interface InterviewRepository {
  latestOrCreate(userId: string, mode: InterviewMode): Promise<StoredInterviewSession>;
  turns(sessionId: string): Promise<StoredInterviewTurn[]>;
  appendTurn(
    sessionId: string,
    role: "user" | "assistant",
    content: string,
    proposals?: readonly unknown[],
  ): Promise<StoredInterviewTurn>;
  completeSession(sessionId: string, userId: string): Promise<void>;
}

interface SessionRow {
  id: string;
  user_id: string;
  mode: InterviewMode;
  status: "active" | "completed" | "abandoned";
  created_at: Date;
  updated_at: Date;
}

interface TurnRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  proposals: unknown;
  created_at: Date;
}

function toSession(row: SessionRow): StoredInterviewSession {
  return {
    id: row.id,
    userId: row.user_id,
    mode: row.mode,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toTurn(row: TurnRow): StoredInterviewTurn {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    proposals: Array.isArray(row.proposals) ? (row.proposals as unknown[]) : [],
    createdAt: row.created_at,
  };
}

export function pgInterviewRepository(db: Queryable): InterviewRepository {
  return {
    async latestOrCreate(userId, mode) {
      const existing = await db.query<SessionRow>(
        `SELECT id, user_id, mode, status, created_at, updated_at
         FROM app.interview_sessions
         WHERE user_id = $1 AND status = 'active'
         ORDER BY updated_at DESC LIMIT 1`,
        [userId],
      );
      if (existing.rows[0] !== undefined) {
        return toSession(existing.rows[0]);
      }
      const created = await db.query<SessionRow>(
        `INSERT INTO app.interview_sessions (user_id, mode, status)
         VALUES ($1, $2, 'active')
         RETURNING id, user_id, mode, status, created_at, updated_at`,
        [userId, mode],
      );
      const row = created.rows[0];
      if (row === undefined) throw new Error("interview: insert returned no row");
      return toSession(row);
    },

    async turns(sessionId) {
      const { rows } = await db.query<TurnRow>(
        `SELECT id, role, content, proposals, created_at
         FROM app.interview_turns
         WHERE session_id = $1
         ORDER BY created_at ASC, id ASC`,
        [sessionId],
      );
      return rows.map(toTurn);
    },

    async appendTurn(sessionId, role, content, proposals = []) {
      const { rows } = await db.query<TurnRow>(
        `INSERT INTO app.interview_turns (session_id, role, content, proposals)
         VALUES ($1, $2, $3, $4)
         RETURNING id, role, content, proposals, created_at`,
        [sessionId, role, content.slice(0, 4000), JSON.stringify(proposals)],
      );
      await db.query(`UPDATE app.interview_sessions SET updated_at = now() WHERE id = $1`, [
        sessionId,
      ]);
      const row = rows[0];
      if (row === undefined) throw new Error("interview: turn insert returned no row");
      return toTurn(row);
    },

    async completeSession(sessionId, userId) {
      await db.query(
        `UPDATE app.interview_sessions SET status = 'completed', updated_at = now()
         WHERE id = $1 AND user_id = $2`,
        [sessionId, userId],
      );
    },
  };
}
