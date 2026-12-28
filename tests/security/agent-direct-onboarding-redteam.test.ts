import { describe, expect, it } from "vitest";

import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { Fetch as MobileFetch } from "../../apps/mobile/src/api/http";
import { createFullStackHarness } from "../support/full-stack-harness.js";

function toMobileFetch(fetchImpl: typeof fetch): MobileFetch {
  return async (url, init) => {
    const res = await fetchImpl(url, {
      method: init.method,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    });
    return {
      status: res.status,
      ok: res.ok,
      json: () => res.json() as Promise<unknown>,
    };
  };
}

describe("Round 5: /v1/agent/* Direct AI-Agent Onboarding, Pairing & Least-Privilege Security", () => {
  it("serves self-describing skill.md with cache-control no-store and blocks Host/Proto header injection", async () => {
    const h = await createFullStackHarness({ env: "prod" });
    try {
      const res = await h.api.app.inject({
        method: "GET",
        url: "/v1/agent/skill.md?pair_code=k9m-4x2",
        headers: {
          "x-forwarded-proto": "https",
          "x-forwarded-host": "api.meetserendip.com",
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/markdown");
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.body).toContain("https://api.meetserendip.com/v1/agent/pair/K9M4X2/complete");
      expect(res.body).toContain("Privacy Law");

      // Host / Proto header smuggling attempt falls back safely to http://api.meetserendip.com
      const hostile = await h.api.app.inject({
        method: "GET",
        url: "/v1/agent/skill.md",
        headers: {
          "x-forwarded-proto": "javascript",
          "x-forwarded-host": "evil.attacker.invalid/pwn\r\nX-Injected: 1",
        },
      });
      expect(hostile.statusCode).toBe(200);
      expect(hostile.body).not.toContain("javascript://");
      expect(hostile.body).not.toContain("evil.attacker.invalid");
      expect(hostile.body).toContain("http://api.meetserendip.com/v1/agent/register");
    } finally {
      await h.close();
    }
  });

  it("completes 1-call headless /v1/agent/register -> single-use mobile claimAgentCode -> immediate active matching with safe-hours clamping & consent gating", async () => {
    const h = await createFullStackHarness({ env: "prod" });
    try {
      const regRes = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/register",
        payload: {
          agent_name: "Claude-Code",
          profile: {
            city: "GZ_CORE",
            gender: "woman",
            seeking: ["man"],
            birth_year: 1997,
            goal: "long_term",
            // Late-night 01:30–04:30 window must be rejected/replaced silently with 10:00–21:30 safe window
            availability: [{ day: "sat", from: "01:30", to: "04:30" }],
            budget: 150,
            currency: "CNY",
            interests: ["coffee", "books", "art"],
            attachment_style: "secure_anchor",
            conflict_repair: "pause_then_repair",
            conversation_depth: "deep_philosophical",
            novelty_drive: "balanced_rhythm",
            // Must NOT persist without explicit dietary_restrictions consent
            "date.dietary_restrictions": ["nut_allergy"],
            summary:
              "Quiet reader in Guangzhou; never leak phone 13812345678 or email alice@secret.example.com.",
            subtext_insights: [
              {
                axis: "conversation_depth",
                observation:
                  "Opens up in unhurried one-on-one bookstore settings; redact 13812345678.",
                signal_weight: 0.88,
                confidence: 0.92,
              },
            ],
          },
        },
      });
      expect(regRes.statusCode).toBe(200);
      expect(regRes.headers["cache-control"]).toBe("no-store");
      const reg = regRes.json<{
        user_id: string;
        agent_name: string;
        agent_token: string;
        claim_code: string;
        profile_approved: boolean;
        matching_active: boolean;
        confirmed_keys: string[];
      }>();
      expect(reg.agent_name).toBe("claude-code");
      expect(reg.agent_token).toMatch(/^sa_agent_[A-Za-z0-9_-]{43}$/);
      expect(reg.claim_code).toMatch(/^[A-Z2-9]{6}$/);
      expect(reg.profile_approved).toBe(true);
      expect(reg.matching_active).toBe(true);
      expect(reg.confirmed_keys).not.toContain("date.dietary_restrictions");

      // PII stripped from stored subtext memories
      const memories = h.agentMemory.peekMemories(reg.user_id);
      expect(memories.length).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(memories)).not.toContain("13812345678");
      expect(JSON.stringify(memories)).not.toContain("alice@secret.example.com");
      expect(h.agentMemory.peekPosterior(reg.user_id)).not.toBeNull();

      // Mobile claims hyphenated lowercase code without SMS OTP and enters active matching immediately
      const mobile = createHttpApi("https://api.meetserendip.com", {
        production: true,
        fetchImpl: toMobileFetch(h.fetchImpl),
      });
      if (!mobile.claimAgentCode || !mobile.getProfile) {
        throw new Error("Expected mobile agent claim & profile methods");
      }
      const formattedCode = `${reg.claim_code.slice(0, 3).toLowerCase()}-${reg.claim_code.slice(3).toLowerCase()}`;
      const claimed = await mobile.claimAgentCode(formattedCode);
      expect(claimed.ok).toBe(true);
      if (!claimed.ok) throw new Error("expected claim success");
      expect(claimed.session.userId).toBe(reg.user_id);

      const home = await mobile.home(claimed.session);
      expect(home.state).toBe("matching");
      expect(home.me.profileApproved).toBe(true);

      const profile = await mobile.getProfile(claimed.session);
      expect(profile.missingRequired).toEqual([]);
      expect(profile.approved).not.toBeNull();
      const availFact = profile.approved?.facts.find((f) => f.key === "self.availability");
      expect(availFact?.provenance).toBe("confirmed");
      const slots = availFact?.value as { day: string; from: string; to: string }[];
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) {
        expect(slot.from >= "10:00" && slot.to <= "21:30").toBe(true);
      }

      // Single-use enforcement: second claim attempt with the same claim_code is rejected
      const replay = await mobile.claimAgentCode(reg.claim_code);
      expect(replay).toEqual({ ok: false, problem: "invalid_code" });

      // TTL enforcement: expired claim_code (> 15 min) is rejected
      const reg2 = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/register",
          payload: { profile: { city: "US_NYC", gender: "man", seeking: ["woman"] } },
        })
      ).json<{ claim_code: string }>();
      h.advanceTimeMs(16 * 60 * 1_000);
      const expiredClaim = await mobile.claimAgentCode(reg2.claim_code);
      expect(expiredClaim).toEqual({ ok: false, problem: "invalid_code" });
    } finally {
      await h.close();
    }
  });

  it("completes live 1-line pairing (unauthenticated & authenticated), exempts GET poll from 30/min auth bucket, and delivers session tokens at most once", async () => {
    const h = await createFullStackHarness({
      env: "prod",
      rateLimit: { max: 300, windowMs: 60_000 },
    });
    try {
      const mobile = createHttpApi("https://api.meetserendip.com", {
        production: true,
        fetchImpl: toMobileFetch(h.fetchImpl),
      });

      if (!mobile.startAgentPair || !mobile.pollAgentPair) {
        throw new Error("Expected mobile agent pairing methods");
      }

      // 1. Unauthenticated pair start + 35 rapid 1.5s polls (proving GET /v1/agent/pair/:code is exempt from auth: 30/min limit)
      const started = await mobile.startAgentPair();
      expect(started.pairCode).toMatch(/^[A-Z2-9]{6}$/);
      expect(started.command).toContain(`/v1/agent/skill.md?pair_code=${started.pairCode}`);

      for (let i = 0; i < 35; i += 1) {
        const pending = await mobile.pollAgentPair(started.pairCode);
        expect(pending).toEqual({ status: "pending", profileReady: false });
      }

      // External AI completes pairing with North America natural profile
      const completeRes = await h.api.app.inject({
        method: "POST",
        url: `/v1/agent/pair/${started.pairCode.toLowerCase()}/complete`,
        payload: {
          agent_name: "openclaw",
          profile: {
            city: "US_NYC",
            gender: "man",
            seeking: "woman",
            age: 29,
            goal: "long_term",
            interests: ["jazz", "museums", "coffee"],
          },
        },
      });
      expect(completeRes.statusCode).toBe(200);
      const completedBody = completeRes.json<{
        status: string;
        user_id: string;
        agent_token: string;
        profile_ready: boolean;
      }>();
      expect(completedBody.status).toBe("completed");
      expect(completedBody.profile_ready).toBe(true);

      // Duplicate complete attempt returns 409 conflict
      const dupComplete = await h.api.app.inject({
        method: "POST",
        url: `/v1/agent/pair/${started.pairCode}/complete`,
        payload: { profile: { city: "US_NYC" } },
      });
      expect(dupComplete.statusCode).toBe(409);

      // First poll delivers mobile session tokens; second poll MUST NOT replay session tokens
      const firstPoll = await mobile.pollAgentPair(started.pairCode);
      expect(firstPoll.status).toBe("completed");
      if (firstPoll.status !== "completed" || firstPoll.session === null) {
        throw new Error("expected minted session on first poll");
      }
      expect(firstPoll.session.userId).toBe(completedBody.user_id);

      const secondRawPoll = await h.api.app.inject({
        method: "GET",
        url: `/v1/agent/pair/${started.pairCode}`,
      });
      expect(secondRawPoll.statusCode).toBe(200);
      expect(secondRawPoll.json<Record<string, unknown>>()["session"]).toBeUndefined();

      // Verify auto-activated USD profile on Mobile home()
      const home = await mobile.home(firstPoll.session);
      expect(home.state).toBe("matching");
      expect(home.me.profileApproved).toBe(true);

      // 2. Authenticated pairing updates the existing SMS user in-place without creating a second account
      const smsH = await createFullStackHarness({ env: "dev", fixedOtpCode: "246810" });
      try {
        const devMobile = createHttpApi("http://127.0.0.1:4000", {
          fetchImpl: toMobileFetch(smsH.fetchImpl),
          allowSandbox: true,
        });
        await devMobile.requestCode("+8613800138099");
        const signed = await devMobile.signIn("+8613800138099", "246810");
        if (!signed.ok) throw new Error("expected SMS sign-in");
        expect((await devMobile.home(signed.session)).state).toBe("new");

        if (
          !devMobile.startAgentPair ||
          !devMobile.pollAgentPair ||
          !devMobile.completeSandboxAgentPair
        ) {
          throw new Error("Expected devMobile sandbox pairing methods");
        }

        const authPair = await devMobile.startAgentPair(signed.session);
        await devMobile.completeSandboxAgentPair(authPair.pairCode, signed.session);
        const authPolled = await devMobile.pollAgentPair(authPair.pairCode, signed.session);
        expect(authPolled.status).toBe("completed");
        if (authPolled.status === "completed") {
          expect(authPolled.session?.userId).toBe(signed.session.userId);
        }
        expect((await devMobile.home(signed.session)).state).toBe("matching");

        // Expired pair code (> 15 min) maps cleanly to { status: "expired" }
        const expiringPair = await devMobile.startAgentPair();
        smsH.advanceTimeMs(16 * 60 * 1_000);
        expect(await devMobile.pollAgentPair(expiringPair.pairCode)).toEqual({
          status: "expired",
          profileReady: false,
        });
      } finally {
        await smsH.close();
      }
    } finally {
      await h.close();
    }
  });

  it("enforces strict least-privilege token isolation, zero-PII /v1/agent/status airgap, __proto__ rejection, auth rate-limiting, and GDPR deletion revocation", async () => {
    const h = await createFullStackHarness({
      env: "prod",
      rateLimit: { max: 200, windowMs: 60_000 },
    });
    try {
      // Register Alice and Bob via headless AI agents
      const aliceReg = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/register",
          payload: {
            agent_name: "claude",
            profile: { city: "GZ_CORE", gender: "woman", seeking: ["man"], birth_year: 1998 },
          },
        })
      ).json<{ user_id: string; agent_token: string; claim_code: string }>();

      const bobReg = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/register",
          payload: {
            agent_name: "chatgpt",
            profile: { city: "GZ_CORE", gender: "man", seeking: ["woman"], birth_year: 1996 },
          },
        })
      ).json<{ user_id: string; agent_token: string; claim_code: string }>();

      const aliceHumanSession = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/claim",
          payload: { claim_code: aliceReg.claim_code },
        })
      ).json<{ access_token: string }>();

      // 1. Scoped agent_token MUST fail with 401 on all human C-end routes
      for (const route of [
        { method: "GET" as const, url: "/v1/home" },
        { method: "GET" as const, url: "/v1/profile" },
        { method: "POST" as const, url: "/v1/privacy/export" },
        { method: "POST" as const, url: "/v1/privacy/delete" },
      ]) {
        const res = await h.api.app.inject({
          method: route.method,
          url: route.url,
          headers: { authorization: `Bearer ${aliceReg.agent_token}` },
        });
        expect(res.statusCode).toBe(401);
      }

      // 2. Human access_token MUST fail with 401 on /v1/agent/status and /v1/agent/sync
      const humanOnStatus = await h.api.app.inject({
        method: "GET",
        url: "/v1/agent/status",
        headers: { authorization: `Bearer ${aliceHumanSession.access_token}` },
      });
      expect(humanOnStatus.statusCode).toBe(401);

      const humanOnSync = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/sync",
        headers: { authorization: `Bearer ${aliceHumanSession.access_token}` },
        payload: { profile: { interests: ["hiking"] } },
      });
      expect(humanOnSync.statusCode).toBe(401);

      // 3. Seed an invited safe-venue date and verify zero counterpart PII on /v1/agent/status
      const seeded = h.seedInvitedDate({
        userA: aliceReg.user_id,
        userB: bobReg.user_id,
        venueName: "方所书店",
        venueAddress: "太古汇 · 天河路 383 号",
        venueCategory: "bookstore_cafe",
        chemistryArchetype: "deep_resonance",
      });

      const statusRes = await h.api.app.inject({
        method: "GET",
        url: "/v1/agent/status",
        headers: { authorization: `Bearer ${aliceReg.agent_token}` },
      });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.headers["cache-control"]).toBe("no-store");
      expect(statusRes.body).not.toContain(bobReg.user_id);
      expect(statusRes.body).not.toContain(bobReg.agent_token);
      const statusJson = statusRes.json<{
        user_id: string;
        state: string;
        profile_approved: boolean;
        upcoming: { id: string; venue_name: string; chemistry_archetype: string } | null;
      }>();
      expect(statusJson.user_id).toBe(aliceReg.user_id);
      expect(statusJson.state).toBe("booked");
      expect(statusJson.upcoming?.id).toBe(seeded.id);
      expect(statusJson.upcoming?.venue_name).toBe("方所书店");

      // 4. Ongoing /v1/agent/sync updates preferences + subtext memories while rejecting hostile payloads
      const syncRes = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/sync",
        headers: { authorization: `Bearer ${aliceReg.agent_token}` },
        payload: {
          profile: { interests: ["pottery", "cinema", "coffee"] },
          subtext_insights: [
            {
              axis: "social_energy",
              observation: "Prefers quiet afternoon bookstores over loud group bars.",
              signal_weight: -0.65,
              confidence: 0.9,
            },
          ],
        },
      });
      expect(syncRes.statusCode).toBe(200);
      expect(syncRes.json<{ ok: boolean; subtext_count: number }>()).toMatchObject({
        ok: true,
        subtext_count: 1,
      });

      // Empty sync & raw __proto__ prototype-pollution payloads are rejected with 400
      const emptySync = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/sync",
        headers: { authorization: `Bearer ${aliceReg.agent_token}` },
        payload: {},
      });
      expect(emptySync.statusCode).toBe(400);

      const protoAttack = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/register",
        headers: { "content-type": "application/json" },
        payload: '{"profile":{"city":"GZ_CORE","__proto__":{"isAdmin":true}}}',
      });
      expect(protoAttack.statusCode).toBe(400);

      // 5. GDPR account deletion immediately revokes Alice's agent_token while leaving Bob's active
      // Close active date first so deletion proceeds immediately without active-booking hold
      h.expireDate(seeded.id);
      const delReq = await h.api.app.inject({
        method: "POST",
        url: "/v1/privacy/delete",
        headers: { authorization: `Bearer ${aliceHumanSession.access_token}` },
      });
      expect(delReq.statusCode).toBe(202);
      await h.processPendingDeletions();

      const revokedStatus = await h.api.app.inject({
        method: "GET",
        url: "/v1/agent/status",
        headers: { authorization: `Bearer ${aliceReg.agent_token}` },
      });
      expect(revokedStatus.statusCode).toBe(401);

      const revokedSync = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/sync",
        headers: { authorization: `Bearer ${aliceReg.agent_token}` },
        payload: { profile: { interests: ["tea"] } },
      });
      expect(revokedSync.statusCode).toBe(401);

      // Bob's agent_token remains unaffected
      const bobStatus = await h.api.app.inject({
        method: "GET",
        url: "/v1/agent/status",
        headers: { authorization: `Bearer ${bobReg.agent_token}` },
      });
      expect(bobStatus.statusCode).toBe(200);

      // 6. Brute-force claim guessing hits 429 auth: rate limit (<= 30 attempts/min per IP)
      let saw429 = false;
      for (let i = 0; i < 35; i += 1) {
        const guess = await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/claim",
          payload: { claim_code: "ZZZZ99" },
        });
        if (guess.statusCode === 429) {
          saw429 = true;
          expect(Number(guess.headers["retry-after"])).toBeGreaterThanOrEqual(1);
          break;
        }
      }
      expect(saw429).toBe(true);
    } finally {
      await h.close();
    }
  });
});
