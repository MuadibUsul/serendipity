import type { ColorScheme, Materials, Palette } from "./tokens.js";

/**
 * Neutral pre-connect default before an AI portrait or profile traits exist:
 * warm museum archival paper & soft alabaster stone light — zero pink bias.
 */
export const PRE_CONNECT_AURA = "gallery_ivory" as const;

/**
 * Eight human-loved, editorial colour bands inspired by Nordic fjords,
 * botanical celadon, sunlit linen, James Turrell twilight, mineral glaze,
 * Mediterranean limestone, Morandi dusty quartz, and Natural Titanium.
 *
 * Banned gamuts: swampy yellow-green/olive, muddy brown, harsh hospital cyan,
 * and loud neon magenta/lime.
 */
export const CURATED_AURA_IDS = [
  "coastal_mist",
  "alpine_sage",
  "warm_linen",
  "dusk_iris",
  "fjord_teal",
  "terracotta_clay",
  "rose_quartz",
  "moonlit_graphite",
] as const;

export type CuratedAuraId = (typeof CURATED_AURA_IDS)[number];
export type AuraId = typeof PRE_CONNECT_AURA | CuratedAuraId;
export type PersonalAuraId = AuraId;

export const AURA_IDS = [PRE_CONNECT_AURA, ...CURATED_AURA_IDS] as const;

export const AURA_LABELS: Readonly<Record<AuraId, string>> = {
  gallery_ivory: "Gallery Ivory",
  coastal_mist: "Coastal Mist",
  alpine_sage: "Alpine Sage",
  warm_linen: "Warm Linen",
  dusk_iris: "Dusk Iris",
  fjord_teal: "Fjord Teal",
  terracotta_clay: "Terracotta Clay",
  rose_quartz: "Rose Quartz",
  moonlit_graphite: "Moonlit Graphite",
};

export interface AuraSchemeTokens {
  readonly palette: Palette;
  readonly materials: Materials;
  /** Three luminous radial cloud stops for BrandMark & MutualOrbsArt. */
  readonly orbStops: readonly [string, string, string];
  /** Opaque base fill behind the radial pearl clouds. */
  readonly orbCoreBg: string;
  /** Soft diffuse shadow set harmonized to this aura (never casts pink on neutral/cool themes). */
  readonly shadows: {
    readonly soft: string;
    readonly float: string;
    readonly halo: string;
    readonly orbRgba: string;
  };
}

export interface AuraTheme extends AuraSchemeTokens {
  readonly scheme: ColorScheme;
  readonly aura: AuraId;
  readonly pairedAura: CuratedAuraId | null;
  readonly label: string;
}

type AuraTemperature = "neutral" | "cool" | "warm";

const AURA_TEMPERATURE: Readonly<Record<AuraId, AuraTemperature>> = {
  gallery_ivory: "neutral",
  coastal_mist: "cool",
  alpine_sage: "cool",
  fjord_teal: "cool",
  moonlit_graphite: "neutral",
  dusk_iris: "cool",
  warm_linen: "warm",
  terracotta_clay: "warm",
  rose_quartz: "warm",
};

function makeLightMaterials(spec: {
  readonly accentFill: string;
  readonly tintMint: string;
  readonly tintPeach: string;
  readonly tintBlush: string;
  readonly glowBlush: string;
  readonly glowMint: string;
  readonly glowPeach: string;
  readonly glowPowder: string;
  readonly glowLavender: string;
  readonly glowCoral: string;
  readonly glowStrength?: number;
}): Materials {
  return {
    glass: "rgba(255,255,255,0.58)",
    glassRaised: "rgba(255,255,255,0.74)",
    glassSelected: "rgba(255,255,255,0.95)",
    glassHighlight: "rgba(255,255,255,0.86)",
    separator: "rgba(20,25,35,0.06)",
    fill: "rgba(114,120,132,0.09)",
    toggleOff: "rgba(114,120,132,0.20)",
    accentFill: spec.accentFill,
    ring: "rgba(255,255,255,0.94)",
    tintMint: spec.tintMint,
    tintPeach: spec.tintPeach,
    tintBlush: spec.tintBlush,
    glowBlush: spec.glowBlush,
    glowMint: spec.glowMint,
    glowPeach: spec.glowPeach,
    glowPowder: spec.glowPowder,
    glowLavender: spec.glowLavender,
    glowCoral: spec.glowCoral,
    glowStrength: spec.glowStrength ?? 0.76,
  };
}

