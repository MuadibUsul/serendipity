import { RADIUS, SPACE } from "@serendipity/ui";
import { useState } from "react";
import { View } from "react-native";

import type { Api, Home, Relationship } from "../api/types";
import { RELATIONSHIPS_PAGE, TAB_LABELS } from "../copy";
import { formatDay } from "../format";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Button } from "../ui/Button";
import { Glass } from "../ui/Glass";
import { EmptyState, Screen } from "../ui/Screen";
import { MutualOrbsArt } from "../ui/SculpturalArt";
import { useMaterials, useTheme } from "../ui/theme";
import { RelationshipDetailScreen } from "./RelationshipDetailScreen";
import { ReportSheet } from "./ReportSheet";

/** Two overlapping pastel initial discs for a mutual connection. */
function MutualAvatars({ initial }: { readonly initial: string }) {
  const { scheme } = useTheme();
  const base = {
    minWidth: 42,
    minHeight: 42,
    borderRadius: RADIUS.pill,
    borderWidth: 2,
    borderColor: scheme === "dark" ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.95)",
    alignItems: "center" as const,
    justifyContent: "center" as const,
    paddingHorizontal: SPACE.sm,
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View
        style={{
          ...base,
          backgroundColor: scheme === "dark" ? "#4b2c3d" : "#f7d6e0",
        }}
      >
        <AppText variant="label" color="text">
          {initial}
        </AppText>
      </View>
      <View
        style={{
          ...base,
          marginLeft: -14,
          backgroundColor: scheme === "dark" ? "#264642" : "#cdeedb",
        }}
      >
        <AppText variant="label" color="text">
          Me
        </AppText>
      </View>
    </View>
  );
}

/**
 * Connections screen:
 * clean single-line header; shows mutual relationship cards immediately above
 * the fold when connections exist, and reserves the light double-orb art for
 * the empty state only.
 */
export function RelationshipsScreen({
  home,
  api,
  session,
  onRefresh,
}: {
  readonly home: Home;
  readonly api?: Api;
  readonly session?: Session;
  readonly onRefresh?: () => void;
}) {
  const materials = useMaterials();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<Relationship | null>(null);

  const interactive = api !== undefined && session !== undefined;
  const selected =
    selectedId === null ? undefined : home.relationships.find((item) => item.id === selectedId);

  if (interactive && selected !== undefined) {
    return (
      <RelationshipDetailScreen
        relationship={selected}
        api={api}
        session={session}
        onBack={() => {
          setSelectedId(null);
        }}
        onEnded={() => {
          setSelectedId(null);
          onRefresh?.();
        }}
      />
    );
  }

  return (
    <Screen ambient="connections">
      <View style={{ paddingTop: SPACE.sm }}>
        <AppText variant="title" heading>
          {TAB_LABELS.relationships}
        </AppText>
      </View>

      {home.relationships.length === 0 ? (
        <EmptyState
          art={<MutualOrbsArt />}
          line={RELATIONSHIPS_PAGE.empty}
          hint={RELATIONSHIPS_PAGE.emptyHint}
        />
      ) : (
        home.relationships.map((relationship) => {
          const initial = relationship.sharedName.trim().slice(0, 1) || "M";
          return (
            <Glass key={relationship.id} radius={26} style={{ padding: SPACE.xl, gap: SPACE.md }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE.md }}>
                <MutualAvatars initial={initial} />
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="headline">{relationship.sharedName}</AppText>
                  <AppText variant="footnote" color="textSecondary">
                    {RELATIONSHIPS_PAGE.metOn(formatDay(relationship.metOn))}
                  </AppText>
                </View>
              </View>
              <View style={{ height: 1, backgroundColor: materials.separator }} />
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: SPACE.sm,
                }}
              >
                <Button
                  label={RELATIONSHIPS_PAGE.chat}
                  spokenLabel={`${RELATIONSHIPS_PAGE.chat}: ${relationship.sharedName}`}
                  variant="plain"
                  disabled={!interactive}
                  onPress={() => {
                    setSelectedId(relationship.id);
                  }}
                />
                <Button
                  label={RELATIONSHIPS_PAGE.block}
                  spokenLabel={`${RELATIONSHIPS_PAGE.block}: ${relationship.sharedName}`}
                  variant="plain"
                  disabled={!interactive}
                  onPress={() => {
                    setReportTarget(relationship);
                  }}
                />
              </View>
            </Glass>
          );
        })
      )}

      {interactive && reportTarget !== null ? (
        <ReportSheet
          visible
          dateId={reportTarget.dateId ?? reportTarget.id}
          api={api}
          session={session}
          onClose={() => {
            setReportTarget(null);
          }}
          {...(onRefresh === undefined ? {} : { onSubmitted: onRefresh })}
        />
      ) : null}
    </Screen>
  );
}
