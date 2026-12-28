import { describe, expect, it } from "vitest";

import {
  PRODUCT_EVENT_NAMES,
  inMemoryProductTelemetryRepository,
  isProductEventName,
  noopProductTelemetryRepository,
  pgProductTelemetryRepository,
} from "./telemetry.js";

describe("ProductTelemetryRepository (@serendipity/db/telemetry)", () => {
  it("validates canonical PRODUCT_EVENT_NAMES and rejects unknown event names", () => {
    expect(PRODUCT_EVENT_NAMES).toHaveLength(11);
    for (const name of PRODUCT_EVENT_NAMES) {
      expect(isProductEventName(name)).toBe(true);
    }
    expect(isProductEventName("raw_chat_message")).toBe(false);
    expect(isProductEventName(null)).toBe(false);
  });

  it("strips PII keys, unsafe tokens, and oversized strings in inMemoryProductTelemetryRepository", async () => {
    const repo = inMemoryProductTelemetryRepository();
    const now = new Date("2026-12-28T18:00:00.000Z");

    await repo.record(
      {
        eventName: "agent_registered",
        userId: "11111111-1111-4111-8111-111111111111",
        region: "US_SV",
        channel: "agent_register",
        auraId: "golden_hour_optimist",
        spyDomain: "Unsafe string with spaces!",
        properties: {
          corridor_tier: "stanford_palo_alto",
          age_verified: true,
          phone: "+14155550101",
          claim_code: "SRDP-SECRET-1234",
          access_token: "secret-jwt-token",
          oversized_blob: "x".repeat(150),
        },
      },
      now,
    );

    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({
      eventName: "agent_registered",
      userId: "11111111-1111-4111-8111-111111111111",
      region: "US_SV",
      channel: "agent_register",
      auraId: "golden_hour_optimist",
      spyDomain: null,
      properties: {
        corridor_tier: "stanford_palo_alto",
        age_verified: true,
      },
      createdAt: now,
    });
    expect(JSON.stringify(repo.events)).not.toContain("+14155550101");
    expect(JSON.stringify(repo.events)).not.toContain("SRDP-SECRET-1234");
    expect(JSON.stringify(repo.events)).not.toContain("secret-jwt-token");
  });

  it("isolates database write errors in pgProductTelemetryRepository so product flows never fail", async () => {
    const capturedErrors: unknown[] = [];
    const failingDb = {
      query() {
        return Promise.reject(new Error("simulated pg transient timeout"));
      },
    };
    const pgRepo = pgProductTelemetryRepository(failingDb as never, {
      onError: (err) => capturedErrors.push(err),
    });

    await expect(
      pgRepo.record({
        eventName: "skill_md_fetched",
        channel: "skill_md",
      }),
    ).resolves.toBeUndefined();
    expect(capturedErrors).toHaveLength(1);

    const noop = noopProductTelemetryRepository();
    await expect(noop.record({ eventName: "skill_md_fetched" })).resolves.toBeUndefined();
    expect(await noop.listRecent?.()).toEqual([]);
  });
});
