import { View } from "react-native";

import { AppText } from "./AppText";

/** Pure editorial "serendip." wordmark — zero decorative spheres or orbs. */
export function BrandMark() {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline" }}>
      <AppText variant="title">serendip</AppText>
      <AppText variant="title" color="accentText">
        .
      </AppText>
    </View>
  );
}
