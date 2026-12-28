import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { normalizePhone } from "./phone.js";

describe("normalizePhone", () => {
  it("accepts mainland China mobile numbers (+86) in the usual spellings", () => {
    for (const raw of [
      "13800000000",
      "+8613800000000",
      "8613800000000",
      "008613800000000",
      " 138 0000 0000 ",
      "138-0000-0000",
    ]) {
      expect(normalizePhone(raw)).toBe("+8613800000000");
    }
  });

  it("accepts North American NANP (+1) numbers in US and Canada spellings without colliding with +86", () => {
    for (const raw of [
      "+14155552671",
      "+1 415 555 2671",
      "+1 (415) 555-2671",
      "1-415-555-2671",
      "1 (415) 555-2671",
      "(415) 555-2671",
      "415-555-2671",
      "4155552671",
    ]) {
      expect(normalizePhone(raw)).toBe("+14155552671");
    }
    expect(normalizePhone("+1 312 555 0100")).toBe("+13125550100");
    // Unprefixed 11-digit 131... remains mainland China mobile, never Chicago +1-312.
    expect(normalizePhone("13125550100")).toBe("+8613125550100");
  });

  it("refuses invalid lengths, non-NANP/non-CN prefixes, and N11 service codes", () => {
    for (const raw of [
      "",
      "1380000000",
      "138000000000",
      "12800000000",
      "+1 123 555 0100",
      "+1 911 555 0100",
      "+1 415 911 0100",
      "+44 7700 900123",
      "abc",
      "+86 23800000000",
      "0013800000000",
    ]) {
      expect(normalizePhone(raw)).toBeNull();
    }
  });

  it("is idempotent across both +86 and +1", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^1[3-9]\d{9}$/), (national) => {
        const once = normalizePhone(national);
        expect(once).not.toBeNull();
        expect(normalizePhone(once ?? "")).toBe(once);
      }),
    );
    fc.assert(
      fc.property(fc.stringMatching(/^[2-9][02-9]\d[2-9][02-9]\d\d{4}$/), (nanp) => {
        const once = normalizePhone(`+1${nanp}`);
        expect(once).toBe(`+1${nanp}`);
        expect(normalizePhone(once ?? "")).toBe(once);
      }),
    );
  });
});