function makeDarkMaterials(spec: {
  readonly accentFill: string;
  readonly ring: string;
  readonly tintMint: string;
  readonly tintPeach: string;
  readonly tintBlush: string;
  readonly glowBlush: string;
  readonly glowMint: string;
  readonly glowPeach: string;
  readonly glowPowder: string;
  readonly glowLavender: string;
  readonly glowCoral: string;
  readonly glowStrength?: number;
}): Materials {
  return {
    glass: "rgba(26,29,38,0.64)",
    glassRaised: "rgba(35,39,50,0.78)",
    glassSelected: "rgba(52,57,74,0.92)",
    glassHighlight: "rgba(255,255,255,0.16)",
    separator: "rgba(255,255,255,0.08)",
    fill: "rgba(160,168,190,0.14)",
    toggleOff: "rgba(160,168,190,0.24)",
    accentFill: spec.accentFill,
    ring: spec.ring,
    tintMint: spec.tintMint,
    tintPeach: spec.tintPeach,
    tintBlush: spec.tintBlush,
    glowBlush: spec.glowBlush,
    glowMint: spec.glowMint,
    glowPeach: spec.glowPeach,
    glowPowder: spec.glowPowder,
    glowLavender: spec.glowLavender,
    glowCoral: spec.glowCoral,
    glowStrength: spec.glowStrength ?? 0.52,
  };
}

export const AURA_THEMES: Readonly<
  Record<AuraId, Readonly<Record<ColorScheme, AuraSchemeTokens>>>
