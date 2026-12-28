// Reading the hard rules of an approved profile snapshot
// (`profile_versions.structured_json`, written by ser-p02-04a). The snapshot
// comes out of a jsonb column, so nothing about its shape is taken on trust:
// anything this filter cannot read and enforce is a refusal, never a rule
// that is quietly skipped.

/** The snapshot schema this filter understands. */
export const SUPPORTED_PROFILE_SCHEMA = 1;

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const MATCHING_GENDERS = ["woman", "man", "non_binary"] as const;
export type MatchingGender = (typeof MATCHING_GENDERS)[number];

/**
 * Hard Physical Safety Window Law:
 * - Earliest date start: 10:00 local time (600 min)
 * - Latest date start:   20:00 local time (1200 min)
 * - Hard end ceiling:    21:30 local time (1290 min)
 * Midnight / late-night / early-morning dates (21:30–10:00) are impossible.
 */
export const SAFE_DATE_START_MIN = 10 * 60;
export const SAFE_DATE_LATEST_START_MIN = 20 * 60;
export const SAFE_DATE_END_MAX_MIN = 21 * 60 + 30;
export const DEFAULT_DATE_LENGTH_MINUTES = 60;

export interface WeeklyWindow {
  readonly day: Weekday;
  /** Minutes after local midnight, `from < to <= 1439`. */
  readonly from: number;
  readonly to: number;
}

