import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { SAFE_VENUE_CATEGORIES } from "@serendipity/invitations";
import {
  DEFAULT_DATE_LENGTH_MINUTES,
  SAFE_DATE_END_MAX_MIN,
  SAFE_DATE_LATEST_START_MIN,
  SAFE_DATE_START_MIN,
  WEEKDAYS,
  decidePair,
  findSafeDateSlot,
  intersectSafeDateWindows,
  isSafeDateSlot,
  isSafeDateTimeWindow,
  localMinuteOfDay,
  longestSharedMinutes,
  timeZoneForRegion,
} from "@serendipity/matching";
import type { Candidate, Weekday, WeeklyWindow } from "@serendipity/matching";
import { NO_FACTS, confirmFact, snapshotOf } from "@serendipity/profile";
import type { FactKey, Facts } from "@serendipity/profile";

import { buildRankProfile, runMatchingCycle } from "../../services/worker/src/matching-pipeline.js";
import type {
  CreatedMatch,
  MatchablePerson,
  MatchableVenue,
  MatchingStore,
} from "../../services/worker/src/matching-pipeline.js";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function fmtMinute(min: number): string {
  return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
}

function coalesceSameDayWindows(
  windows: readonly { day: Weekday; from: number; to: number }[],
): { day: Weekday; from: number; to: number }[] {
  const out: { day: Weekday; from: number; to: number }[] = [];
  for (const day of WEEKDAYS) {
    const dayWins = windows
      .filter((w) => w.day === day)
      .map((w) => ({ from: w.from, to: w.to }))
      .sort((x, y) => x.from - y.from);
    for (const w of dayWins) {
      const last = out.at(-1);
      if (last?.day === day && w.from <= last.to) {
        last.to = Math.max(last.to, w.to);
      } else {
        out.push({ day, from: w.from, to: w.to });
      }
    }
  }
  return out;
}

function buildSnapshotWithWindows(
  windows: readonly { day: Weekday; from: number; to: number }[],
  region = "GZ_CORE",
  currency = "CNY",
): { facts: Facts; snapshot: unknown } {
  const now = new Date("2026-12-22T12:00:00Z");
  const serializedWindows = coalesceSameDayWindows(windows).map((w) => ({
    day: w.day,
    from: fmtMinute(w.from),
    to: fmtMinute(w.to),
  }));
  const entries: readonly [FactKey, unknown][] = [
    ["self.city_region", region],
    ["self.relationship_goal", "long_term"],
    ["self.availability", serializedWindows],
    ["seeking.age_range", { min: 22, max: 38 }],
    ["seeking.relationship_goals", ["long_term", "open_to_long_term"]],
    ["date.budget_per_person", { currency, max_minor: 20_000 }],
  ];
  let facts: Facts = NO_FACTS;
  for (const [key, val] of entries) {
    const res = confirmFact(facts, key, now, val, new Set());
    if (!res.ok) throw new Error(`confirmFact ${key} failed: ${res.problem}`);
    facts = res.facts;
  }
  return { facts, snapshot: snapshotOf(facts) };
}

function makeCandidate(id: string, snapshot: unknown, age = 28): Candidate {
  return {
    id,
    accountStatus: "active",
    identityEligible: true,
    age,
    profileSnapshot: snapshot,
    confirmedSelfTags: ["coffee"],
    hasActiveDate: false,
    blockedIds: [],
  };
}

const weekdayArb: fc.Arbitrary<Weekday> = fc.constantFrom(...WEEKDAYS);

// Arbitrary window anywhere in 00:00..23:59 (0 <= from < to <= 1439)
const anyDayWindowArb: fc.Arbitrary<WeeklyWindow> = fc
  .tuple(weekdayArb, fc.integer({ min: 0, max: 1438 }), fc.integer({ min: 1, max: 1439 }))
  .map(([day, m1, m2]) => {
    const low = Math.min(m1, m2);
    const high = m1 === m2 ? Math.min(1439, low + 1) : Math.max(m1, m2);
    return { day, from: low, to: high };
  });

