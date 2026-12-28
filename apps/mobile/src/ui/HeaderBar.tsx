import { SPACE } from "@serendipity/ui";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText } from "./AppText";
import { IconButton } from "./IconButton";

export function HeaderBar({
  title,
  onBack,
  backLabel = "Back",
  right,
}: {
  readonly title: string;
  readonly onBack: () => void;
  readonly backLabel?: string;
  readonly right?: ReactNode;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE.md,
      }}
    >
      <IconButton icon="back" label={backLabel} onPress={onBack} />
      <View style={{ flex: 1 }}>
        <AppText variant="subtitle" align="center" heading>
          {title}
        </AppText>
      </View>
      {right ?? <View style={{ width: 52 }} />}
    </View>
  );
}
