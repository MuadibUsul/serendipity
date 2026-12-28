// Apple frosted glass on the web (and in tests): deep Gaussian backdrop blur
// with saturation boost, specular top rim and hairline glass edge.
import { GLASS, RADIUS } from "@serendipity/ui";
import { View } from "react-native";

import type { GlassProps } from "./glass-props";
import { useTheme } from "./theme";

export function Glass({
  raised = false,
  halo = false,
  tint,
  radius = RADIUS.lg,
  style,
  children,
}: GlassProps) {
  const { scheme, materials, shadows } = useTheme();
  const edgeLight =
    scheme === "dark"
      ? "inset 0px 1px 0px rgba(255,255,255,0.18), inset 0px 0px 0px 0.5px rgba(255,255,255,0.07)"
      : "inset 0px 1px 0px rgba(255,255,255,0.92), inset 0px 0px 0px 0.5px rgba(255,255,255,0.6)";
  return (
    <View
      style={[
        {
          borderRadius: radius,
          backgroundColor: tint ?? (raised ? materials.glassRaised : materials.glass),
          borderWidth: 1,
          borderColor: materials.glassHighlight,
          boxShadow: `${edgeLight}, ${halo ? shadows.halo : raised ? shadows.float : shadows.soft}`,
          backdropFilter: GLASS.webBackdrop,
          WebkitBackdropFilter: GLASS.webBackdrop,
        } as object,
        style,
      ]}
    >
      {children}
    </View>
  );
}
