/**
 * Design tokens for every 不期 app: the 剧集版 (episode) soft light, plus a
 * companion luminous dark scheme ("夜光"), paired with Apple frosted-glass optics.
 *
 * Light: a blush-white page lit by saturated fields of pink, peach, lavender,
 * mint and powder blue.
 * Dark: deep midnight obsidian lit by muted jewel-tone fields of rose, jade,
 * amber, indigo and amethyst so glass catches light gently at night.
 */

export const COLOR_SCHEMES = ["light", "dark"] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/** Opaque colours. Every text and control pair among them is contrast-tested. */
export interface Palette {
  /** The page. */
  readonly background: string;
  /** Quiet areas: grouped backgrounds, wells. */
  readonly backgroundSecondary: string;
  readonly text: string;
  /** Secondary text, WCAG AA >= 4.5:1 over page and ambient fields. */
  readonly textSecondary: string;
  /** The primary action's fill (Apple-style ink capsule) and its text. */
  readonly ink: string;
  readonly onInk: string;
  /** Decorative coral accent (< 3:1; glows, dots, illustration accents only). */
  readonly accent: string;
  /** Coral that carries state (toggle on, selected icon): >= 3:1. */
  readonly accentStrong: string;
  /** Accessible coral for text, links, and badges: >= 4.5:1. */
  readonly accentText: string;
  /** Errors and destructive actions, as text. */
  readonly danger: string;
  /** Keyboard / screen-reader focus ring. */
  readonly focus: string;
}

export const PALETTES: Readonly<Record<ColorScheme, Palette>> = {
  light: {
    background: "#fff7f8",
    backgroundSecondary: "#fbeff2",
    text: "#17191d",
    textSecondary: "#4e525a",
    ink: "#17191d",
    onInk: "#ffffff",
    accent: "#ff6b81",
    accentStrong: "#e8435e",
    accentText: "#b12a42",
    danger: "#c4262e",
    focus: "#e8435e",
  },
  dark: {
    background: "#12131a",
    backgroundSecondary: "#1a1c26",
    text: "#f4f5f9",
    textSecondary: "#b8bcc9",
    ink: "#f4f5f9",
    onInk: "#12131a",
    accent: "#8f3b4d",
    accentStrong: "#ff6b81",
    accentText: "#ffa6b6",
    danger: "#ff8c94",
    focus: "#ff6b81",
  },
};

/**
 * Translucent Apple frosted-glass materials. Not contrast-tested on their own:
 * text always sits on them over the page background.
 */
export interface Materials {
  /** Glass surfaces: cards, grouped lists. */
  readonly glass: string;
  /** Floating glass: the tab bar, sheets. */
  readonly glassRaised: string;
  /** The selected tab: lifted by a coral glow. */
  readonly glassSelected: string;
  /** The thin light catching a glass edge. */
  readonly glassHighlight: string;
  /** Hairline separators. */
  readonly separator: string;
  /** Wells inside glass: text fields, quiet chips. */
  readonly fill: string;
  /** A toggle that is off. */
  readonly toggleOff: string;
  /** A coral tint for small badges ("还有 N 天"); its text is `accentText`. */
  readonly accentFill: string;
  /** Rings of light leaving the voice orb. */
  readonly ring: string;
  /** Tinted glass for the sign-in promises: mint, peach and blush. */
  readonly tintMint: string;
  readonly tintPeach: string;
  readonly tintBlush: string;
  /** Ambient light fields behind the glass. */
  readonly glowBlush: string;
  readonly glowMint: string;
  readonly glowPeach: string;
  readonly glowPowder: string;
  readonly glowLavender: string;
  /** The brand coral as light: the voice orb's glow, the invitation's halo. */
  readonly glowCoral: string;
  /** How strong the ambient fields are at their centre (0–1). */
  readonly glowStrength: number;
}

export const MATERIALS: Readonly<Record<ColorScheme, Materials>> = {
  light: {
    glass: "rgba(255,255,255,0.56)",
    glassRaised: "rgba(255,255,255,0.72)",
    glassSelected: "rgba(255,255,255,0.95)",
    glassHighlight: "rgba(255,255,255,0.85)",
    separator: "rgba(20,25,35,0.06)",
    fill: "rgba(118,122,135,0.09)",
    toggleOff: "rgba(118,122,135,0.20)",
    accentFill: "rgba(255,214,222,0.9)",
    ring: "rgba(255,255,255,0.95)",
    tintMint: "rgba(214,244,232,0.65)",
    tintPeach: "rgba(255,232,218,0.7)",
    tintBlush: "rgba(255,226,232,0.7)",
    glowBlush: "#ffaac0",
    glowMint: "#b4ead4",
    glowPeach: "#ffd0b2",
    glowPowder: "#c4d6ff",
    glowLavender: "#e1d0ff",
    glowCoral: "#ff6b81",
    glowStrength: 0.82,
  },
  dark: {
    glass: "rgba(28,30,42,0.64)",
    glassRaised: "rgba(38,41,56,0.78)",
    glassSelected: "rgba(56,60,82,0.92)",
    glassHighlight: "rgba(255,255,255,0.16)",
    separator: "rgba(255,255,255,0.08)",
    fill: "rgba(160,168,195,0.14)",
    toggleOff: "rgba(160,168,195,0.24)",
    accentFill: "rgba(92,32,48,0.85)",
    ring: "rgba(255,166,182,0.45)",
    tintMint: "rgba(26,74,58,0.65)",
    tintPeach: "rgba(86,52,38,0.68)",
    tintBlush: "rgba(92,36,54,0.68)",
    glowBlush: "#6b2840",
    glowMint: "#1f5948",
    glowPeach: "#693e2e",
    glowPowder: "#2b3f70",
    glowLavender: "#4a3370",
    glowCoral: "#ff6b81",
    glowStrength: 0.55,
  },
};

