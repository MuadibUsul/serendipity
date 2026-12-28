import { RADIUS, SPACE } from "@serendipity/ui";
import { View } from "react-native";

import { AppText } from "./AppText";
import { useMaterials } from "./theme";

export function Badge({
  label,
  tone = "neutral",
}: {
  readonly label: string;
  readonly tone?: "neutral" | "accent" | "danger";
}) {
  const materials = useMaterials();
  const bg = tone === "accent" ? materials.accentFill : materials.fill;
  const textColor =
    tone === "accent" ? "accentText" : tone === "danger" ? "danger" : "textSecondary";
  return (
    <View
      style={{
        alignSelf: "flex-start",
        borderRadius: RADIUS.pill,
        backgroundColor: bg,
        paddingHorizontal: SPACE.md,
        paddingVertical: SPACE.xs,
      }}
    >
      <AppText variant="footnote" color={textColor}>
        {label}
      </AppText>
    </View>
  );
}
