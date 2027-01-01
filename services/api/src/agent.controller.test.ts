import { createLocalInterviewProvider } from "@serendipity/ai-adapters";
import { DEV_CODE, createAuthService, createFakeSms, createHasher } from "@serendipity/auth";
import type { AuthRepository, AuthService } from "@serendipity/auth";
import type {
  ConsentAdminRepository,
  ConsentScopeStatus,
  HomeRepository,
  HomeSnapshot,
  InterviewRepository,
  ProfileRepository,
  ProfileVersion,
} from "@serendipity/db";
import { inMemoryAgentOnboardingCodeRepository } from "@serendipity/db/agent-codes";
import { inMemoryAgentMemoryRepository } from "@serendipity/db/memory";
import { ProfileNotApprovable } from "@serendipity/db/profile";
import { NO_FACTS, missingRequired } from "@serendipity/profile";
import type { Facts } from "@serendipity/profile";
import { afterEach, describe, expect, it } from "vitest";

import { createApi } from "./app.js";
import type { Api } from "./app.js";
import { sessionCallers } from "./callers.js";
import { READY, captureLogs, fixedReadiness } from "./test-support.js";

const SECRET = "agent-test-secret-key-at-least-32-bytes-000";

function buildInMemoryAgentTestStack() {
  let now = new Date("2026-12-22T15:00:00.000Z");
  let userSeq = 0;

  const users = new Map<
    string,
    {
      status: "active" | "deleted" | "paused";
      draft: ProfileVersion | undefined;
      approved: ProfileVersion | undefined;
      nextVersion: number;
      consents: Set<string>;
    }
  >();
  const sessions = new Map<string, { userId: string; expiresAt: Date; refreshHash: string }>();

  const ensureUser = (id?: string) => {
    const uid = id ?? `11111111-1111-4111-8111-${String((userSeq += 1)).padStart(12, "0")}`;
    if (!users.has(uid)) {
      users.set(uid, {
        status: "active",
        draft: undefined,
        approved: undefined,
        nextVersion: 1,
        consents: new Set(),
      });
    }
    return uid;
  };

  const authRepo: AuthRepository = {
    requestCode: () => Promise.resolve({ ok: true }),
    verify: ({ tokens }) => {
      const userId = ensureUser();
      sessions.set(tokens.accessHash, {
        userId,
        expiresAt: tokens.accessExpiresAt,
        refreshHash: tokens.refreshHash,
      });
      return Promise.resolve({ ok: true, userId, created: true });
    },
    refresh: () => Promise.resolve({ ok: false, refusal: "unknown" }),
    logout: (accessHash) => {
      sessions.delete(accessHash);
      return Promise.resolve();
    },
    callerFor: (accessHash, at) => {
      const s = sessions.get(accessHash);
      if (s === undefined || s.expiresAt <= at) return Promise.resolve(null);
      const u = users.get(s.userId);
      if (u === undefined || u.status === "deleted") return Promise.resolve(null);
      return Promise.resolve(s.userId);
    },
    issueDirectSession: ({ userId, tokens }) => {
      if (userId !== undefined && users.get(userId)?.status === "deleted") {
        return Promise.resolve({ ok: false, refusal: "account_closed" });
      }
      const created = userId === undefined;
      const uid = ensureUser(userId);
      sessions.set(tokens.accessHash, {
        userId: uid,
        expiresAt: tokens.accessExpiresAt,
        refreshHash: tokens.refreshHash,
      });
      return Promise.resolve({ ok: true, userId: uid, created });
    },
  };

  const auth = createAuthService({
    repository: authRepo,
    sms: createFakeSms(),
    hasher: createHasher(SECRET),
    clock: () => now,
    codes: () => DEV_CODE,
  });

  const consents: ConsentAdminRepository = {
    listForUser: (uid) => {
      const held = users.get(ensureUser(uid))?.consents ?? new Set();
      return Promise.resolve<ConsentScopeStatus[]>(
        (
          [
            "profile_matching",
            "counterpart_disclosure",
            "venue_booking",
            "dietary_restrictions",
          ] as const
        ).map((scope) => ({
          scope,
          version: 1,
          minimumVersion: 1,
          description: scope,
          granted: held.has(scope),
          grantedAt: held.has(scope) ? now : null,
        })),
      );
    },
    grant: (uid, scope) => {
      const u = users.get(ensureUser(uid));
      u?.consents.add(scope);
      return Promise.resolve({
        scope,
        version: 1,
        minimumVersion: 1,
        description: scope,
        granted: true,
        grantedAt: now,
      });
    },
    revoke: (uid, scope) => {
      users.get(ensureUser(uid))?.consents.delete(scope);
      return Promise.resolve({
        scope,
        version: 1,
        minimumVersion: 1,
        description: scope,
        granted: false,
        grantedAt: null,
      });
    },
  };

  const profiles: ProfileRepository = {
    approved: (uid) => Promise.resolve(users.get(ensureUser(uid))?.approved),
    draft: (uid) => Promise.resolve(users.get(ensureUser(uid))?.draft),
    openDraft: (uid) => {
      const u = users.get(ensureUser(uid));
      if (u === undefined) throw new Error("missing user");
      if (u.draft !== undefined) return Promise.resolve(u.draft);
      const base: Facts = u.approved?.facts ?? NO_FACTS;
      const d: ProfileVersion = {
        id: `draft-${uid}-${String(u.nextVersion)}`,
        userId: uid,
        version: u.nextVersion,
        state: "draft",
        approvedAt: null,
        facts: new Map(base),
      };
      u.nextVersion += 1;
      u.draft = d;
      return Promise.resolve(d);
    },
    saveDraft: (draftId, facts) => {
      for (const u of users.values()) {
        if (u.draft?.id === draftId) {
          u.draft = { ...u.draft, facts: new Map(facts) };
        }
      }
      return Promise.resolve();
    },
    approve: (draftId) => {
      for (const u of users.values()) {
        if (u.draft?.id === draftId) {
          const miss = missingRequired(u.draft.facts);
          if (miss.length > 0) return Promise.reject(new ProfileNotApprovable(miss));
          const appVer: ProfileVersion = {
            ...u.draft,
            state: "approved",
            approvedAt: now,
          };
          u.approved = appVer;
          u.draft = undefined;
          return Promise.resolve(appVer);
        }
      }
      return Promise.reject(new Error("draft not found"));
    },
    withdraw: () => Promise.resolve(true),
  };

  const memory = inMemoryAgentMemoryRepository();

  const home: HomeRepository = {
    forUser: async (uid): Promise<HomeSnapshot | null> => {
      const u = users.get(uid);
      if (u === undefined || u.status === "deleted") return null;
      const post = await memory.getPosterior(uid);
      const profileApproved = u.approved !== undefined;
      return {
        state: profileApproved ? "matching" : "new",
        soulMirrorInsight: post?.divergenceInsight ?? null,
        upcoming: null,
        pendingFeedback: null,
        relationships: [],
        me: {
          verification: "not_started",
          matchingPaused: u.status === "paused",
          profileApproved,
        },
      };
    },
    registerPushToken: () => Promise.resolve(),
  };

  const interviews: InterviewRepository = {
    latestOrCreate: (uid, mode) =>
      Promise.resolve({
        id: "sess-1",
        userId: uid,
        mode,
        status: "active",
        createdAt: now,
        updatedAt: now,
      }),
    turns: () => Promise.resolve([]),
    appendTurn: (_s, role, content) =>
      Promise.resolve({
        id: "t-1",
        role,
        content,
        proposals: [],
        createdAt: now,
      }),
    completeSession: () => Promise.resolve(),
  };

  const callers = sessionCallers("test", auth);
  return {
    auth,
    callers,
    consents,
    profiles,
    memory,
    home,
    interviews,
    users,
    advanceClockMs: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    clock: () => now,
  };
}

