import { MOTION, RADIUS, SPACE } from "@serendipity/ui";
import { Pressable } from "react-native";

import { AppText } from "./AppText";
import { useMaterials, usePalette } from "./theme";
import { touchTarget } from "./touch";

/** Selectable capsule pill; uses ink fill when selected for crisp AA contrast. */
export function Chip({
  label,
  selected,
  onPress,
  disabled = false,
  multi = false,
}: {
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly multi?: boolean;
}) {
  const palette = usePalette();
  const materials = useMaterials();
  return (
    <Pressable
      role={multi ? "checkbox" : "button"}
      aria-label={label}
      aria-checked={multi ? selected : undefined}
      aria-pressed={!multi ? selected : undefined}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...touchTarget(),
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: SPACE.lg,
        paddingVertical: SPACE.sm,
        borderRadius: RADIUS.pill,
        backgroundColor: selected ? palette.ink : materials.fill,
        borderWidth: 1,
        borderColor: selected ? palette.ink : materials.glassHighlight,
        opacity: disabled ? 0.5 : 1,
        transform: [{ scale: pressed && !disabled ? MOTION.pressScale : 1 }],
      })}
    >
      <AppText variant="subhead" color={selected ? "onInk" : "text"}>
        {label}
      </AppText>
    </Pressable>
  );
}