export interface SafeDateSlot {
  readonly day: Weekday;
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface Money {
  readonly currency: string;
  readonly minor: number;
}

/** The hard rules of one person, typed. */
export interface HardRules {
  readonly cityRegion: string;
  readonly relationshipGoal: string;
  readonly availability: readonly WeeklyWindow[];
  readonly seekingAgeRange: { readonly min: number; readonly max: number };
  readonly seekingRelationshipGoals: readonly string[];
  /** Optional in the catalog: empty when the person confirmed none. */
  readonly seekingDealbreakers: readonly string[];
  readonly budgetPerPerson: Money;
  /** Optional hard rules: enforced bilaterally whenever confirmed. */
  readonly gender?: MatchingGender;
  readonly seekingGenders?: readonly MatchingGender[];
}

/** Every hard-capable key of schema 1; `true` means an approved profile always has it. */
export const RULE_KEYS = {
  "self.city_region": true,
  "self.relationship_goal": true,
  "self.availability": true,
  "self.gender": false,
  "seeking.genders": false,
  "seeking.age_range": true,
  "seeking.relationship_goals": true,
  "seeking.dealbreakers": false,
  "date.budget_per_person": true,
} as const;
export type RuleKey = keyof typeof RULE_KEYS;

/**
 * Keys that used to be hard rules and no longer are (ADR-0017): an older
 * approved snapshot may still hold them, and they are read past, not refused.
 * Distance became a soft preference (home area and commute) used only when
 * the venue is chosen.
 */
export const RETIRED_RULE_KEYS: readonly string[] = ["seeking.max_distance_km"];

export const REQUIRED_RULE_KEYS = (Object.keys(RULE_KEYS) as RuleKey[]).filter(
  (key) => RULE_KEYS[key],
);

export type ProfileProblem =
  /** No approved profile version. */
  | { readonly code: "no_approved_profile" }
  /** Not an object with a schema version and hard rules, or a schema this filter does not know. */
  | { readonly code: "profile_unreadable" }
  | { readonly code: "profile_rule_missing"; readonly key: RuleKey }
  | { readonly code: "profile_rule_invalid"; readonly key: RuleKey }
  /** A hard rule this filter cannot enforce: refused, never ignored. */
  | { readonly code: "profile_rule_unknown" };

export type RulesResult =
  | { readonly ok: true; readonly rules: HardRules }
  | { readonly ok: false; readonly problems: readonly ProfileProblem[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const isWholeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function strings(value: unknown, allowEmpty: boolean): readonly string[] | undefined {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) return undefined;
  const items: string[] = [];
  for (const item of value as unknown[]) {
    const text = nonEmptyString(item);
    if (text === undefined) return undefined;
    items.push(text);
  }
  return items;
}

function parseGender(value: unknown): MatchingGender | undefined {
  return typeof value === "string" && (MATCHING_GENDERS as readonly string[]).includes(value)
    ? (value as MatchingGender)
    : undefined;
}

function parseGenders(value: unknown): readonly MatchingGender[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const seen = new Set<MatchingGender>();
  for (const item of value as unknown[]) {
    const g = parseGender(item);
    if (g === undefined) return undefined;
    seen.add(g);
  }
  return [...seen];
}

function windows(value: unknown): readonly WeeklyWindow[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const result: WeeklyWindow[] = [];
  for (const item of value as unknown[]) {
    if (!isRecord(item)) return undefined;
    const { day, from, to } = item;
    const weekday = WEEKDAYS.find((name) => name === day);
    if (weekday === undefined) return undefined;
    if (typeof from !== "string" || typeof to !== "string") return undefined;
    if (!TIME.test(from) || !TIME.test(to)) return undefined;
    if (minutesOf(from) >= minutesOf(to)) return undefined;
    result.push({ day: weekday, from: minutesOf(from), to: minutesOf(to) });
  }
  return result;
}

function ageRange(value: unknown): { min: number; max: number } | undefined {
  if (!isRecord(value)) return undefined;
  const { min, max } = value;
  if (!isWholeNumber(min) || !isWholeNumber(max) || min < 18 || min > max) return undefined;
  return { min, max };
}

function money(value: unknown): Money | undefined {
  if (!isRecord(value)) return undefined;
  const currency = nonEmptyString(value["currency"]);
  const minor = value["max_minor"];
  if (currency === undefined || !isWholeNumber(minor) || minor < 0) return undefined;
  return { currency, minor };
}

/**
 * The typed hard rules of an approved profile snapshot, or every reason it
 * cannot be used. `null` or `undefined` means the person has no approved
 * profile.
 */
export function readHardRules(snapshot: unknown): RulesResult {
  if (snapshot === null || snapshot === undefined) {
    return { ok: false, problems: [{ code: "no_approved_profile" }] };
  }
  if (
    !isRecord(snapshot) ||
    snapshot["schema_version"] !== SUPPORTED_PROFILE_SCHEMA ||
    !isRecord(snapshot["hard_rules"])
  ) {
    return { ok: false, problems: [{ code: "profile_unreadable" }] };
  }
  const raw = snapshot["hard_rules"];
  const problems: ProfileProblem[] = [];
  if (
    Object.keys(raw).some(
      (key) => !Object.hasOwn(RULE_KEYS, key) && !RETIRED_RULE_KEYS.includes(key),
    )
  ) {
    problems.push({ code: "profile_rule_unknown" });
  }

  function read<T>(key: RuleKey, parse: (value: unknown) => T | undefined): T | undefined {
    if (!Object.hasOwn(raw, key)) {
      if (RULE_KEYS[key]) problems.push({ code: "profile_rule_missing", key });
      return undefined;
    }
    const parsed = parse(raw[key]);
    if (parsed === undefined) problems.push({ code: "profile_rule_invalid", key });
    return parsed;
  }

  const cityRegion = read("self.city_region", nonEmptyString);
  const relationshipGoal = read("self.relationship_goal", nonEmptyString);
  const availability = read("self.availability", windows);
  const gender = read("self.gender", parseGender);
  const seekingGenders = read("seeking.genders", parseGenders);
  const seekingAgeRange = read("seeking.age_range", ageRange);
  const seekingRelationshipGoals = read("seeking.relationship_goals", (value) =>
    strings(value, false),
  );
  const dealbreakers = read("seeking.dealbreakers", (value) => strings(value, true));
  const budgetPerPerson = read("date.budget_per_person", money);

  if (
    problems.length > 0 ||
    cityRegion === undefined ||
    relationshipGoal === undefined ||
    availability === undefined ||
    seekingAgeRange === undefined ||
    seekingRelationshipGoals === undefined ||
    budgetPerPerson === undefined
  ) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    rules: {
      cityRegion,
      relationshipGoal,
      availability,
      seekingAgeRange,
      seekingRelationshipGoals,
      seekingDealbreakers: dealbreakers ?? [],
      budgetPerPerson,
      ...(gender === undefined ? {} : { gender }),
      ...(seekingGenders === undefined ? {} : { seekingGenders }),
    },
  };
}

/**
 * Intersects user availability windows with the platform's Hard Safety Window
 * `[10:00, 21:30]` (`[600, 1290]`). Any window purely inside `21:30–10:00`
 * (late night / 凌晨) is discarded completely.
 */
export function intersectSafeDateWindows(all: readonly WeeklyWindow[]): WeeklyWindow[] {
  const safe: WeeklyWindow[] = [];
  for (const w of all) {
    const from = Math.max(w.from, SAFE_DATE_START_MIN);
    const to = Math.min(w.to, SAFE_DATE_END_MAX_MIN);
    if (from < to) {
      safe.push({ day: w.day, from, to });
    }
  }
  return safe;
}

/**
 * True iff a date starting at `startMinute` (`10:00..20:00`) and lasting
 * `durationMinutes` (`>= 1`) finishes on or before `21:30` (`1290`).
 */
export function isSafeDateSlot(startMinute: number, durationMinutes: number): boolean {
  return (
    Number.isInteger(startMinute) &&
    Number.isInteger(durationMinutes) &&
    durationMinutes > 0 &&
    startMinute >= SAFE_DATE_START_MIN &&
    startMinute <= SAFE_DATE_LATEST_START_MIN &&
    startMinute + durationMinutes <= SAFE_DATE_END_MAX_MIN
  );
}

/**
 * Finds the earliest shared date slot of `durationMinutes` that satisfies the
 * Hard Safety Window Law (`10:00 <= start <= 20:00` and `end <= 21:30`), or
 * `null` when none exists.
 */
export function findSafeDateSlot(
  a: readonly WeeklyWindow[],
  b: readonly WeeklyWindow[],
  durationMinutes: number,
): SafeDateSlot | null {
  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes <= 0 ||
    durationMinutes > SAFE_DATE_END_MAX_MIN - SAFE_DATE_START_MIN
  ) {
    return null;
  }
  for (const day of WEEKDAYS) {
    const mine = mergedDay(a, day);
    const theirs = mergedDay(b, day);
    for (const x of mine) {
      for (const y of theirs) {
        const start = Math.max(x.from, y.from, SAFE_DATE_START_MIN);
        const availEnd = Math.min(x.to, y.to, SAFE_DATE_END_MAX_MIN);
        if (
          start <= SAFE_DATE_LATEST_START_MIN &&
          start + durationMinutes <= availEnd &&
          isSafeDateSlot(start, durationMinutes)
        ) {
          return { day, startMinute: start, endMinute: start + durationMinutes };
        }
      }
    }
  }
  return null;
}

