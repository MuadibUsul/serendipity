import { describe, expect, it } from "vitest";

import {
  CURATED_AURA_IDS,
  PRE_CONNECT_AURA,
  isCuratedAuraId,
  isPersonalAuraId,
  parseAestheticAuraHint,
  resolveCounterpartAuraFallback,
  resolvePersonalAura,
} from "./aura.js";

describe("Curated Personal Aura & Hostile Color Filter", () => {
  it("exposes pre-connect gallery_ivory and exact 8 curated harmonious bands", () => {
    expect(PRE_CONNECT_AURA).toBe("gallery_ivory");
    expect(CURATED_AURA_IDS).toEqual([
      "coastal_mist",
      "alpine_sage",
      "warm_linen",
      "dusk_iris",
      "fjord_teal",
      "terracotta_clay",
      "rose_quartz",
      "moonlit_graphite",
    ]);
    expect(isPersonalAuraId("gallery_ivory")).toBe(true);
    expect(isCuratedAuraId("gallery_ivory")).toBe(false);
    for (const id of CURATED_AURA_IDS) {
      expect(isCuratedAuraId(id)).toBe(true);
      expect(isPersonalAuraId(id)).toBe(true);
    }
  });

  it("rejects ugly, neon, swampy, muddy, and raw-hex hints and snaps cleanly to curated bands", () => {
    const hostileHints = [
      "neon green",
      "neon lime",
      "swampy olive",
      "puke olive",
      "puke yellow-green",
      "#00ff00",
      "#ff00ff",
      "rgb(0, 255, 0)",
      "oklch(0.8 0.35 125)",
      "muddy brown",
      "electric magenta",
      "hospital cyan",
      "bubblegum hot pink",
    ];
    for (const bad of hostileHints) {
      expect(parseAestheticAuraHint(bad)).toBeNull();
      const snapped = resolvePersonalAura({ aestheticHint: bad });
      expect(isCuratedAuraId(snapped)).toBe(true);
      expect(snapped).not.toBe("rose_quartz");
    }
  });

  it("maps natural aesthetic phrases to their matching curated aura band", () => {
    expect(parseAestheticAuraHint("Nordic slate blue")).toBe("coastal_mist");
    expect(parseAestheticAuraHint("silvery eucalyptus & sage")).toBe("alpine_sage");
    expect(parseAestheticAuraHint("warm linen and champagne amber")).toBe("warm_linen");
    expect(parseAestheticAuraHint("twilight lavender periwinkle")).toBe("dusk_iris");
    expect(parseAestheticAuraHint("mineral glacier teal")).toBe("fjord_teal");
    expect(parseAestheticAuraHint("Mediterranean terracotta clay")).toBe("terracotta_clay");
    expect(parseAestheticAuraHint("dusty rose quartz")).toBe("rose_quartz");
    expect(parseAestheticAuraHint("minimal Leica monochrome")).toBe("moonlit_graphite");
  });

  it("derives diverse, non-pink curated bands deterministically across distinct personality archetypes", () => {
    // Minimal empty profile defaults to calm coastal_mist (never rose_quartz!)
    expect(resolvePersonalAura({})).toBe("coastal_mist");

    const hiker = resolvePersonalAura({
      facts: {
        "self.interests": ["hiking", "nature", "tea", "pets"],
        "self.attachment_style": "secure_anchor",
        "self.conflict_repair": "gentle_reassurance",
      },
    });
    expect(hiker).toBe("alpine_sage");

    const philosopher = resolvePersonalAura({
      facts: {
        "self.conversation_depth": "deep_philosophical",
        "self.social_energy": "calm_intimate",
        "self.interests": ["art", "cinema", "philosophy", "museum"],
      },
    });
    expect(philosopher).toBe("dusk_iris");

    const bookshopStoryteller = resolvePersonalAura({
      facts: {
        "self.conversation_depth": "warm_storyteller",
        "self.novelty_drive": "cozy_sanctuary",
        "self.interests": ["coffee", "reading", "baking"],
        "date.atmosphere": ["cozy", "quiet"],
      },
    });
    expect(bookshopStoryteller).toBe("warm_linen");

    const wittyComposer = resolvePersonalAura({
      facts: {
        "self.social_energy": "high_energy",
        "self.conversation_depth": "witty_playful",
        "self.conflict_repair": "humor_bridge",
        "self.interests": ["music", "festivals", "cooking"],
      },
    });
    expect(wittyComposer).toBe("terracotta_clay");

    const curiousExplorer = resolvePersonalAura({
      facts: {
        "self.novelty_drive": "explorer",
        "self.conflict_repair": "talk_now",
        "self.interests": ["travel", "photography", "surfing"],
      },
    });
    expect(curiousExplorer).toBe("fjord_teal");

    const composedMinimalist = resolvePersonalAura({
      facts: {
        "self.attachment_style": "calm_independent",
        "self.communication_style": ["direct", "reserved"],
        "self.interests": ["architecture", "design"],
      },
    });
    expect(composedMinimalist).toBe("moonlit_graphite");

    const partnerFallback = resolveCounterpartAuraFallback({
      dateId: "11111111-1111-4111-8111-111111111111",
      viewerAura: "coastal_mist",
      chemistryArchetype: "complementary_spark",
    });
    expect(isCuratedAuraId(partnerFallback)).toBe(true);
    expect(partnerFallback).not.toBe("coastal_mist");
  });
});
