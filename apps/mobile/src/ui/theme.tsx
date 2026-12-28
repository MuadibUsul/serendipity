import { AURA_LABELS, PRE_CONNECT_AURA, resolveAuraTheme } from "@serendipity/ui";
import type {
  AuraId,
  AuraTheme,
  ColorScheme,
  CuratedAuraId,
  Materials,
  Palette,
} from "@serendipity/ui";
import { createContext, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useColorScheme } from "react-native";

export type ThemeMode = "system" | ColorScheme;

export interface Theme {
  readonly scheme: ColorScheme;
  readonly mode: ThemeMode;
  readonly setMode: (mode: ThemeMode) => void;
  readonly aura: AuraId;
  readonly auraLabel: string;
  readonly personalAura: AuraId;
  readonly setPersonalAura: (aura: AuraId) => void;
  readonly pairedAura: CuratedAuraId | null;
  readonly setPairedAura: (aura: CuratedAuraId | null) => void;
  readonly auraOverride: CuratedAuraId | null;
  readonly setAuraOverride: (aura: CuratedAuraId | null) => void;
  readonly palette: Palette;
  readonly materials: Materials;
  readonly orbStops: readonly [string, string, string];
  readonly orbCoreBg: string;
  readonly shadows: AuraTheme["shadows"];
}

const DEFAULT_AURA_THEME = resolveAuraTheme("light", PRE_CONNECT_AURA, null);

const ThemeContext = createContext<Theme>({
  scheme: "light",
  mode: "system",
  setMode: () => undefined,
  aura: PRE_CONNECT_AURA,
  auraLabel: AURA_LABELS[PRE_CONNECT_AURA],
  personalAura: PRE_CONNECT_AURA,
  setPersonalAura: () => undefined,
  pairedAura: null,
  setPairedAura: () => undefined,
  auraOverride: null,
  setAuraOverride: () => undefined,
  palette: DEFAULT_AURA_THEME.palette,
  materials: DEFAULT_AURA_THEME.materials,
  orbStops: DEFAULT_AURA_THEME.orbStops,
  orbCoreBg: DEFAULT_AURA_THEME.orbCoreBg,
  shadows: DEFAULT_AURA_THEME.shadows,
});

export function ThemeProvider({
  scheme: fixedScheme,
  initialMode = "light",
  initialAura = PRE_CONNECT_AURA,
  initialPairedAura = null,
  children,
}: {
  readonly scheme?: ColorScheme;
  readonly initialMode?: ThemeMode;
  readonly initialAura?: AuraId;
  readonly initialPairedAura?: CuratedAuraId | null;
  readonly children: ReactNode;
}) {
  const system = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>(fixedScheme ?? initialMode);
  const [personalAura, setPersonalAura] = useState<AuraId>(initialAura);
  const [pairedAura, setPairedAura] = useState<CuratedAuraId | null>(initialPairedAura);
  const [auraOverride, setAuraOverride] = useState<CuratedAuraId | null>(null);

  const resolved: ColorScheme =
    fixedScheme !== undefined && mode === fixedScheme
      ? fixedScheme
      : mode === "system"
        ? system === "dark"
          ? "dark"
          : "light"
        : mode;

  const activeAura: AuraId = auraOverride ?? personalAura;

  const value = useMemo<Theme>(() => {
    const resolvedTheme = resolveAuraTheme(resolved, activeAura, pairedAura);
    return {
      scheme: resolved,
      mode: fixedScheme !== undefined && mode === fixedScheme ? fixedScheme : mode,
      setMode,
      aura: resolvedTheme.aura,
      auraLabel: resolvedTheme.label,
      personalAura,
      setPersonalAura,
      pairedAura: resolvedTheme.pairedAura,
      setPairedAura,
      auraOverride,
      setAuraOverride,
      palette: resolvedTheme.palette,
      materials: resolvedTheme.materials,
      orbStops: resolvedTheme.orbStops,
      orbCoreBg: resolvedTheme.orbCoreBg,
      shadows: resolvedTheme.shadows,
    };
  }, [activeAura, auraOverride, fixedScheme, mode, pairedAura, personalAura, resolved]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function usePalette(): Palette {
  return useContext(ThemeContext).palette;
}

export function useMaterials(): Materials {
  return useContext(ThemeContext).materials;
}
