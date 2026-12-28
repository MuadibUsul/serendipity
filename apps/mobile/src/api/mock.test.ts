import { describe, expect, it } from "vitest";

import { MOCK_CODE, createMockApi } from "./mock";
import { HOME_STATES } from "./types";

const PHONE = "13800000000";
const SESSION = { userId: "mock-0000" };

describe("createMockApi", () => {
  it("signs in with the mock code only", async () => {
    const api = createMockApi();
    expect(await api.signIn(PHONE, MOCK_CODE)).toEqual({ ok: true, session: SESSION });
    expect(await api.signIn(PHONE, "123456")).toEqual({ ok: false, problem: "invalid_code" });
    expect(await api.signIn(PHONE, "0000")).toEqual({ ok: false, problem: "invalid_code" });
  });

  it.each(["", "12345", "23800000000", "138000000001", "1380000000a"])(
    "refuses the phone number %j",
    async (phone) => {
      const api = createMockApi();
      expect(await api.requestCode(phone)).toEqual({ ok: false, problem: "invalid_phone" });
      expect(await api.signIn(phone, MOCK_CODE)).toEqual({ ok: false, problem: "invalid_phone" });
    },
  );

  it.each(HOME_STATES)("answers the %s home with matching content", async (state) => {
    const home = await createMockApi({ state }).home(SESSION);
    expect(home.state).toBe(state);
    expect(home.upcoming !== null).toBe(state === "booked");
    expect(home.relationships.length > 0).toBe(state === "in_relationship");
  });

  it("keeps the pause setting", async () => {
    const api = createMockApi();
    expect((await api.setMatchingPaused(SESSION, true)).matchingPaused).toBe(true);
    expect((await api.home(SESSION)).me.matchingPaused).toBe(true);
  });

  it("can be made to fail", async () => {
    await expect(createMockApi({ failHome: true }).home(SESSION)).rejects.toThrow();
  });

  it("never carries anything about the other person in an upcoming date", async () => {
    const { upcoming } = await createMockApi({ state: "booked" }).home(SESSION);
    expect(Object.keys(upcoming ?? {}).sort()).toEqual([
      "amountMinor",
      "cancelRule",
      "currency",
      "endsAt",
      "id",
      "isPublicSpace",
      "meeting",
      "packageName",
      "pairedAura",
      "safeHoursVerified",
      "safetyBadge",
      "startsAt",
      "timeZone",
      "venueAddress",
      "venueCategory",
      "venueName",
      "venueNeighborhood",
    ]);
  });

  it("supports byo-ai-v2 Socratic latent import and updates Soul Mirror after post-date reflection", async () => {
    const api = createMockApi({ state: "new" });
    const prompt = await api.getExternalImportPrompt?.(SESSION);
    expect(prompt?.version).toBe("byo-ai-v2");
    expect(prompt?.expectedKeys).toContain("self.attachment_style");
    expect(prompt?.expectedKeys).toContain("self.conflict_repair");

    const imported = await api.importExternalPortrait?.(
      SESSION,
      JSON.stringify({
        "self.city_region": "GZ_CORE",
        "self.relationship_goal": "long_term",
        "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
        "seeking.age_range": { min: 25, max: 32 },
        "seeking.relationship_goals": ["long_term"],
        "date.budget_per_person": { currency: "CNY", max_minor: 20_000 },
        "self.attachment_style": "secure_anchor",
        "self.conflict_repair": "pause_then_repair",
        subtext_insights: [
          {
            axis: "emotional_safety",
            observation: "你更看重安静留白的确认感，而非表面热闹的话题清单。",
            signal_weight: 0.8,
            confidence: 0.9,
          },
        ],
      }),
      "claude",
    );
    expect(imported?.readyToApprove).toBe(true);
    expect(imported?.subtextInsights?.[0]?.observation).toContain("安静留白");

    await api.approveProfile?.(SESSION);
    const homeAfterImport = await api.home(SESSION);
    expect(homeAfterImport.soulMirrorInsight).toContain("安静留白");

    await api.simulateSandboxStep?.(SESSION, "advance_to_feedback");
    await api.submitFeedback?.(SESSION, "date-demo-1", {
      feltSafe: true,
      comfort: 5,
      wantsToContinue: false,
      decision: "no",
      energyAfter: "drained",
      feltUnexpectedSpark: false,
    });
    const homeAfterFeedback = await api.home(SESSION);
    expect(homeAfterFeedback.soulMirrorInsight).toContain("draining");
  });

  it("starts in neutral gallery_ivory before AI connect, derives curated personalAura after import, and ignores ugly hints", async () => {
    const api = createMockApi({ state: "new" });
    expect((await api.home(SESSION)).personalAura).toBe("gallery_ivory");

    const imported = await api.importExternalPortrait?.(
      SESSION,
      JSON.stringify({
        "self.city_region": "US_NYC",
        "self.relationship_goal": "long_term",
        "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
        "seeking.age_range": { min: 25, max: 33 },
        "seeking.relationship_goals": ["long_term"],
        "date.budget_per_person": { currency: "USD", max_minor: 3_500 },
        aesthetic: "silvery eucalyptus sage",
      }),
      "claude",
    );
    expect(imported?.personalAura).toBe("alpine_sage");
    await api.approveProfile?.(SESSION);
    expect((await api.home(SESSION)).personalAura).toBe("alpine_sage");

    const apiHostile = createMockApi({ state: "new" });
    const hostileImport = await apiHostile.importExternalPortrait?.(
      SESSION,
      JSON.stringify({
        "self.city_region": "US_NYC",
        "self.relationship_goal": "long_term",
        "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
        "seeking.age_range": { min: 25, max: 33 },
        "seeking.relationship_goals": ["long_term"],
        "date.budget_per_person": { currency: "USD", max_minor: 3_500 },
        aesthetic: "neon lime #00ff00 swampy olive",
      }),
      "chatgpt",
    );
    expect(hostileImport?.personalAura).toBe("coastal_mist");
    expect(
      (await apiHostile.getConsents?.(SESSION))?.some((c) => c.scope === "voice_processing"),
    ).toBe(false);
    expect(
      (
        await createMockApi({ state: "matching", schedulingMissing: ["self.availability"] }).home(
          SESSION,
        )
      ).schedulingMissing,
    ).toEqual(["self.availability"]);

    const svBooked = await createMockApi({ state: "booked", meetingRole: "reply" }).home(SESSION);
    expect(svBooked.upcoming?.venueName).toBe("Kepler's Books & Literary Café");
    expect(svBooked.upcoming?.timeZone).toBe("America/Los_Angeles");
    expect(svBooked.upcoming?.meeting).toMatchObject({
      role: "reply",
      call: "Excuse me—is this table forty-two?",
      reply: "Always. Don't panic.",
      nod: "Hitchhiker's Guide",
    });
  });
});