> = {
  gallery_ivory: {
    light: {
      palette: {
        background: "#faf8f5",
        backgroundSecondary: "#f1eee8",
        text: "#18191c",
        textSecondary: "#4a4b50",
        ink: "#18191c",
        onInk: "#ffffff",
        accent: "#aba396",
        accentStrong: "#5e5950",
        accentText: "#3d3933",
        danger: "#b8252d",
        focus: "#5e5950",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(235,230,221,0.90)",
        tintMint: "rgba(232,236,232,0.66)",
        tintPeach: "rgba(244,237,226,0.70)",
        tintBlush: "rgba(239,235,228,0.70)",
        glowBlush: "#eae4d8",
        glowMint: "#dfe5e0",
        glowPeach: "#efe6d5",
        glowPowder: "#dde3ea",
        glowLavender: "#e4e2ea",
        glowCoral: "#b5ac9e",
        glowStrength: 0.74,
      }),
      orbStops: ["#e8e1d3", "#d6dde6", "#dfdce6"],
      orbCoreBg: "#fbf9f5",
      shadows: {
        soft: "0px 18px 44px rgba(42,38,32,0.07)",
        float: "0px 18px 44px rgba(42,38,32,0.09)",
        halo: "0px 32px 76px rgba(150,140,124,0.20), 0px 12px 28px rgba(42,38,32,0.06)",
        orbRgba: "146,136,120",
      },
    },
    dark: {
      palette: {
        background: "#131417",
        backgroundSecondary: "#1b1c21",
        text: "#f4f4f6",
        textSecondary: "#bcbec6",
        ink: "#f4f4f6",
        onInk: "#131417",
        accent: "#5e5a53",
        accentStrong: "#b5aea2",
        accentText: "#ded8cd",
        danger: "#ff8f96",
        focus: "#b5aea2",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(62,58,52,0.86)",
        ring: "rgba(222,216,205,0.38)",
        tintMint: "rgba(44,50,48,0.65)",
        tintPeach: "rgba(62,54,44,0.68)",
        tintBlush: "rgba(56,53,49,0.68)",
        glowBlush: "#47433c",
        glowMint: "#363e3c",
        glowPeach: "#4d4539",
        glowPowder: "#353c47",
        glowLavender: "#3f3d4a",
        glowCoral: "#b5aea2",
        glowStrength: 0.5,
      }),
      orbStops: ["#6e675c", "#4f5968", "#5d5a6b"],
      orbCoreBg: "#1e2026",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.32)",
        float: "0px 18px 44px rgba(0,0,0,0.40)",
        halo: "0px 32px 76px rgba(168,160,146,0.18), 0px 12px 30px rgba(0,0,0,0.35)",
        orbRgba: "176,168,154",
      },
    },
  },

  coastal_mist: {
    light: {
      palette: {
        background: "#f1f5fa",
        backgroundSecondary: "#e6eef6",
        text: "#151a21",
        textSecondary: "#434c58",
        ink: "#151a21",
        onInk: "#ffffff",
        accent: "#88a8c7",
        accentStrong: "#3b6790",
        accentText: "#234668",
        danger: "#b8252d",
        focus: "#3b6790",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(216,232,247,0.90)",
        tintMint: "rgba(216,239,238,0.66)",
        tintPeach: "rgba(235,238,245,0.70)",
        tintBlush: "rgba(220,234,248,0.70)",
        glowBlush: "#bdd6ee",
        glowMint: "#c3e3e4",
        glowPeach: "#dbe4ef",
        glowPowder: "#c2d4f0",
        glowLavender: "#d2d7f2",
        glowCoral: "#729bc2",
      }),
      orbStops: ["#9cc2e6", "#b2dde0", "#c2ccf0"],
      orbCoreBg: "#f3f7fc",
      shadows: {
        soft: "0px 18px 44px rgba(32,58,88,0.08)",
        float: "0px 18px 44px rgba(32,58,88,0.10)",
        halo: "0px 34px 80px rgba(96,144,192,0.23), 0px 12px 30px rgba(32,58,88,0.07)",
        orbRgba: "102,150,198",
      },
    },
    dark: {
      palette: {
        background: "#11151c",
        backgroundSecondary: "#181e28",
        text: "#f2f5fa",
        textSecondary: "#b7c0cf",
        ink: "#f2f5fa",
        onInk: "#11151c",
        accent: "#395a7a",
        accentStrong: "#6ba3d6",
        accentText: "#a8cef2",
        danger: "#ff8f96",
        focus: "#6ba3d6",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(30,56,82,0.86)",
        ring: "rgba(168,206,242,0.40)",
        tintMint: "rgba(26,64,68,0.65)",
        tintPeach: "rgba(38,52,70,0.68)",
        tintBlush: "rgba(32,56,82,0.68)",
        glowBlush: "#244769",
        glowMint: "#1f4d54",
        glowPeach: "#2c3f57",
        glowPowder: "#263f6b",
        glowLavender: "#353c69",
        glowCoral: "#6ba3d6",
      }),
      orbStops: ["#3c6e9e", "#2d6b73", "#48528a"],
      orbCoreBg: "#18212e",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(92,148,204,0.22), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "107,163,214",
      },
    },
  },

  alpine_sage: {
    light: {
      palette: {
        background: "#f1f7f4",
        backgroundSecondary: "#e5f0eb",
        text: "#151c19",
        textSecondary: "#424f49",
        ink: "#151c19",
        onInk: "#ffffff",
        accent: "#80b39d",
        accentStrong: "#2d7057",
        accentText: "#1c4f3c",
        danger: "#b8252d",
        focus: "#2d7057",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(213,238,227,0.90)",
        tintMint: "rgba(212,240,228,0.68)",
        tintPeach: "rgba(236,241,234,0.70)",
        tintBlush: "rgba(218,238,231,0.70)",
        glowBlush: "#bce2d1",
        glowMint: "#c3e6dc",
        glowPeach: "#dfe8de",
        glowPowder: "#c4dde6",
        glowLavender: "#d2dfd9",
        glowCoral: "#6ca890",
      }),
      orbStops: ["#9fd6be", "#b3e0d8", "#bdd6e3"],
      orbCoreBg: "#f3f9f6",
      shadows: {
        soft: "0px 18px 44px rgba(28,68,52,0.08)",
        float: "0px 18px 44px rgba(28,68,52,0.10)",
        halo: "0px 34px 80px rgba(92,162,134,0.22), 0px 12px 30px rgba(28,68,52,0.07)",
        orbRgba: "98,168,140",
      },
    },
    dark: {
      palette: {
        background: "#111715",
        backgroundSecondary: "#18211e",
        text: "#f1f7f4",
        textSecondary: "#b6c4be",
        ink: "#f1f7f4",
        onInk: "#111715",
        accent: "#32614f",
        accentStrong: "#5eb896",
        accentText: "#a0e3c8",
        danger: "#ff8f96",
        focus: "#5eb896",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(26,64,50,0.86)",
        ring: "rgba(160,227,200,0.40)",
        tintMint: "rgba(24,68,54,0.66)",
        tintPeach: "rgba(38,56,50,0.68)",
        tintBlush: "rgba(28,62,50,0.68)",
        glowBlush: "#1f5240",
        glowMint: "#1d544b",
        glowPeach: "#2e473f",
        glowPowder: "#214857",
        glowLavender: "#2f464a",
        glowCoral: "#5eb896",
      }),
      orbStops: ["#31785e", "#2b7068", "#356173"],
      orbCoreBg: "#172420",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(84,174,140,0.21), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "94,184,150",
      },
    },
  },

  warm_linen: {
    light: {
      palette: {
        background: "#fbf6ee",
        backgroundSecondary: "#f3eadc",
        text: "#1c1815",
        textSecondary: "#524942",
        ink: "#1c1815",
        onInk: "#ffffff",
        accent: "#d49d6a",
        accentStrong: "#a85a24",
        accentText: "#733a12",
        danger: "#b8252d",
        focus: "#a85a24",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(247,228,205,0.90)",
        tintMint: "rgba(238,236,224,0.66)",
        tintPeach: "rgba(250,232,210,0.72)",
        tintBlush: "rgba(248,229,212,0.70)",
        glowBlush: "#f2d3b3",
        glowMint: "#e6e2cf",
        glowPeach: "#f5cfa8",
        glowPowder: "#dfdce6",
        glowLavender: "#ead9dc",
        glowCoral: "#cf915b",
        glowStrength: 0.74,
      }),
      orbStops: ["#f0c79e", "#f5d9b8", "#e3d6df"],
      orbCoreBg: "#fcf8f2",
      shadows: {
        soft: "0px 18px 44px rgba(82,52,28,0.08)",
        float: "0px 18px 44px rgba(82,52,28,0.10)",
        halo: "0px 34px 80px rgba(198,136,82,0.23), 0px 12px 30px rgba(82,52,28,0.07)",
        orbRgba: "204,142,88",
      },
    },
    dark: {
      palette: {
        background: "#161412",
        backgroundSecondary: "#211d19",
        text: "#f7f4f0",
        textSecondary: "#c7bfb6",
        ink: "#f7f4f0",
        onInk: "#161412",
        accent: "#755233",
        accentStrong: "#db995e",
        accentText: "#f2c69b",
        danger: "#ff8f96",
        focus: "#db995e",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(74,48,28,0.86)",
        ring: "rgba(242,198,155,0.40)",
        tintMint: "rgba(54,52,42,0.65)",
        tintPeach: "rgba(78,52,32,0.68)",
        tintBlush: "rgba(72,48,34,0.68)",
        glowBlush: "#5c4026",
        glowMint: "#474537",
        glowPeach: "#613e24",
        glowPowder: "#3c3d4f",
        glowLavender: "#523c47",
        glowCoral: "#db995e",
        glowStrength: 0.5,
      }),
      orbStops: ["#8c6038", "#755438", "#59485c"],
      orbCoreBg: "#221e1a",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(210,148,90,0.21), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "219,153,94",
      },
    },
  },

  dusk_iris: {
    light: {
      palette: {
        background: "#f4f3fa",
        backgroundSecondary: "#eae8f5",
        text: "#181721",
        textSecondary: "#494759",
        ink: "#181721",
        onInk: "#ffffff",
        accent: "#9f96d4",
        accentStrong: "#5b509c",
        accentText: "#3f3673",
        danger: "#b8252d",
        focus: "#5b509c",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(226,222,247,0.90)",
        tintMint: "rgba(220,236,244,0.66)",
        tintPeach: "rgba(242,231,242,0.70)",
        tintBlush: "rgba(230,225,248,0.70)",
        glowBlush: "#cfc9f2",
        glowMint: "#c5dff0",
        glowPeach: "#e8d3e8",
        glowPowder: "#c4d1f2",
        glowLavender: "#d9cef5",
        glowCoral: "#8d82c9",
      }),
      orbStops: ["#bdb4ed", "#b5d3f0", "#e0c4e8"],
      orbCoreBg: "#f6f5fc",
      shadows: {
        soft: "0px 18px 44px rgba(52,44,92,0.08)",
        float: "0px 18px 44px rgba(52,44,92,0.10)",
        halo: "0px 34px 80px rgba(132,120,204,0.23), 0px 12px 30px rgba(52,44,92,0.07)",
        orbRgba: "138,126,208",
      },
    },
    dark: {
      palette: {
        background: "#13131c",
        backgroundSecondary: "#1b1b28",
        text: "#f4f3fa",
        textSecondary: "#bdbad1",
        ink: "#f4f3fa",
        onInk: "#13131c",
        accent: "#514880",
        accentStrong: "#968be3",
        accentText: "#c8c0f7",
        danger: "#ff8f96",
        focus: "#968be3",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(48,42,84,0.86)",
        ring: "rgba(200,192,247,0.40)",
        tintMint: "rgba(32,56,74,0.65)",
        tintPeach: "rgba(62,44,68,0.68)",
        tintBlush: "rgba(48,42,82,0.68)",
        glowBlush: "#3b336b",
        glowMint: "#254663",
        glowPeach: "#523559",
        glowPowder: "#2b3c6e",
        glowLavender: "#44346e",
        glowCoral: "#968be3",
      }),
      orbStops: ["#5b4f9e", "#385c8a", "#6e487a"],
      orbCoreBg: "#1b1a29",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(142,130,224,0.22), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "150,139,227",
      },
    },
  },

  fjord_teal: {
    light: {
      palette: {
        background: "#eff6f7",
        backgroundSecondary: "#e3eff1",
        text: "#141b1d",
        textSecondary: "#414e52",
        ink: "#141b1d",
        onInk: "#ffffff",
        accent: "#75b0b8",
        accentStrong: "#256e78",
        accentText: "#174b53",
        danger: "#b8252d",
        focus: "#256e78",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(209,237,241,0.90)",
        tintMint: "rgba(210,240,236,0.68)",
        tintPeach: "rgba(233,240,240,0.70)",
        tintBlush: "rgba(214,238,242,0.70)",
        glowBlush: "#b8dfe4",
        glowMint: "#bde3dc",
        glowPeach: "#d9e6e5",
        glowPowder: "#bfd7eb",
        glowLavender: "#cedae8",
        glowCoral: "#62a3ac",
      }),
      orbStops: ["#97cfd6", "#aedfd6", "#b6cfe8"],
      orbCoreBg: "#f2f8f9",
      shadows: {
        soft: "0px 18px 44px rgba(24,66,74,0.08)",
        float: "0px 18px 44px rgba(24,66,74,0.10)",
        halo: "0px 34px 80px rgba(82,158,168,0.22), 0px 12px 30px rgba(24,66,74,0.07)",
        orbRgba: "88,164,174",
      },
    },
    dark: {
      palette: {
        background: "#101618",
        backgroundSecondary: "#172023",
        text: "#f0f7f8",
        textSecondary: "#b5c3c7",
        ink: "#f0f7f8",
        onInk: "#101618",
        accent: "#2d5e66",
        accentStrong: "#56b5c2",
        accentText: "#98dfe8",
        danger: "#ff8f96",
        focus: "#56b5c2",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(24,60,66,0.86)",
        ring: "rgba(152,223,232,0.40)",
        tintMint: "rgba(24,66,62,0.66)",
        tintPeach: "rgba(36,54,58,0.68)",
        tintBlush: "rgba(26,60,66,0.68)",
        glowBlush: "#1d4e57",
        glowMint: "#1e524c",
        glowPeach: "#2c474a",
        glowPowder: "#224561",
        glowLavender: "#304459",
        glowCoral: "#56b5c2",
      }),
      orbStops: ["#2b727d", "#297068", "#355c7d"],
      orbCoreBg: "#162226",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(78,172,184,0.22), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "86,181,194",
      },
    },
  },

  terracotta_clay: {
    light: {
      palette: {
        background: "#fcf5f1",
        backgroundSecondary: "#f5eae3",
        text: "#1c1716",
        textSecondary: "#524744",
        ink: "#1c1716",
        onInk: "#ffffff",
        accent: "#db937d",
        accentStrong: "#b84b31",
        accentText: "#802e1a",
        danger: "#b8252d",
        focus: "#b84b31",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(249,224,215,0.90)",
        tintMint: "rgba(239,236,228,0.66)",
        tintPeach: "rgba(251,228,216,0.72)",
        tintBlush: "rgba(249,224,216,0.70)",
        glowBlush: "#f4c8ba",
        glowMint: "#e6e1d5",
        glowPeach: "#f5ceb8",
        glowPowder: "#e0dce6",
        glowLavender: "#edd5dc",
        glowCoral: "#d4826a",
        glowStrength: 0.74,
      }),
      orbStops: ["#f2bba8", "#f5d3be", "#e6d2dc"],
      orbCoreBg: "#fdf7f4",
      shadows: {
        soft: "0px 18px 44px rgba(88,44,32,0.08)",
        float: "0px 18px 44px rgba(88,44,32,0.10)",
        halo: "0px 34px 80px rgba(208,122,98,0.23), 0px 12px 30px rgba(88,44,32,0.07)",
        orbRgba: "212,130,106",
      },
    },
    dark: {
      palette: {
        background: "#171312",
        backgroundSecondary: "#221c1a",
        text: "#f8f3f1",
        textSecondary: "#c9bdb9",
        ink: "#f8f3f1",
        onInk: "#171312",
        accent: "#7d483b",
        accentStrong: "#e0846c",
        accentText: "#f5b8a8",
        danger: "#ff8f96",
        focus: "#e0846c",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(78,40,32,0.86)",
        ring: "rgba(245,184,168,0.40)",
        tintMint: "rgba(54,50,44,0.65)",
        tintPeach: "rgba(80,46,36,0.68)",
        tintBlush: "rgba(78,42,36,0.68)",
        glowBlush: "#61352a",
        glowMint: "#47433a",
        glowPeach: "#5e3c2b",
        glowPowder: "#3c3b4d",
        glowLavender: "#573744",
        glowCoral: "#e0846c",
        glowStrength: 0.5,
      }),
      orbStops: ["#945040", "#7d523c", "#634557"],
      orbCoreBg: "#241c1a",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(218,128,104,0.22), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "224,132,108",
      },
    },
  },

  rose_quartz: {
    light: {
      palette: {
        background: "#fbf4f6",
        backgroundSecondary: "#f4e8ec",
        text: "#1c1719",
        textSecondary: "#52474c",
        ink: "#1c1719",
        onInk: "#ffffff",
        accent: "#d991a4",
        accentStrong: "#b84462",
        accentText: "#82263f",
        danger: "#b8252d",
        focus: "#b84462",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(247,221,229,0.90)",
        tintMint: "rgba(226,238,234,0.66)",
        tintPeach: "rgba(249,231,224,0.70)",
        tintBlush: "rgba(248,223,231,0.70)",
        glowBlush: "#f0c4d1",
        glowMint: "#d2e3dc",
        glowPeach: "#f2d3c9",
        glowPowder: "#d4d8ed",
        glowLavender: "#e4cee8",
        glowCoral: "#cf7e95",
        glowStrength: 0.74,
      }),
      orbStops: ["#edb6c7", "#f0d2c9", "#dcc8e8"],
      orbCoreBg: "#fcf6f8",
      shadows: {
        soft: "0px 18px 44px rgba(84,38,54,0.08)",
        float: "0px 18px 44px rgba(84,38,54,0.10)",
        halo: "0px 34px 80px rgba(204,118,144,0.23), 0px 12px 30px rgba(84,38,54,0.07)",
        orbRgba: "207,126,149",
      },
    },
    dark: {
      palette: {
        background: "#161316",
        backgroundSecondary: "#211b20",
        text: "#f7f3f5",
        textSecondary: "#c8bcc2",
        ink: "#f7f3f5",
        onInk: "#161316",
        accent: "#7a3f52",
        accentStrong: "#de7b96",
        accentText: "#f5b3c5",
        danger: "#ff8f96",
        focus: "#de7b96",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(76,34,48,0.86)",
        ring: "rgba(245,179,197,0.40)",
        tintMint: "rgba(38,56,52,0.65)",
        tintPeach: "rgba(74,48,44,0.68)",
        tintBlush: "rgba(76,36,50,0.68)",
        glowBlush: "#5e2d3f",
        glowMint: "#2f4a45",
        glowPeach: "#5c3b38",
        glowPowder: "#343c5c",
        glowLavender: "#4f3459",
        glowCoral: "#de7b96",
        glowStrength: 0.5,
      }),
      orbStops: ["#8f4660", "#734b4c", "#664575"],
      orbCoreBg: "#231b21",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(214,118,146,0.22), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "222,123,150",
      },
    },
  },

  moonlit_graphite: {
    light: {
      palette: {
        background: "#f5f6f8",
        backgroundSecondary: "#ebedf2",
        text: "#16181d",
        textSecondary: "#464b54",
        ink: "#16181d",
        onInk: "#ffffff",
        accent: "#969fb0",
        accentStrong: "#4d5669",
        accentText: "#2f3645",
        danger: "#b8252d",
        focus: "#4d5669",
      },
      materials: makeLightMaterials({
        accentFill: "rgba(226,230,238,0.90)",
        tintMint: "rgba(226,235,236,0.66)",
        tintPeach: "rgba(239,236,232,0.70)",
        tintBlush: "rgba(230,233,240,0.70)",
        glowBlush: "#d3d8e3",
        glowMint: "#d3dfe0",
        glowPeach: "#e6e1da",
        glowPowder: "#cdd6e6",
        glowLavender: "#dad8e6",
        glowCoral: "#858fa3",
        glowStrength: 0.74,
      }),
      orbStops: ["#c5ccd9", "#d9d4cb", "#ccd4e3"],
      orbCoreBg: "#f7f8fa",
      shadows: {
        soft: "0px 18px 44px rgba(30,36,48,0.08)",
        float: "0px 18px 44px rgba(30,36,48,0.10)",
        halo: "0px 34px 80px rgba(120,130,150,0.21), 0px 12px 30px rgba(30,36,48,0.07)",
        orbRgba: "126,136,156",
      },
    },
    dark: {
      palette: {
        background: "#121317",
        backgroundSecondary: "#1a1c22",
        text: "#f3f4f7",
        textSecondary: "#b9bec9",
        ink: "#f3f4f7",
        onInk: "#121317",
        accent: "#505766",
        accentStrong: "#959fb3",
        accentText: "#cdd3e0",
        danger: "#ff8f96",
        focus: "#959fb3",
      },
      materials: makeDarkMaterials({
        accentFill: "rgba(48,53,64,0.86)",
        ring: "rgba(205,211,224,0.38)",
        tintMint: "rgba(40,50,52,0.65)",
        tintPeach: "rgba(54,50,46,0.68)",
        tintBlush: "rgba(46,50,60,0.68)",
        glowBlush: "#383e4d",
        glowMint: "#334245",
        glowPeach: "#47423c",
        glowPowder: "#323d52",
        glowLavender: "#3e3c4f",
        glowCoral: "#959fb3",
        glowStrength: 0.5,
      }),
      orbStops: ["#586175", "#5c564e", "#4d5870"],
      orbCoreBg: "#1b1d24",
      shadows: {
        soft: "0px 18px 44px rgba(0,0,0,0.34)",
        float: "0px 18px 44px rgba(0,0,0,0.42)",
        halo: "0px 34px 80px rgba(140,150,172,0.20), 0px 12px 30px rgba(0,0,0,0.36)",
        orbRgba: "149,159,179",
      },
    },
  },
};

