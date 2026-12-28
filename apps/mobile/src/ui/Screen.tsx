import { RADIUS, SPACE } from "@serendipity/ui";
import { Children, Fragment } from "react";
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Ambient } from "./Ambient";
import type { AmbientLayout } from "./Ambient";
import { AppText } from "./AppText";
import { Glass } from "./Glass";
import { Icon } from "./Icon";
import { useMaterials, usePalette } from "./theme";
import { touchTarget } from "./touch";

/** Room left at the bottom of a page for the floating tab bar. */
export const TAB_BAR_CLEARANCE = 112;

export function Screen({
  withTabBar = true,
  ambient = "default",
  fill = false,
  locked = false,
  children,
}: {
  readonly withTabBar?: boolean;
  readonly ambient?: AmbientLayout;
  readonly fill?: boolean;
  readonly locked?: boolean;
  readonly children: ReactNode;
}) {
  const palette = usePalette();
  const canvas = locked ? (
    <View
      style={{
        flex: 1,
        width: "100%",
        maxWidth: 560,
        alignSelf: "center",
        paddingHorizontal: SPACE.xl,
        paddingTop: SPACE.md,
        paddingBottom: SPACE.xl,
        justifyContent: "space-between",
      }}
    >
      {children}
    </View>
  ) : (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{
        ...(fill ? { flexGrow: 1 } : {}),
        width: "100%",
        maxWidth: 560,
        alignSelf: "center",
        paddingHorizontal: SPACE.xl,
        paddingTop: SPACE.xxl,
        paddingBottom: withTabBar ? TAB_BAR_CLEARANCE : SPACE.xxxl,
        gap: SPACE.xxl,
      }}
    >
      {children}
    </ScrollView>
  );
  return (
    <View style={{ flex: 1, backgroundColor: palette.background }}>
      <Ambient layout={ambient} />
      <SafeAreaView
        edges={withTabBar ? ["top", "left", "right"] : ["top", "left", "right", "bottom"]}
        style={{ flex: 1 }}
      >
        {Platform.OS === "ios" || Platform.OS === "android" ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={{ flex: 1 }}
          >
            {canvas}
          </KeyboardAvoidingView>
        ) : (
          canvas
        )}
      </SafeAreaView>
    </View>
  );
}

/** A titled group of rows on one glass surface, separated by hairlines (iOS grouped list). */
export function Group({
  title,
  footer,
  children,
}: {
  readonly title?: string | undefined;
  readonly footer?: string | undefined;
  readonly children: ReactNode;
}) {
  const materials = useMaterials();
  const rows = Children.toArray(children);
  return (
    <View style={{ gap: SPACE.sm }}>
      {title === undefined ? null : (
        <View style={{ paddingHorizontal: SPACE.lg }}>
          <AppText variant="footnote" color="textSecondary" heading>
            {title}
          </AppText>
        </View>
      )}
      <Glass style={{ paddingHorizontal: SPACE.lg }}>
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index === 0 ? null : (
              <View style={{ height: 1, backgroundColor: materials.separator }} />
            )}
            {row}
          </Fragment>
        ))}
      </Glass>
      {footer === undefined ? null : (
        <View style={{ paddingHorizontal: SPACE.lg }}>
          <AppText variant="footnote" color="textSecondary">
            {footer}
          </AppText>
        </View>
      )}
    </View>
  );
}

/** A label and its value in a group, read together by screen readers. */
export function Row({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View
      accessible
      aria-label={`${label}: ${value}`}
      style={{
        minHeight: 52,
        paddingVertical: SPACE.md,
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: SPACE.lg,
        rowGap: SPACE.xs,
      }}
    >
      <AppText>{label}</AppText>
      <AppText color="textSecondary">{value}</AppText>
    </View>
  );
}

/** Interactive row inside a Group, with optional value, subtitle, and chevron. */
export function ActionRow({
  label,
  value,
  hint,
  onPress,
  danger = false,
}: {
  readonly label: string;
  readonly value?: string;
  readonly hint?: string;
  readonly onPress: () => void;
  readonly danger?: boolean;
}) {
  const palette = usePalette();
  return (
    <Pressable
      role="button"
      aria-label={value === undefined ? label : `${label}: ${value}`}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => ({
        ...touchTarget(),
        minHeight: 52,
        paddingVertical: SPACE.md,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE.md,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <View style={{ flexGrow: 1, flexShrink: 0, minWidth: 132, gap: 2 }}>
        <AppText color={danger ? "danger" : "text"}>{label}</AppText>
        {hint === undefined ? null : (
          <AppText variant="footnote" color="textSecondary">
            {hint}
          </AppText>
        )}
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          flexShrink: 1,
          gap: SPACE.xs,
        }}
      >
        {value === undefined ? null : (
          <AppText variant="subhead" color="textSecondary" align="right">
            {value}
          </AppText>
        )}
        <Icon name="chevronRight" color={palette.textSecondary} size={18} />
      </View>
    </Pressable>
  );
}

/** A calm empty state: a line drawing, one warm sentence, one hint. */
export function EmptyState({
  art,
  line,
  hint,
  action,
}: {
  readonly art: ReactNode;
  readonly line: string;
  readonly hint: string;
  readonly action?: ReactNode;
}) {
  return (
    <View style={{ alignItems: "center", gap: SPACE.lg, paddingVertical: SPACE.xxxl }}>
      {art}
      <AppText variant="title" align="center" heading>
        {line}
      </AppText>
      <View style={{ maxWidth: 320 }}>
        <AppText color="textSecondary" align="center">
          {hint}
        </AppText>
      </View>
      {action === undefined ? null : <View style={{ marginTop: SPACE.sm }}>{action}</View>}
    </View>
  );
}

export const CARD_RADIUS = RADIUS.lg;
