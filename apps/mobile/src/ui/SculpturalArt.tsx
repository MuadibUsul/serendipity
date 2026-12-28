import { View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Stop } from "react-native-svg";

import { Breathing } from "./Breathing";
import { useTheme } from "./theme";

/**
 * Empty-state illustration for Connections: two quiet overlapping translucent
 * glass circles tinted by the active Aura.
 */
export function MutualOrbsArt() {
  const { scheme, materials, orbStops } = useTheme();
  const [stopA, stopB, stopC] = orbStops;
  const rim = scheme === "dark" ? "rgba(255,255,255,0.24)" : "rgba(255,255,255,0.85)";
  return (
    <View aria-hidden style={{ height: 156, alignItems: "center", justifyContent: "center" }}>
      <Breathing>
        <Svg width={240} height={156} viewBox="0 0 240 156">
          <Defs>
            <LinearGradient id="mutual-orb-a" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={stopA} stopOpacity={scheme === "dark" ? 0.42 : 0.62} />
              <Stop
                offset="1"
                stopColor={materials.glowPowder}
                stopOpacity={scheme === "dark" ? 0.3 : 0.44}
              />
            </LinearGradient>
            <LinearGradient id="mutual-orb-b" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={stopB} stopOpacity={scheme === "dark" ? 0.38 : 0.6} />
              <Stop offset="1" stopColor={stopC} stopOpacity={scheme === "dark" ? 0.42 : 0.56} />
            </LinearGradient>
            <RadialGradient id="mutual-shine" cx="30%" cy="28%" r="55%">
              <Stop offset="0" stopColor="#ffffff" stopOpacity={scheme === "dark" ? 0.22 : 0.78} />
              <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={88} cy={78} r={66} fill="url(#mutual-orb-a)" stroke={rim} strokeWidth={1.1} />
          <Circle cx={88} cy={78} r={66} fill="url(#mutual-shine)" />
          <Circle
            cx={152}
            cy={78}
            r={66}
            fill="url(#mutual-orb-b)"
            stroke={rim}
            strokeWidth={1.1}
          />
          <Circle cx={152} cy={78} r={66} fill="url(#mutual-shine)" />
        </Svg>
      </Breathing>
    </View>
  );
}
