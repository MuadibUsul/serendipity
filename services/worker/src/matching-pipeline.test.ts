import { meetingFor } from "@serendipity/invitations";
import { NO_FACTS, applyProposals, confirmFact } from "@serendipity/profile";
import type { Facts, GrantedScopes } from "@serendipity/profile";
import { describe, expect, it } from "vitest";

import {
  buildMatchReasons,
  buildRankProfile,
  computePairSimilarity,
  deriveCandidateAge,
  estimateBayAreaCommuteMinutes,
  runMatchingCycle,
} from "./matching-pipeline.js";
import type {
  CreatedMatch,
  MatchablePerson,
  MatchableVenue,
  MatchingStore,
} from "./matching-pipeline.js";
import { runMaintenanceTick } from "./scheduler.js";

function person(
  id: string,
  options: {
    age?: number;
    region?: string;
    dietary?: string[];
    blockedIds?: string[];
    hasActiveDate?: boolean;
    consentVersion?: number | null;
  } = {},
): MatchablePerson {
  const now = new Date("2026-11-21T00:00:00Z");
  const region = options.region ?? "GZ_CORE";
  const granted: GrantedScopes =
    options.dietary !== undefined ? new Set(["dietary_restrictions"]) : new Set();

  let facts: Facts = applyProposals(
    NO_FACTS,
    [
      { key: "self.city_region", value: region, provenance: "explicit", certainty: "high" },
      {
        key: "self.relationship_goal",
        value: "long_term",
        provenance: "explicit",
        certainty: "high",
      },
      {
        key: "self.availability",
        value: [{ day: "sat", from: "14:00", to: "18:00" }],
        provenance: "explicit",
        certainty: "high",
      },
      {
        key: "seeking.age_range",
        value: { min: 22, max: 32 },
        provenance: "explicit",
        certainty: "high",
      },
      {
        key: "seeking.relationship_goals",
        value: ["long_term", "open_to_long_term"],
        provenance: "explicit",
        certainty: "high",
      },
      {
        key: "date.budget_per_person",
        value: { currency: "CNY", max_minor: 20_000 },
        provenance: "explicit",
        certainty: "high",
      },
      {
        key: "self.interests",
        value: ["coffee", "cinema"],
        provenance: "explicit",
        certainty: "high",
      },
      ...(options.dietary !== undefined
        ? [
            {
              key: "date.dietary_restrictions",
              value: options.dietary,
              provenance: "explicit",
              certainty: "high",
            },
          ]
        : []),
    ],
    now,
    granted,
  ).facts;

  for (const key of [...facts.keys()]) {
    const confirmed = confirmFact(facts, key, now, undefined, granted);
    if (confirmed.ok) facts = confirmed.facts;
  }

  const snapshot = {
    schema_version: 1,
    hard_rules: {
      "self.city_region": region,
      "self.relationship_goal": "long_term",
      "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
      "seeking.age_range": { min: 22, max: 32 },
      "seeking.relationship_goals": ["long_term", "open_to_long_term"],
      "date.budget_per_person": { currency: "CNY", max_minor: 20_000 },
    },
  };

  return {
    candidate: {
      id,
      accountStatus: "active",
      identityEligible: true,
      age: options.age ?? 26,
      profileSnapshot: snapshot,
      confirmedSelfTags: ["coffee", "cinema"],
      hasActiveDate: options.hasActiveDate ?? false,
      blockedIds: options.blockedIds ?? [],
    },
    rankProfile: {
      userId: id,
      self: { interests: ["coffee", "cinema"], communication: [], appearance: [] },
      seeking: {
        interests: [{ tag: "coffee", weight: 2 }],
        communication: [],
        appearance: [],
      },
    },
    facts,
    grantedFactScopes: granted,
    consentVersion: options.consentVersion === undefined ? 1 : options.consentVersion,
    policyVersion: 1,
    region,
    traveller: { area: "GZ_TIANHE", maxCommuteMinutes: 45 },
  };
}

