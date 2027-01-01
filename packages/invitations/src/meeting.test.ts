import { describe, expect, it } from "vitest";

import { SPY_CANON, SPY_DOMAINS, isSpyDomain, meetingFor, planMeeting } from "./meeting.js";

function wordCount(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
}

describe("Cultural Spy-Craft Call-and-Response Canon", () => {
  it("contains 120+ distinct [en, zh] exchanges across all 12 closed-vocabulary taste domains adhering to plausible-deniability word budgets", () => {
    expect(SPY_DOMAINS).toHaveLength(12);
    const seenEnCalls = new Set<string>();
    const seenEnReplies = new Set<string>();
    const seenZhCalls = new Set<string>();
    let total = 0;

    for (const domain of SPY_DOMAINS) {
      expect(isSpyDomain(domain)).toBe(true);
      const exchanges = SPY_CANON[domain];
      expect(exchanges.length).toBeGreaterThanOrEqual(10);

      for (const ex of exchanges) {
        total += 1;
        const [enCall, zhCall] = ex.call;
        const [enReply, zhReply] = ex.reply;
        const [enNod, zhNod] = ex.nod;

        // Rule 1: Plausible-deniability polite question (5..9 whitespace words, ends with "?")
        const callWords = wordCount(enCall);
        expect(callWords, `${domain} call "${enCall}" word count`).toBeGreaterThanOrEqual(5);
        expect(callWords, `${domain} call "${enCall}" word count`).toBeLessThanOrEqual(9);
        expect(enCall.endsWith("?")).toBe(true);
        expect(zhCall.endsWith("？")).toBe(true);

        // Rule 2: Concise counter-sign (3..8 whitespace words, e.g. "Always. Don't panic.") & 2..4 word cultural nod
        const replyWords = wordCount(enReply);
        expect(replyWords, `${domain} reply "${enReply}" word count`).toBeGreaterThanOrEqual(3);
        expect(replyWords, `${domain} reply "${enReply}" word count`).toBeLessThanOrEqual(8);

        const nodWords = wordCount(enNod.replace(/[·&]/g, " "));
        expect(nodWords, `${domain} nod "${enNod}" word count`).toBeGreaterThanOrEqual(2);
        expect(nodWords, `${domain} nod "${enNod}" word count`).toBeLessThanOrEqual(4);

        expect(zhReply.trim().length).toBeGreaterThan(2);
        expect(zhNod.trim().length).toBeGreaterThan(1);

        // Never resembles a 6-digit check-in code
        expect(/^\d{6}$/.test(enCall)).toBe(false);
        expect(/^\d{6}$/.test(enReply)).toBe(false);

        seenEnCalls.add(enCall.trim());
        seenEnReplies.add(enReply.trim());
        seenZhCalls.add(zhCall.trim());
      }
    }

    expect(total).toBeGreaterThanOrEqual(120);
    expect(seenEnCalls.size).toBe(total);
    expect(seenEnReplies.size).toBe(total);
    expect(seenZhCalls.size).toBe(total);
  });

  it("assigns asymmetric ask/reply roles by social energy, keeps phrase identical across A & B, and never leaks free-text tags", () => {
    const plan = planMeeting(
      "bookstore_cafe",
      { style: "quiet", conversation: "deep" },
      { style: "lively", conversation: "playful" },
      ["private_marker", "secret_company_name", "scifi_tech", "coffee"],
    );

    expect(plan.domain).toBe("scifi_tech");
    expect(plan.initiator).toBe("B");
    expect(JSON.stringify(plan)).not.toContain("private_marker");
    expect(JSON.stringify(plan)).not.toContain("secret_company_name");

    const dateId = "00000000-1111-4111-8111-222222222222";
    const briefA = meetingFor(dateId, "CONFIRMED", "A", plan, false);
    const briefB = meetingFor(dateId, "CONFIRMED", "B", plan, false);
    expect(briefA).toBeDefined();
    expect(briefB).toBeDefined();
    if (!briefA || !briefB) return;

    expect(briefA.role).toBe("reply");
    expect(briefB.role).toBe("ask");
    expect(briefA.call).toBe("Excuse me—is this table forty-two?");
    expect(briefA.reply).toBe("Always. Don't panic.");
    expect(briefA.nod).toBe("Hitchhiker's Guide");
    expect(briefA.phrase).toBe("Excuse me—is this table forty-two? — Always. Don't panic.");
    expect(briefA.call).toBe(briefB.call);
    expect(briefA.reply).toBe(briefB.reply);
    expect(briefA.nod).toBe(briefB.nod);
    expect(briefA.phrase).toBe(briefB.phrase);
    expect(briefA.tip).not.toBe(briefB.tip);
    expect(JSON.stringify(briefA)).not.toContain("private_marker");
  });

  it("maintains backward compatibility with legacy stored meeting_plan JSON lacking domain/initiator and boolean sharedMusic", () => {
    const legacyBoolPlan = planMeeting("bookstore_cafe", {}, {}, true);
    expect(legacyBoolPlan.domain).toBe("music");
    expect(legacyBoolPlan.initiator).toBe("A");

    const legacyStoredJson = {
      thread: "pages",
      tips: { A: "walk", B: "quiet" },
    };
    const dateId = "00000001-2222-4222-8222-333333333333";
    const aEn = meetingFor(dateId, "CONFIRMED", "A", legacyStoredJson, false);
    const bEn = meetingFor(dateId, "CONFIRMED", "B", legacyStoredJson, false);
    const aZh = meetingFor(dateId, "CONFIRMED", "A", legacyStoredJson, true);
    expect(aEn?.role).toBe("ask");
    expect(bEn?.role).toBe("reply");
    expect(aEn?.phrase).toBe(`${aEn?.call ?? ""} — ${aEn?.reply ?? ""}`);
    expect(aZh?.phrase).toBe(`${aZh?.call ?? ""} — ${aZh?.reply ?? ""}`);
    expect(meetingFor(dateId, "PAYMENT_PENDING", "A", legacyStoredJson, false)).toBeUndefined();
  });

  it("supports all 4 new cultural venue categories with topic-matched spy domains and safe-zone tips", () => {
    const dateId = "00000001-3333-4333-8333-444444444444";
    const libPlan = planMeeting("public_library", {}, {});
    expect(libPlan.domain).toBe("reading");
    expect(libPlan.thread).toBe("pages");
    const libAsk = meetingFor(dateId, "CONFIRMED", "A", libPlan, false);
    const libReply = meetingFor(dateId, "CONFIRMED", "B", libPlan, false);
    expect(libAsk?.tip.toLowerCase()).toContain("lobby");
    expect(libReply?.tip.toLowerCase()).toContain("atrium");

    const vinylPlan = planMeeting("vinyl_music_cafe", {}, {});
    expect(vinylPlan.domain).toBe("music");
    expect(vinylPlan.thread).toBe("song");

    const cinemaPlan = planMeeting("art_cinema_cafe", {}, {});
    expect(cinemaPlan.domain).toBe("cinema");
    expect(cinemaPlan.thread).toBe("detail");

    const gardenPlan = planMeeting("botanical_garden_cafe", {}, {});
    expect(gardenPlan.domain).toBe("art");
    expect(gardenPlan.thread).toBe("place");
  });
});
