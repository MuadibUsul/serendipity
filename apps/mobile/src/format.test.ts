import { describe, expect, it } from "vitest";

import {
  dateParts,
  daysUntil,
  feedbackDeadlineIso,
  formatDateTime,
  formatDay,
  formatMoney,
  formatRemainingTime,
  formatTimeRangeSummary,
  isWithinSafeDateHours,
  maskPhone,
  normalizeDialedPhone,
} from "./format";

describe("formatMoney", () => {
  it.each([
    [1_800, "USD", "$18.00"],
    [5_500, "CAD", "CA$55.00"],
    [8_800, "CNY", "¥88.00"],
    [0, "USD", "$0.00"],
    [5, "USD", "$0.05"],
    [12_345, "EUR", "123.45 EUR"],
  ])("%i %s → %s", (minor, currency, expected) => {
    expect(formatMoney(minor, currency)).toBe(expected);
  });
});

describe("normalizeDialedPhone & maskPhone (+1 default and +86 secondary)", () => {
  it.each([
    ["(415) 555-2671", "NA", "+14155552671"],
    ["1-415-555-2671", "NA", "+14155552671"],
    ["4155552671", undefined, "+14155552671"],
    ["13800000000", "CN", "13800000000"],
    ["86 138-0000-0000", "CN", "13800000000"],
    ["+86 138 0000 0000", "CN", "+8613800000000"],
    ["+1 415 555 2671", "CN", "+14155552671"],
  ] as const)("normalizes %s (%s) → %s", (raw, region, expected) => {
    expect(normalizeDialedPhone(raw, region)).toBe(expected);
  });

  it.each([
    ["+14155552671", "+1 (415) ***-2671"],
    ["4155552671", "(415) ***-2671"],
    ["13800000000", "138****0000"],
    ["+8613800000000", "+86 138****0000"],
    ["123", "123"],
  ] as const)("masks %s → %s", (raw, expected) => {
    expect(maskPhone(raw)).toBe(expected);
  });
});

describe("isWithinSafeDateHours & formatTimeRangeSummary (10:00–21:30 window)", () => {
  it("accepts daytime and early-evening slots ending by 21:30 and rejects midnight/late-night slots", () => {
    // 3:00 PM–4:00 PM New York EST (20:00–21:00 UTC) -> safe
    expect(
      isWithinSafeDateHours("2026-11-21T20:00:00Z", "2026-11-21T21:00:00Z", "America/New_York"),
    ).toBe(true);
    // 8:00 PM–9:30 PM New York EST (01:00–02:30 UTC next day) -> safe boundary
    expect(
      isWithinSafeDateHours("2026-11-22T01:00:00Z", "2026-11-22T02:30:00Z", "America/New_York"),
    ).toBe(true);
    // 1:00 AM–2:00 AM New York EST (06:00–07:00 UTC) -> midnight prohibited
    expect(
      isWithinSafeDateHours("2026-11-21T06:00:00Z", "2026-11-21T07:00:00Z", "America/New_York"),
    ).toBe(false);
    // 8:30 PM–10:00 PM New York EST (01:30–03:00 UTC next day) -> past 21:30 prohibited
    expect(
      isWithinSafeDateHours("2026-11-22T01:30:00Z", "2026-11-22T03:00:00Z", "America/New_York"),
    ).toBe(false);

    expect(
      formatTimeRangeSummary("2026-11-21T20:00:00Z", "2026-11-21T21:00:00Z", "America/New_York"),
    ).toBe("3:00 PM – 4:00 PM · 60 min");
  });
});

describe("formatDateTime & dateParts", () => {
  it("shows the venue's local time in American English, not UTC", () => {
    const text = formatDateTime("2026-11-21T20:00:00Z", "America/New_York");
    expect(text).toBe("Sat, Nov 21 · 3:00 PM");
  });

  it("crosses midnight correctly", () => {
    expect(formatDateTime("2026-11-22T05:30:00Z", "America/New_York")).toContain("Sun, Nov 22");
  });

  it("splits the local day from the time", () => {
    expect(dateParts("2026-11-21T20:00:00Z", "America/New_York")).toEqual({
      day: "Sat, Nov 21",
      time: "3:00 PM",
    });
  });
});

describe("daysUntil", () => {
  const AT = "2026-11-21T20:00:00Z";

  it.each([
    ["2026-11-12T17:00:00Z", 9],
    ["2026-11-21T04:59:00Z", 1],
    ["2026-11-21T05:00:00Z", 0],
    ["2026-11-21T22:00:00Z", 0],
    ["2026-11-22T18:00:00Z", -1],
  ])("from %s is %i", (now, days) => {
    expect(daysUntil(AT, "America/New_York", new Date(now))).toBe(days);
  });
});

describe("formatDay", () => {
  it.each([
    ["2026-11-08", "Nov 8"],
    ["2026-01-31", "Jan 31"],
    ["not a date", "not a date"],
  ])("%s → %s", (date, text) => {
    expect(formatDay(date)).toBe(text);
  });
});

describe("formatRemainingTime & feedbackDeadlineIso", () => {
  const BASE = new Date("2026-11-20T00:00:00Z");

  it.each([
    ["2026-11-22T05:00:00Z", "2d 5h left"],
    ["2026-11-22T00:00:00Z", "2d left"],
    ["2026-11-20T03:25:00Z", "3h 25m left"],
    ["2026-11-20T03:00:00Z", "3h left"],
    ["2026-11-20T00:18:00Z", "18m left"],
    ["2026-11-20T00:00:30Z", "Under 1m left"],
    ["2026-11-20T00:00:00Z", "Closed"],
    ["2026-11-19T23:00:00Z", "Closed"],
  ] as const)("until %s formats as %s", (target, expected) => {
    expect(formatRemainingTime(target, BASE)).toBe(expected);
  });

  it("returns null on invalid timestamps and computes 72h feedback deadline", () => {
    expect(formatRemainingTime("invalid", BASE)).toBeNull();
    expect(feedbackDeadlineIso("invalid")).toBeNull();
    expect(feedbackDeadlineIso("2026-11-21T20:00:00.000Z")).toBe("2026-11-24T20:00:00.000Z");
  });
});