export function isCuratedAuraId(value: unknown): value is CuratedAuraId {
  return typeof value === "string" && (CURATED_AURA_IDS as readonly string[]).includes(value);
}

export function isAuraId(value: unknown): value is AuraId {
  return typeof value === "string" && (AURA_IDS as readonly string[]).includes(value);
}

const BANNED_UGLY_HINT =
  /\b(neon|puke|swamp|swampy|slimy|toxic|radioactive|muddy|bile|vomit|chartreuse|acid|fluorescent|hospital|garish|hot\s*pink|bubblegum|electric)\b|#[0-9a-f]{3,8}/i;

const NATURAL_AESTHETIC_HINTS: readonly (readonly [RegExp, CuratedAuraId])[] = [
  [
    /\b(coastal|fjord\s*slate|slate\s*blue|nordic\s*blue|sea\s*mist|powder\s*blue)\b/i,
    "coastal_mist",
  ],
  [/\b(alpine|sage|eucalyptus|celadon|botanical|pine|forest\s*mist)\b/i, "alpine_sage"],
  [/\b(linen|amber|champagne|sienna|oat|apricot|sunlit|golden\s*hour)\b/i, "warm_linen"],
  [/\b(dusk|iris|twilight|periwinkle|lavender|lilac|turrell|violet)\b/i, "dusk_iris"],
  [/\b(fjord|teal|glacier|mineral|aqua|cerulean)\b/i, "fjord_teal"],
  [/\b(terracotta|clay|mediterranean|limestone|peach|ochre|canyon)\b/i, "terracotta_clay"],
  [/\b(rose\s*quartz|dusty\s*rose|cameo\s*rose|morandi\s*rose|silk\s*blush)\b/i, "rose_quartz"],
  [
    /\b(graphite|titanium|monochrome|moonlit|charcoal|minimalist\s*slate|silver)\b/i,
    "moonlit_graphite",
  ],
];

