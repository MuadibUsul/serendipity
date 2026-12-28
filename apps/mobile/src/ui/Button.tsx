import { MOTION, RADIUS, SPACE } from "@serendipity/ui";
import { Pressable, View } from "react-native";

import { AppText } from "./AppText";
import { Icon } from "./Icon";
import { useMaterials, usePalette } from "./theme";
import { touchTarget } from "./touch";

export interface ButtonProps {
  /** The visible text, which is also what a screen reader says. */
  readonly label: string;
  /** Left out only for a control that is shown but not live yet (always `disabled`). */
  readonly onPress?: (() => void) | undefined;
  /**
   * - `primary`: the ink capsule, one per screen.
   * - `secondary`: a quiet filled capsule.
   * - `plain`: text only, coral (`danger` in red).
   */
  readonly variant?: "primary" | "secondary" | "plain" | "danger";
  /** Optional Soft Future trailing affordance on primary actions (arrow ↗ or mic). */
  readonly trailing?: "arrow" | "mic" | undefined;
  readonly disabled?: boolean;
  /** Extra context for screen readers, e.g. what happens next. */
  readonly hint?: string;
  /**
   * What a screen reader says, when it needs more than the visible label
   * (e.g. whose chat). Must start with the visible label (WCAG 2.5.3).
   */
  readonly spokenLabel?: string;
}

export function Button({
  label,
  onPress,
  variant = "primary",
  trailing,
  disabled = false,
  hint,
  spokenLabel,
}: ButtonProps) {
  if (spokenLabel !== undefined && !spokenLabel.startsWith(label)) {
    throw new Error(`Spoken label must start with the visible label: ${label}`);
  }
  const palette = usePalette();
  const materials = useMaterials();
  const filled = variant === "primary" || variant === "secondary";
  const splitRow = variant === "primary" && trailing !== undefined;
  // Shown-but-not-live controls read as quiet grey, never as a faded black slab.
  const fill = !filled
    ? "transparent"
    : variant === "primary" && !disabled
      ? palette.ink
      : materials.fill;
  const text = disabled
    ? "textSecondary"
    : variant === "primary"
      ? "onInk"
      : variant === "plain"
        ? "accentText"
        : variant === "danger"
          ? "danger"
          : "text";
  return (
    <Pressable
      role="button"
      aria-label={spokenLabel ?? label}
      aria-disabled={disabled}
      accessibilityHint={hint}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...touchTarget(),
        minHeight: variant === "plain" || variant === "danger" ? 44 : 56,
        flexDirection: splitRow ? "row" : "column",
        justifyContent: splitRow ? "space-between" : "center",
        alignItems: "center",
        gap: SPACE.sm,
        paddingHorizontal: filled ? SPACE.xl : SPACE.xs,
        paddingVertical: SPACE.md,
        borderRadius: variant === "primary" ? 22 : RADIUS.pill,
        backgroundColor: fill,
        boxShadow:
          variant === "primary" && !disabled ? "0px 12px 26px rgba(37, 27, 43, 0.16)" : "none",
        opacity: disabled && !filled ? 0.5 : 1,
        transform: [{ scale: pressed && !disabled ? MOTION.pressScale : 1 }],
      })}
    >
      <View>
        <AppText
          variant={variant === "primary" ? "headline" : "label"}
          color={text}
          align={splitRow ? "left" : "center"}
        >
          {label}
        </AppText>
      </View>
      {splitRow ? (
        trailing === "mic" ? (
          <View aria-hidden>
            <Icon name="mic" size={18} color={disabled ? palette.textSecondary : palette.onInk} />
          </View>
        ) : (
          <View aria-hidden>
            <AppText variant="headline" color={text}>
              ↗
            </AppText>
          </View>
        )
      ) : null}
    </Pressable>
  );
}