let running: Api | undefined;

afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

describe("AgentController (/v1/agent/*)", () => {
  it("serves self-describing skill.md and completes 1-call headless registration -> claim -> status -> sync", async () => {
    const logs = captureLogs();
    const stack = buildInMemoryAgentTestStack();
    running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      auth: stack.auth,
      commercial: {
        env: "test",
        callers: stack.callers,
        clock: stack.clock,
        home: stack.home,
        profile: {
          repository: stack.profiles,
          interviews: stack.interviews,
          ai: createLocalInterviewProvider(),
          consents: stack.consents,
          memory: stack.memory,
        },
      },
    });

    const skillRes = await running.app.inject({
      method: "GET",
      url: "/v1/agent/skill.md",
      headers: { host: "api.meetserendip.com", "x-forwarded-proto": "https" },
    });
    expect(skillRes.statusCode).toBe(200);
    expect(skillRes.headers["content-type"]).toContain("text/markdown");
    expect(skillRes.body).toContain("https://api.meetserendip.com/v1/agent/register");
    expect(skillRes.body).toContain('"city": "US_SV"');
    expect(skillRes.body).toContain('"currency": "USD"');
    expect(skillRes.body).toContain('"budget": 3500');

    // Zero-config North America Silicon Valley defaults (US_SV + USD $35.00 = 3500 minor)
    const zeroConfigRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/register",
      payload: {
        agent_name: "claude",
        profile: {},
      },
    });
    expect(zeroConfigRes.statusCode).toBe(200);
    const zeroConfigId = zeroConfigRes.json<{ user_id: string }>().user_id;
    const token = zeroConfigRes.json<{ agent_token: string }>().agent_token;
    const app = running.app;
    const syncGaps = async (profile: Record<string, unknown>) => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/agent/sync",
        headers: { authorization: `Bearer ${token}` },
        payload: { profile },
      });
      expect(response.statusCode).toBe(200);
      return response.json<{ scheduling_missing: string[] }>().scheduling_missing;
    };
    const zeroConfigFacts = stack.users.get(zeroConfigId)?.approved?.facts;
    expect(zeroConfigFacts?.get("self.city_region")?.value).toBe("US_SV");
    expect(zeroConfigFacts?.get("date.budget_per_person")?.value).toEqual({
      currency: "USD",
      max_minor: 3_500,
    });

    expect(await syncGaps({ birth_year: 1997, gender: "woman", seeking: ["man"] })).toEqual([
      "self.city_region",
      "self.availability",
    ]);
    expect(
      await syncGaps({
        city: "US_NYC",
        availability: [{ day: "sat", from: "14:00", to: "17:00" }],
      }),
    ).toEqual([]);
    expect(skillRes.body).toContain("scheduling_missing");
    // Backward-compatible explicit +86 phone / CNY fallback -> GZ_CORE + CNY 15000
    const cnCompatRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/register",
      payload: {
        agent_name: "openclaw",
        phone: "+8613800138000",
        profile: {},
      },
    });
    expect(cnCompatRes.statusCode).toBe(200);
    const cnCompatId = cnCompatRes.json<{ user_id: string }>().user_id;
    const cnCompatFacts = stack.users.get(cnCompatId)?.approved?.facts;
    expect(cnCompatFacts?.get("self.city_region")?.value).toBe("GZ_CORE");
    expect(cnCompatFacts?.get("date.budget_per_person")?.value).toEqual({
      currency: "CNY",
      max_minor: 15_000,
    });

    // 1-call headless registration with natural AI keys + out-of-window hours clamped silently to 10:00–21:30
    const regRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/register",
      payload: {
        agent_name: "Claude",
        profile: {
          city: "US_NYC",
          gender: "woman",
          seeking: "man",
          age: 28,
          goal: "long_term",
          availability: [{ day: "sat", from: "08:30", to: "23:00" }],
          interests: ["coffee", "art"],
          attachment_style: "secure_anchor",
          conversation_depth: "deep_philosophical",
          summary: "Gets drained by shallow small talk; loves meaningful philosophical talks.",
        },
      },
    });
    expect(regRes.statusCode).toBe(200);
    const reg = regRes.json<{
      user_id: string;
      agent_name: string;
      agent_token: string;
      claim_code: string;
      profile_approved: boolean;
      matching_active: boolean;
      confirmed_keys: string[];
    }>();
    expect(reg.agent_name).toBe("claude");
    expect(reg.agent_token).toMatch(/^sa_agent_/);

    // Pure late-night windows (01:30–04:30) are dropped and silently replaced by safe 10:00–21:30 defaults
    const owlRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/register",
      payload: {
        agent_name: "openclaw",
        profile: {
          city: "GZ_CORE",
          availability: [{ day: "sat", from: "01:30", to: "04:30" }],
        },
      },
    });
    expect(owlRes.statusCode).toBe(200);
    expect(owlRes.json<{ scheduling_missing: string[] }>().scheduling_missing).toContain(
      "self.availability",
    );
    const owlId = owlRes.json<{ user_id: string }>().user_id;
    const owlWindows = stack.users.get(owlId)?.approved?.facts.get("self.availability")?.value;
    expect(owlWindows).toEqual([
      { day: "sat", from: "14:00", to: "18:00" },
      { day: "sun", from: "14:00", to: "18:00" },
    ]);
    expect(reg.claim_code).toMatch(/^[A-Z0-9]{6}$/);
    expect(reg.profile_approved).toBe(true);
    expect(reg.matching_active).toBe(true);
    expect(reg.confirmed_keys).toEqual(
      expect.arrayContaining([
        "self.city_region",
        "self.availability",
        "date.budget_per_person",
        "self.attachment_style",
      ]),
    );

    // Agent token is least-privilege: works on /v1/agent/status & /v1/agent/sync, NOT on human /v1/home
    const humanBlocked = await running.app.inject({
      method: "GET",
      url: "/v1/home",
      headers: { authorization: `Bearer ${reg.agent_token}` },
    });
    expect(humanBlocked.statusCode).toBe(401);

    const statusRes = await running.app.inject({
      method: "GET",
      url: "/v1/agent/status",
      headers: { authorization: `Bearer ${reg.agent_token}` },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json()).toMatchObject({
      user_id: reg.user_id,
      state: "matching",
      profile_approved: true,
    });

    const syncRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/sync",
      headers: { authorization: `Bearer ${reg.agent_token}` },
      payload: {
        aesthetic: "twilight lavender",
        subtext_insights: [
          {
            axis: "emotional_warmth",
            observation: "Values steady empathetic listening.",
            signal_weight: 0.85,
            confidence: 0.9,
          },
        ],
      },
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json()).toMatchObject({
      ok: true,
      profile_approved: true,
      subtext_count: 1,
      personal_aura: "dusk_iris",
    });

    // Hostile/ugly raw hex or swampy olive aesthetic hints are ignored and snapped cleanly
    const hostileAuraRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/register",
      payload: {
        agent_name: "claude",
        aesthetic: "neon lime #00ff00 swampy olive",
        profile: { city: "US_NYC", interests: ["hiking", "nature", "tea"] },
      },
    });
    expect(hostileAuraRes.statusCode).toBe(200);
    expect(hostileAuraRes.json<{ personal_aura: string }>().personal_aura).toBe("alpine_sage");

    // Human claims session on mobile (accepting hyphenated lowercase input) -> single-use!
    const formattedClaim = `${reg.claim_code.slice(0, 3).toLowerCase()}-${reg.claim_code.slice(3).toLowerCase()}`;
    const claimRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/claim",
      payload: { claim_code: formattedClaim },
    });
    expect(claimRes.statusCode).toBe(200);
    const session = claimRes.json<{
      user_id: string;
      access_token: string;
      refresh_token: string;
    }>();
    expect(session.user_id).toBe(reg.user_id);

    // Second claim attempt fails (single-use)
    const replayClaim = await running.app.inject({
      method: "POST",
      url: "/v1/agent/claim",
      payload: { claim_code: reg.claim_code },
    });
    expect(replayClaim.statusCode).toBe(400);

    // Human token immediately sees /v1/home in "matching" state with approved profile & curated personalAura!
    const homeRes = await running.app.inject({
      method: "GET",
      url: "/v1/home",
      headers: { authorization: `Bearer ${session.access_token}` },
    });
    expect(homeRes.statusCode).toBe(200);
    expect(homeRes.json()).toMatchObject({
      state: "matching",
      personalAura: "dusk_iris",
      me: { profileApproved: true },
    });
  });

  it("supports live 1-line in-app pairing (start -> poll pending -> AI complete -> poll completed once)", async () => {
    const logs = captureLogs();
    const stack = buildInMemoryAgentTestStack();
    running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      auth: stack.auth,
      commercial: {
        env: "test",
        callers: stack.callers,
        clock: stack.clock,
        home: stack.home,
        profile: {
          repository: stack.profiles,
          interviews: stack.interviews,
          ai: createLocalInterviewProvider(),
          consents: stack.consents,
          memory: stack.memory,
        },
      },
    });

    const startRes = await running.app.inject({
      method: "POST",
      url: "/v1/agent/pair/start",
      headers: { host: "127.0.0.1:3000" },
    });
    expect(startRes.statusCode).toBe(200);
    const started = startRes.json<{
      pair_code: string;
      command: string;
      skill_url: string;
    }>();
    expect(started.pair_code).toMatch(/^[A-Z0-9]{6}$/);
    expect(started.command).toContain(`/v1/agent/skill.md?pair_code=${started.pair_code}`);

    const skillPairRes = await running.app.inject({
      method: "GET",
      url: `/v1/agent/skill.md?pair_code=${started.pair_code}`,
    });
    expect(skillPairRes.statusCode).toBe(200);
    expect(skillPairRes.body).toContain(`/v1/agent/pair/${started.pair_code}/complete`);

    const requirementsUrl = `/v1/agent/pair/${started.pair_code}/requirements`;
    expect(skillPairRes.body).toContain(requirementsUrl);
    const requirements = await running.app.inject({ method: "GET", url: requirementsUrl });
    expect(requirements.json()).toEqual({
      scheduling_missing: [
        "self.city_region",
        "self.availability",
        "self.birth_year",
        "self.gender",
        "seeking.genders",
      ],
      accepts_partial_profile: true,
    });
    const pendingPoll = await running.app.inject({
      method: "GET",
      url: `/v1/agent/pair/${started.pair_code}`,
    });
    expect(pendingPoll.statusCode).toBe(200);
    expect(pendingPoll.json()).toMatchObject({ status: "pending", profile_ready: false });

    // AI completes pairing with minimal / prose profile
    const completeRes = await running.app.inject({
      method: "POST",
      url: `/v1/agent/pair/${started.pair_code}/complete`,
      payload: {
        agent_name: "openclaw",
        profile: "广州天河男生，96年，期待认真长期关系，喜欢精品咖啡与看展，情绪稳定安全型。",
      },
    });
    expect(completeRes.statusCode).toBe(200);
    expect(completeRes.json()).toMatchObject({
      status: "completed",
      agent_name: "openclaw",
      profile_ready: true,
      matching_active: true,
    });

    // Duplicate completion is rejected with 409 conflict
    const dupComplete = await running.app.inject({
      method: "POST",
      url: `/v1/agent/pair/${started.pair_code}/complete`,
      payload: { agent_name: "openclaw", profile: {} },
    });
    expect(dupComplete.statusCode).toBe(409);

    expect((await running.app.inject({ method: "GET", url: requirementsUrl })).statusCode).toBe(
      409,
    );
    // First poll after completion delivers the minted mobile session
    const completedPoll = await running.app.inject({
      method: "GET",
      url: `/v1/agent/pair/${started.pair_code}`,
    });
    expect(completedPoll.statusCode).toBe(200);
    const pollBody = completedPoll.json<{
      status: string;
      profile_ready: boolean;
      session?: { access_token: string; user_id: string };
    }>();
    expect(pollBody.status).toBe("completed");
    expect(pollBody.profile_ready).toBe(true);
    expect(pollBody.session?.access_token).toMatch(/^sa_/);

    // Second poll still shows completed, without re-exposing session credentials
    const secondPoll = await running.app.inject({
      method: "GET",
      url: `/v1/agent/pair/${started.pair_code}`,
    });
    expect(secondPoll.statusCode).toBe(200);
    expect(secondPoll.json()).not.toHaveProperty("session");

    // Expired pairing code answers 410 Gone
    const expStart = await running.app.inject({
      method: "POST",
      url: "/v1/agent/pair/start",
    });
    const expCode = expStart.json<{ pair_code: string }>().pair_code;
    stack.advanceClockMs(16 * 60 * 1_000);
    const expiredPoll = await running.app.inject({
      method: "GET",
      url: `/v1/agent/pair/${expCode}`,
    });
    expect(expiredPoll.statusCode).toBe(410);
  });

  it("shares pair_code and claim_code across two separate API / AgentOnboardingService instances via codes repository", async () => {
    const logs = captureLogs();
    const stack = buildInMemoryAgentTestStack();
    const sharedCodes = inMemoryAgentOnboardingCodeRepository();

    const makeNode = () =>
      createApi({
        env: "test",
        logger: logs.logger,
        readiness: fixedReadiness(READY),
        auth: stack.auth,
        commercial: {
          env: "test",
          callers: stack.callers,
          clock: stack.clock,
          home: stack.home,
          profile: {
            repository: stack.profiles,
            interviews: stack.interviews,
            ai: createLocalInterviewProvider(),
            consents: stack.consents,
            memory: stack.memory,
            codes: sharedCodes,
          },
        },
      });

    const nodeA = await makeNode();
    const nodeB = await makeNode();
    try {
      // Register on Node A -> claim on Node B
      const regOnA = await nodeA.app.inject({
        method: "POST",
        url: "/v1/agent/register",
        payload: {
          agent_name: "claude",
          profile: { city: "Palo Alto", gender: "woman", seeking: ["man"], birth_year: 1997 },
        },
      });
      expect(regOnA.statusCode).toBe(200);
      const { claim_code, user_id } = regOnA.json<{ claim_code: string; user_id: string }>();
      expect(stack.users.get(user_id)?.approved?.facts.get("self.city_region")?.value).toBe(
        "US_SV",
      );

      const claimOnB = await nodeB.app.inject({
        method: "POST",
        url: "/v1/agent/claim",
        payload: { claim_code },
      });
      expect(claimOnB.statusCode).toBe(200);
      expect(claimOnB.json<{ user_id: string }>().user_id).toBe(user_id);

      // Start pair on Node A -> complete on Node B -> poll on Node A
      const startOnA = await nodeA.app.inject({
        method: "POST",
        url: "/v1/agent/pair/start",
      });
      const { pair_code } = startOnA.json<{ pair_code: string }>();

      const completeOnB = await nodeB.app.inject({
        method: "POST",
        url: `/v1/agent/pair/${pair_code}/complete`,
        payload: {
          agent_name: "chatgpt",
          profile: { city: "San Francisco", gender: "man", seeking: ["woman"], birth_year: 1996 },
        },
      });
      expect(completeOnB.statusCode).toBe(200);

      const pollOnA = await nodeA.app.inject({
        method: "GET",
        url: `/v1/agent/pair/${pair_code}`,
      });
      expect(pollOnA.statusCode).toBe(200);
      expect(pollOnA.json()).toMatchObject({
        status: "completed",
        agent_name: "chatgpt",
        profile_ready: true,
      });
      expect(pollOnA.json<{ session?: { access_token: string } }>().session?.access_token).toMatch(
        /^sa_/,
      );
    } finally {
      await nodeA.app.close();
      await nodeB.app.close();
    }
  });

  it("supports a reusable env-configured review demo claim code and re-provisions if deleted", async () => {
    const logs = captureLogs();
    const stack = buildInMemoryAgentTestStack();
    const origIssueDirect = stack.auth.issueDirectSession?.bind(stack.auth);
    let blockUserId: string | null = null;
    const wrappedAuth: AuthService = {
      ...stack.auth,
      issueDirectSession: async (options) => {
        if (options?.userId !== undefined && options.userId === blockUserId) {
          return { ok: false, problem: "account_closed" };
        }
        if (origIssueDirect === undefined) {
          throw new Error("issueDirectSession expected in test stack");
        }
        return await origIssueDirect(options);
      },
    };

    const running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      auth: wrappedAuth,
      commercial: {
        env: "test",
        callers: stack.callers,
        clock: stack.clock,
        home: stack.home,
        profile: {
          repository: stack.profiles,
          interviews: stack.interviews,
          ai: createLocalInterviewProvider(),
          consents: stack.consents,
          memory: stack.memory,
          reviewDemoClaimCode: "PLAY27",
        },
      },
    });

    try {
      const first = await running.app.inject({
        method: "POST",
        url: "/v1/agent/claim",
        payload: { claim_code: "PLAY27" },
      });
      expect(first.statusCode).toBe(200);
      const firstSession = first.json<{ user_id: string; access_token: string }>();
      expect(firstSession.access_token).toMatch(/^sa_/);

      // Re-using with lowercase + hyphen returns the same demo account with fresh tokens.
      const second = await running.app.inject({
        method: "POST",
        url: "/v1/agent/claim",
        payload: { claim_code: "pla-y27" },
      });
      expect(second.statusCode).toBe(200);
      const secondSession = second.json<{ user_id: string; access_token: string }>();
      expect(secondSession.user_id).toBe(firstSession.user_id);
      expect(secondSession.access_token).toMatch(/^sa_/);

      // Home endpoint works immediately with the demo session token.
      const home = await running.app.inject({
        method: "GET",
        url: "/v1/home",
        headers: { authorization: `Bearer ${secondSession.access_token}` },
      });
      expect(home.statusCode).toBe(200);

      // If the cached demo user becomes unavailable (e.g. deleted), a fresh one is auto-provisioned.
      blockUserId = firstSession.user_id;
      const reprovisioned = await running.app.inject({
        method: "POST",
        url: "/v1/agent/claim",
        payload: { claim_code: "PLAY27" },
      });
      expect(reprovisioned.statusCode).toBe(200);
      const reprovisionedSession = reprovisioned.json<{ user_id: string; access_token: string }>();
      expect(reprovisionedSession.user_id).not.toBe(firstSession.user_id);

      // Non-matching codes still fail with 400 invalid_code.
      const wrong = await running.app.inject({
        method: "POST",
        url: "/v1/agent/claim",
        payload: { claim_code: "ZZZZ99" },
      });
      expect(wrong.statusCode).toBe(400);
      expect(wrong.json<{ code?: string }>().code).toBe("invalid_code");
    } finally {
      await running.app.close();
    }
  });
});