// Pure late-night / early-morning window strictly inside 21:30–10:00 ([0..600] or [1290..1439])
const pureNightOwlWindowArb: fc.Arbitrary<WeeklyWindow> = fc.oneof(
  // Early morning 凌晨: 00:00 .. 10:00 (0 <= from < to <= 600)
  fc
    .tuple(weekdayArb, fc.integer({ min: 0, max: 599 }), fc.integer({ min: 1, max: 600 }))
    .map(([day, a, b]) => {
      const from = Math.min(a, b);
      const to = a === b ? Math.min(600, from + 1) : Math.max(a, b);
      return { day, from, to };
    }),
  // Late night 深夜: 21:30 .. 23:59 (1290 <= from < to <= 1439)
  fc
    .tuple(weekdayArb, fc.integer({ min: 1290, max: 1438 }), fc.integer({ min: 1291, max: 1439 }))
    .map(([day, a, b]) => {
      const from = Math.min(a, b);
      const to = a === b ? Math.min(1439, from + 1) : Math.max(a, b);
      return { day, from, to };
    }),
);

describe("Round 3 physical safety proof: 10:00–21:30 safe-hours fuzzing & public-venue invariant", () => {
  it("mathematically prohibits pure late-night/early-morning (21:30–10:00) matches across 600 randomized window pairs", async () => {
    expect(SAFE_DATE_START_MIN).toBe(600); // 10:00
    expect(SAFE_DATE_LATEST_START_MIN).toBe(1200); // 20:00
    expect(SAFE_DATE_END_MAX_MIN).toBe(1290); // 21:30
    expect(DEFAULT_DATE_LENGTH_MINUTES).toBe(60);

    await fc.assert(
      fc.asyncProperty(
        fc.array(pureNightOwlWindowArb, { minLength: 1, maxLength: 6 }),
        fc.array(pureNightOwlWindowArb, { minLength: 1, maxLength: 6 }),
        async (windowsA, windowsB) => {
          // 1. Pure intersection discards 100% of 21:30–10:00 windows
          expect(intersectSafeDateWindows(windowsA)).toEqual([]);
          expect(intersectSafeDateWindows(windowsB)).toEqual([]);
          expect(longestSharedMinutes(windowsA, windowsB)).toBe(0);
          expect(findSafeDateSlot(windowsA, windowsB, DEFAULT_DATE_LENGTH_MINUTES)).toBeNull();

          // 2. Hard-rule `decidePair` always refuses with `no_shared_time`
          const builtA = buildSnapshotWithWindows(windowsA);
          const builtB = buildSnapshotWithWindows(windowsB);
          const candA = makeCandidate("11111111-1111-4111-8111-111111111111", builtA.snapshot);
          const candB = makeCandidate("22222222-2222-4222-8222-222222222222", builtB.snapshot);
          const decision = decidePair(candA, candB, {
            dateLengthMinutes: DEFAULT_DATE_LENGTH_MINUTES,
            cheapestPackagePerPerson: { currency: "CNY", minor: 8_800 },
          });
          expect(decision.pass).toBe(false);
          if (!decision.pass) {
            expect(decision.refusals).toContainEqual({ side: "pair", code: "no_shared_time" });
          }

          // 3. Full worker `runMatchingCycle` creates ZERO dates
          const created: CreatedMatch[] = [];
          const store: MatchingStore = {
            loadMatchable: () =>
              Promise.resolve([
                {
                  candidate: candA,
                  rankProfile: buildRankProfile(candA.id, builtA.facts),
                  facts: builtA.facts,
                  grantedFactScopes: new Set(),
                  consentVersion: 1,
                  policyVersion: 1,
                  region: "GZ_CORE",
                  traveller: { area: "GZ_TIANHE", maxCommuteMinutes: 40 },
                },
                {
                  candidate: candB,
                  rankProfile: buildRankProfile(candB.id, builtB.facts),
                  facts: builtB.facts,
                  grantedFactScopes: new Set(),
                  consentVersion: 1,
                  policyVersion: 1,
                  region: "GZ_CORE",
                  traveller: { area: "GZ_YUEXIU", maxCommuteMinutes: 40 },
                },
              ] satisfies readonly MatchablePerson[]),
            loadVenues: () =>
              Promise.resolve([
                {
                  id: "venue-safe-cafe-1",
                  name: "不期认证公共手冲咖啡馆",
                  region: "GZ_CORE",
                  category: "public_cafe",
                  isPublicSpace: true,
                  amountMinor: 8_800,
                  currency: "CNY",
                  accommodates: [],
                },
              ] satisfies readonly MatchableVenue[]),
            freshConsentVersion: () => Promise.resolve(1),
            persistMatch: (m) => {
              created.push(m);
              return Promise.resolve("unexpected-date-id");
            },
          };

          const cycle = await runMatchingCycle(store, new Date("2026-12-22T09:00:00Z"), {
            a2aNegotiationEnabled: true,
          });
          expect(cycle.createdDates).toBe(0);
          expect(created).toHaveLength(0);
        },
      ),
      { numRuns: 600 },
    );
  });

  it("clamps mixed 00:00–23:59 availability across 550 randomized pairs so EVERY scheduled date starts in 10:00..20:00, ends <= 21:30, and assigns a verified public venue", async () => {
    const regionArb = fc.constantFrom("GZ_CORE", "SH_CORE", "US_NYC", "US_SF", "CA_TOR");

    await fc.assert(
      fc.asyncProperty(
        regionArb,
        fc.constantFrom(60, 90),
        fc.array(anyDayWindowArb, { minLength: 1, maxLength: 5 }),
        fc.array(anyDayWindowArb, { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        async (region, durationMinutes, windowsA, windowsB, includeIllegalPrivateVenue) => {
          const currency = region.startsWith("US_")
            ? "USD"
            : region.startsWith("CA_")
              ? "CAD"
              : "CNY";
          const builtA = buildSnapshotWithWindows(windowsA, region, currency);
          const builtB = buildSnapshotWithWindows(windowsB, region, currency);
          const candA = makeCandidate("11111111-1111-4111-8111-111111111111", builtA.snapshot);
          const candB = makeCandidate("22222222-2222-4222-8222-222222222222", builtB.snapshot);

          // Verify pure intersectSafeDateWindows bounds on every generated window
          for (const w of [
            ...intersectSafeDateWindows(windowsA),
            ...intersectSafeDateWindows(windowsB),
          ]) {
            expect(w.from).toBeGreaterThanOrEqual(SAFE_DATE_START_MIN);
            expect(w.to).toBeLessThanOrEqual(SAFE_DATE_END_MAX_MIN);
            expect(w.from).toBeLessThan(w.to);
          }

          const slot = findSafeDateSlot(windowsA, windowsB, durationMinutes);
          if (slot !== null) {
            expect(slot.startMinute).toBeGreaterThanOrEqual(SAFE_DATE_START_MIN);
            expect(slot.startMinute).toBeLessThanOrEqual(SAFE_DATE_LATEST_START_MIN);
            expect(slot.endMinute).toBeLessThanOrEqual(SAFE_DATE_END_MAX_MIN);
            expect(slot.endMinute - slot.startMinute).toBe(durationMinutes);
            expect(isSafeDateSlot(slot.startMinute, durationMinutes)).toBe(true);
          }

          const created: CreatedMatch[] = [];
          const venues: MatchableVenue[] = [
            ...(includeIllegalPrivateVenue
              ? [
                  {
                    id: "venue-illegal-private-room",
                    name: "Unverified Private Residence",
                    region,
                    category: "public_cafe" as const,
                    isPublicSpace: false,
                    amountMinor: 1_000, // Even if cheaper, must NEVER be selected!
                    currency,
                    accommodates: [],
                  },
                ]
              : []),
            {
              id: "venue-verified-public-bookstore",
              name: "Verified Public Bookstore Café",
              region,
              category: "bookstore_cafe",
              neighborhood: "Central Transit Hub",
              isPublicSpace: true,
              safeStartMinute: 600,
              safeEndMinute: 1290,
              amountMinor: 2_200,
              currency,
              accommodates: [],
            },
          ];

          const store: MatchingStore = {
            loadMatchable: () =>
              Promise.resolve([
                {
                  candidate: candA,
                  rankProfile: buildRankProfile(candA.id, builtA.facts),
                  facts: builtA.facts,
                  grantedFactScopes: new Set(),
                  consentVersion: 1,
                  policyVersion: 1,
                  region,
                  traveller: { area: `${region}_A`, maxCommuteMinutes: 40 },
                },
                {
                  candidate: candB,
                  rankProfile: buildRankProfile(candB.id, builtB.facts),
                  facts: builtB.facts,
                  grantedFactScopes: new Set(),
                  consentVersion: 1,
                  policyVersion: 1,
                  region,
                  traveller: { area: `${region}_B`, maxCommuteMinutes: 40 },
                },
              ]),
            loadVenues: () => Promise.resolve(venues),
            freshConsentVersion: () => Promise.resolve(1),
            persistMatch: (m) => {
              created.push(m);
              return Promise.resolve("date-safe-1");
            },
          };

          await runMatchingCycle(store, new Date("2026-07-15T14:00:00Z"), {
            a2aNegotiationEnabled: true,
            dateLengthMinutes: durationMinutes,
          });

          for (const match of created) {
            // Never picks a non-public venue
            expect(match.venueId).toBe("venue-verified-public-bookstore");
            expect(match.isPublicSpace).toBe(true);
            expect(SAFE_VENUE_CATEGORIES).toContain(match.venueCategory);
            expect(match.safeHoursVerified).toBe(true);

            // Local start time in market time zone is strictly in [10:00, 20:00] and local end <= 21:30
            const tz = timeZoneForRegion(region);
            expect(match.timeZone).toBe(tz);
            expect(match.localStartMinute).toBeGreaterThanOrEqual(600);
            expect(match.localStartMinute).toBeLessThanOrEqual(1200);
            expect(match.localEndMinute).toBeLessThanOrEqual(1290);

            const wallStartMin = localMinuteOfDay(match.startsAt, tz);
            const wallEndMin = localMinuteOfDay(match.endsAt, tz);
            expect(wallStartMin).toBeGreaterThanOrEqual(600);
            expect(wallStartMin).toBeLessThanOrEqual(1200);
            expect(wallEndMin).toBeLessThanOrEqual(1290);
            expect(isSafeDateTimeWindow(match.startsAt, match.endsAt, tz)).toBe(true);
          }
        },
      ),
      { numRuns: 550 },
    );
  });

  it("enforces public-space-only and 10:00–21:30 CHECK constraints in infra/migrations/0021_safe_public_venues.sql", () => {
    const sqlPath = resolve(
      import.meta.dirname,
      "../../infra/migrations/0021_safe_public_venues.sql",
    );
    const sql = readFileSync(sqlPath, "utf8");

    expect(sql).toContain("-- Up Migration");
    expect(sql).toContain("-- Down Migration");
    expect(sql).toContain("CHECK (is_public_space = true)");
    expect(sql).toContain("CHECK (safe_start_minute >= 600 AND safe_start_minute <= 1200)");
    expect(sql).toContain(
      "CHECK (safe_end_minute <= 1290 AND safe_start_minute < safe_end_minute)",
    );
    expect(sql).toContain(
      "CHECK (category IN ('public_cafe', 'bookstore_cafe', 'museum_cafe', 'hotel_lounge'))",
    );
    expect(sql).toContain("DROP INDEX app.venues_safe_active_region_idx");
  });
});
