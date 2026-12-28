import { describe, expect, it } from "vitest";

import {
  AURA_IDS,
  AURA_LABELS,
  CURATED_AURA_IDS,
  PRE_CONNECT_AURA,
  isAuraId,
  isCuratedAuraId,
  resolveAuraTheme,
  sanitizeAuraId,
  sanitizeCuratedAuraId,
} from "./aura.js";
import { AA_NON_TEXT, AA_TEXT, contrastRatio } from "./contrast.js";
import { COLOR_SCHEMES, NON_TEXT_PAIRS, TEXT_PAIRS } from "./tokens.js";
import type { Materials, Palette } from "./tokens.js";

function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgba(${String(r)},${String(g)},${String(b)},${String(alpha)})`;
}

function over(rgba: string, hex: string): string {
  const match = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(rgba);
  if (match === null) throw new Error(`not rgba: ${rgba}`);
  const alpha = Number(match[4]);
  const top = [Number(match[1]), Number(match[2]), Number(match[3])];
  const bottom = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `#${top
    .map((value, index) =>
      Math.round(value * alpha + (bottom[index] ?? 0) * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function assertThemeContrast(label: string, palette: Palette, materials: Materials) {
  for (const value of Object.values(palette)) {
    expect(value, `${label}: hex format`).toMatch(/^#[0-9a-f]{6}$/);
  }
  for (const [fg, bg] of TEXT_PAIRS) {
    expect(
      contrastRatio(palette[fg], palette[bg]),
      `${label}: ${fg} on ${bg} >= 4.5`,
    ).toBeGreaterThanOrEqual(AA_TEXT);
  }
  for (const [fg, bg] of NON_TEXT_PAIRS) {
    expect(
      contrastRatio(palette[fg], palette[bg]),
      `${label}: ${fg} on ${bg} >= 3.0`,
    ).toBeGreaterThanOrEqual(AA_NON_TEXT);
  }
  expect(
    contrastRatio(palette.accent, palette.background),
    `${label}: decorative accent < 3.0`,
  ).toBeLessThan(AA_NON_TEXT);

  const rawGlows = [
    materials.glowBlush,
    materials.glowMint,
    materials.glowPeach,
    materials.glowPowder,
    materials.glowLavender,
  ];
  for (const g of rawGlows) {
    expect(g, `${label}: glow hex`).toMatch(/^#[0-9a-f]{6}$/);
    // Primary text directly on raw glow (e.g. MutualAvatars circles) stays AA readable
    expect(
      contrastRatio(palette.text, g),
      `${label}: text on raw glow ${g} >= 4.5`,
    ).toBeGreaterThanOrEqual(AA_TEXT);
    // Ban swampy yellow-green / olive hues (52°..98° with noticeable saturation) and loud neon (>0.82 sat)
    const { h, s } = hexToHsl(g);
    if (s > 0.22) {
      expect(
        h >= 52 && h <= 98,
        `${label}: glow ${g} entered swampy yellow-green hue ${String(h)}`,
      ).toBe(false);
    }
    expect(s, `${label}: glow ${g} avoids loud neon saturation`).toBeLessThan(0.82);
  }

  const lights = rawGlows.map((glow) =>
    over(withAlpha(glow, materials.glowStrength), palette.background),
  );
  for (const backdrop of [palette.background, ...lights]) {
    const badge = over(materials.accentFill, over(materials.glass, backdrop));
    expect(
      contrastRatio(palette.accentText, badge),
      `${label}: accentText on badge over ${backdrop} >= 4.5`,
    ).toBeGreaterThanOrEqual(AA_TEXT);
  }
  for (const glow of lights) {
    const surface = over(materials.glass, glow);
    for (const key of ["text", "textSecondary", "accentText"] as const) {
      expect(
        contrastRatio(palette[key], surface),
        `${label}: ${key} on glass over ${glow} >= 4.5`,
      ).toBeGreaterThanOrEqual(AA_TEXT);
    }
    expect(
      contrastRatio(palette.textSecondary, glow),
      `${label}: textSecondary directly on ${glow} >= 4.5`,
    ).toBeGreaterThanOrEqual(AA_TEXT);
  }
}

describe("Curated Aura Engine & 64-Pair Harmonic Blending", () => {
  it("exports gallery_ivory pre-connect default and 8 curated human-loved bands", () => {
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
    expect(AURA_IDS).toHaveLength(9);
    for (const id of AURA_IDS) {
      expect(isAuraId(id)).toBe(true);
      expect(AURA_LABELS[id].length).toBeGreaterThan(3);
    }
    expect(isCuratedAuraId("gallery_ivory")).toBe(false);
    expect(isCuratedAuraId("coastal_mist")).toBe(true);
  });

  it("keeps gallery_ivory completely neutral with zero pink bias", () => {
    for (const scheme of COLOR_SCHEMES) {
      const ivory = resolveAuraTheme(scheme, "gallery_ivory");
      for (const hex of [
        ivory.palette.background,
        ivory.palette.backgroundSecondary,
        ivory.palette.accent,
        ivory.palette.accentStrong,
        ivory.palette.accentText,
        ivory.materials.glowBlush,
        ivory.materials.glowPeach,
      ]) {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        // Pink has R > B > G (red + blue with suppressed green). Warm ivory/charcoal never suppresses green below blue.
        expect(r > b && b > g, `${scheme} gallery_ivory ${hex} must have zero pink bias`).toBe(
          false,
        );
      }
    }
    const light = resolveAuraTheme("light", "gallery_ivory");
    const bgHsl = hexToHsl(light.palette.background);
    expect(bgHsl.s).toBeLessThanOrEqual(0.35);
    expect(bgHsl.h >= 300 || bgHsl.h <= 15).toBe(false);
  });

  describe.each(COLOR_SCHEMES)("all 9 single-aura themes in %s mode", (scheme) => {
    it.each(AURA_IDS)(
      "%s meets full WCAG AA text, control, badge, glass, and glow contrast",
      (id) => {
        const theme = resolveAuraTheme(scheme, id);
        expect(theme.aura).toBe(id);
        expect(theme.pairedAura).toBeNull();
        assertThemeContrast(`${scheme}/${id}`, theme.palette, theme.materials);
      },
    );
  });

  describe.each(COLOR_SCHEMES)("all 8 x 8 = 64 harmonic duo-blends in %s mode", (scheme) => {
    const pairs: [string, string][] = [];
    for (const a of CURATED_AURA_IDS) {
      for (const b of CURATED_AURA_IDS) {
        pairs.push([a, b]);
      }
    }

    it.each(pairs)(
      "duo-blend %s + %s preserves WCAG AA contrast and bans muddy/neon hues",
      (a, b) => {
        const blended = resolveAuraTheme(scheme, a, b);
        expect(blended.aura).toBe(a);
        expect(blended.pairedAura).toBe(b);
        assertThemeContrast(`${scheme}/${a}+${b}`, blended.palette, blended.materials);
        if (a !== b) {
          const solo = resolveAuraTheme(scheme, a);
          expect(blended.materials.glowPeach).not.toBe(solo.materials.glowPeach);
          expect(blended.orbStops[1]).toBe(resolveAuraTheme(scheme, b).orbStops[0]);
        }
      },
    );
  });

  it("maps natural aesthetic hints into curated bands while rejecting ugly, neon, swampy, or hex inputs", () => {
    expect(sanitizeCuratedAuraId("Nordic slate blue & sea mist")).toBe("coastal_mist");
    expect(sanitizeCuratedAuraId("silvery eucalyptus sage")).toBe("alpine_sage");
    expect(sanitizeCuratedAuraId("sunlit warm linen & champagne")).toBe("warm_linen");
    expect(sanitizeCuratedAuraId("James Turrell twilight periwinkle")).toBe("dusk_iris");
    expect(sanitizeCuratedAuraId("glacier mineral teal")).toBe("fjord_teal");
    expect(sanitizeCuratedAuraId("Mediterranean terracotta limestone")).toBe("terracotta_clay");
    expect(sanitizeCuratedAuraId("Morandi dusty rose quartz")).toBe("rose_quartz");
    expect(sanitizeCuratedAuraId("moonlit titanium monochrome")).toBe("moonlit_graphite");

    for (const ugly of [
      "neon lime",
      "puke yellow-green",
      "swampy olive",
      "muddy brown",
      "electric magenta",
      "hospital cyan",
      "hot pink bubblegum",
      "#00ff00",
      "#ff00ff",
      "",
      null,
      undefined,
    ]) {
      expect(sanitizeCuratedAuraId(ugly, null)).toBeNull();
      expect(sanitizeAuraId(ugly)).toBe("gallery_ivory");
    }
  });
});