describe("matching pipeline", () => {
  const venues: MatchableVenue[] = [
    {
      id: "venue-regular",
      name: "示例普通餐厅",
      region: "GZ_CORE",
      amountMinor: 8800,
      currency: "CNY",
      accommodates: [],
    },
    {
      id: "venue-halal",
      name: "示例清真餐厅",
      region: "GZ_CORE",
      amountMinor: 9800,
      currency: "CNY",
      accommodates: ["halal", "vegetarian"],
    },
  ];

  it("matches compatible people, filters venues by dietary restriction, and runs A2A", async () => {
    const alice = person("11111111-1111-4111-8111-111111111111", { dietary: ["halal"] });
    const bob = person("22222222-2222-4222-8222-222222222222");
    const blocked = person("33333333-3333-4333-8333-333333333333", {
      blockedIds: [alice.candidate.id],
    });
    const created: CreatedMatch[] = [];

    const store: MatchingStore = {
      loadMatchable: () => Promise.resolve([alice, bob, blocked]),
      loadVenues: () => Promise.resolve(venues),
      freshConsentVersion: () => Promise.resolve(1),
      persistMatch: (match) => {
        created.push(match);
        return Promise.resolve("date-1");
      },
    };

    const result = await runMatchingCycle(store, new Date("2026-11-21T10:00:00Z"), {
      a2aNegotiationEnabled: true,
    });

    expect(result.createdDates).toBe(1);
    expect(result.overturned).toBe(0);
    expect(created[0]?.venueId).toBe("venue-halal");
    expect(created[0]?.verdict).toBe("PASS");
  });

  it("only schedules a reachable venue within both budgets and opening hours", async () => {
    const base = venues[0];
    if (!base) throw new Error("missing test venue");
    const chosen: string[] = [];
    await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve([person("a"), person("b")]),
        loadVenues: () =>
          Promise.resolve([
            { ...base, id: "expensive", amountMinor: 30000 },
            { ...base, id: "closed", safeEndMinute: 800 },
            { ...base, id: "too_far" },
            { ...base, id: "reachable" },
          ]),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (match) => {
          chosen.push(match.venueId);
          return Promise.resolve("date");
        },
      },
      new Date("2026-11-21T10:00:00Z"),
      {
        a2aNegotiationEnabled: false,
        commuteEstimate: (_, id) => (id === "too_far" ? 120 : 20),
      },
    );
    expect(chosen).toEqual(["reachable"]);
  });

  it("overturns match if consent was revoked right before inviting", async () => {
    const alice = person("11111111-1111-4111-8111-111111111111");
    const bob = person("22222222-2222-4222-8222-222222222222");
    const created: CreatedMatch[] = [];

    const store: MatchingStore = {
      loadMatchable: () => Promise.resolve([alice, bob]),
      loadVenues: () => Promise.resolve(venues),
      freshConsentVersion: (id) => Promise.resolve(id === alice.candidate.id ? null : 1),
      persistMatch: (match) => {
        created.push(match);
        return Promise.resolve("date-1");
      },
    };

    const result = await runMatchingCycle(store, new Date("2026-11-21T10:00:00Z"), {
      a2aNegotiationEnabled: true,
    });

    expect(result.createdDates).toBe(0);
    expect(result.overturned).toBe(1);
    expect(created).toHaveLength(0);
  });

  it("runs maintenance tick cleanly", async () => {
    const summary = await runMaintenanceTick({
      invitations: {
        forUser: () => Promise.resolve([]),
        forUserDate: () => Promise.resolve(null),
        answer: () => Promise.resolve({ kind: "not_found" }),
        open: () => Promise.resolve(false),
        expireDue: () => Promise.resolve(2),
      },
      payments: {
        forUserDate: () => Promise.resolve(null),
        createOrder: () => Promise.resolve({ kind: "not_found" }),
        confirmFreeBooking: () => Promise.resolve({ kind: "not_found" }),
        recordWebhookAndSettle: () => Promise.resolve({ kind: "not_found" }),
        cancelAndRefund: () => Promise.resolve({ kind: "not_found" }),
        expireDueOrders: () => Promise.resolve(1),
      },
      checkins: {
        passForUserDate: () => Promise.resolve(null),
        checkIn: () => Promise.resolve({ kind: "not_found" }),
        advanceEndedDates: () => Promise.resolve(3),
      },
      matchingStore: {
        loadMatchable: () => Promise.resolve([]),
        loadVenues: () => Promise.resolve([]),
        freshConsentVersion: () => Promise.resolve(null),
        persistMatch: () => Promise.resolve("id"),
      },
      matchingOptions: { a2aNegotiationEnabled: false },
    });

    expect(summary).toEqual({
      expiredInvites: 2,
      expiredOrders: 1,
      openedFeedback: 3,
      matching: { evaluatedPairs: 0, createdDates: 0, overturned: 0 },
    });
  });

  it("isolates individual maintenance job errors and counts concurrently skipped matches as overturned", async () => {
    const failedSteps: string[] = [];
    const alice = person("11111111-1111-4111-8111-111111111111");
    const bob = person("22222222-2222-4222-8222-222222222222");

    const summary = await runMaintenanceTick({
      invitations: {
        forUser: () => Promise.resolve([]),
        forUserDate: () => Promise.resolve(null),
        answer: () => Promise.resolve({ kind: "not_found" }),
        open: () => Promise.resolve(false),
        expireDue: () => Promise.resolve(4),
      },
      payments: {
        forUserDate: () => Promise.resolve(null),
        createOrder: () => Promise.resolve({ kind: "not_found" }),
        confirmFreeBooking: () => Promise.resolve({ kind: "not_found" }),
        recordWebhookAndSettle: () => Promise.resolve({ kind: "not_found" }),
        cancelAndRefund: () => Promise.resolve({ kind: "not_found" }),
        expireDueOrders: () => Promise.reject(new Error("transient payment query timeout")),
      },
      checkins: {
        passForUserDate: () => Promise.resolve(null),
        checkIn: () => Promise.resolve({ kind: "not_found" }),
        advanceEndedDates: () => Promise.resolve(2),
      },
      cleanupDeletions: () => Promise.resolve(1),
      matchingStore: {
        loadMatchable: () => Promise.resolve([alice, bob]),
        loadVenues: () => Promise.resolve(venues),
        freshConsentVersion: () => Promise.resolve(1),
        // Simulates concurrent user pause/invite detected under FOR UPDATE in persistMatch.
        persistMatch: () => Promise.resolve(null),
      },
      matchingOptions: { a2aNegotiationEnabled: false },
      onError: (_err, step) => {
        if (step !== undefined) failedSteps.push(step);
      },
    });

    expect(failedSteps).toEqual(["payments.expireDueOrders"]);
    expect(summary).toEqual({
      expiredInvites: 4,
      expiredOrders: 0,
      openedFeedback: 2,
      completedDeletions: 1,
      matching: { evaluatedPairs: 1, createdDates: 0, overturned: 1 },
    });
  });

  it("prohibits 21:30–10:00 midnight dates, clamps mixed late windows into 10:00–21:30, and requires public spaces", async () => {
    const mkCustom = (
      id: string,
      windows: { day: "fri" | "sat"; from: string; to: string }[],
    ): MatchablePerson => {
      const base = person(id);
      return {
        ...base,
        candidate: {
          ...base.candidate,
          profileSnapshot: {
            schema_version: 1,
            hard_rules: {
              ...(base.candidate.profileSnapshot as { hard_rules: Record<string, unknown> })
                .hard_rules,
              "self.availability": windows,
            },
          },
        },
      };
    };

    const owlA = mkCustom("11111111-1111-4111-8111-111111111111", [
      { day: "sat", from: "00:30", to: "03:30" },
      { day: "fri", from: "22:00", to: "23:59" },
    ]);
    const owlB = mkCustom("22222222-2222-4222-8222-222222222222", [
      { day: "sat", from: "01:00", to: "04:00" },
      { day: "fri", from: "21:45", to: "23:45" },
    ]);

    const createdMidnight: CreatedMatch[] = [];
    const midnightRes = await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve([owlA, owlB]),
        loadVenues: () => Promise.resolve(venues),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (m) => {
          createdMidnight.push(m);
          return Promise.resolve("d-midnight");
        },
      },
      new Date("2026-11-21T10:00:00Z"),
      { a2aNegotiationEnabled: true },
    );
    expect(midnightRes.createdDates).toBe(0);
    expect(createdMidnight).toHaveLength(0);

    // Mixed evening window 19:00–23:30 schedules strictly inside 19:00–20:00 (60m <= 21:30) and skips non-public venues.
    const eveA = mkCustom("11111111-1111-4111-8111-111111111111", [
      { day: "fri", from: "19:00", to: "23:30" },
    ]);
    const eveB = mkCustom("22222222-2222-4222-8222-222222222222", [
      { day: "fri", from: "19:30", to: "23:50" },
    ]);
    const baseVenue = venues[0];
    if (baseVenue === undefined) throw new Error("missing base fixture venue");
    const createdSafe: CreatedMatch[] = [];
    const safeRes = await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve([eveA, eveB]),
        loadVenues: () =>
          Promise.resolve([
            { ...baseVenue, id: "private-apt", isPublicSpace: false },
            {
              ...baseVenue,
              id: "public-bookstore",
              category: "bookstore_cafe",
              isPublicSpace: true,
            },
          ]),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (m) => {
          createdSafe.push(m);
          return Promise.resolve("d-safe");
        },
      },
      new Date("2026-11-21T10:00:00Z"),
      { a2aNegotiationEnabled: true },
    );
    expect(safeRes.createdDates).toBe(1);
    expect(createdSafe[0]).toMatchObject({
      venueId: "public-bookstore",
      venueCategory: "bookstore_cafe",
      isPublicSpace: true,
      localStartMinute: 19 * 60 + 30,
      localEndMinute: 20 * 60 + 30,
      safeHoursVerified: true,
    });
    expect(createdSafe[0]?.matchReasons).toHaveLength(3);
  });

  it("derives real age from self.birth_year, ranks compatible pairs above weak pairs, and rejects severe family-plan clashes", async () => {
    const now = new Date("2026-11-21T10:00:00Z");
    const richFacts = (opts: {
      birthYear: number;
      interests: string[];
      seekingInterests: { tag: string; weight: 1 | 2 | 3 }[];
      family: string;
    }) =>
      applyProposals(
        NO_FACTS,
        [
          {
            key: "self.birth_year",
            value: opts.birthYear,
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.relationship_goal",
            value: "long_term",
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.interests",
            value: opts.interests,
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "seeking.interests",
            value: opts.seekingInterests,
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.family_plans",
            value: opts.family,
            provenance: "explicit",
            certainty: "high",
          },
        ],
        now,
      ).facts;

    const fAlice = richFacts({
      birthYear: 1998,
      interests: ["coffee", "art", "hiking"],
      seekingInterests: [
        { tag: "coffee", weight: 3 },
        { tag: "art", weight: 3 },
      ],
      family: "wants_kids",
    });
    expect(deriveCandidateAge(fAlice, now)).toBe(28);

    const aliceBase = person("11111111-1111-4111-8111-111111111111");
    const alice: MatchablePerson = {
      ...aliceBase,
      facts: fAlice,
      rankProfile: buildRankProfile(aliceBase.candidate.id, fAlice),
    };

    const fSoulmate = richFacts({
      birthYear: 1997,
      interests: ["coffee", "art", "reading"],
      seekingInterests: [
        { tag: "coffee", weight: 3 },
        { tag: "hiking", weight: 2 },
      ],
      family: "wants_kids",
    });
    const soulmateBase = person("33333333-3333-4333-8333-333333333333");
    const soulmate: MatchablePerson = {
      ...soulmateBase,
      facts: fSoulmate,
      rankProfile: buildRankProfile(soulmateBase.candidate.id, fSoulmate),
    };

    const fWeak = richFacts({
      birthYear: 1996,
      interests: ["pets"],
      seekingInterests: [{ tag: "fitness", weight: 3 }],
      family: "open",
    });
    const weakBase = person("22222222-2222-4222-8222-222222222222");
    const weak: MatchablePerson = {
      ...weakBase,
      facts: fWeak,
      rankProfile: buildRankProfile(weakBase.candidate.id, fWeak),
    };

    expect(computePairSimilarity(alice, soulmate) ?? 0).toBeGreaterThan(
      computePairSimilarity(alice, weak) ?? 0,
    );

    const matched: CreatedMatch[] = [];
    await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve([alice, weak, soulmate]),
        loadVenues: () => Promise.resolve(venues),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (m) => {
          matched.push(m);
          return Promise.resolve("d-1");
        },
      },
      now,
      { a2aNegotiationEnabled: true, maxPairsPerCycle: 1 },
    );
    expect(matched).toHaveLength(1);
    expect([matched[0]?.userA, matched[0]?.userB]).toContain(soulmate.candidate.id);

    const firstVenue = venues[0];
    if (firstVenue === undefined) throw new Error("missing fixture venue");
    const reasons = buildMatchReasons(alice, soulmate, firstVenue);
    expect(reasons).toHaveLength(3);
    expect(reasons.join(" ")).toContain("精品咖啡");

    // Severe family-plan clash (wants_kids vs no_kids on long_term) is rejected by A2A.
    const fClash = richFacts({
      birthYear: 1997,
      interests: ["coffee", "art"],
      seekingInterests: [{ tag: "coffee", weight: 3 }],
      family: "no_kids",
    });
    const clash: MatchablePerson = {
      ...soulmate,
      facts: fClash,
      rankProfile: buildRankProfile(soulmate.candidate.id, fClash),
    };
    const clashMatches: CreatedMatch[] = [];
    await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve([alice, clash]),
        loadVenues: () => Promise.resolve(venues),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (m) => {
          clashMatches.push(m);
          return Promise.resolve("d-clash");
        },
      },
      now,
      { a2aNegotiationEnabled: true },
    );
    expect(clashMatches).toHaveLength(0);
  });

  it("ranks Silicon Valley midway venues fairly along the Peninsula–South Bay corridor and emits closed-vocabulary Spy-Craft MeetingPlans", async () => {
    const now = new Date("2026-11-21T00:00:00Z");
    expect(estimateBayAreaCommuteMinutes("menlo_park", "Palo Alto")).toBeLessThan(
      estimateBayAreaCommuteMinutes("menlo_park", "South Bay"),
    );
    expect(estimateBayAreaCommuteMinutes("mountain_view", "Palo Alto")).toBeLessThan(
      estimateBayAreaCommuteMinutes("mountain_view", "Menlo Park"),
    );
    expect(estimateBayAreaCommuteMinutes("menlo_park", "North Beach")).toBeGreaterThan(45);

    const svVenues: readonly MatchableVenue[] = [
      {
        id: "sv-south-bay",
        name: "Voyager Craft Coffee",
        region: "US_SV",
        category: "public_cafe",
        neighborhood: "South Bay",
        isPublicSpace: true,
        safeStartMinute: 600,
        safeEndMinute: 1260,
        amountMinor: 1_800,
        currency: "USD",
        accommodates: [],
      },
      {
        id: "sv-palo-alto",
        name: "Bell's Books & Café",
        region: "US_SV",
        category: "bookstore_cafe",
        neighborhood: "Palo Alto",
        isPublicSpace: true,
        safeStartMinute: 600,
        safeEndMinute: 1260,
        amountMinor: 1_800,
        currency: "USD",
        accommodates: [],
      },
    ];

    const buildSvPerson = (
      id: string,
      opts: {
        gender: "woman" | "man";
        seeking: "woman" | "man";
        birthYear: number;
        interests: string[];
        energy: "calm_intimate" | "high_energy";
        homeArea: string;
      },
    ): MatchablePerson => {
      const base = person(id, { region: "US_SV" });
      let facts: Facts = applyProposals(
        NO_FACTS,
        [
          { key: "self.city_region", value: "US_SV", provenance: "explicit", certainty: "high" },
          {
            key: "self.relationship_goal",
            value: "long_term",
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.availability",
            value: [{ day: "sat", from: "14:00", to: "18:00" }],
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "seeking.age_range",
            value: { min: 22, max: 35 },
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "seeking.relationship_goals",
            value: ["long_term"],
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "date.budget_per_person",
            value: { currency: "USD", max_minor: 3_500 },
            provenance: "explicit",
            certainty: "high",
          },
          { key: "self.gender", value: opts.gender, provenance: "explicit", certainty: "high" },
          {
            key: "seeking.genders",
            value: [opts.seeking],
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.birth_year",
            value: opts.birthYear,
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.interests",
            value: opts.interests,
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.social_energy",
            value: opts.energy,
            provenance: "explicit",
            certainty: "high",
          },
        ],
        now,
      ).facts;
      for (const k of [...facts.keys()]) {
        const c = confirmFact(facts, k, now);
        if (c.ok) facts = c.facts;
      }
      return {
        ...base,
        candidate: {
          ...base.candidate,
          profileSnapshot: {
            schema_version: 1,
            hard_rules: {
              "self.city_region": "US_SV",
              "self.relationship_goal": "long_term",
              "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
              "seeking.age_range": { min: 22, max: 35 },
              "seeking.relationship_goals": ["long_term"],
              "self.gender": opts.gender,
              "seeking.genders": [opts.seeking],
              "date.budget_per_person": { currency: "USD", max_minor: 3_500 },
            },
          },
          confirmedSelfTags: opts.interests,
        },
        facts,
        rankProfile: buildRankProfile(id, facts),
        region: "US_SV",
        traveller: { area: opts.homeArea, maxCommuteMinutes: 45 },
      };
    };

    const svA = buildSvPerson("aaaaaaaa-1111-4111-8111-000000000001", {
      gender: "woman",
      seeking: "man",
      birthYear: 1997,
      interests: ["scifi", "books", "private_marker"],
      energy: "calm_intimate",
      homeArea: "menlo_park",
    });
    const svB = buildSvPerson("bbbbbbbb-2222-4222-8222-000000000002", {
      gender: "man",
      seeking: "woman",
      birthYear: 1996,
      interests: ["scifi", "coffee", "private_marker"],
      energy: "high_energy",
      homeArea: "mountain_view",
    });

    const created: CreatedMatch[] = [];
    await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve([svA, svB]),
        loadVenues: () => Promise.resolve(svVenues),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (m) => {
          created.push(m);
          return Promise.resolve("date-sv-1");
        },
      },
      now,
      { a2aNegotiationEnabled: true },
    );

    expect(created).toHaveLength(1);
    expect(created[0]?.venueId).toBe("sv-palo-alto");
    expect(created[0]?.timeZone).toBe("America/Los_Angeles");
    expect(created[0]?.meeting.domain).toBe("scifi_tech");
    expect(created[0]?.meeting.initiator).toBe("B");
    expect(JSON.stringify(created[0]?.meeting)).not.toContain("private_marker");
  });

  it("guarantees zero Spy-Craft passphrase collisions for 12 simultaneous pairs at 1 bookstore and load-balances tied equal-commute venues", async () => {
    const now = new Date("2026-11-21T00:00:00Z");
    const singleBookstore: readonly MatchableVenue[] = [
      {
        id: "sv-keplers",
        name: "Kepler's Books & Literary Café",
        region: "US_SV",
        category: "bookstore_cafe",
        neighborhood: "Menlo Park",
        isPublicSpace: true,
        safeStartMinute: 600,
        safeEndMinute: 1260,
        amountMinor: 1_800,
        currency: "USD",
        accommodates: [],
      },
    ];

    const makeCohortMember = (index: number, gender: "woman" | "man"): MatchablePerson => {
      const id = `${gender === "woman" ? "aaaa" : "bbbb"}0000-1111-4111-8111-${String(index).padStart(12, "0")}`;
      const base = person(id, { region: "US_SV" });
      const seeking = gender === "woman" ? "man" : "woman";
      let facts: Facts = applyProposals(
        NO_FACTS,
        [
          { key: "self.city_region", value: "US_SV", provenance: "explicit", certainty: "high" },
          {
            key: "self.relationship_goal",
            value: "long_term",
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.availability",
            value: [{ day: "sat", from: "14:00", to: "15:00" }],
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "seeking.age_range",
            value: { min: 22, max: 35 },
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "seeking.relationship_goals",
            value: ["long_term"],
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "date.budget_per_person",
            value: { currency: "USD", max_minor: 3_500 },
            provenance: "explicit",
            certainty: "high",
          },
          { key: "self.gender", value: gender, provenance: "explicit", certainty: "high" },
          { key: "seeking.genders", value: [seeking], provenance: "explicit", certainty: "high" },
          { key: "self.birth_year", value: 1997, provenance: "explicit", certainty: "high" },
          {
            key: "self.interests",
            value: ["scifi", "books"],
            provenance: "explicit",
            certainty: "high",
          },
        ],
        now,
      ).facts;
      for (const k of [...facts.keys()]) {
        const c = confirmFact(facts, k, now);
        if (c.ok) facts = c.facts;
      }
      return {
        ...base,
        candidate: {
          ...base.candidate,
          profileSnapshot: {
            schema_version: 1,
            hard_rules: {
              "self.city_region": "US_SV",
              "self.relationship_goal": "long_term",
              "self.availability": [{ day: "sat", from: "14:00", to: "15:00" }],
              "seeking.age_range": { min: 22, max: 35 },
              "seeking.relationship_goals": ["long_term"],
              "self.gender": gender,
              "seeking.genders": [seeking],
              "date.budget_per_person": { currency: "USD", max_minor: 3_500 },
            },
          },
          confirmedSelfTags: ["scifi", "books"],
        },
        facts,
        rankProfile: buildRankProfile(id, facts),
        region: "US_SV",
        traveller: { area: null, maxCommuteMinutes: null },
      };
    };

    const cohort24: MatchablePerson[] = [];
    for (let i = 1; i <= 12; i += 1) {
      cohort24.push(makeCohortMember(i, "woman"));
      cohort24.push(makeCohortMember(i, "man"));
    }

    const sameShopMatches: CreatedMatch[] = [];
    await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve(cohort24),
        loadVenues: () => Promise.resolve(singleBookstore),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (m) => {
          sameShopMatches.push(m);
          return Promise.resolve(
            `00000000-1111-4111-8111-${String(sameShopMatches.length).padStart(12, "0")}`,
          );
        },
      },
      now,
      { a2aNegotiationEnabled: true },
    );

    expect(sameShopMatches).toHaveLength(12);
    const phrases = new Set<string>();
    for (let idx = 0; idx < sameShopMatches.length; idx += 1) {
      const m = sameShopMatches[idx];
      if (!m) continue;
      const dateId = `00000000-1111-4111-8111-${String(idx + 1).padStart(12, "0")}`;
      const brief = meetingFor(dateId, "CONFIRMED", "A", m.meeting, false);
      expect(brief).toBeDefined();
      phrases.add(brief?.phrase ?? "");
    }
    expect(phrases.size).toBe(12);

    // Tied equal-commute venues (`area === null`) spread evenly across 4 Silicon Valley cafés
    const fourSvVenues: readonly MatchableVenue[] = [1, 2, 3, 4].map((n) => ({
      id: `sv-venue-${String(n)}`,
      name: `SV Bookstore ${String(n)}`,
      region: "US_SV",
      category: "bookstore_cafe",
      neighborhood: "Palo Alto",
      isPublicSpace: true,
      safeStartMinute: 600,
      safeEndMinute: 1260,
      amountMinor: 1_800,
      currency: "USD",
      accommodates: [],
    }));

    const balancedMatches: CreatedMatch[] = [];
    await runMatchingCycle(
      {
        loadMatchable: () => Promise.resolve(cohort24),
        loadVenues: () => Promise.resolve(fourSvVenues),
        freshConsentVersion: () => Promise.resolve(1),
        persistMatch: (m) => {
          balancedMatches.push(m);
          return Promise.resolve(`date-bal-${String(balancedMatches.length)}`);
        },
      },
      now,
      { a2aNegotiationEnabled: true },
    );

    expect(balancedMatches).toHaveLength(12);
    const countsByVenue = new Map<string, number>();
    for (const m of balancedMatches) {
      countsByVenue.set(m.venueId, (countsByVenue.get(m.venueId) ?? 0) + 1);
    }
    expect(countsByVenue.size).toBe(4);
    for (const count of countsByVenue.values()) {
      expect(count).toBe(3);
    }
  });

  it("matches cultural venue categories to shared interests and enforces per-day safe hours", async () => {
    const baseVenues: readonly MatchableVenue[] = [
      {
        id: "sv-plain-cafe",
        name: "Plain Corner Café",
        region: "US_SV",
        category: "public_cafe",
        neighborhood: "Palo Alto",
        isPublicSpace: true,
        safeStartMinute: 600,
        safeEndMinute: 1260,
        amountMinor: 1_800,
        currency: "USD",
        accommodates: [],
        culturalTags: ["coffee"],
      },
      {
        id: "sv-library-sun-closed",
        name: "Sunday-Closed Library Atrium",
        region: "US_SV",
        category: "public_library",
        neighborhood: "Palo Alto",
        isPublicSpace: true,
        safeStartMinute: 600,
        safeEndMinute: 1200,
        amountMinor: 0,
        currency: "USD",
        accommodates: [],
        culturalTags: ["reading", "books", "philosophy"],
        safeHoursByDay: { sun: null },
      },
      {
        id: "sv-cinema-cafe",
        name: "Stanford Art Cinema Café",
        region: "US_SV",
        category: "art_cinema_cafe",
        neighborhood: "Palo Alto",
        isPublicSpace: true,
        safeStartMinute: 600,
        safeEndMinute: 1260,
        amountMinor: 1_800,
        currency: "USD",
        accommodates: [],
        culturalTags: ["cinema", "film", "classic"],
      },
      {
        id: "sv-vinyl-cafe",
        name: "Vinyl Listening Café",
        region: "US_SV",
        category: "vinyl_music_cafe",
        neighborhood: "Palo Alto",
        isPublicSpace: true,
        safeStartMinute: 600,
        safeEndMinute: 1200,
        amountMinor: 1_800,
        currency: "USD",
        accommodates: [],
        culturalTags: ["music", "vinyl", "jazz"],
      },
    ];

    const now = new Date("2026-11-21T00:00:00Z");

    const buildCulturalPerson = (
      id: string,
      gender: "woman" | "man",
      seeking: "woman" | "man",
      interests: readonly string[],
      day: "sat" | "sun",
    ): MatchablePerson => {
      const base = person(id, { region: "US_SV" });
      let facts: Facts = applyProposals(
        NO_FACTS,
        [
          { key: "self.city_region", value: "US_SV", provenance: "explicit", certainty: "high" },
          {
            key: "self.relationship_goal",
            value: "long_term",
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "self.availability",
            value: [{ day, from: "14:00", to: "17:00" }],
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "seeking.age_range",
            value: { min: 22, max: 35 },
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "seeking.relationship_goals",
            value: ["long_term"],
            provenance: "explicit",
            certainty: "high",
          },
          {
            key: "date.budget_per_person",
            value: { currency: "USD", max_minor: 3_500 },
            provenance: "explicit",
            certainty: "high",
          },
          { key: "self.gender", value: gender, provenance: "explicit", certainty: "high" },
          { key: "seeking.genders", value: [seeking], provenance: "explicit", certainty: "high" },
          { key: "self.birth_year", value: 1996, provenance: "explicit", certainty: "high" },
          { key: "self.interests", value: [...interests], provenance: "explicit", certainty: "high" },
          { key: "self.home_area", value: "Palo Alto", provenance: "explicit", certainty: "high" },
        ],
        now,
      ).facts;
      for (const k of [...facts.keys()]) {
        const res = confirmFact(facts, k, now);
        if (res.ok) facts = res.facts;
      }
      return {
        ...base,
        candidate: {
          ...base.candidate,
          age: 30,
          profileSnapshot: {
            schema_version: 1,
            hard_rules: {
              "self.city_region": "US_SV",
              "self.relationship_goal": "long_term",
              "self.availability": [{ day, from: "14:00", to: "17:00" }],
              "seeking.age_range": { min: 22, max: 35 },
              "seeking.relationship_goals": ["long_term"],
              "self.gender": gender,
              "seeking.genders": [seeking],
              "date.budget_per_person": { currency: "USD", max_minor: 3_500 },
            },
          },
          confirmedSelfTags: [...interests],
        },
        facts,
        rankProfile: buildRankProfile(id, facts),
        region: "US_SV",
        traveller: { area: "Palo Alto", maxCommuteMinutes: 45 },
      };
    };

    const runPair = async (
      idA: string,
      idB: string,
      interests: readonly string[],
      day: "sat" | "sun",
      venues: readonly MatchableVenue[],
    ) => {
      const a = buildCulturalPerson(idA, "woman", "man", interests, day);
      const b = buildCulturalPerson(idB, "man", "woman", interests, day);
      const out: CreatedMatch[] = [];
      await runMatchingCycle(
        {
          loadMatchable: () => Promise.resolve([a, b]),
          loadVenues: () => Promise.resolve(venues),
          freshConsentVersion: () => Promise.resolve(1),
          persistMatch: (m) => {
            out.push(m);
            return Promise.resolve(`date-${idA}-${idB}`);
          },
        },
        now,
        { a2aNegotiationEnabled: true },
      );
      return out[0];
    };

    const cinemaMatch = await runPair(
      "00000000-0000-4000-8000-000000000501",
      "00000000-0000-4000-8000-000000000502",
      ["cinema", "film"],
      "sat",
      baseVenues,
    );
    expect(cinemaMatch?.venueId).toBe("sv-cinema-cafe");
    expect(cinemaMatch?.venueCategory).toBe("art_cinema_cafe");

    const musicMatch = await runPair(
      "00000000-0000-4000-8000-000000000503",
      "00000000-0000-4000-8000-000000000504",
      ["music", "vinyl"],
      "sat",
      baseVenues,
    );
    expect(musicMatch?.venueId).toBe("sv-vinyl-cafe");
    expect(musicMatch?.venueCategory).toBe("vinyl_music_cafe");

    // On Saturday the reading pair gets the $0 public library.
    const readingSat = await runPair(
      "00000000-0000-4000-8000-000000000505",
      "00000000-0000-4000-8000-000000000506",
      ["reading", "books"],
      "sat",
      baseVenues,
    );
    expect(readingSat?.venueId).toBe("sv-library-sun-closed");

    // On Sunday the Sunday-closed library (`sun: null`) MUST be skipped.
    const readingSunOnlyLib = await runPair(
      "00000000-0000-4000-8000-000000000507",
      "00000000-0000-4000-8000-000000000508",
      ["reading", "books"],
      "sun",
      [baseVenues[1]!],
    );
    expect(readingSunOnlyLib).toBeUndefined();
  });
});
