import { SPACE } from "@serendipity/ui";
import { useRef, useState } from "react";
import { View } from "react-native";

import type { Api, FeedbackResult, PostDateEnergy } from "../api/types";
import { COMMON, DATES_PAGE } from "../copy";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Sheet } from "../ui/Sheet";

const COMFORT_SCORES = [1, 2, 3, 4, 5] as const;

export function FeedbackSheet({
  visible,
  dateId,
  venueName,
  api,
  session,
  onClose,
  onResult,
}: {
  readonly visible: boolean;
  readonly dateId: string;
  readonly venueName: string;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onResult: (result: FeedbackResult) => void;
}) {
  const [feltSafe, setFeltSafe] = useState(true);
  const [comfort, setComfort] = useState<1 | 2 | 3 | 4 | 5>(4);
  const [wantsToContinue, setWantsToContinue] = useState(true);
  const [energyAfter, setEnergyAfter] = useState<PostDateEnergy | undefined>(undefined);
  const [feltUnexpectedSpark, setFeltUnexpectedSpark] = useState<boolean | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState<{
    readonly forDateId: string;
    readonly message: string;
  } | null>(null);
  const [outcomeState, setOutcomeState] = useState<{
    readonly forDateId: string;
    readonly result: FeedbackResult;
  } | null>(null);
  const lockRef = useRef(false);

  const error = errorState?.forDateId === dateId ? errorState.message : null;
  const outcome = outcomeState?.forDateId === dateId ? outcomeState.result : null;

  const submit = async () => {
    if (lockRef.current || api.submitFeedback === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setErrorState(null);
    try {
      const res = await api.submitFeedback(session, dateId, {
        feltSafe,
        comfort,
        wantsToContinue,
        decision: wantsToContinue ? "yes" : "no",
        ...(energyAfter === undefined ? {} : { energyAfter }),
        ...(feltUnexpectedSpark === undefined ? {} : { feltUnexpectedSpark }),
      });
      setOutcomeState({ forDateId: dateId, result: res });
      onResult(res);
    } catch {
      setErrorState({ forDateId: dateId, message: "Couldn't send reflection. Please try again." });
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      title={DATES_PAGE.feedbackTitle}
      subtitle={venueName}
      onClose={onClose}
    >
      {error === null ? null : <Banner message={error} tone="error" />}

      {outcome !== null ? (
        <View style={{ gap: SPACE.md }}>
          <Banner
            message={
              outcome.status === "mutual"
                ? "It's a mutual yes! Your private connection is now open."
                : "Thanks for sharing. Your reflection stays completely private."
            }
            tone="success"
          />
          <Button label={COMMON.confirm} onPress={onClose} />
        </View>
      ) : (
        <View style={{ gap: SPACE.lg }}>
          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label">{DATES_PAGE.feedbackSafeQuestion}</AppText>
            <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
              <Chip
                label="Comfortable"
                selected={feltSafe}
                disabled={busy}
                onPress={() => {
                  setFeltSafe(true);
                }}
              />
              <Chip
                label="Not comfortable"
                selected={!feltSafe}
                disabled={busy}
                onPress={() => {
                  setFeltSafe(false);
                }}
              />
            </View>
          </View>

          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label">{DATES_PAGE.feedbackComfortQuestion}</AppText>
            <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
              {COMFORT_SCORES.map((score) => (
                <Chip
                  key={score}
                  label={`${String(score)} / 5`}
                  selected={comfort === score}
                  disabled={busy}
                  onPress={() => {
                    setComfort(score);
                  }}
                />
              ))}
            </View>
          </View>

          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label">{DATES_PAGE.feedbackContinueQuestion}</AppText>
            <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
              <Chip
                label="See each other again"
                selected={wantsToContinue}
                disabled={busy}
                onPress={() => {
                  setWantsToContinue(true);
                }}
              />
              <Chip
                label="Not a match"
                selected={!wantsToContinue}
                disabled={busy}
                onPress={() => {
                  setWantsToContinue(false);
                }}
              />
            </View>
          </View>

          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label">{DATES_PAGE.feedbackEnergyQuestion}</AppText>
            <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
              {DATES_PAGE.feedbackEnergyOptions.map((option) => (
                <Chip
                  key={option.id}
                  label={option.label}
                  selected={energyAfter === option.id}
                  disabled={busy}
                  onPress={() => {
                    setEnergyAfter((prev) => (prev === option.id ? undefined : option.id));
                  }}
                />
              ))}
            </View>
          </View>

          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label">{DATES_PAGE.feedbackSparkQuestion}</AppText>
            <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
              <Chip
                label={DATES_PAGE.feedbackSparkLabel}
                multi
                selected={feltUnexpectedSpark === true}
                disabled={busy}
                onPress={() => {
                  setFeltUnexpectedSpark((prev) => (prev === true ? undefined : true));
                }}
              />
            </View>
          </View>

          <Button
            label={DATES_PAGE.feedbackSubmit}
            disabled={busy || api.submitFeedback === undefined}
            onPress={() => {
              void submit();
            }}
          />
        </View>
      )}
    </Sheet>
  );
}
