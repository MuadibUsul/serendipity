import { describe, expect, it } from "vitest";

import { createFakeDeepLinks, parseDeepLinkTab } from "./deep-link";
import { urlFromNotificationData } from "./notifications";

describe("parseDeepLinkTab", () => {
  it.each([
    ["serendip://ai", "ai"],
    ["serendip://dates", "dates"],
    ["serendip://relationships", "relationships"],
    ["serendip://me", "me"],
    ["serendip://dates/?dateId=123", "dates"],
    ["serendip:///relationships?from=push", "relationships"],
    ["app.serendip.ios://dates", "dates"],
    ["app.serendip.android://me", "me"],
    ["https://meetserendip.com/dates", "dates"],
    ["https://www.meetserendip.com/app/relationships", "relationships"],
  ] as const)("maps %s to tab %s", (url, expected) => {
    expect(parseDeepLinkTab(url)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    "   ",
    "not-a-url",
    "serendip://unknown",
    "javascript:alert(1)",
    "https://evil.example.com/dates",
    "mailto:support@meetserendip.com",
  ])("returns null for unrecognized or untrusted URL %j", (bad) => {
    expect(parseDeepLinkTab(bad)).toBeNull();
  });
});

describe("urlFromNotificationData & createFakeDeepLinks", () => {
  it("extracts explicit url or tab from notification data and defaults to serendip://dates", () => {
    expect(urlFromNotificationData({ url: "serendip://relationships" })).toBe(
      "serendip://relationships",
    );
    expect(urlFromNotificationData({ tab: "me" })).toBe("serendip://me");
    expect(urlFromNotificationData({})).toBe("serendip://dates");
    expect(urlFromNotificationData(null)).toBe("serendip://dates");
  });

  it("delivers initial and live deep links and cleans up unsubscribed listeners", async () => {
    const source = createFakeDeepLinks("serendip://dates");
    expect(await source.getInitialURL()).toBe("serendip://dates");

    const seen: string[] = [];
    const unsubscribe = source.subscribe((u) => {
      seen.push(u);
    });
    source.open("serendip://relationships");
    unsubscribe();
    source.open("serendip://me");
    expect(seen).toEqual(["serendip://relationships"]);
  });
});
