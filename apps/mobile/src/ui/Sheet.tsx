import { MOTION, RADIUS, SPACE } from "@serendipity/ui";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "./AppText";
import { useReducedMotion } from "./Breathing";
import { Glass } from "./Glass";
import { IconButton } from "./IconButton";
import { useTheme } from "./theme";
import { useBackHandler } from "./useBackHandler";

/**
 * Liquid Glass modal sheet. Sets an opaque backdrop color behind its text so
 * dynamic type and WCAG AA contrast checks hold in both light and dark schemes,
 * while supporting 60fps slide-up + backdrop fade (instant under Reduce Motion),
 * backdrop tap dismissal, Escape key dismissal, and Android hardware BackHandler.
 */
export function Sheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
}: {
  readonly visible: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { palette, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [backdropOpacity] = useState(() => new Animated.Value(1));
  const [translateY] = useState(() => new Animated.Value(0));
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useBackHandler(visible, () => {
    closeRef.current();
  });

  useEffect(() => {
    if (!visible || Platform.OS !== "web") return;
    const win = globalThis as {
      addEventListener?: (type: string, listener: (e: { key?: string }) => void) => void;
      removeEventListener?: (type: string, listener: (e: { key?: string }) => void) => void;
    };
    const onKeyDown = (event: { key?: string }) => {
      if (event.key === "Escape") {
        closeRef.current();
      }
    };
    win.addEventListener?.("keydown", onKeyDown);
    return () => {
      win.removeEventListener?.("keydown", onKeyDown);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    if (reduced) {
      backdropOpacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    backdropOpacity.setValue(0);
    translateY.setValue(24);
    const easeOut = Easing.out((t: number) => Easing.cubic(t));
    const anim = Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: MOTION.sheetEnterMs,
        easing: easeOut,
        useNativeDriver: Platform.OS !== "web",
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: MOTION.sheetEnterMs,
        easing: easeOut,
        useNativeDriver: Platform.OS !== "web",
      }),
    ]);
    anim.start();
    return () => {
      anim.stop();
    };
  }, [backdropOpacity, reduced, translateY, visible]);

  if (!visible) return null;
  const overlayColor = scheme === "dark" ? "rgba(8,9,14,0.72)" : "rgba(23,25,29,0.28)";

  const card = (
    <Animated.View
      accessibilityViewIsModal
      style={{
        width: "100%",
        maxWidth: 540,
        flexShrink: 1,
        minHeight: 0,
        borderRadius: RADIUS.xl,
        backgroundColor: palette.background,
        overflow: "hidden",
        transform: [{ translateY }],
      }}
    >
      <Glass
        raised
        radius={RADIUS.xl}
        style={{ flexShrink: 1, minHeight: 0, padding: SPACE.xl, gap: SPACE.lg }}
      >
        <View
          style={{
            flexShrink: 0,
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: SPACE.md,
          }}
        >
          <View style={{ flex: 1, gap: SPACE.xs }}>
            <AppText variant="title" heading>
              {title}
            </AppText>
            {subtitle === undefined ? null : (
              <AppText variant="subhead" color="textSecondary">
                {subtitle}
              </AppText>
            )}
          </View>
          <IconButton icon="close" label="Close" onPress={onClose} />
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          style={{ flexShrink: 1, minHeight: 0 }}
          contentContainerStyle={{
            gap: SPACE.lg,
            paddingBottom: SPACE.md,
          }}
        >
          {children}
        </ScrollView>
      </Glass>
    </Animated.View>
  );

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          minHeight: 0,
          justifyContent: "flex-end",
          alignItems: "center",
          paddingTop: Math.max(SPACE.xxxl, insets.top + SPACE.md),
          paddingHorizontal: SPACE.md,
          paddingBottom: Math.max(SPACE.md, insets.bottom),
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: overlayColor,
            opacity: backdropOpacity,
          }}
        />
        <Pressable
          aria-hidden
          testID="sheet-backdrop"
          onPress={onClose}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
          }}
        />
        {Platform.OS === "ios" || Platform.OS === "android" ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={{ width: "100%", alignItems: "center", flexShrink: 1, minHeight: 0 }}
          >
            {card}
          </KeyboardAvoidingView>
        ) : (
          card
        )}
      </View>
    </Modal>
  );
}
