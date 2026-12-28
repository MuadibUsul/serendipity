import { RADIUS, SPACE } from "@serendipity/ui";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Platform, Share, View } from "react-native";

import { MOCK_CODE } from "../api/mock";
import type { AgentPairStart, Api } from "../api/types";
import { SIGN_IN } from "../copy";
import { maskPhone, normalizeDialedPhone } from "../format";
import type { PhoneRegion } from "../format";
import { INITIAL_SIGN_IN, canSend, reduceSignIn } from "../shell/sign-in";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { BrandMark } from "../ui/BrandMark";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { CodeInput } from "../ui/CodeInput";
import { Glass } from "../ui/Glass";
import { Screen } from "../ui/Screen";
import { TextField } from "../ui/TextField";

export { maskPhone } from "../format";
export { RESEND_AFTER_S } from "../shell/sign-in";

const REGIONS: readonly PhoneRegion[] = ["NA", "CN"];

const FALLBACK_PAIR: AgentPairStart = {
  pairCode: "K9M4X2",
  expiresAt: "2026-12-31T23:59:59Z",
  command:
    "Read https://api.meetserendip.com/v1/agent/skill.md?pair_code=K9M4X2 and onboard me to Serendip",
};

export const AI_WEB_PROMPT =
  'Based on what you know about me, generate a zero-PII JSON object for Serendip dating onboarding (no real name, employer, phone, or address) with keys: {"city":"US_SV","gender":"man"|"woman"|"non_binary","seeking":["woman"|"man"|"non_binary"],"birth_year":1996,"goal":"long_term","availability":[{"day":"sat","from":"14:00","to":"18:00"}],"budget":3500,"currency":"USD","social_energy":"calm_intimate"|"balanced"|"high_energy","attachment_style":"secure_anchor"|"warm_pursuer"|"calm_independent"|"slow_burn_guarded","conflict_repair":"talk_now"|"pause_then_repair"|"humor_bridge"|"gentle_reassurance","conversation_depth":"deep_philosophical"|"witty_playful"|"warm_storyteller"|"attentive_listener","interests":["coffee","bookshops"],"aesthetic":"Nordic slate blue, sunlit warm linen, silvery sage, twilight periwinkle, mineral teal, terracotta limestone, dusty rose quartz, or titanium monochrome"}. Output JSON only.';

export const GEMINI_WEB_PROMPT = AI_WEB_PROMPT;

export function formatPairCode(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (clean.length === 6) {
    return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  }
  return clean || "K9M-4X2";
}

export async function copyOrShareCommand(command: string): Promise<void> {
  const nav = (
    globalThis as {
      navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } };
    }
  ).navigator;
  if (typeof nav?.clipboard?.writeText === "function") {
    try {
      await nav.clipboard.writeText(command);
      return;
    } catch {
      // Fall through to native Share sheet if clipboard write is blocked.
    }
  }
  if (Platform.OS === "ios" || Platform.OS === "android") {
    await Share.share({ message: command }).catch(() => undefined);
  }
}

type EntryMode = "agent" | "other" | "paste" | "claim" | "phone";

/**
 * Stage 1 — Pure Typographic Agent-First Welcome (locked single-screen canvas, zero 3D orbs):
 * - Headline: "Let your AI introduce you." / Subtitle: "It already knows you."
 * - Primary CTA: "Connect my AI" (copies 1-line command + polls `/v1/agent/pair/:code` every 1.5s)
 * - Secondary trigger: "Other ways to connect" -> ChatGPT/Claude/Gemini web JSON paste,
 *   6-char headless agent claim code, or `+1`/`+86` phone verification.
 */
