import { describe, expect, it } from "vitest";

import { decidePair, scorePair } from "@serendipity/matching";
import type { Candidate } from "@serendipity/matching";
import { NO_FACTS, confirmFact, snapshotOf } from "@serendipity/profile";
import type { FactKey, Facts, GrantedScopes } from "@serendipity/profile";

import {
  buildMatchReasons,
  buildRankProfile,
  computePairSimilarity,
  deriveCandidateAge,
  runMatchingCycle,
} from "../../services/worker/src/matching-pipeline.js";
import type {
  CreatedMatch,
  MatchablePerson,
  MatchableVenue,
  MatchingStore,
} from "../../services/worker/src/matching-pipeline.js";

function buildPerson(input: {
  id: string;
  region?: string;
  currency?: string;
  birthYear?: number;
  gender?: "woman" | "man" | "non_binary";
  seekingGenders?: readonly ("woman" | "man" | "non_binary")[];
  ageRange?: { min: number; max: number };
  goal?: string;
  seekingGoals?: readonly string[];
  interests?: readonly string[];
  seekingInterests?: readonly { tag: string; weight: 1 | 2 | 3 }[];
  communication?: readonly string[];
  seekingCommunication?: readonly { tag: string; weight: 1 | 2 | 3 }[];
  socialEnergy?: "calm_intimate" | "balanced" | "high_energy";
  drinking?: "never" | "social" | "regular";
  smoking?: "never" | "occasionally" | "regular";
  familyPlans?: "wants_kids" | "open" | "no_kids" | "has_kids";
  dietary?: readonly string[];
  grantDietaryConsent?: boolean;
  now?: Date;
}): MatchablePerson {
  const now = input.now ?? new Date("2026-12-22T10:00:00Z");
  const region = input.region ?? "GZ_CORE";
  const currency = input.currency ?? (region.startsWith("US_") ? "USD" : "CNY");
  const granted: GrantedScopes = input.grantDietaryConsent
    ? new Set(["dietary_restrictions"])
    : new Set();

  const entries: [FactKey, unknown][] = [
    ["self.city_region", region],
    ["self.relationship_goal", input.goal ?? "long_term"],
    [
      "self.availability",
      [
        { day: "sat", from: "14:00", to: "18:00" },
        { day: "sun", from: "14:00", to: "18:00" },
      ],
    ],
    ["seeking.age_range", input.ageRange ?? { min: 24, max: 35 }],
    ["seeking.relationship_goals", input.seekingGoals ?? ["long_term", "open_to_long_term"]],
    ["date.budget_per_person", { currency, max_minor: 20_000 }],
  ];

  if (input.birthYear !== undefined) entries.push(["self.birth_year", input.birthYear]);
  if (input.gender !== undefined) entries.push(["self.gender", input.gender]);
  if (input.seekingGenders !== undefined) entries.push(["seeking.genders", input.seekingGenders]);
  if (input.interests !== undefined) entries.push(["self.interests", [...input.interests]]);
  if (input.seekingInterests !== undefined) {
    entries.push(["seeking.interests", [...input.seekingInterests]]);
  }
  if (input.communication !== undefined) {
    entries.push(["self.communication_style", [...input.communication]]);
  }
  if (input.seekingCommunication !== undefined) {
    entries.push(["seeking.communication_style", [...input.seekingCommunication]]);
  }
  if (input.socialEnergy !== undefined) entries.push(["self.social_energy", input.socialEnergy]);
  if (input.drinking !== undefined) entries.push(["self.drinking", input.drinking]);
  if (input.smoking !== undefined) entries.push(["self.smoking", input.smoking]);
  if (input.familyPlans !== undefined) entries.push(["self.family_plans", input.familyPlans]);
  if (input.dietary !== undefined) {
    entries.push(["date.dietary_restrictions", [...input.dietary]]);
  }

  let facts: Facts = NO_FACTS;
  for (const [key, val] of entries) {
    const res = confirmFact(facts, key, now, val, granted);
    if (!res.ok) throw new Error(`confirmFact ${key} failed: ${res.problem}`);
    facts = res.facts;
  }

  const snapshot = snapshotOf(facts);
  const age = deriveCandidateAge(facts, now, 28);
  const confirmedSelfTags = [...(input.interests ?? []), ...(input.communication ?? [])];
  const candidate: Candidate = {
    id: input.id,
    accountStatus: "active",
    identityEligible: true,
    age,
    profileSnapshot: snapshot,
    confirmedSelfTags,
    hasActiveDate: false,
    blockedIds: [],
  };

  return {
    candidate,
    rankProfile: buildRankProfile(input.id, facts),
    facts,
    grantedFactScopes: granted,
    consentVersion: 1,
    policyVersion: 1,
    region,
    traveller: { area: `${region}_CENTRAL`, maxCommuteMinutes: 40 },
  };
}

