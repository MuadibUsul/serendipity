import { RADIUS, SPACE } from "@serendipity/ui";
import { useRef, useState } from "react";
import { View } from "react-native";

import type { Api, DateStageView } from "../api/types";
import { DATES_PAGE } from "../copy";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Badge } from "../ui/Badge";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Glass } from "../ui/Glass";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { useMaterials, usePalette } from "../ui/theme";

export function CheckinSheet({
  visible,
  dateId,
  venueName,
  stage,
  api,
  session,
  onClose,
  onUpdated,
}: {
  readonly visible: boolean;
  readonly dateId: string;
  readonly venueName: string;
  readonly stage: DateStageView;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onUpdated: (next: DateStageView) => void;
}) {
  const palette = usePalette();
  const materials = useMaterials();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  const code = stage.checkinCode?.trim() ?? "";
  const hasCode = code !== "";

  const handleConfirm = async () => {
    if (lockRef.current || !hasCode || api.submitCheckin === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await api.submitCheckin(session, dateId, code);
      onUpdated({
        ...stage,
        dateState: res.dateState,
        myCheckedIn: res.myCheckedIn,
        bothCheckedIn: res.bothCheckedIn,
        revealed: res.revealed,
        checkinCode: res.checkinCode,
      });
    } catch {
      setError("Check-in didn't go through yet. Please try again once you're at the venue.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title={DATES_PAGE.checkinTitle} onClose={onClose}>
      <Glass
        halo
        tint={materials.tintMint}
        radius={RADIUS.xl}
        style={{
          paddingVertical: SPACE.xxl,
          paddingHorizontal: SPACE.lg,
          alignItems: "center",
          gap: SPACE.md,
        }}
      >
        <Icon name="qr" color={palette.ink} size={44} />
        <AppText variant="footnote" color="textSecondary" align="center">
          {venueName} · Venue Pass
        </AppText>
        <AppText variant="passcode" heading align="center">
          {hasCode ? code : "—"}
        </AppText>
        <View
          style={{
            flexDirection: "row",
            gap: SPACE.sm,
            flexWrap: "wrap",
            justifyContent: "center",
          }}
        >
          <Badge
            label={stage.myCheckedIn ? "Checked in" : "Ready to check in"}
            tone={stage.myCheckedIn ? "accent" : "neutral"}
          />
          <Badge
            label={stage.revealed ? "Both arrived" : "Waiting on arrival"}
            tone={stage.revealed ? "accent" : "neutral"}
          />
        </View>
      </Glass>

      {!hasCode && !stage.myCheckedIn ? (
        <Banner
          message="Your venue pass unlocks once the table reservation is confirmed."
          tone="info"
        />
      ) : null}
      {error === null ? null : <Banner message={error} tone="error" />}
      {stage.myCheckedIn ? <Banner message={DATES_PAGE.checkinDone} tone="success" /> : null}

      {!stage.myCheckedIn ? (
        <Button
          label={DATES_PAGE.checkinConfirm}
          disabled={busy || !hasCode || api.submitCheckin === undefined}
          onPress={() => void handleConfirm()}
        />
      ) : null}
    </Sheet>
  );
}
