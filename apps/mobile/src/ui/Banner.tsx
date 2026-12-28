import { RADIUS, SPACE } from "@serendipity/ui";
import { View } from "react-native";

import { AppText } from "./AppText";
import { Glass } from "./Glass";
import { useMaterials } from "./theme";

export function Banner({
  message,
  tone = "info",
}: {
  readonly message: string;
  readonly tone?: "info" | "success" | "error";
}) {
  const materials = useMaterials();
  const tint =
    tone === "success" ? materials.tintMint : tone === "error" ? materials.tintBlush : undefined;
  const color = tone === "error" ? "danger" : tone === "success" ? "text" : "textSecondary";
  return (
    <Glass tint={tint} radius={RADIUS.md} style={{ padding: SPACE.md }}>
      <View>
        <AppText variant="subhead" color={color} live={tone === "error" ? "assertive" : "polite"}>
          {message}
        </AppText>
      </View>
    </Glass>
  );
}