describe("Round 3 deep matching accuracy, bilateral gender/age/dietary filtering, ranking differentiation & privacy-safe match_reasons", () => {
  it("enforces bilateral self.gender / seeking.genders hard rules while keeping legacy schema-1 fixtures compatible", () => {
    const context = {
      dateLengthMinutes: 60,
      cheapestPackagePerPerson: { currency: "CNY", minor: 8_800 },
    };

    const womanSeekingMan = buildPerson({
      id: "u-woman-het",
      gender: "woman",
      seekingGenders: ["man"],
      birthYear: 1996,
    });
    const manSeekingWoman = buildPerson({
      id: "u-man-het",
      gender: "man",
      seekingGenders: ["woman"],
      birthYear: 1995,
    });
    const manSeekingMan = buildPerson({
      id: "u-man-gay",
      gender: "man",
      seekingGenders: ["man"],
      birthYear: 1995,
    });
    const nbSeekingAll = buildPerson({
      id: "u-nb-pan",
      gender: "non_binary",
      seekingGenders: ["woman", "man", "non_binary"],
      birthYear: 1997,
    });
    const nbSeekingNbAndWoman = buildPerson({
      id: "u-nb-2",
      gender: "non_binary",
      seekingGenders: ["non_binary", "woman"],
      birthYear: 1998,
    });
    const legacyNoGender = buildPerson({
      id: "u-legacy",
      birthYear: 1996,
    });

    // 1. Bilateral match: woman seeking man <-> man seeking woman -> PASS
    expect(decidePair(womanSeekingMan.candidate, manSeekingWoman.candidate, context)).toEqual({
      pass: true,
    });

    // 2. Asymmetric mismatch: woman seeking man <-> man seeking man -> FAIL (man rejects woman's gender)
    const asym = decidePair(womanSeekingMan.candidate, manSeekingMan.candidate, context);
    expect(asym.pass).toBe(false);
    if (!asym.pass) {
      expect(asym.refusals.some((r) => r.code === "gender_not_accepted")).toBe(true);
    }

    // 3. Same-gender incompatible: woman seeking man <-> another woman seeking man -> FAIL on both sides
    const womanSeekingMan2 = buildPerson({
      id: "u-woman-het-2",
      gender: "woman",
      seekingGenders: ["man"],
      birthYear: 1997,
    });
    const bothIncompatible = decidePair(
      womanSeekingMan.candidate,
      womanSeekingMan2.candidate,
      context,
    );
    expect(bothIncompatible.pass).toBe(false);
    if (!bothIncompatible.pass) {
      expect(bothIncompatible.refusals).toContainEqual({ side: "a", code: "gender_not_accepted" });
      expect(bothIncompatible.refusals).toContainEqual({ side: "b", code: "gender_not_accepted" });
    }

    // 4. Non-binary bilateral match -> PASS
    expect(decidePair(nbSeekingAll.candidate, nbSeekingNbAndWoman.candidate, context)).toEqual({
      pass: true,
    });

    // 5. Person with explicit `seeking.genders: ["woman"]` must NOT match someone whose `self.gender` is missing!
    const missingGenderVsExplicitSeeker = decidePair(
      manSeekingWoman.candidate,
      legacyNoGender.candidate,
      context,
    );
    expect(missingGenderVsExplicitSeeker.pass).toBe(false);

    // 6. Legacy schema-1 pair where neither side specified gender -> backward-compatible PASS
    const legacyNoGender2 = buildPerson({ id: "u-legacy-2", birthYear: 1995 });
    expect(decidePair(legacyNoGender.candidate, legacyNoGender2.candidate, context)).toEqual({
      pass: true,
    });
  });

  it("derives real candidate age from self.birth_year (eliminating hardcoded 26) and filters age_range accurately", () => {
    const now = new Date("2026-12-22T10:00:00Z");
    const context = {
      dateLengthMinutes: 60,
      cheapestPackagePerPerson: { currency: "CNY", minor: 8_800 },
    };

    const alice29 = buildPerson({
      id: "u-alice-29",
      birthYear: 1997, // 2026 - 1997 = 29
      ageRange: { min: 26, max: 34 },
      now,
    });
    const bob31 = buildPerson({
      id: "u-bob-31",
      birthYear: 1995, // 2026 - 1995 = 31
      ageRange: { min: 25, max: 33 },
      now,
    });
    const senior42 = buildPerson({
      id: "u-senior-42",
      birthYear: 1984, // 2026 - 1984 = 42 (would have falsely passed when hardcoded to 26!)
      ageRange: { min: 25, max: 45 },
      now,
    });

    expect(alice29.candidate.age).toBe(29);
    expect(bob31.candidate.age).toBe(31);
    expect(senior42.candidate.age).toBe(42);

    expect(decidePair(alice29.candidate, bob31.candidate, context)).toEqual({ pass: true });

    const outOfRange = decidePair(alice29.candidate, senior42.candidate, context);
    expect(outOfRange.pass).toBe(false);
    if (!outOfRange.pass) {
      expect(outOfRange.refusals).toContainEqual({ side: "a", code: "age_range_excludes" });
    }
  });

  it("ranks high-overlap weighted seeking.* pairs strictly above low-overlap pairs, filters accommodating dietary venues, vetoes severe lifestyle clashes, and generates 3 zero-PII match_reasons", async () => {
    const alice = buildPerson({
      id: "11111111-1111-4111-8111-111111111111",
      gender: "woman",
      seekingGenders: ["man"],
      birthYear: 1997,
      interests: ["coffee", "art", "reading"],
      seekingInterests: [
        { tag: "coffee", weight: 3 },
        { tag: "art", weight: 3 },
        { tag: "reading", weight: 2 },
      ],
      communication: ["thoughtful", "warm"],
      seekingCommunication: [{ tag: "thoughtful", weight: 3 }],
      socialEnergy: "calm_intimate",
      drinking: "social",
      smoking: "never",
      familyPlans: "wants_kids",
      dietary: ["nut_allergy", "vegan"],
      grantDietaryConsent: true,
    });

    const soulmateBob = buildPerson({
      id: "22222222-2222-4222-8222-222222222222",
      gender: "man",
      seekingGenders: ["woman"],
      birthYear: 1996,
      interests: ["coffee", "art", "reading"],
      seekingInterests: [
        { tag: "coffee", weight: 3 },
        { tag: "art", weight: 3 },
      ],
      communication: ["thoughtful", "warm"],
      seekingCommunication: [{ tag: "warm", weight: 3 }],
      socialEnergy: "calm_intimate",
      drinking: "social",
      smoking: "never",
      familyPlans: "wants_kids",
    });

    const weakOverlapDan = buildPerson({
      id: "33333333-3333-4333-8333-333333333333",
      gender: "man",
      seekingGenders: ["woman"],
      birthYear: 1995,
      interests: ["gaming"],
      seekingInterests: [{ tag: "gaming", weight: 3 }],
      communication: ["direct"],
      seekingCommunication: [{ tag: "direct", weight: 2 }],
      socialEnergy: "balanced",
      drinking: "social",
      smoking: "occasionally",
      familyPlans: "open",
    });

    const clashingEvan = buildPerson({
      id: "44444444-4444-4444-8444-444444444444",
      gender: "man",
      seekingGenders: ["woman"],
      birthYear: 1996,
      goal: "long_term",
      interests: ["coffee", "art"],
      seekingInterests: [{ tag: "coffee", weight: 3 }],
      familyPlans: "no_kids", // Severe long_term family clash against Alice's `wants_kids`!
    });

    // 1. Weighted `seeking.*` + cosine similarity strictly differentiates soulmateBob >> weakOverlapDan
    const simSoulmate = computePairSimilarity(alice, soulmateBob);
    const simWeak = computePairSimilarity(alice, weakOverlapDan);
    expect(simSoulmate).not.toBeNull();
    expect(simWeak).not.toBeNull();
    expect(simSoulmate ?? 0).toBeGreaterThan(simWeak ?? 0);

    const scoreSoulmate = scorePair(alice.rankProfile, soulmateBob.rankProfile, {
      similarity: simSoulmate,
      recentExposures: { a: 0, b: 0 },
    }).score;
    const scoreWeak = scorePair(alice.rankProfile, weakOverlapDan.rankProfile, {
      similarity: simWeak,
      recentExposures: { a: 0, b: 0 },
    }).score;
    expect(scoreSoulmate).toBeGreaterThan(scoreWeak + 0.25);

    // 2. Full `runMatchingCycle`:
    //    - Rejects non-accommodating cafe (missing `nut_allergy` + `vegan`)
    //    - Selects `venue-safe-vegan-nutfree-bookstore`
    //    - Picks `(alice, soulmateBob)` over `(alice, weakOverlapDan)`!
    const venues: MatchableVenue[] = [
      {
        id: "venue-non-accommodating",
        name: "普通甜品咖啡店",
        region: "GZ_CORE",
        category: "public_cafe",
        isPublicSpace: true,
        amountMinor: 6_800,
        currency: "CNY",
        accommodates: ["no_alcohol"], // Missing nut_allergy & vegan!
      },
      {
        id: "venue-safe-vegan-nutfree-bookstore",
        name: "不期认证植物系书店咖啡馆 · 东山口",
        region: "GZ_CORE",
        category: "bookstore_cafe",
        neighborhood: "越秀东山口",
        isPublicSpace: true,
        amountMinor: 9_800,
        currency: "CNY",
        accommodates: ["nut_allergy", "vegan", "no_alcohol"],
      },
    ];

    const created: CreatedMatch[] = [];
    const store: MatchingStore = {
      loadMatchable: () => Promise.resolve([alice, weakOverlapDan, clashingEvan, soulmateBob]),
      loadVenues: () => Promise.resolve(venues),
      freshConsentVersion: () => Promise.resolve(1),
      persistMatch: (m) => {
        created.push(m);
        return Promise.resolve("date-best-1");
      },
    };

    const result = await runMatchingCycle(store, new Date("2026-12-22T09:00:00Z"), {
      a2aNegotiationEnabled: true,
    });
    expect(result.createdDates).toBe(1);
    expect(created).toHaveLength(1);

    const match = created[0];
    expect(match?.userA).toBe(alice.candidate.id);
    expect(match?.userB).toBe(soulmateBob.candidate.id);
    expect(match?.venueId).toBe("venue-safe-vegan-nutfree-bookstore");
    expect(match?.venueCategory).toBe("bookstore_cafe");
    expect(match?.isPublicSpace).toBe(true);
    expect(match?.safeHoursVerified).toBe(true);

    // 3. `matchReasons`: 3 specific, non-empty insights with ZERO private dietary or PII leaks
    expect(match?.matchReasons).toHaveLength(3);
    for (const reason of match?.matchReasons ?? []) {
      expect(reason.trim().length).toBeGreaterThan(8);
      expect(reason).not.toMatch(/nut_allergy|花生|过敏|vegan|素食|1997|1996/i);
      expect(reason).not.toContain(alice.candidate.id);
      expect(reason).not.toContain(soulmateBob.candidate.id);
    }

    // 4. Severe clash veto: if ONLY Alice + clashingEvan (`wants_kids` vs `no_kids` on `long_term`) are in the pool, A2A vetoes the match!
    const clashMatches: CreatedMatch[] = [];
    const clashStore: MatchingStore = {
      loadMatchable: () => Promise.resolve([alice, clashingEvan]),
      loadVenues: () => Promise.resolve(venues),
      freshConsentVersion: () => Promise.resolve(1),
      persistMatch: (m) => {
        clashMatches.push(m);
        return Promise.resolve("date-should-not-exist");
      },
    };
    const clashCycle = await runMatchingCycle(clashStore, new Date("2026-12-22T09:00:00Z"), {
      a2aNegotiationEnabled: true,
    });
    expect(clashCycle.createdDates).toBe(0);
    expect(clashMatches).toHaveLength(0);

    // 5. English market (`US_NYC`) generates 3 clean English `matchReasons`
    const nycA = buildPerson({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      region: "US_NYC",
      currency: "USD",
      interests: ["coffee", "art"],
      socialEnergy: "calm_intimate",
    });
    const nycB = buildPerson({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      region: "US_NYC",
      currency: "USD",
      interests: ["coffee", "art"],
      socialEnergy: "calm_intimate",
    });
    const enReasons = buildMatchReasons(nycA, nycB, {
      id: "v-nyc-1",
      name: "McNally Jackson Bookstore Café",
      region: "US_NYC",
      category: "bookstore_cafe",
      isPublicSpace: true,
      amountMinor: 2_400,
      currency: "USD",
      accommodates: [],
    });
    expect(enReasons).toHaveLength(3);
    expect(enReasons.join(" ")).toContain("bookstore café");
    expect(enReasons.join(" ")).toContain("coffee");
  });
});