/**
 * Normalizes canonical aura IDs or natural aesthetic hints into a safe `CuratedAuraId`,
 * strictly rejecting ugly, neon, swampy, muddy, or raw-hex strings.
 */
export function sanitizeCuratedAuraId(
  raw: unknown,
  fallback: CuratedAuraId | null = null,
): CuratedAuraId | null {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (trimmed === "") return fallback;
  const slug = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  if (isCuratedAuraId(slug)) return slug;
  if (BANNED_UGLY_HINT.test(trimmed)) return fallback;
  for (const [pattern, target] of NATURAL_AESTHETIC_HINTS) {
    if (pattern.test(trimmed)) return target;
  }
  return fallback;
}

/**
 * Normalizes any personal aura input into a valid `AuraId` (`"gallery_ivory"` default).
 */
export function sanitizeAuraId(raw: unknown, fallback: AuraId = PRE_CONNECT_AURA): AuraId {
  if (typeof raw !== "string") return fallback;
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (slug === PRE_CONNECT_AURA) return PRE_CONNECT_AURA;
  const curated = sanitizeCuratedAuraId(raw, null);
  return curated ?? fallback;
}

/**
 * Curated optical bridge between two matched souls' palettes:
 * - Warm + Warm -> sunlit champagne silk
 * - Cool + Cool -> glacier silver-mist
 * - Warm + Cool (or Neutral) -> James Turrell twilight pearl-periwinkle
 *   (bypasses muddy yellow-green/brown RGB midpoints across all 64 pairs!).
 */
