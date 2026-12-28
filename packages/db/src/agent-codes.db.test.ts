import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pgAgentOnboardingCodeRepository } from "./agent-codes.js";
import type { StoredOnboardingSessionPayload } from "./agent-codes.js";
import { migrate } from "./migrations.js";
import { createTestDatabase } from "./test-db.js";
import type { TestDatabase } from "./test-db.js";

describe("pgAgentOnboardingCodeRepository (0023_agent_onboarding_codes)", () => {
  let db: TestDatabase;
  let poolA: pg.Pool;
  let poolB: pg.Pool;

  beforeAll(async () => {
    db = await createTestDatabase();
    await migrate(db.url, "up");
    poolA = new pg.Pool({ connectionString: db.url, max: 2 });
    poolB = new pg.Pool({ connectionString: db.url, max: 2 });
  });

  afterAll(async () => {
    await poolA.end();
    await poolB.end();
    await db.drop();
  });

  it("persists single-use claim_code and one-time-session pair_code across two independent instances", async () => {
    const repoA = pgAgentOnboardingCodeRepository(poolA);
    const repoB = pgAgentOnboardingCodeRepository(poolB);
    const now = new Date("2026-12-29T00:00:00.000Z");
    const expiresAt = new Date(now.getTime() + 15 * 60_000);

    const { rows: users } = await poolA.query<{ id: string }>(
      `INSERT INTO app.users (status) VALUES ('active'), ('active') RETURNING id`,
    );
    const user1 = users[0]?.id ?? "";
    const user2 = users[1]?.id ?? "";

    const claimSession: StoredOnboardingSessionPayload = {
      user_id: user1,
      new_account: true,
      access_token: "sa_access_claim_token_test_1",
      access_expires_at: "2026-12-29T01:00:00.000Z",
      refresh_token: "sa_refresh_claim_token_test_1",
      refresh_expires_at: "2027-01-28T00:00:00.000Z",
    };

    // Instance A creates claim_code -> Instance B consumes it once; replay fails
    expect(
      await repoA.createClaimCode({
        code: "SV42AB",
        completedUserId: user1,
        agentName: "claude",
        personalAura: "dusk_iris",
        session: claimSession,
        expiresAt,
        now,
      }),
    ).toBe(true);

    expect(await repoB.consumeClaimCode("SV42AB", now)).toEqual(claimSession);
    expect(await repoA.consumeClaimCode("SV42AB", now)).toBeNull();

    // Instance A starts pair_code -> Instance B completes -> Instance A polls session once
    expect(
      await repoA.createPairCode({
        code: "PAIR99",
        initiatorUserId: null,
        expiresAt,
        now,
      }),
    ).toBe(true);

    const pending = await repoB.pollPairCode("PAIR99", now);
    expect(pending.kind).toBe("found");
    if (pending.kind === "found") {
      expect(pending.row.status).toBe("pending");
      expect(pending.row.session).toBeNull();
    }

    const pairSession: StoredOnboardingSessionPayload = {
      user_id: user2,
      new_account: true,
      access_token: "sa_access_pair_token_test_2",
      access_expires_at: "2026-12-29T01:00:00.000Z",
      refresh_token: "sa_refresh_pair_token_test_2",
      refresh_expires_at: "2027-01-28T00:00:00.000Z",
    };
    expect(
      await repoB.completePairCode({
        code: "PAIR99",
        completedUserId: user2,
        agentName: "chatgpt",
        personalAura: "coastal_mist",
        session: pairSession,
        now,
      }),
    ).toBe("ok");

    // Duplicate complete rejected with conflict
    expect(
      await repoA.completePairCode({
        code: "PAIR99",
        completedUserId: user2,
        agentName: "chatgpt",
        personalAura: "coastal_mist",
        session: pairSession,
        now,
      }),
    ).toBe("conflict");

    // First poll on Instance A receives session; second poll on Instance B still completed with null session
    const firstPoll = await repoA.pollPairCode("PAIR99", now);
    expect(firstPoll.kind).toBe("found");
    if (firstPoll.kind === "found") {
      expect(firstPoll.row.status).toBe("completed");
      expect(firstPoll.row.agentName).toBe("chatgpt");
      expect(firstPoll.row.personalAura).toBe("coastal_mist");
      expect(firstPoll.row.session).toEqual(pairSession);
    }

    const secondPoll = await repoB.pollPairCode("PAIR99", now);
    expect(secondPoll.kind).toBe("found");
    if (secondPoll.kind === "found") {
      expect(secondPoll.row.status).toBe("completed");
      expect(secondPoll.row.session).toBeNull();
    }

    // Expired poll returns "expired"
    const afterExpiry = new Date(expiresAt.getTime() + 1_000);
    expect(await repoA.pollPairCode("PAIR99", afterExpiry)).toEqual({ kind: "expired" });
  });
});