/**
 * The longest stretch, in minutes, that two people's weekly windows share on
 * one day within the `10:00–21:30` Hard Safety Window.
 */
export function longestSharedMinutes(
  a: readonly WeeklyWindow[],
  b: readonly WeeklyWindow[],
): number {
  let longest = 0;
  for (const day of WEEKDAYS) {
    const mine = mergedDay(a, day);
    const theirs = mergedDay(b, day);
    for (const x of mine) {
      for (const y of theirs) {
        longest = Math.max(longest, Math.min(x.to, y.to) - Math.max(x.from, y.from));
      }
    }
  }
  return longest;
}

/**
 * One day's safe windows (`[10:00, 21:30]`) as disjoint stretches: overlapping
 * or touching windows are joined.
 */
export function mergedDay(
  all: readonly WeeklyWindow[],
  day: Weekday,
): { from: number; to: number }[] {
  const safe = intersectSafeDateWindows(all);
  const sorted = safe
    .filter((window) => window.day === day)
    .map(({ from, to }) => ({ from, to }))
    .sort((x, y) => x.from - y.from);
  const merged: { from: number; to: number }[] = [];
  for (const window of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && window.from <= last.to) last.to = Math.max(last.to, window.to);
    else merged.push(window);
  }
  return merged;
}

const REGION_TIME_ZONES: Readonly<Record<string, string>> = {
  US_SV: "America/Los_Angeles",
  US_SF: "America/Los_Angeles",
  US_NYC: "America/New_York",
  US_BOS: "America/New_York",
  CA_TOR: "America/Toronto",
  US_LA: "America/Los_Angeles",
  US_SEA: "America/Los_Angeles",
  CA_VAN: "America/Vancouver",
};