function harmonicBridgeGlow(
  scheme: ColorScheme,
  first: AuraId,
  second: CuratedAuraId,
): { readonly field: string; readonly orb: string } {
  if (first === second) {
    const tokens = AURA_THEMES[first][scheme];
    return { field: tokens.materials.glowLavender, orb: tokens.orbStops[2] };
  }
  const tA = AURA_TEMPERATURE[first];
  const tB = AURA_TEMPERATURE[second];
  if (tA === "warm" && tB === "warm") {
    return scheme === "dark"
      ? { field: "#573d33", orb: "#7d5444" }
      : { field: "#f2dac6", orb: "#f0d0b8" };
  }
  if (tA === "cool" && tB === "cool") {
    return scheme === "dark"
      ? { field: "#26465c", orb: "#3c6882" }
      : { field: "#c6dfed", orb: "#b5d6e8" };
  }
  return scheme === "dark"
    ? { field: "#3e375e", orb: "#5e5387" }
    : { field: "#ded6f0", orb: "#d4caec" };
}

/**
 * Resolves the complete WCAG AA-compliant `AuraTheme` for `scheme`:
 * - Pre-connect (`personalAura` unset or `"gallery_ivory"`): calm Museum Gallery Ivory.
 * - Connected (`personalAura` in `CURATED_AURA_IDS`): personal curated atmosphere.
 * - Active Date Card (`pairedAura` in `CURATED_AURA_IDS`): 5-field Harmonic Duo-Blend
 *   combining both people's signature light fields through an optical bridge glow.
 */
