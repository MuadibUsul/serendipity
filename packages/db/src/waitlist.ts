import { randomUUID } from "node:crypto";

import type { Queryable } from "./queryable.js";

export const WAITLIST_PLATFORMS = ["ios", "android", "both"] as const;
export type WaitlistPlatform = (typeof WAITLIST_PLATFORMS)[number];

export interface WaitlistJoinInput {
  readonly email: string;
  readonly platform: WaitlistPlatform;
  readonly region: string;
  readonly referralSource: string;
  readonly now: Date;
}

export interface WaitlistJoinResult {
  readonly status: "joined" | "updated";
  readonly regionCount: number;
}

export interface WaitlistEntry {
  readonly id: string;
  readonly email: string;
  readonly platform: WaitlistPlatform;
  readonly region: string;
  readonly referralSource: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WaitlistSummary {
  readonly total: number;
  readonly byPlatform: Readonly<Record<string, number>>;
  readonly byRegion: Readonly<Record<string, number>>;
  readonly bySource: Readonly<Record<string, number>>;
  readonly recent: readonly WaitlistEntry[];
}

export interface WaitlistRepository {
  join(input: WaitlistJoinInput): Promise<WaitlistJoinResult>;
  summary(limit?: number): Promise<WaitlistSummary>;
}

export function pgWaitlistRepository(pool: Queryable): WaitlistRepository {
  return {
    async join(input) {
      const email = input.email.trim().toLowerCase();
      const { rows: existingRows } = await pool.query<{ id: string }>(
        `SELECT id FROM app.launch_waitlist WHERE lower(email) = $1 LIMIT 1`,
        [email],
      );
      let status: "joined" | "updated";
      if (existingRows[0] !== undefined) {
        await pool.query(
          `UPDATE app.launch_waitlist
           SET platform = $2,
               region = $3,
               referral_source = CASE
                 WHEN referral_source = 'direct' AND $4 <> 'direct' THEN $4
                 ELSE referral_source
               END,
               updated_at = $5
           WHERE id = $1`,
          [existingRows[0].id, input.platform, input.region, input.referralSource, input.now],
        );
        status = "updated";
      } else {
        await pool.query(
          `INSERT INTO app.launch_waitlist (email, platform, region, referral_source, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $5)
           ON CONFLICT ((lower(email))) DO UPDATE
             SET platform = EXCLUDED.platform,
                 region = EXCLUDED.region,
                 updated_at = EXCLUDED.updated_at`,
          [email, input.platform, input.region, input.referralSource, input.now],
        );
        status = "joined";
      }

      const { rows: countRows } = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM app.launch_waitlist WHERE region = $1`,
        [input.region],
      );
      return {
        status,
        regionCount: Number(countRows[0]?.count ?? "1"),
      };
    },

    async summary(limit = 50) {
      const clamped = Math.max(1, Math.min(200, Math.trunc(limit)));
      const [totalRes, platformRes, regionRes, sourceRes, recentRes] = await Promise.all([
        pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM app.launch_waitlist`),
        pool.query<{ platform: string; count: string }>(
          `SELECT platform, count(*)::text AS count FROM app.launch_waitlist GROUP BY platform`,
        ),
        pool.query<{ region: string; count: string }>(
          `SELECT region, count(*)::text AS count FROM app.launch_waitlist GROUP BY region ORDER BY count(*) DESC, region ASC`,
        ),
        pool.query<{ referral_source: string; count: string }>(
          `SELECT referral_source, count(*)::text AS count FROM app.launch_waitlist GROUP BY referral_source ORDER BY count(*) DESC, referral_source ASC`,
        ),
        pool.query<{
          id: string;
          email: string;
          platform: WaitlistPlatform;
          region: string;
          referral_source: string;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT id, email, platform, region, referral_source, created_at, updated_at
           FROM app.launch_waitlist
           ORDER BY updated_at DESC
           LIMIT $1`,
          [clamped],
        ),
      ]);

      const byPlatform: Record<string, number> = {};
      for (const r of platformRes.rows) byPlatform[r.platform] = Number(r.count);
      const byRegion: Record<string, number> = {};
      for (const r of regionRes.rows) byRegion[r.region] = Number(r.count);
      const bySource: Record<string, number> = {};
      for (const r of sourceRes.rows) bySource[r.referral_source] = Number(r.count);

      return {
        total: Number(totalRes.rows[0]?.count ?? "0"),
        byPlatform,
        byRegion,
        bySource,
        recent: recentRes.rows.map((r) => ({
          id: r.id,
          email: r.email,
          platform: r.platform,
          region: r.region,
          referralSource: r.referral_source,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        })),
      };
    },
  };
}

export function inMemoryWaitlistRepository(): WaitlistRepository {
  const byEmail = new Map<string, WaitlistEntry>();
  return {
    join(input) {
      const email = input.email.trim().toLowerCase();
      const existing = byEmail.get(email);
      let status: "joined" | "updated";
      if (existing !== undefined) {
        byEmail.set(email, {
          ...existing,
          platform: input.platform,
          region: input.region,
          referralSource:
            existing.referralSource === "direct" && input.referralSource !== "direct"
              ? input.referralSource
              : existing.referralSource,
          updatedAt: input.now,
        });
        status = "updated";
      } else {
        byEmail.set(email, {
          id: randomUUID(),
          email,
          platform: input.platform,
          region: input.region,
          referralSource: input.referralSource,
          createdAt: input.now,
          updatedAt: input.now,
        });
        status = "joined";
      }
      let regionCount = 0;
      for (const entry of byEmail.values()) {
        if (entry.region === input.region) regionCount += 1;
      }
      return Promise.resolve({ status, regionCount });
    },

    summary(limit = 50) {
      const clamped = Math.max(1, Math.min(200, Math.trunc(limit)));
      const all = [...byEmail.values()].sort(
        (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
      );
      const byPlatform: Record<string, number> = {};
      const byRegion: Record<string, number> = {};
      const bySource: Record<string, number> = {};
      for (const entry of all) {
        byPlatform[entry.platform] = (byPlatform[entry.platform] ?? 0) + 1;
        byRegion[entry.region] = (byRegion[entry.region] ?? 0) + 1;
        bySource[entry.referralSource] = (bySource[entry.referralSource] ?? 0) + 1;
      }
      return Promise.resolve({
        total: all.length,
        byPlatform,
        byRegion,
        bySource,
        recent: all.slice(0, clamped),
      });
    },
  };
}
