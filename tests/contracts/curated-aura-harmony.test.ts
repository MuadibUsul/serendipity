import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  CURATED_AURA_IDS as MATCHING_CURATED_AURA_IDS,
  PRE_CONNECT_AURA as MATCHING_PRE_CONNECT_AURA,
  isCuratedAuraId as isMatchingCuratedAuraId,
  parseAestheticAuraHint,
  resolvePersonalAura,
} from "@serendipity/matching";
import {
  AA_NON_TEXT,
  AA_TEXT,
  AURA_IDS,
  AURA_THEMES,
  COLOR_SCHEMES,
  CURATED_AURA_IDS as UI_CURATED_AURA_IDS,
  NON_TEXT_PAIRS,
  PRE_CONNECT_AURA as UI_PRE_CONNECT_AURA,
  TEXT_PAIRS,
  contrastRatio,
  resolveAuraTheme,
  sanitizeAuraId,
  sanitizeCuratedAuraId,
} from "@serendipity/ui";
import type { AuraTheme } from "@serendipity/ui";

import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { Fetch as MobileFetch } from "../../apps/mobile/src/api/http";
import { createFullStackHarness } from "../support/full-stack-harness.js";

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface Hsl {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

function parseHexRgb(hex: string): Rgb {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Expected 6-digit hex color, got "${hex}"`);
  }
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

function parseRgba(rgba: string): { readonly rgb: Rgb; readonly alpha: number } {
  const m =
    /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([0-9]*\.?[0-9]+)\s*\)$/i.exec(
      rgba.trim(),
    );
  if (!m) throw new Error(`Expected rgba(...) string, got "${rgba}"`);
  return {
    rgb: {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
    },
    alpha: Number(m[4]),
  };
}

function toHex({ r, g, b }: Rgb): string {
  const clampByte = (n: number) => Math.min(255, Math.max(0, Math.round(n)));
  return `#${[clampByte(r), clampByte(g), clampByte(b)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

function compositeOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
  };
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

function assertThemeColorHarmonyAndWcag(theme: AuraTheme, context: string): void {
  // 1. Strict WCAG AA text contrast (>= 4.5:1) across every TEXT_PAIRS pair
  for (const [fgKey, bgKey] of TEXT_PAIRS) {
    const ratio = contrastRatio(theme.palette[fgKey], theme.palette[bgKey]);
    expect(ratio, `${context}: ${fgKey} on ${bgKey} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(
      AA_TEXT,
    );
  }

  // 2. Strict WCAG 1.4.11 non-text contrast (>= 3.0:1) across every NON_TEXT_PAIRS pair
  for (const [fgKey, bgKey] of NON_TEXT_PAIRS) {
    const ratio = contrastRatio(theme.palette[fgKey], theme.palette[bgKey]);
    expect(ratio, `${context}: ${fgKey} on ${bgKey} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(
      AA_NON_TEXT,
    );
  }

  // 3. Frosted glass composited over the strongest ambient light fields still preserves >= 4.5:1 text contrast
  const pageBg = parseHexRgb(theme.palette.background);
  const glass = parseRgba(theme.materials.glass);
  const glowHexes = [
    theme.materials.glowBlush,
    theme.materials.glowMint,
    theme.materials.glowPeach,
    theme.materials.glowPowder,
    theme.materials.glowLavender,
  ];
  for (const glowHex of glowHexes) {
    const glowRgb = parseHexRgb(glowHex);
    const litField = compositeOver(glowRgb, theme.materials.glowStrength * 0.55, pageBg);
    const glassSurfaceHex = toHex(compositeOver(glass.rgb, glass.alpha, litField));
    expect(
      contrastRatio(theme.palette.text, glassSurfaceHex),
      `${context}: text over glass+glow ${glowHex}`,
    ).toBeGreaterThanOrEqual(AA_TEXT);
    expect(
      contrastRatio(theme.palette.textSecondary, glassSurfaceHex),
      `${context}: textSecondary over glass+glow ${glowHex}`,
    ).toBeGreaterThanOrEqual(AA_TEXT);
  }

  // 4. Gamut Hygiene Law: zero swampy yellow-green/olive (52°..102°) and zero over-saturated neon chroma (> 0.65)
  const chromaticHexes = [
    theme.palette.accent,
    theme.palette.accentStrong,
    ...glowHexes,
    theme.materials.glowCoral,
    ...theme.orbStops,
  ];
  for (const hex of chromaticHexes) {
    const rgb = parseHexRgb(hex);
    const { h } = rgbToHsl(rgb);
    const chroma = (Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b)) / 255;
    const isSwampyYellowGreen = h >= 52 && h <= 102 && chroma > 0.12;
    expect(isSwampyYellowGreen, `${context}: swampy hue ${h.toFixed(1)}° in ${hex}`).toBe(false);
    expect(
      chroma,
      `${context}: neon over-chroma ${chroma.toFixed(2)} in ${hex}`,
    ).toBeLessThanOrEqual(0.65);
  }
}

function toMobileFetch(fetchImpl: typeof fetch): MobileFetch {
  return async (url, init) => {
    const res = await fetchImpl(url, {
      method: init.method,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    });
    return {
      status: res.status,
      ok: res.ok,
      json: () => res.json() as Promise<unknown>,
    };
  };
}

describe("Round 7: Curated Human-Loved Aura Engine, Neutral Gallery-Ivory Default & 64-Pair Harmonic Blending", () => {
  it("enforces exact parity on PRE_CONNECT_AURA = 'gallery_ivory' + 8 CURATED_AURA_IDS with zero pink bias before AI connect", () => {
    expect(UI_PRE_CONNECT_AURA).toBe("gallery_ivory");
    expect(MATCHING_PRE_CONNECT_AURA).toBe("gallery_ivory");
    expect(UI_CURATED_AURA_IDS).toEqual(MATCHING_CURATED_AURA_IDS);
    expect(UI_CURATED_AURA_IDS).toHaveLength(8);
    expect(AURA_IDS).toHaveLength(9);

    const lightDefault = resolveAuraTheme("light");
    const darkDefault = resolveAuraTheme("dark");
    expect(lightDefault.aura).toBe("gallery_ivory");
    expect(darkDefault.aura).toBe("gallery_ivory");
    expect(lightDefault.pairedAura).toBeNull();

    // Prove zero pink/magenta bias on gallery_ivory light surfaces & accents (never R > B > G)
    for (const hex of [
      lightDefault.palette.background,
      lightDefault.palette.backgroundSecondary,
      lightDefault.palette.accent,
      lightDefault.palette.accentStrong,
      lightDefault.palette.accentText,
      lightDefault.materials.glowBlush,
      lightDefault.materials.glowPeach,
      lightDefault.orbCoreBg,
    ]) {
      const { r, g, b } = parseHexRgb(hex);
      const isPinkBiased = r > b && b > g + 3;
      expect(isPinkBiased, `unexpected pink bias in gallery_ivory token ${hex}`).toBe(false);
    }

    // Minimal zero-hint connected profile defaults to calm coastal_mist, NEVER rose_quartz
    expect(resolvePersonalAura({})).toBe("coastal_mist");
    expect(resolvePersonalAura({})).not.toBe("rose_quartz");
  });

  it("verifies all 9 palettes (gallery_ivory + 8 curated bands) x 2 schemes = 18 themes pass WCAG AA >= 4.5:1 and ban ugly hue zones", () => {
    let checkedThemes = 0;
    for (const auraId of AURA_IDS) {
      for (const scheme of COLOR_SCHEMES) {
        const theme = resolveAuraTheme(scheme, auraId);
        expect(theme.aura).toBe(auraId);
        expect(theme.pairedAura).toBeNull();
        expect(AURA_THEMES[auraId][scheme].palette).toEqual(theme.palette);
        assertThemeColorHarmonyAndWcag(theme, `single:${auraId}:${scheme}`);
        checkedThemes += 1;
      }
    }
    expect(checkedThemes).toBe(18);
  });

  it("rejects hostile, ugly, neon, swampy, muddy, and raw-RGB/hex inputs across backend & UI sanitizers and snaps 100% into the 8 curated bands", () => {
    const hostileInputs = [
      "neon lime",
      "swampy olive",
      "puke yellow-green",
      "#00ff00",
      "muddy brown",
      "electric magenta",
      "hospital cyan",
      "chartreuse",
      "hot pink bubblegum",
      "fluorescent acid green",
      "#ff00ff",
      "rgb(0, 255, 0)",
      "oklch(0.88 0.35 135)",
      "hsl(78, 100%, 50%)",
    ];

    for (const bad of hostileInputs) {
      expect(parseAestheticAuraHint(bad), `backend hint must reject "${bad}"`).toBeNull();
      expect(
        sanitizeCuratedAuraId(bad, null),
        `UI curated sanitizer must reject "${bad}"`,
      ).toBeNull();
      expect(sanitizeAuraId(bad)).toBe("gallery_ivory");

      const snapped = resolvePersonalAura({ aestheticHint: bad });
      expect(isMatchingCuratedAuraId(snapped)).toBe(true);
      expect(snapped).not.toBe("rose_quartz");
    }

    // Valid natural aesthetic phrases map deterministically across both backend & UI
    expect(parseAestheticAuraHint("Nordic slate blue")).toBe("coastal_mist");
    expect(sanitizeCuratedAuraId("Nordic slate blue")).toBe("coastal_mist");
    expect(parseAestheticAuraHint("silvery eucalyptus sage")).toBe("alpine_sage");
    expect(sanitizeCuratedAuraId("silvery eucalyptus sage")).toBe("alpine_sage");
    expect(parseAestheticAuraHint("twilight periwinkle lavender")).toBe("dusk_iris");
    expect(sanitizeCuratedAuraId("twilight periwinkle lavender")).toBe("dusk_iris");
    expect(parseAestheticAuraHint("dusty rose quartz")).toBe("rose_quartz");
    expect(sanitizeCuratedAuraId("dusty rose quartz")).toBe("rose_quartz");

    // Property fuzzing: 300 arbitrary Unicode/CSS strings never escape the 8 curated bands
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (arbitraryHint) => {
        const resolved = resolvePersonalAura({ aestheticHint: arbitraryHint });
        expect(isMatchingCuratedAuraId(resolved)).toBe(true);
        const uiTheme = resolveAuraTheme("light", arbitraryHint, arbitraryHint);
        expect(AURA_IDS).toContain(uiTheme.aura);
      }),
      { numRuns: 300 },
    );
  });

  it("proves all 8 x 8 = 64 matched pair blends (x 2 schemes = 128 duo-blends) maintain WCAG AA >= 4.5:1, non-muddy bridge light, and full HTTP <-> Mobile createHttpApi parity", async () => {
    let checkedPairs = 0;
    for (const auraA of UI_CURATED_AURA_IDS) {
      for (const auraB of UI_CURATED_AURA_IDS) {
        for (const scheme of COLOR_SCHEMES) {
          const blended = resolveAuraTheme(scheme, auraA, auraB);
          expect(blended.aura).toBe(auraA);
          expect(blended.pairedAura).toBe(auraB);
          expect(blended.orbStops).toHaveLength(3);
          assertThemeColorHarmonyAndWcag(blended, `duo:${auraA}+${auraB}:${scheme}`);
        }
        checkedPairs += 1;
      }
    }
    expect(checkedPairs).toBe(64);

    // Full-Stack HTTP <-> Mobile createHttpApi Two-Soul Aura E2E Verification
    const h = await createFullStackHarness({ env: "dev", fixedOtpCode: "135790" });
    try {
      const mobile = createHttpApi("http://127.0.0.1:4000", {
        fetchImpl: toMobileFetch(h.fetchImpl),
        allowSandbox: true,
      });
      if (!mobile.claimAgentCode || !mobile.getDateStage) {
        throw new Error("Expected mobile claimAgentCode and getDateStage");
      }

      // 1. Fresh phone-authenticated user before AI traits has neutral pre-connect gallery_ivory
      await mobile.requestCode("+14155552671");
      const freshSign = await mobile.signIn("+14155552671", "135790");
      if (!freshSign.ok) throw new Error("Expected fresh SMS sign-in");
      const freshHome = await mobile.home(freshSign.session);
      expect(freshHome.state).toBe("new");
      expect(freshHome.personalAura).toBe("gallery_ivory");

      // 2. User A registers with valid twilight lavender aesthetic -> dusk_iris
      const regA = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/register",
        payload: {
          agent_name: "claude",
          aesthetic: "twilight lavender",
          profile: {
            city: "US_NYC",
            gender: "woman",
            seeking: ["man"],
            birth_year: 1997,
            interests: ["art", "cinema", "poetry"],
            conversation_depth: "deep_philosophical",
          },
        },
      });
      expect(regA.statusCode).toBe(200);
      const bodyA = regA.json<{
        user_id: string;
        claim_code: string;
        personal_aura: string;
      }>();
      expect(bodyA.personal_aura).toBe("dusk_iris");

      // 3. User B registers with hostile "puke yellow-green #00ff00" hint + botanical hiking/tea traits -> snaps cleanly to alpine_sage!
      const regB = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/register",
        payload: {
          agent_name: "gemini",
          aesthetic: "puke yellow-green #00ff00",
          profile: {
            city: "US_NYC",
            gender: "man",
            seeking: ["woman"],
            birth_year: 1995,
            interests: ["hiking", "tea", "nature", "gardening"],
            lifestyle: ["early_riser", "active_routine"],
            attachment_style: "secure_anchor",
            conflict_repair: "gentle_reassurance",
          },
        },
      });
      expect(regB.statusCode).toBe(200);
      const bodyB = regB.json<{
        user_id: string;
        claim_code: string;
        personal_aura: string;
      }>();
      expect(bodyB.personal_aura).toBe("alpine_sage");

      // 4. Seed active date between A & B and verify symmetric zero-PII personalAura x pairedAura on Mobile home() & getDateStage()
      const date = h.seedInvitedDate({
        userA: bodyA.user_id,
        userB: bodyB.user_id,
        region: "US_NYC",
        venueName: "McNally Jackson Books",
        venueAddress: "SoHo · 134 Prince St, New York",
        venueCategory: "bookstore_cafe",
        chemistryArchetype: "deep_resonance",
      });

      const claimA = await mobile.claimAgentCode(bodyA.claim_code);
      const claimB = await mobile.claimAgentCode(bodyB.claim_code);
      if (!claimA.ok || !claimB.ok) throw new Error("Expected claimA and claimB success");

      const homeA = await mobile.home(claimA.session);
      const homeB = await mobile.home(claimB.session);
      expect(homeA.personalAura).toBe("dusk_iris");
      expect(homeA.upcoming?.pairedAura).toBe("alpine_sage");
      expect(homeB.personalAura).toBe("alpine_sage");
      expect(homeB.upcoming?.pairedAura).toBe("dusk_iris");

      const stageA = await mobile.getDateStage(claimA.session, date.id);
      expect(stageA.pairedAura).toBe("alpine_sage");
    } finally {
      await h.close();
    }
  });
});