export function SignInScreen({
  api,
  onSignedIn,
  demoMode = false,
  allowPhoneSignIn = typeof process !== "undefined" &&
    process.env.EXPO_PUBLIC_ENABLE_PHONE_AUTH === "true",
}: {
  readonly api: Api;
  readonly onSignedIn: (session: Session) => void;
  readonly demoMode?: boolean;
  readonly allowPhoneSignIn?: boolean;
}) {
  const [entryMode, setEntryMode] = useState<EntryMode>("agent");
  const [pair, setPair] = useState<AgentPairStart>(FALLBACK_PAIR);
  const [copied, setCopied] = useState(false);
  const [webPromptCopied, setWebPromptCopied] = useState(false);
  const [pastedAiJson, setPastedAiJson] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [claimCode, setClaimCode] = useState("");

  const [state, dispatch] = useReducer(reduceSignIn, INITIAL_SIGN_IN);
  const [region, setRegion] = useState<PhoneRegion>("NA");
  const inflightRef = useRef(false);
  const handedOver = useRef(false);

  const finishSignIn = useCallback(
    (nextSession: Session) => {
      if (handedOver.current) return;
      handedOver.current = true;
      onSignedIn(nextSession);
    },
    [onSignedIn],
  );

  // Start a live pairing session once on mount so the code stays stable across sub-views
  useEffect(() => {
    if (api.startAgentPair === undefined) return;
    let active = true;
    void api
      .startAgentPair()
      .then((started) => {
        if (active && started.pairCode !== "") {
          setPair(started);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  // Quietly poll `/v1/agent/pair/:code` every 1.5s while waiting for the user's AI
  useEffect(() => {
    if (
      (entryMode !== "agent" && entryMode !== "other" && entryMode !== "paste") ||
      api.pollAgentPair === undefined ||
      pair.pairCode === ""
    ) {
      return;
    }
    let active = true;
    const pollOnce = async () => {
      if (api.pollAgentPair === undefined) return;
      try {
        const res = await api.pollAgentPair(pair.pairCode);
        if (active && res.status === "completed" && res.session !== null) {
          finishSignIn(res.session);
        }
      } catch {
        // Keep polling quietly without alarming the user.
      }
    };
    const timer = setInterval(() => {
      void pollOnce();
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, entryMode, finishSignIn, pair.pairCode]);

  const wait = state.step === "code" ? state.wait : 0;
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => {
      dispatch({ type: "tick" });
    }, 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [wait]);

  useEffect(() => {
    if (state.step === "signed_in") {
      finishSignIn(state.session);
    }
  }, [finishSignIn, state]);

  const handleCopyCommand = async () => {
    setAgentError(null);
    await copyOrShareCommand(pair.command);
    setCopied(true);
  };

  const handleSimulateAgentDone = async () => {
    if (agentBusy || api.completeSandboxAgentPair === undefined) return;
    setAgentBusy(true);
    setAgentError(null);
    try {
      await api.completeSandboxAgentPair(pair.pairCode);
      if (api.pollAgentPair !== undefined) {
        const res = await api.pollAgentPair(pair.pairCode);
        if (res.status === "completed" && res.session !== null) {
          finishSignIn(res.session);
          return;
        }
      }
    } catch {
      setAgentError(SIGN_IN.problems.unavailable);
    } finally {
      setAgentBusy(false);
    }
  };

  const handlePasteAiSubmit = async () => {
    const trimmed = pastedAiJson.trim();
    if (agentBusy || trimmed === "" || api.completeAgentPairWithPayload === undefined) return;
    setAgentBusy(true);
    setAgentError(null);
    try {
      await api.completeAgentPairWithPayload(pair.pairCode, trimmed, "web-ai");
      setPastedAiJson("");
      if (api.pollAgentPair !== undefined) {
        const res = await api.pollAgentPair(pair.pairCode);
        if (res.status === "completed" && res.session !== null) {
          finishSignIn(res.session);
          return;
        }
      }
    } catch {
      setAgentError(SIGN_IN.problems.unavailable);
    } finally {
      setAgentBusy(false);
    }
  };

  const handleClaimSubmit = async () => {
    const clean = claimCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (agentBusy || api.claimAgentCode === undefined) return;
    if (clean.length < 6) {
      setAgentError(SIGN_IN.problems.invalid_code);
      return;
    }
    setAgentBusy(true);
    setAgentError(null);
    try {
      const res = await api.claimAgentCode(clean);
      if (res.ok) {
        finishSignIn(res.session);
      } else {
        setAgentError(SIGN_IN.problems[res.problem]);
      }
    } catch {
      setAgentError(SIGN_IN.problems.unavailable);
    } finally {
      setAgentBusy(false);
    }
  };

  const rawPhone = state.step === "signed_in" ? "" : state.phone.trim();
  const outboundPhone = normalizeDialedPhone(rawPhone, region);

  const sendCode = () => {
    if (inflightRef.current || !canSend(state)) return;
    inflightRef.current = true;
    const attempt = state.attempt + 1;
    dispatch({ type: "send_requested" });
    api
      .requestCode(outboundPhone)
      .then(
        (result) => {
          dispatch(
            result.ok
              ? { type: "code_sent", attempt }
              : { type: "refused", attempt, problem: result.problem },
          );
        },
        () => {
          dispatch({ type: "failed", attempt });
        },
      )
      .finally(() => {
        inflightRef.current = false;
      });
  };

  const submit = (entered: string) => {
    if (inflightRef.current || state.step !== "code" || state.pending !== null) return;
    inflightRef.current = true;
    const attempt = state.attempt + 1;
    dispatch({ type: "verify_requested" });
    api
      .signIn(outboundPhone, entered)
      .then(
        (result) => {
          dispatch(
            result.ok
              ? { type: "signed_in", attempt, session: result.session }
              : { type: "refused", attempt, problem: result.problem },
          );
        },
        () => {
          dispatch({ type: "failed", attempt });
        },
      )
      .finally(() => {
        inflightRef.current = false;
      });
  };

  const busy = state.step !== "signed_in" && state.pending !== null;
  const problem = state.step === "signed_in" ? null : state.problem;
  const activePrefix = rawPhone.startsWith("+") ? undefined : region === "NA" ? "+1" : "+86";

  return (
    <Screen withTabBar={false} ambient="signIn" locked>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <BrandMark />
      </View>

      <View style={{ alignItems: "center", gap: SPACE.sm, paddingHorizontal: SPACE.md }}>
        <AppText variant="largeTitle" align="center" heading>
          {SIGN_IN.title}
        </AppText>
        <AppText variant="body" color="textSecondary" align="center">
          {SIGN_IN.subtitle}
        </AppText>
      </View>

      {entryMode === "agent" ? (
        <View style={{ gap: SPACE.sm }}>
          <View style={{ alignItems: "center", gap: SPACE.xs, paddingBottom: SPACE.xs }}>
            <AppText variant="latin" color="textSecondary" align="center">
              {formatPairCode(pair.pairCode)}
            </AppText>
            <AppText variant="footnote" color="textSecondary" align="center" live="polite">
              {copied ? SIGN_IN.agentCommandCopied : SIGN_IN.agentPairHint}
            </AppText>
            {agentError === null ? null : (
              <AppText color="danger" align="center" live="assertive">
                {agentError}
              </AppText>
            )}
          </View>
          <Button
            label={SIGN_IN.connectMyAi}
            trailing="arrow"
            disabled={agentBusy}
            onPress={() => {
              void handleCopyCommand();
            }}
          />
          <View style={{ alignItems: "center" }}>
            <Button
              label={SIGN_IN.otherWays}
              variant="plain"
              disabled={agentBusy}
              onPress={() => {
                setAgentError(null);
                setEntryMode("other");
              }}
            />
          </View>
        </View>
      ) : (
        <Glass raised radius={RADIUS.xl} style={{ padding: SPACE.xl, gap: SPACE.md }}>
          {entryMode === "other" ? (
            <>
              <Button
                label={SIGN_IN.pasteAiToggle}
                variant="secondary"
                disabled={agentBusy}
                onPress={() => {
                  setAgentError(null);
                  setEntryMode("paste");
                }}
              />
              <Button
                label={SIGN_IN.claimToggle}
                variant="secondary"
                disabled={agentBusy}
                onPress={() => {
                  setAgentError(null);
                  setEntryMode("claim");
                }}
              />
              {allowPhoneSignIn ? (
                <Button
                  label={SIGN_IN.usePhoneSignIn}
                  variant="secondary"
                  disabled={agentBusy}
                  onPress={() => {
                    setAgentError(null);
                    setEntryMode("phone");
                  }}
                />
              ) : null}
              {agentError === null ? null : (
                <AppText color="danger" align="center" live="assertive">
                  {agentError}
                </AppText>
              )}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  flexWrap: "wrap",
                  columnGap: SPACE.md,
                }}
              >
                <Button
                  label={SIGN_IN.backToPrimary}
                  variant="plain"
                  disabled={agentBusy}
                  onPress={() => {
                    setAgentError(null);
                    setEntryMode("agent");
                  }}
                />
                {api.completeSandboxAgentPair !== undefined ? (
                  <Button
                    label={SIGN_IN.simulateAgentDone}
                    variant="plain"
                    disabled={agentBusy}
                    onPress={() => {
                      void handleSimulateAgentDone();
                    }}
                  />
                ) : null}
              </View>
            </>
          ) : entryMode === "paste" ? (
            <>
              <Button
                label={SIGN_IN.copyAiPrompt}
                variant="secondary"
                disabled={agentBusy}
                onPress={() => {
                  void copyOrShareCommand(AI_WEB_PROMPT).then(() => {
                    setWebPromptCopied(true);
                  });
                }}
              />
              {webPromptCopied ? (
                <AppText variant="footnote" color="textSecondary" live="polite">
                  {SIGN_IN.aiPromptCopied}
                </AppText>
              ) : null}
              <TextField
                label={SIGN_IN.pasteAiLabel}
                placeholder={SIGN_IN.pasteAiPlaceholder}
                value={pastedAiJson}
                onChangeText={(next) => {
                  setAgentError(null);
                  setPastedAiJson(next);
                }}
                editable={!agentBusy}
                maxLength={8000}
              />
              {agentError === null ? null : (
                <AppText color="danger" live="assertive">
                  {agentError}
                </AppText>
              )}
              <Button
                label={SIGN_IN.pasteAiSubmit}
                trailing="arrow"
                disabled={agentBusy || pastedAiJson.trim() === ""}
                onPress={() => {
                  void handlePasteAiSubmit();
                }}
              />
              <View style={{ alignItems: "center" }}>
                <Button
                  label={SIGN_IN.backToPrimary}
                  variant="plain"
                  disabled={agentBusy}
                  onPress={() => {
                    setAgentError(null);
                    setEntryMode("agent");
                  }}
                />
              </View>
            </>
          ) : entryMode === "claim" ? (
            <>
              <TextField
                label={SIGN_IN.claimLabel}
                placeholder={SIGN_IN.claimPlaceholder}
                value={claimCode}
                onChangeText={(next) => {
                  setAgentError(null);
                  setClaimCode(next.toUpperCase());
                }}
                onSubmitEditing={() => {
                  void handleClaimSubmit();
                }}
                editable={!agentBusy}
                maxLength={8}
              />
              {agentError === null ? null : (
                <AppText color="danger" live="assertive">
                  {agentError}
                </AppText>
              )}
              <Button
                label={SIGN_IN.claimSubmit}
                trailing="arrow"
                disabled={agentBusy || claimCode.trim() === ""}
                onPress={() => {
                  void handleClaimSubmit();
                }}
              />
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "center",
                  flexWrap: "wrap",
                  columnGap: SPACE.md,
                }}
              >
                <Button
                  label={SIGN_IN.claimBack}
                  variant="plain"
                  disabled={agentBusy}
                  onPress={() => {
                    setAgentError(null);
                    setEntryMode("agent");
                  }}
                />
                {allowPhoneSignIn ? (
                  <Button
                    label={SIGN_IN.usePhoneSignIn}
                    variant="plain"
                    disabled={agentBusy}
                    onPress={() => {
                      setAgentError(null);
                      setEntryMode("phone");
                    }}
                  />
                ) : null}
              </View>
            </>
          ) : state.step !== "code" ? (
            <>
              <View
                role="group"
                aria-label={SIGN_IN.phoneRegionLabel}
                style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}
              >
                {REGIONS.map((item) => (
                  <Chip
                    key={item}
                    label={SIGN_IN.phoneRegions[item]}
                    selected={region === item}
                    disabled={busy}
                    onPress={() => {
                      setRegion(item);
                    }}
                  />
                ))}
              </View>
              <TextField
                label={SIGN_IN.phoneLabel}
                placeholder={SIGN_IN.phonePlaceholders[region]}
                {...(activePrefix === undefined ? {} : { prefix: activePrefix })}
                value={state.step === "phone" ? state.phone : ""}
                onChangeText={(next) => {
                  if (next.trim().startsWith("+1")) {
                    setRegion("NA");
                  } else if (next.trim().startsWith("+86")) {
                    setRegion("CN");
                  }
                  dispatch({ type: "phone_edited", phone: next });
                }}
                onSubmitEditing={sendCode}
                editable={!busy}
                keyboardType="phone-pad"
                textContentType="telephoneNumber"
                maxLength={18}
              />
              {problem === null ? null : (
                <AppText color="danger" live="assertive">
                  {SIGN_IN.problems[problem]}
                </AppText>
              )}
              <Button
                label={SIGN_IN.sendCode}
                trailing="arrow"
                disabled={busy}
                onPress={sendCode}
              />
              <View style={{ alignItems: "center" }}>
                <Button
                  label={SIGN_IN.backToAgentConnect}
                  variant="plain"
                  disabled={busy}
                  onPress={() => {
                    setAgentError(null);
                    setEntryMode("agent");
                  }}
                />
              </View>
            </>
          ) : (
            <>
              <View style={{ gap: SPACE.xs }}>
                <AppText variant="subtitle">{SIGN_IN.codeTitle}</AppText>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                  <AppText variant="subhead" color="textSecondary" live="polite">
                    {SIGN_IN.sentTo(maskPhone(outboundPhone))}
                  </AppText>
                  <Button
                    label={SIGN_IN.changePhone}
                    spokenLabel={SIGN_IN.changePhoneSpoken}
                    variant="plain"
                    onPress={() => {
                      inflightRef.current = false;
                      dispatch({ type: "change_phone" });
                    }}
                  />
                </View>
              </View>
              <CodeInput
                label={SIGN_IN.codeLabel}
                value={state.code}
                onChangeText={(next) => {
                  dispatch({ type: "code_edited", code: next });
                }}
                onComplete={submit}
                shakeKey={state.shakes}
                busy={busy}
                hint={demoMode ? SIGN_IN.mockNote(MOCK_CODE) : SIGN_IN.autoVerify}
                autoFocus
              />
              {state.pending === "verifying" ? (
                <AppText variant="footnote" color="textSecondary" live="polite">
                  {SIGN_IN.verifying}
                </AppText>
              ) : problem === null ? null : (
                <AppText color="danger" live="assertive">
                  {SIGN_IN.problems[problem]}
                </AppText>
              )}
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <Button
                  label={wait > 0 ? SIGN_IN.resendIn(wait) : SIGN_IN.resend}
                  variant="plain"
                  disabled={!canSend(state)}
                  onPress={sendCode}
                />
                <Button
                  label={SIGN_IN.backToAgentConnect}
                  variant="plain"
                  disabled={busy}
                  onPress={() => {
                    setAgentError(null);
                    setEntryMode("agent");
                  }}
                />
              </View>
            </>
          )}
        </Glass>
      )}
    </Screen>
  );
}
