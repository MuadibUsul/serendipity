import { RADIUS, SPACE } from "@serendipity/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import type { Api, InterviewMode, InterviewTurn, SubtextInsight } from "../api/types";
import { AI_PAGE, BYO_AI, COMMON } from "../copy";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Badge } from "../ui/Badge";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Glass } from "../ui/Glass";
import { Sheet } from "../ui/Sheet";
import { TextField } from "../ui/TextField";
import { useMaterials } from "../ui/theme";

export function InterviewSheet({
  visible,
  mode,
  api,
  session,
  onClose,
  onOpenProfile,
}: {
  readonly visible: boolean;
  readonly mode: InterviewMode;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onOpenProfile: () => void;
}) {
  const materials = useMaterials();
  const [turns, setTurns] = useState<readonly InterviewTurn[]>([]);
  const [suggestions, setSuggestions] = useState<readonly string[]>([]);
  const [subtextInsights, setSubtextInsights] = useState<readonly SubtextInsight[]>([]);
  const [complete, setComplete] = useState(false);
  const [needsDietaryConsent, setNeedsDietaryConsent] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();

    const load = async () => {
      if (api.startInterview === undefined) {
        setError(COMMON.loadFailed);
        return;
      }
      setError(null);
      setBusy(true);
      try {
        const started = await api.startInterview(session, mode);
        if (abort.signal.aborted) return;
        setTurns(started.turns);
        setSuggestions(started.suggestions);
        setComplete(started.complete);
      } catch {
        if (!abort.signal.aborted) setError(COMMON.loadFailed);
      } finally {
        if (!abort.signal.aborted) setBusy(false);
      }
    };

    void Promise.resolve().then(load);

    return () => {
      abort.abort();
    };
  }, [api, mode, session, visible]);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (trimmed === "" || lockRef.current || busy || api.sendInterviewTurn === undefined) return;
      lockRef.current = true;
      setBusy(true);
      setError(null);
      setInput("");
      const optimisticUser: InterviewTurn = {
        id: `local-${String(Date.now())}`,
        role: "user",
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      setTurns((prev) => [...prev, optimisticUser]);
      try {
        const res = await api.sendInterviewTurn(session, trimmed, mode);
        const assistantTurn: InterviewTurn = {
          id: `assistant-${String(Date.now())}`,
          role: "assistant",
          content: res.assistantText,
          createdAt: new Date().toISOString(),
        };
        setTurns((prev) => [...prev, assistantTurn]);
        setSuggestions(res.suggestions);
        if (res.subtextInsights !== undefined && res.subtextInsights.length > 0) {
          setSubtextInsights(res.subtextInsights);
        }
        setComplete(res.complete);
        if (res.needsConsentFor.includes("dietary_restrictions")) {
          setNeedsDietaryConsent(true);
        }
      } catch {
        setError("Couldn't send message. Please try again.");
      } finally {
        lockRef.current = false;
        setBusy(false);
      }
    },
    [api, busy, mode, session],
  );

  const handleGrantDietaryConsent = useCallback(async () => {
    if (lockRef.current || api.setConsent === undefined) return;
    lockRef.current = true;
    setBusy(true);
    try {
      await api.setConsent(session, "dietary_restrictions", true);
      setNeedsDietaryConsent(false);
    } catch {
      setError("Couldn't update consent. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }, [api, session]);

  return (
    <Sheet visible={visible} title={AI_PAGE.interviewTitle} onClose={onClose}>
      {complete ? <Badge label="Preferences ready" tone="accent" /> : null}
      {error === null ? null : <Banner message={error} tone="error" />}

      {needsDietaryConsent ? (
        <View style={{ gap: SPACE.sm }}>
          <Banner message={AI_PAGE.dietaryConsentBanner} tone="info" />
          <Button
            label={AI_PAGE.grantDietaryConsent}
            variant="secondary"
            disabled={busy}
            onPress={() => {
              void handleGrantDietaryConsent();
            }}
          />
        </View>
      ) : null}

      <View style={{ gap: SPACE.md }}>
        {busy && turns.length === 0 ? (
          <AppText variant="footnote" color="textSecondary" live="polite">
            {COMMON.loading}
          </AppText>
        ) : null}
        {turns.map((turn) => (
          <View
            key={turn.id}
            style={{
              alignSelf: turn.role === "user" ? "flex-end" : "flex-start",
              maxWidth: "88%",
            }}
          >
            <Glass
              tint={turn.role === "user" ? materials.accentFill : undefined}
              radius={RADIUS.lg}
              style={{ padding: SPACE.md }}
            >
              <AppText variant="body">{turn.content}</AppText>
            </Glass>
          </View>
        ))}
      </View>

      {suggestions.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
          {suggestions.map((item) => (
            <Chip
              key={item}
              label={item}
              selected={false}
              disabled={busy}
              onPress={() => {
                void sendMessage(item);
              }}
            />
          ))}
        </View>
      ) : null}

      {subtextInsights.length > 0 ? (
        <Glass radius={RADIUS.lg} style={{ padding: SPACE.md, gap: SPACE.xs }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            <Badge label={BYO_AI.subtextTitle} tone="accent" />
          </View>
          {subtextInsights.slice(0, 2).map((item, idx) => (
            <AppText key={`${String(idx)}-${item.axis}`} variant="footnote" color="text">
              · {item.observation}
            </AppText>
          ))}
        </Glass>
      ) : null}

      <View style={{ gap: SPACE.sm }}>
        <TextField
          label={AI_PAGE.inputLabel}
          placeholder={AI_PAGE.inputPlaceholder}
          value={input}
          onChangeText={setInput}
          maxLength={2000}
          onSubmitEditing={() => {
            void sendMessage(input);
          }}
          editable={!busy}
        />
        <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
          <View style={{ flexGrow: 1 }}>
            <Button
              label={AI_PAGE.send}
              disabled={busy || input.trim() === ""}
              onPress={() => {
                void sendMessage(input);
              }}
            />
          </View>
          <View style={{ flexGrow: 1 }}>
            <Button
              label={AI_PAGE.reviewProfile}
              variant="secondary"
              disabled={busy}
              onPress={() => {
                onClose();
                onOpenProfile();
              }}
            />
          </View>
        </View>
      </View>
    </Sheet>
  );
}
