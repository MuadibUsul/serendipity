import { AURA_LABELS, CURATED_AURA_IDS, PRE_CONNECT_AURA, SPACE } from "@serendipity/ui";
import type { CuratedAuraId } from "@serendipity/ui";
import { useState } from "react";
import { View } from "react-native";

import type { Api, Me } from "../api/types";
import { DATES_PAGE, LIVING_CARD, ME_PAGE, TAB_LABELS } from "../copy";
import type { NotificationStatus } from "../platform/notifications";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Badge } from "../ui/Badge";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { ActionRow, Group, Row, Screen } from "../ui/Screen";
import { SwitchRow } from "../ui/SwitchRow";
import { useTheme } from "../ui/theme";
import type { ThemeMode } from "../ui/theme";
import { DeckSheet, PrivacySheet, ReportsSheet, ResumeSheet, VerifySheet } from "./MeSheets";
import { ProfileSheet } from "./ProfileSheet";

export type SettingsSubSheet =
  "verify" | "profile" | "byoAi" | "deck" | "privacy" | "resume" | "reports";

const THEME_MODES: readonly ThemeMode[] = ["system", "light", "dark"];

/**
 * Settings & Safety Center (formerly Me tab):
 * renders either inside the top-right `设置与安全` modal sheet on the One Living Card
 * shell (`inSheet` + `onOpenSubSheet` to guarantee single-modal transitions on iOS)
 * or standalone for isolated screen tests.
 */