export function resolveAuraTheme(
  scheme: ColorScheme,
  personalAura?: string | null,
  pairedAura?: string | null,
): AuraTheme {
  const resolvedPersonal = sanitizeAuraId(personalAura, PRE_CONNECT_AURA);
  const resolvedPaired = sanitizeCuratedAuraId(pairedAura, null);
  const base = AURA_THEMES[resolvedPersonal][scheme];

  if (resolvedPaired === null) {
    return {
      scheme,
      aura: resolvedPersonal,
      pairedAura: null,
      label: AURA_LABELS[resolvedPersonal],
      ...base,
    };
  }

  const secondTheme = AURA_THEMES[resolvedPaired][scheme];
  const bridge = harmonicBridgeGlow(scheme, resolvedPersonal, resolvedPaired);

  return {
    scheme,
    aura: resolvedPersonal,
    pairedAura: resolvedPaired,
    label: AURA_LABELS[resolvedPersonal],
    palette: base.palette,
    materials: {
      ...base.materials,
      glowBlush: base.materials.glowBlush,
      glowPowder: base.materials.glowPowder,
      glowPeach: secondTheme.materials.glowBlush,
      glowMint: secondTheme.materials.glowPowder,
      glowLavender: bridge.field,
    },
    orbStops: [base.orbStops[0], secondTheme.orbStops[0], bridge.orb],
    orbCoreBg: base.orbCoreBg,
    shadows: base.shadows,
  };
}