/** Text that must stay readable: [foreground, background], held to WCAG AA (4.5:1). */
export const TEXT_PAIRS: readonly (readonly [keyof Palette, keyof Palette])[] = [
  ["text", "background"],
  ["text", "backgroundSecondary"],
  ["textSecondary", "background"],
  ["textSecondary", "backgroundSecondary"],
  ["onInk", "ink"],
  ["accentText", "background"],
  ["accentText", "backgroundSecondary"],
  ["danger", "background"],
  ["danger", "backgroundSecondary"],
];

/** Parts of controls that carry state, and the focus ring: 3:1 (WCAG 1.4.11). */
export const NON_TEXT_PAIRS: readonly (readonly [keyof Palette, keyof Palette])[] = [
  ["accentStrong", "background"],
  ["accentStrong", "backgroundSecondary"],
  ["ink", "background"],
  ["focus", "background"],
  ["focus", "backgroundSecondary"],
];

/** Spacing steps, in points. Generous by design. */
export const SPACE = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28, xxxl: 40 } as const;

/** Continuous-curvature corners (squircles on iOS). */
export const RADIUS = { sm: 12, md: 18, lg: 24, xl: 30, pill: 999 } as const;

/** Soft, diffuse, low-contrast shadows: lift without darkness. */
export const SHADOW = {
  /** Glass resting on the page. */
  soft: "0px 18px 44px rgba(90,40,70,0.08)",
  /** Floating glass: the tab bar, the sign-in sheet. */
  float: "0px 18px 44px rgba(90,40,70,0.1)",
  /** The invitation: a coral halo under the glass. */
  halo: "0px 34px 80px rgba(255,107,129,0.24), 0px 12px 30px rgba(90,40,70,0.07)",
  /** The voice orb. */
  orb: "0px 34px 80px rgba(255,120,150,0.38)",
  /** The selected tab: a faint coral lift. */
  selected: "0px 2px 10px rgba(255,107,129,0.18)",
  /** A white thumb or pill on glass. */
  thumb: "0px 2px 6px rgba(23,25,29,0.12)",
} as const;

/** Apple frosted-glass optics: saturated Gaussian backdrop blur with specular rim. */
export const GLASS = {
  /** expo-blur intensity, 1–100. */
  blurIntensity: 55,
  /** The same on the web. */
  webBackdrop: "blur(36px) saturate(200%)",
} as const;

/** Motion: slow and calm. Off when the person asks for reduced motion. */
export const MOTION = {
  breatheMs: 4200,
  breatheScale: 1.04,
  pressScale: 0.97,
  sheetEnterMs: 220,
  cardFlipMs: 240,
  tabIndicatorMs: 180,
} as const;

/**
 * The smallest touch target: 44 × 44 pt (Apple HIG; WCAG 2.5.5 AAA). Android
 * asks for 48 dp.
 */
export const MIN_TOUCH_TARGET = { ios: 44, android: 48, web: 44 } as const;

export interface TextStyleToken {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontWeight: "200" | "300" | "400" | "500" | "600" | "700";
  readonly letterSpacing?: number;
  /** A loaded font (Outfit, for numerals and Latin labels); the system font otherwise. */
  readonly fontFamily?: string;
}

export const TYPE = {
  numeral: {
    fontSize: 84,
    lineHeight: 96,
    fontWeight: "200",
    letterSpacing: -2,
    fontFamily: "Outfit_200ExtraLight",
  },
  passcode: {
    fontSize: 48,
    lineHeight: 58,
    fontWeight: "300",
    letterSpacing: 4,
    fontFamily: "Outfit_300Light",
  },
  hero: { fontSize: 32, lineHeight: 44, fontWeight: "500", letterSpacing: 0.5 },
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700", letterSpacing: 0.2 },
  title: { fontSize: 24, lineHeight: 32, fontWeight: "600" },
  subtitle: { fontSize: 20, lineHeight: 28, fontWeight: "600" },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 17, lineHeight: 24, fontWeight: "400" },
  label: { fontSize: 16, lineHeight: 21, fontWeight: "500" },
  subhead: { fontSize: 15, lineHeight: 21, fontWeight: "400" },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: "400" },
  latin: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "300",
    letterSpacing: 2,
    fontFamily: "Outfit_300Light",
  },
  digit: { fontSize: 28, lineHeight: 34, fontWeight: "300", fontFamily: "Outfit_300Light" },
  amount: { fontSize: 20, lineHeight: 26, fontWeight: "500", fontFamily: "Outfit_500Medium" },
} as const satisfies Record<string, TextStyleToken>;

/** The Outfit faces the apps load (expo-font), by the family names TYPE uses. */
export const LOADED_FONTS = [
  "Outfit_200ExtraLight",
  "Outfit_300Light",
  "Outfit_500Medium",
] as const;

export type TextVariant = keyof typeof TYPE;

/** The web font stack: SF and PingFang where present, then good neighbours. */
export const WEB_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif';

/** The most a text style may be limited to grow, as a multiple of its size. */
export const MIN_FONT_SCALE_CAP = 2;
