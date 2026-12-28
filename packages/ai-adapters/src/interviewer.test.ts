import { NO_FACTS, applyProposals, confirmFact, missingRequired } from "@serendipity/profile";
import type { Facts } from "@serendipity/profile";
import { describe, expect, it, vi } from "vitest";

import {
  buildExternalImportPrompt,
  createLocalInterviewProvider,
  createOpenAICompatibleInterviewProvider,
  extractFactsFromText,
  parseExternalPortraitImport,
  sanitizeProposals,
} from "./index.js";

describe("sanitizeProposals and extraction", () => {
  it("strips confirmed provenance, unknown keys, and invalid values", () => {
    const proposals = sanitizeProposals([
      { key: "self.city_region", value: "GZ_CORE", provenance: "confirmed", certainty: "high" },
      { key: "unknown.secret", value: "abc", provenance: "explicit", certainty: "high" },
      { key: "self.interests", value: ["13800138000"], provenance: "explicit", certainty: "high" },
      {
        key: "date.dietary_restrictions",
        value: ["halal"],
        provenance: "inferred",
        certainty: "low",
      },
    ]);

    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toEqual({
      key: "self.city_region",
      value: "GZ_CORE",
      provenance: "explicit",
      certainty: "high",
    });
    expect(proposals[1]?.provenance).toBe("explicit");
  });

  it("extracts core Chinese facts accurately", () => {
    const now = new Date("2026-11-21T12:00:00Z");
    const turns = [
      "我在广州天河工作",
      "我希望找一个认真长期发展的人",
      "周末下午或者周三晚上有空",
      "年龄 25 到 31 岁都可以",
      "单次人均预算 200 元左右，喜欢日料和安静的咖啡馆，不吃海鲜（海鲜过敏）",
    ];
    let facts: Facts = NO_FACTS;
    for (const text of turns) {
      const proposals = extractFactsFromText(text);
      const outcome = applyProposals(facts, proposals, now, new Set(["dietary_restrictions"]));
      facts = outcome.facts;
    }
    for (const key of [...facts.keys()]) {
      const confirmed = confirmFact(facts, key, now, undefined, new Set(["dietary_restrictions"]));
      if (confirmed.ok) facts = confirmed.facts;
    }
    expect(missingRequired(facts)).toEqual([]);
    expect(facts.get("self.city_region")?.value).toBe("GZ_CORE");
    expect(facts.get("date.dietary_restrictions")?.value).toEqual(["seafood_allergy"]);
  });

  it("supports North America English extraction (US_NYC, USD, gender, birth_year) and BYO-AI JSON import with PII stripping", () => {
    const enProposals = extractFactsFromText(
      "I'm in New York (Manhattan), I am a woman looking for a man, born in 1997, looking for a long-term relationship, free Saturday afternoon, ages 26 to 34, budget $45 USD, love coffee and art, never smoke.",
    );
    const byKey = new Map(enProposals.map((p) => [p.key, p.value]));
    expect(byKey.get("self.city_region")).toBe("US_NYC");
    expect(byKey.get("self.gender")).toBe("woman");
    expect(byKey.get("seeking.genders")).toEqual(["man"]);
    expect(byKey.get("self.birth_year")).toBe(1997);
    expect(byKey.get("date.budget_per_person")).toEqual({ currency: "USD", max_minor: 4_500 });
    expect(byKey.get("self.smoking")).toBe("never");

    const promptBundle = buildExternalImportPrompt();
    expect(promptBundle.version).toBe("byo-ai-v2");
    expect(promptBundle.prompt_zh).toContain("10:00–21:30");
    expect(promptBundle.prompt_en).toContain("STRICT PRIVACY RULE");

    const imported = parseExternalPortraitImport(`
      Here is your anonymous dating portrait from Claude:
      \`\`\`json
      {
        "full_name": "Alice Zhang",
        "phone": "+1 (415) 555-2671",
        "self.city_region": "US_SF",
        "self.gender": "woman",
        "seeking.genders": ["man"],
        "self.birth_year": 1998,
        "self.relationship_goal": "long_term",
        "seeking.relationship_goals": ["long_term", "open_to_long_term"],
        "self.availability": [{"day": "sat", "from": "09:00", "to": "22:30"}],
        "seeking.age_range": {"min": 25, "max": 33},
        "date.budget_per_person": {"currency": "USD", "max_minor": 5000},
        "self.interests": ["coffee", "art", "13800138000"],
        "seeking.interests": ["coffee", "reading"]
      }
      \`\`\`
    `);
    expect(imported.ignoredCount).toBeGreaterThanOrEqual(2);
    const impMap = new Map(imported.proposals.map((p) => [p.key, p]));
    expect(impMap.get("self.city_region")?.value).toBe("US_SF");
    expect(impMap.get("self.city_region")?.provenance).toBe("explicit");
    // Availability clamped strictly to 10:00–21:30!
    expect(impMap.get("self.availability")?.value).toEqual([
      { day: "sat", from: "10:00", to: "21:30" },
    ]);
    // Plain string array on weighted_tags normalized to weight 2.
    expect(impMap.get("seeking.interests")?.value).toEqual([
      { tag: "coffee", weight: 2 },
      { tag: "reading", weight: 2 },
    ]);
    // Tag array containing a phone number was rejected by catalog validation.
    expect(impMap.has("self.interests")).toBe(false);

    // Prototype pollution inside JSON block is rejected cleanly.
    const polluted = parseExternalPortraitImport(
      '{"__proto__":{"polluted":true},"self.city_region":"US_NYC"}',
    );
    expect(polluted.proposals).toEqual([]);
  });
});

