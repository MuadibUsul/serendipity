import { MOTION, RADIUS, SPACE } from "@serendipity/ui";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, View } from "react-native";

import { AppText } from "./AppText";
import { Badge } from "./Badge";
import { useReducedMotion } from "./Breathing";
import { Glass } from "./Glass";
import { Icon } from "./Icon";
import { useMaterials, usePalette } from "./theme";
import { touchTarget } from "./touch";

/**
 * A reveal card: either a face-down category cover to flip, or an unveiled
 * memory card with a smooth 60fps flip-reveal entrance (instant under Reduce Motion).
 */
export function CardFlip({
  categoryLabel,
  itemLabel,
  remaining,
  flipped,
  onPress,
  disabled = false,
}: {
  readonly categoryLabel: string;
  readonly itemLabel?: string;
  readonly remaining?: number;
  readonly flipped: boolean;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
}) {
  const palette = usePalette();
  const materials = useMaterials();
  const reduced = useReducedMotion();
  const wasFaceDownRef = useRef(!flipped);
  const [revealProgress] = useState(() => new Animated.Value(flipped ? 1 : 0));

  useEffect(() => {
    if (!flipped) {
      wasFaceDownRef.current = true;
      revealProgress.setValue(0);
      return;
    }
    if (reduced || !wasFaceDownRef.current) {
      revealProgress.setValue(1);
      return;
    }
    wasFaceDownRef.current = false;
    revealProgress.setValue(0);
    const anim = Animated.timing(revealProgress, {
      toValue: 1,
      duration: MOTION.cardFlipMs,
      easing: Easing.out((t: number) => Easing.cubic(t)),
      useNativeDriver: Platform.OS !== "web",
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [flipped, reduced, revealProgress]);

  if (flipped && itemLabel !== undefined) {
    const scaleY = revealProgress.interpolate({
      inputRange: [0, 1],
      outputRange: [0.92, 1],
    });
    const opacity = revealProgress.interpolate({
      inputRange: [0, 1],
      outputRange: [0.2, 1],
    });
    return (
      <Animated.View
        style={{
          opacity: reduced ? 1 : opacity,
          transform: [{ scale: reduced ? 1 : scaleY }],
        }}
      >
        <Glass
          halo
          tint={materials.tintBlush}
          radius={RADIUS.lg}
          style={{ padding: SPACE.xl, gap: SPACE.sm }}
        >
          <Badge label={categoryLabel} tone="accent" />
          <AppText variant="title">{itemLabel}</AppText>
        </Glass>
      </Animated.View>
    );
  }

  return (
    <Pressable
      role="button"
      aria-label={`Flip a ${categoryLabel} card`}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...touchTarget(),
        opacity: disabled ? 0.5 : 1,
        transform: [{ scale: pressed && !disabled && !reduced ? MOTION.pressScale : 1 }],
      })}
    >
      <Glass radius={RADIUS.lg} style={{ padding: SPACE.lg, gap: SPACE.md }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE.md,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE.md, flex: 1 }}>
            <Icon name="card" color={palette.accentStrong} size={22} />
            <View style={{ flex: 1 }}>
              <AppText variant="headline">{categoryLabel}</AppText>
              <AppText variant="footnote" color="textSecondary">
                {remaining === undefined ? "Tap to flip" : `${String(remaining)} left to flip`}
              </AppText>
            </View>
          </View>
          <Badge label="Flip" tone="accent" />
        </View>
      </Glass>
    </Pressable>
  );
}
