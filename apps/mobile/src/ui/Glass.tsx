// Liquid Glass on iOS and Android. Adapts cleanly between light and dark schemes.
import { GLASS, RADIUS } from "@serendipity/ui";
import { BlurView } from "expo-blur";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { Platform, StyleSheet, View } from "react-native";

import type { GlassProps } from "./glass-props";
import { useTheme } from "./theme";

const liquid = (() => {
  if (Platform.OS !== "ios") return false;
  try {
    return isLiquidGlassAvailable();
  } catch {
    return false;
  }
})();

export function Glass({
  raised = false,
  halo = false,
  tint,
  radius = RADIUS.lg,
  style,
  children,
}: GlassProps) {
  const { scheme, materials, shadows } = useTheme();
  const shape = { borderRadius: radius, borderCurve: "continuous" as const };
  const androidSurface =
    scheme === "dark"
      ? raised
        ? "rgba(38,41,56,0.88)"
        : "rgba(28,30,42,0.78)"
      : raised
        ? "rgba(255,255,255,0.86)"
        : "rgba(255,255,255,0.74)";
  const surfaceColor =
    tint ??
    (Platform.OS === "android" ? androidSurface : raised ? materials.glassRaised : materials.glass);

  return (
    <View
      style={[
        shape,
        { boxShadow: halo ? shadows.halo : raised ? shadows.float : shadows.soft },
        style,
      ]}
    >
      <View style={[StyleSheet.absoluteFill, shape, { overflow: "hidden" }]}>
        {liquid ? (
          <GlassView
            glassEffectStyle="regular"
            colorScheme={scheme}
            tintColor={surfaceColor}
            style={StyleSheet.absoluteFill}
          />
        ) : Platform.OS === "ios" ? (
          <BlurView intensity={GLASS.blurIntensity} tint={scheme} style={StyleSheet.absoluteFill} />
        ) : null}
        <View
          style={[
            StyleSheet.absoluteFill,
            shape,
            {
              backgroundColor: liquid ? "transparent" : surfaceColor,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: materials.glassHighlight,
            },
          ]}
        />
      </View>
      {children}
    </View>
  );
}