/** IANA time zone for a service region code (defaults to `Asia/Shanghai`). */
export function timeZoneForRegion(region: string | null | undefined): string {
  if (typeof region !== "string" || region === "") return "Asia/Shanghai";
  if (Object.hasOwn(REGION_TIME_ZONES, region)) {
    return REGION_TIME_ZONES[region] ?? "Asia/Shanghai";
  }
  if (region.startsWith("US_")) return "America/New_York";
  if (region.startsWith("CA_")) return "America/Toronto";
  return "Asia/Shanghai";
}

function wallPartsInZone(
  date: Date,
  timeZone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekdayIndex: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const wd = (parts.find((p) => p.type === "weekday")?.value ?? "Sat").toLowerCase().slice(0, 3);
  const wdMap: Readonly<Record<string, number>> = {
    mon: 0,
    tue: 1,
    wed: 2,
    thu: 3,
    fri: 4,
    sat: 5,
    sun: 6,
  };
  return {
    year: getNum("year"),
    month: getNum("month"),
    day: getNum("day"),
    hour: getNum("hour") % 24,
    minute: getNum("minute"),
    weekdayIndex: wdMap[wd] ?? 5,
  };
}

/** Minutes since local midnight (`0..1439`) of `date` in `timeZone`. */
export function localMinuteOfDay(date: Date, timeZone = "Asia/Shanghai"): number {
  const { hour, minute } = wallPartsInZone(date, timeZone);
  return hour * 60 + minute;
}

/**
 * Verifies that `[startsAt, endsAt]` falls strictly within the `10:00–21:30`
 * Hard Safety Window in `timeZone` (`10:00 <= start <= 20:00`, `end <= 21:30`).
 */
export function isSafeDateTimeWindow(
  startsAt: Date | null,
  endsAt: Date | null,
  timeZone = "Asia/Shanghai",
): boolean {
  if (startsAt === null || Number.isNaN(startsAt.getTime())) return false;
  const startMin = localMinuteOfDay(startsAt, timeZone);
  if (endsAt === null) {
    return startMin >= SAFE_DATE_START_MIN && startMin <= SAFE_DATE_LATEST_START_MIN;
  }
  if (Number.isNaN(endsAt.getTime()) || endsAt.getTime() <= startsAt.getTime()) return false;
  const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
  return isSafeDateSlot(startMin, durationMinutes);
}

/**
 * Converts a target `(weekday, startMinute, durationMinutes)` slot after
 * `leadDays` from `now` in `timeZone` into exact UTC `start` and `end` Dates
 * whose local wall-clock time in `timeZone` equals `startMinute..endMinute`.
 */
export function localSlotToUtcRange(
  slot: SafeDateSlot,
  now: Date,
  timeZone = "Asia/Shanghai",
  leadDays = 3,
): { readonly start: Date; readonly end: Date } {
  if (!isSafeDateSlot(slot.startMinute, slot.endMinute - slot.startMinute)) {
    throw new RangeError(
      `unsafe date slot ${String(slot.startMinute)}..${String(slot.endMinute)} refused`,
    );
  }
  const base = new Date(now.getTime() + leadDays * 24 * 60 * 60 * 1_000);
  const baseLocal = wallPartsInZone(base, timeZone);
  const targetWd = WEEKDAYS.indexOf(slot.day);
  const deltaDays = (targetWd - baseLocal.weekdayIndex + 7) % 7;

  const targetHour = Math.floor(slot.startMinute / 60);
  const targetMinute = slot.startMinute % 60;
  const desiredWallAsUtc = Date.UTC(
    baseLocal.year,
    baseLocal.month - 1,
    baseLocal.day + deltaDays,
    targetHour,
    targetMinute,
    0,
    0,
  );

  // Two-pass offset correction handles DST boundaries to the exact minute.
  let utcMs = desiredWallAsUtc;
  for (let pass = 0; pass < 2; pass += 1) {
    const shown = wallPartsInZone(new Date(utcMs), timeZone);
    const shownAsUtc = Date.UTC(
      shown.year,
      shown.month - 1,
      shown.day,
      shown.hour,
      shown.minute,
      0,
      0,
    );
    utcMs -= shownAsUtc - desiredWallAsUtc;
  }

  const durationMs = (slot.endMinute - slot.startMinute) * 60 * 1_000;
  return {
    start: new Date(utcMs),
    end: new Date(utcMs + durationMs),
  };
}