describe("local interview provider", () => {
  it("guides user through missing required facts and reaches completion", async () => {
    const provider = createLocalInterviewProvider();
    const now = new Date("2026-11-21T12:00:00Z");
    let facts: Facts = NO_FACTS;

    const start = await provider.startSession(facts, "text");
    expect(start.nextMissingKey).toBe("self.city_region");
    expect(start.complete).toBe(false);

    const replies = [
      "我在上海静安",
      "想认真找长期关系",
      "周六下午和周日下午都有空",
      "24到30岁",
      "人均预算150元以内",
    ];

    let lastComplete = false;
    for (const msg of replies) {
      const res = await provider.reply([], msg, facts);
      const applied = applyProposals(facts, res.proposals, now);
      facts = applied.facts;
      for (const key of applied.applied) {
        const c = confirmFact(facts, key, now);
        if (c.ok) facts = c.facts;
      }
      lastComplete = res.complete;
    }
    expect(lastComplete).toBe(true);
    expect(missingRequired(facts)).toEqual([]);
  });
});

describe("openai-compatible interview provider", () => {
  it("uses LLM JSON response, sanitizes proposals, and falls back when upstream fails", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    assistant_text: "收到，你在广州天河。",
                    proposals: [
                      {
                        key: "self.city_region",
                        value: "GZ_CORE",
                        provenance: "confirmed",
                        certainty: "high",
                      },
                    ],
                    suggestions: ["我想找长期伴侣"],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }));

    const provider = createOpenAICompatibleInterviewProvider({
      apiKey: "test-key",
      baseUrl: "https://llm.example.test/v1",
      fetchImpl: fetchMock,
    });

    const first = await provider.reply([], "我在广州天河", NO_FACTS);
    expect(first.assistantText).toBe("收到，你在广州天河。");
    expect(first.proposals[0]?.provenance).toBe("explicit");

    const fallbackReply = await provider.reply([], "我在深圳南山", NO_FACTS);
    expect(fallbackReply.proposals[0]?.key).toBe("self.city_region");
    expect(fallbackReply.proposals[0]?.value).toBe("SZ_CORE");

    const svReply = await provider.reply([], "I live in Palo Alto near Stanford", NO_FACTS);
    expect(svReply.proposals.find((p) => p.key === "self.city_region")?.value).toBe("US_SV");

    const sfReply = await provider.reply([], "I am in San Francisco", NO_FACTS);
    expect(sfReply.proposals.find((p) => p.key === "self.city_region")?.value).toBe("US_SF");
  });
});
