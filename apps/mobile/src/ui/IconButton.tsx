import { RADIUS } from "@serendipity/ui";
import { Pressable } from "react-native";

import { Glass } from "./Glass";
import { Icon } from "./Icon";
import type { IconName } from "./Icon";
import { usePalette } from "./theme";
import { touchTarget } from "./touch";

/** A round glass or ink button with one icon. `label` is what screen readers say. */
export function IconButton({
  icon,
  label,
  onPress,
  disabled = false,
  hint,
  size = 52,
  variant = "glass",
}: {
  readonly icon: IconName;
  readonly label: string;
  /** Left out only for a control that is shown but not live yet (always `disabled`). */
  readonly onPress?: (() => void) | undefined;
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly size?: number;
  readonly variant?: "glass" | "ink";
}) {
  const palette = usePalette();
  const useInk = variant === "ink" && !disabled;
  const iconColor = disabled ? palette.textSecondary : useInk ? palette.onInk : palette.text;
  return (
    <Pressable
      role="button"
      aria-label={label}
      aria-disabled={disabled}
      accessibilityHint={hint}
      disabled={disabled}
      onPress={onPress}
      style={{ ...touchTarget(), width: size, height: size, opacity: disabled ? 0.55 : 1 }}
    >
      <Glass
        radius={RADIUS.pill}
        {...(useInk ? { tint: palette.ink } : {})}
        style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name={icon} color={iconColor} size={Math.round(size * 0.42)} />
      </Glass>
    </Pressable>
  );
}