export function MeScreen({
  me,
  notificationStatus,
  onEnableNotifications,
  onOpenSettings,
  pauseBusy = false,
  pauseError = null,
  onPauseChange,
  onSignOut,
  api,
  session,
  onRefresh,
  inSheet = false,
  onOpenSubSheet,
  onReportActiveDate,
  onPreviewDateCard,
}: {
  readonly me: Me;
  readonly notificationStatus: NotificationStatus;
  readonly onEnableNotifications: () => void;
  readonly onOpenSettings: () => void;
  readonly pauseBusy?: boolean;
  readonly pauseError?: string | null;
  readonly onPauseChange: (paused: boolean) => void;
  readonly onSignOut: () => void;
  readonly api?: Api;
  readonly session?: Session;
  readonly onRefresh?: () => void;
  readonly inSheet?: boolean;
  readonly onOpenSubSheet?: (target: SettingsSubSheet) => void;
  readonly onReportActiveDate?: () => void;
  readonly onPreviewDateCard?: () => void;
}) {
  const { mode, setMode, personalAura, auraOverride, setAuraOverride } = useTheme();
  const [localSheet, setLocalSheet] = useState<SettingsSubSheet | null>(null);

  const atmosphereDisplay =
    auraOverride !== null
      ? AURA_LABELS[auraOverride]
      : personalAura === PRE_CONNECT_AURA
        ? AURA_LABELS[PRE_CONNECT_AURA]
        : `${ME_PAGE.atmosphereAuto} · ${AURA_LABELS[personalAura]}`;

  const cycleAtmosphere = () => {
    const sequence: readonly (CuratedAuraId | null)[] = [null, ...CURATED_AURA_IDS];
    const currentIndex = sequence.indexOf(auraOverride);
    const next = sequence[(currentIndex + 1) % sequence.length] ?? null;
    setAuraOverride(next);
  };

  const interactive = api !== undefined && session !== undefined;

  const openTarget = (target: SettingsSubSheet) => {
    if (onOpenSubSheet !== undefined) {
      onOpenSubSheet(target);
    } else {
      setLocalSheet(target);
    }
  };

  const body = (
    <>
      {inSheet ? (
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <AppText variant="subhead" color="textSecondary">
            {ME_PAGE.verification}
          </AppText>
          <Badge
            label={ME_PAGE.verificationStatus[me.verification]}
            tone={me.verification === "verified" ? "accent" : "neutral"}
          />
        </View>
      ) : (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: SPACE.sm,
          }}
        >
          <AppText variant="title" heading>
            {TAB_LABELS.me}
          </AppText>
          <Badge
            label={ME_PAGE.verificationStatus[me.verification]}
            tone={me.verification === "verified" ? "accent" : "neutral"}
          />
        </View>
      )}

      {pauseError === null ? null : <Banner message={pauseError} tone="error" />}

      <Group title={ME_PAGE.matching}>
        <SwitchRow
          label={ME_PAGE.pauseMatching}
          value={me.matchingPaused}
          disabled={pauseBusy}
          onValueChange={onPauseChange}
        />
        {interactive ? (
          <ActionRow
            label={ME_PAGE.myProfile}
            value={me.profileApproved === true ? "Active" : "Draft"}
            onPress={() => {
              openTarget("profile");
            }}
          />
        ) : null}
        {interactive && onOpenSubSheet !== undefined ? (
          <ActionRow
            label={LIVING_CARD.byoAiUpdateAction}
            onPress={() => {
              openTarget("byoAi");
            }}
          />
        ) : null}
        {interactive ? (
          <ActionRow
            label={ME_PAGE.deckSettings}
            onPress={() => {
              openTarget("deck");
            }}
          />
        ) : null}
        {interactive && me.matchingPaused ? (
          <ActionRow
            label={ME_PAGE.resumeAction}
            onPress={() => {
              openTarget("resume");
            }}
          />
        ) : null}
        {inSheet && onPreviewDateCard !== undefined ? (
          <ActionRow label={LIVING_CARD.previewDateAction} onPress={onPreviewDateCard} />
        ) : null}
      </Group>

      <Group title={ME_PAGE.account}>
        {interactive ? (
          <ActionRow
            label={ME_PAGE.verification}
            value={ME_PAGE.verificationStatus[me.verification]}
            onPress={() => {
              openTarget("verify");
            }}
          />
        ) : (
          <Row label={ME_PAGE.verification} value={ME_PAGE.verificationStatus[me.verification]} />
        )}
        <Row label={ME_PAGE.notifications} value={ME_PAGE.notificationStatus[notificationStatus]} />
        {notificationStatus === "undetermined" ? (
          <Button
            label={ME_PAGE.enableNotifications}
            variant="plain"
            onPress={onEnableNotifications}
          />
        ) : null}
        {notificationStatus === "denied" ? (
          <Button label={ME_PAGE.openSettings} variant="plain" onPress={onOpenSettings} />
        ) : null}
        {interactive ? (
          <ActionRow
            label={ME_PAGE.privacy}
            hint={ME_PAGE.privacyManage}
            onPress={() => {
              openTarget("privacy");
            }}
          />
        ) : (
          <Row label={ME_PAGE.privacy} value={ME_PAGE.privacyManage} />
        )}
        {onReportActiveDate !== undefined ? (
          <ActionRow label={DATES_PAGE.help} onPress={onReportActiveDate} />
        ) : null}
        {interactive ? (
          <ActionRow
            label={ME_PAGE.myReports}
            onPress={() => {
              openTarget("reports");
            }}
          />
        ) : null}
        <ActionRow
          label={ME_PAGE.atmosphereLabel}
          value={atmosphereDisplay}
          onPress={cycleAtmosphere}
        />
        <View style={{ paddingVertical: SPACE.md, gap: SPACE.sm }}>
          <AppText variant="footnote" color="textSecondary">
            {ME_PAGE.themeLabel}
          </AppText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
            {THEME_MODES.map((item) => (
              <Chip
                key={item}
                label={ME_PAGE.themeModes[item]}
                selected={mode === item}
                onPress={() => {
                  setMode(item);
                }}
              />
            ))}
          </View>
        </View>
      </Group>

      <View style={{ paddingTop: SPACE.xs }}>
        <Button label={ME_PAGE.signOut} variant="danger" onPress={onSignOut} />
      </View>

      {interactive && onOpenSubSheet === undefined ? (
        <>
          <VerifySheet
            visible={localSheet === "verify"}
            verification={me.verification}
            api={api}
            session={session}
            onClose={() => {
              setLocalSheet(null);
            }}
            onVerified={() => {
              onRefresh?.();
            }}
          />
          <ProfileSheet
            visible={localSheet === "profile"}
            api={api}
            session={session}
            onClose={() => {
              setLocalSheet(null);
            }}
            onApproved={() => {
              onRefresh?.();
            }}
          />
          <DeckSheet
            visible={localSheet === "deck"}
            api={api}
            session={session}
            onClose={() => {
              setLocalSheet(null);
            }}
          />
          <PrivacySheet
            visible={localSheet === "privacy"}
            api={api}
            session={session}
            onClose={() => {
              setLocalSheet(null);
            }}
            onSignedOutAfterDelete={() => {
              setLocalSheet(null);
              onSignOut();
            }}
          />
          <ResumeSheet
            visible={localSheet === "resume"}
            api={api}
            session={session}
            onClose={() => {
              setLocalSheet(null);
            }}
            onResumed={() => {
              onRefresh?.();
            }}
          />
          <ReportsSheet
            visible={localSheet === "reports"}
            api={api}
            session={session}
            onClose={() => {
              setLocalSheet(null);
            }}
          />
        </>
      ) : null}
    </>
  );

  return inSheet ? (
    <View style={{ gap: SPACE.lg }}>{body}</View>
  ) : (
    <Screen ambient="me" withTabBar={false}>
      {body}
    </Screen>
  );
}
