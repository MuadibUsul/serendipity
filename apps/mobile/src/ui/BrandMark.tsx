import { View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { AppText } from "./AppText";
import { useTheme } from "./theme";

/** The luminous aura pearl: Serendip's mark, dynamically tinted by the active Aura. */
export function Orb({ size = 18 }: { readonly size?: number }) {
  const { scheme, palette, orbStops, orbCoreBg, shadows } = useTheme();
  const shadowAlpha = scheme === "dark" ? "0.38" : "0.28";
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        boxShadow: `0px 4px ${String(Math.round(size * 0.75))}px rgba(${shadows.orbRgba},${shadowAlpha})`,
      }}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id="brand-orb" cx="31%" cy="25%" r="72%" fx="31%" fy="25%">
            <Stop offset="0" stopColor="#ffffff" />
            <Stop offset="0.28" stopColor={orbCoreBg} />
            <Stop offset="0.62" stopColor={orbStops[0]} />
            <Stop offset="1" stopColor={palette.accentStrong} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill="url(#brand-orb)" />
      </Svg>
    </View>
  );
}

/** The luminous pearl and "serendip." wordmark, used on the Welcome & One Card headers. */
export function BrandMark() {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
      <Orb size={19} />
      <View style={{ flexDirection: "row", alignItems: "baseline" }}>
        <AppText variant="title">serendip</AppText>
        <AppText variant="title" color="accentText">
          .
        </AppText>
      </View>
    </View>
  );
}
