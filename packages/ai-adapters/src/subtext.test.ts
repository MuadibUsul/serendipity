import { describe, expect, it } from "vitest";

import {
  EXTERNAL_IMPORT_VERSION,
  buildExternalImportPrompt,
  extractFactsFromText,
  extractSubtextInsights,
  parseExternalPortraitImport,
} from "./extract.js";
import { createLocalInterviewProvider } from "./local-interviewer.js";
import { NO_FACTS } from "@serendipity/profile";

describe("Socratic subtext excavation & byo-ai-v2 external portrait import", () => {
  it("exports byo-ai-v2 prompt with all 4 deep psychological keys", () => {
    const bundle = buildExternalImportPrompt();
    expect(EXTERNAL_IMPORT_VERSION).toBe("byo-ai-v2");
    expect(bundle.version).toBe("byo-ai-v2");
    expect(bundle.expected_keys).toEqual(
      expect.arrayContaining([
        "self.attachment_style",
        "self.conflict_repair",
        "self.conversation_depth",
        "self.novelty_drive",
      ]),
    );
    expect(bundle.prompt_zh).toContain("subtext_insights");
    expect(bundle.prompt_en).toContain("subtext_insights");
  });

  it("extracts deep psychological proposals and zero-PII subtext signals from projective stories", () => {
    const story =
      "我在上海静安，想要认真稳定的长期关系。以前应付表面热闹的派对总是觉得很耗电心累，极度讨厌冷战失联，更渴望深夜长谈的精神共鸣，遇到分歧习惯先冷静再聊。";
    const proposals = extractFactsFromText(story);
    const keys = proposals.map((p) => p.key);
    expect(keys).toContain("self.city_region");
    expect(keys).toContain("self.relationship_goal");
    expect(keys).toContain("self.conflict_repair");
    expect(keys).toContain("self.conversation_depth");

    const subtext = extractSubtextInsights(story);
    const axes = subtext.map((s) => s.axis);
    expect(axes).toEqual(
      expect.arrayContaining(["social_energy", "attachment_security", "conversation_depth"]),
    );
    const social = subtext.find((s) => s.axis === "social_energy");
    expect(social?.signalWeight).toBeLessThan(0);
  });

  it("scrubs PII from BYO-AI JSON subtext_insights and wires subtextInsights in local-interviewer", async () => {
    const imported = parseExternalPortraitImport(
      JSON.stringify({
        "self.city_region": "US_NYC",
        "self.attachment_style": "secure_anchor",
        "self.conflict_repair": "gentle_reassurance",
        subtext_insights: [
          {
            axis: "emotional_warmth",
            observation: "Call me at 13800138000 — thrives on warm empathetic listening.",
            signal_weight: 0.85,
            confidence: 0.9,
          },
        ],
      }),
    );
    expect(imported.proposals.map((p) => p.key)).toEqual(
      expect.arrayContaining(["self.city_region", "self.attachment_style", "self.conflict_repair"]),
    );
    expect(imported.subtextInsights).toHaveLength(1);
    expect(imported.subtextInsights[0]?.observation).not.toContain("13800138000");

    const interviewer = createLocalInterviewProvider();
    const reply = await interviewer.reply(
      [],
      "我在广州，讨厌冷战突然失联，喜欢深夜长谈灵魂共鸣",
      NO_FACTS,
    );
    expect(reply.subtextInsights?.length).toBeGreaterThanOrEqual(2);
  });
});
