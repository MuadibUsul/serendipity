import { MOTION, SPACE } from "@serendipity/ui";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { TAB_LABELS } from "../copy";
import { TABS } from "../shell/state";
import type { Tab } from "../shell/state";
import { AppText } from "./AppText";
import { useReducedMotion } from "./Breathing";
import { Glass } from "./Glass";
import { Icon } from "./Icon";
import type { IconName } from "./Icon";
import { useTheme } from "./theme";
import { touchTarget } from "./touch";

const ICON_OF: Readonly<Record<Tab, IconName>> = {
  ai: "ai",
  dates: "dates",
  relationships: "relationships",
  me: "me",
};

/**
 * Floating Liquid Glass navigation tray (Soft Future Minimal):
 * high-clarity translucent capsule where the active tab sits in a bright white
 * pill inset with rose icon and label, with smooth 60fps tactile feedback that
 * settles instantaneously under Reduce Motion.
 */
export function TabBar({
  current,
  onSelect,
}: {
  readonly current: Tab;
  readonly onSelect: (tab: Tab) => void;
}) {
  const { palette, materials, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const webTransition =
    Platform.OS === "web"
      ? ({
          transition: reduced
            ? "none"
            : `background-color ${String(MOTION.tabIndicatorMs)}ms ease, transform 140ms ease-out, box-shadow ${String(MOTION.tabIndicatorMs)}ms ease`,
        } as object)
      : {};

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: SPACE.lg,
        right: SPACE.lg,
        bottom: Math.max(insets.bottom, SPACE.lg),
      }}
    >
      <Glass
        radius={27}
        tint={scheme === "dark" ? materials.glassRaised : "rgba(255,255,255,0.48)"}
        style={{
          padding: 6,
          width: "100%",
          maxWidth: 420,
          alignSelf: "center",
        }}
      >
        <View role="tablist" style={{ flexDirection: "row", gap: 4 }}>
          {TABS.map((tab) => {
            const selected = tab === current;
            return (
              <Pressable
                key={tab}
                role="tab"
                aria-label={TAB_LABELS[tab]}
                aria-selected={selected}
                onPress={() => {
                  onSelect(tab);
                }}
                style={({ pressed }) => [
                  {
                    ...touchTarget(),
                    flex: 1,
                    alignItems: "center" as const,
                    justifyContent: "center" as const,
                    gap: 3,
                    paddingVertical: SPACE.sm,
                    borderRadius: 20,
                    backgroundColor: selected ? materials.glassSelected : "transparent",
                    transform: [{ scale: pressed && !reduced ? MOTION.pressScale : 1 }],
                    boxShadow: selected
                      ? scheme === "dark"
                        ? "0px 4px 14px rgba(0,0,0,0.36)"
                        : "0px 2px 13px rgba(226,122,144,0.17)"
                      : "none",
                  },
                  webTransition,
                ]}
              >
                <Icon
                  name={ICON_OF[tab]}
                  size={20}
                  color={selected ? palette.accentText : palette.textSecondary}
                />
                <AppText variant="footnote" color={selected ? "accentText" : "textSecondary"}>
                  {TAB_LABELS[tab]}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </Glass>
    </View>
  );
}
