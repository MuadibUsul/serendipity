import { WEB_FONT_FAMILY } from "@serendipity/ui";
import { Platform, Text } from "react-native";

import { usePalette } from "./theme";

/**
 * Calm editorial display headline rendered in a single accessible Text node,
 * keeping full WCAG AA contrast and dynamic-type scaling intact.
 */
export function DisplayHeadline({
  text,
  size = 38,
  align = "left",
}: {
  readonly text: string;
  readonly size?: number;
  readonly align?: "left" | "center";
}) {
  const palette = usePalette();
  const baseFont = Platform.OS === "web" ? { fontFamily: WEB_FONT_FAMILY } : {};

  return (
    <Text
      role="heading"
      style={[
        {
          fontSize: size,
          lineHeight: Math.round(size * 1.18),
          fontWeight: "600",
          letterSpacing: -0.9,
          color: palette.text,
          textAlign: align,
          ...baseFont,
        },
      ]}
    >
      {text}
    </Text>
  );
}
