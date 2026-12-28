import { SPACE } from "@serendipity/ui";
import { useRef, useState } from "react";
import { View } from "react-native";

import type { Api } from "../api/types";
import { COMMON, DATES_PAGE } from "../copy";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Sheet } from "../ui/Sheet";
import { TextField } from "../ui/TextField";

export function ReportSheet({
  visible,
  dateId,
  api,
  session,
  onClose,
  onSubmitted,
}: {
  readonly visible: boolean;
  readonly dateId: string;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onSubmitted?: (() => void) | undefined;
}) {
  const [category, setCategory] = useState<string>(DATES_PAGE.reportCategories[0].id);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [doneForDateId, setDoneForDateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  const done = doneForDateId === dateId;

  const handleClose = () => {
    setDoneForDateId(null);
    setError(null);
    setDetails("");
    setCategory(DATES_PAGE.reportCategories[0].id);
    onClose();
  };

  const submit = async () => {
    if (lockRef.current || api.reportDate === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const trimmed = details.trim();
      await api.reportDate(session, dateId, category, trimmed === "" ? undefined : trimmed);
      setDoneForDateId(dateId);
      onSubmitted?.();
    } catch {
      setError("Couldn't submit report. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title={DATES_PAGE.reportTitle} onClose={handleClose}>
      {error === null ? null : <Banner message={error} tone="error" />}

      {done ? (
        <View style={{ gap: SPACE.md }}>
          <Banner message={DATES_PAGE.reportDone} tone="success" />
          <Button label={COMMON.confirm} onPress={handleClose} />
        </View>
      ) : (
        <View style={{ gap: SPACE.lg }}>
          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label">What happened?</AppText>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
              {DATES_PAGE.reportCategories.map((item) => (
                <Chip
                  key={item.id}
                  label={item.label}
                  selected={category === item.id}
                  disabled={busy}
                  onPress={() => {
                    setCategory(item.id);
                  }}
                />
              ))}
            </View>
          </View>

          <TextField
            label={DATES_PAGE.reportDetailsLabel}
            placeholder="Share brief context—visible only to our trust team…"
            value={details}
            onChangeText={setDetails}
            maxLength={1000}
            multiline
            editable={!busy}
          />

          <Button
            label={DATES_PAGE.reportSubmit}
            variant="danger"
            disabled={busy || api.reportDate === undefined}
            onPress={() => {
              void submit();
            }}
          />
        </View>
      )}
    </Sheet>
  );
}
