import { RADIUS, SPACE } from "@serendipity/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { isLocalOrPlaceholderHost } from "../api/http";
import type {
  AgentPairStart,
  Api,
  DateStageView,
  Home,
  PostDateEnergy,
  Relationship,
  UpcomingDate,
} from "../api/types";
import { DATES_PAGE, LIVING_CARD, RELATIONSHIPS_PAGE, SIGN_IN } from "../copy";
import { dateParts, formatDay, formatMoney } from "../format";
import type { NotificationStatus } from "../platform/notifications";
import type { Session, Tab } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Banner } from "../ui/Banner";
import { BrandMark } from "../ui/BrandMark";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Glass } from "../ui/Glass";
import { IconButton } from "../ui/IconButton";
import { Screen } from "../ui/Screen";
import { Sheet } from "../ui/Sheet";
import { TextField } from "../ui/TextField";
import { usePalette, useTheme } from "../ui/theme";
import { CheckinSheet } from "./CheckinSheet";
import { ExternalAiImportSheet } from "./ExternalAiImportSheet";
import { FeedbackSheet } from "./FeedbackSheet";
import { InterviewSheet } from "./InterviewSheet";
import { MeScreen } from "./MeScreen";
import type { SettingsSubSheet } from "./MeScreen";
import { DeckSheet, PrivacySheet, ReportsSheet, ResumeSheet, VerifySheet } from "./MeSheets";
import { ProfileSheet } from "./ProfileSheet";
import { RelationshipDetailScreen } from "./RelationshipDetailScreen";
import type { DetailTab } from "./RelationshipDetailScreen";
import { ReportSheet } from "./ReportSheet";
import { AI_WEB_PROMPT, copyOrShareCommand, formatPairCode } from "./SignInScreen";

const CHECKIN_STATES: ReadonlySet<string> = new Set([
  "CONFIRMED",
  "CHECKIN_PARTIAL",
  "BOTH_CHECKED_IN",
  "REVEALED",
]);

const PAY_OPEN_STATES: ReadonlySet<string> = new Set(["BOTH_ACCEPTED", "PAYMENT_PENDING"]);

const FEEDBACK_READY_STATES: ReadonlySet<string> = new Set([
  "POST_DATE_FEEDBACK",
  "COMPLETED",
  "ENDED",
]);

const TERMINAL_STATES: ReadonlySet<string> = new Set([
  "CANCELLED_BEFORE_PAYMENT",
  "CANCELLED_REFUND_PENDING",
  "REFUND_SETTLED",
  "PARTIAL_REFUND",
  "VENUE_UNAVAILABLE",
  "NO_SHOW_UNDER_REVIEW",
  "SAFETY_HOLD",
  "EXPIRED",
  "CLOSED",
]);

type ActiveModal =
  | { readonly kind: "none" }
  | { readonly kind: "settings" }
  | { readonly kind: "sub"; readonly sheet: SettingsSubSheet; readonly fromSettings: boolean }
  | { readonly kind: "interview" }
  | { readonly kind: "checkin" }
  | { readonly kind: "feedback"; readonly dateId: string; readonly venueName: string }
  | { readonly kind: "report"; readonly dateId: string }
  | {
      readonly kind: "connection";
      readonly relationshipId: string;
      readonly initialTab: DetailTab;
    };

type BootstrapMode = "agent" | "other" | "paste";

function isLaunchableHttpsUrl(url: string | null): url is string {
  if (url === null || url.trim() === "") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !isLocalOrPlaceholderHost(parsed.hostname);
  } catch {
    return false;
  }
}

function formatCompactPrice(amountMinor: number, currency: string): string {
  const full = formatMoney(amountMinor, currency);
  return full.endsWith(".00") ? full.slice(0, -3) : full;
}

function FadingRule() {
  const palette = usePalette();
  return (
    <View aria-hidden style={{ height: 1, marginVertical: SPACE.xs }}>
      <Svg width="100%" height={1} preserveAspectRatio="none" viewBox="0 0 100 1">
        <Defs>
          <LinearGradient id="living-card-rule" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={palette.ink} stopOpacity={0} />
            <Stop offset="0.5" stopColor={palette.ink} stopOpacity={0.14} />
            <Stop offset="1" stopColor={palette.ink} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width={100} height={1} fill="url(#living-card-rule)" />
      </Svg>
    </View>
  );
}

function MutualAvatars({ initial }: { readonly initial: string }) {
  const { scheme, materials } = useTheme();
  const base = {
    minWidth: 46,
    minHeight: 46,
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
          zIndex: 2,
          backgroundColor: materials.glowBlush,
        }}
      >
        <AppText variant="label" color="text">
          {initial}
        </AppText>
      </View>
      <View
        style={{
          ...base,
          marginLeft: -6,
          zIndex: 1,
          backgroundColor: materials.glowMint,
        }}
      >
        <AppText variant="label" color="text">
          Me
        </AppText>
      </View>
    </View>
  );
}

function EditorialDateCard({
  date,
  stage,
}: {
  readonly date: UpcomingDate;
  readonly stage: DateStageView | null;
}) {
  const { day, time } = dateParts(date.startsAt, date.timeZone);
  const ready = stage === null || (!stage.revealed && CHECKIN_STATES.has(stage.dateState));
  const meeting = ready ? (stage?.meeting !== undefined ? stage.meeting : date.meeting) : null;
  const zh = date.currency === "CNY";
  const spyCall =
    meeting !== null && meeting !== undefined && typeof meeting.call === "string"
      ? meeting.call.trim()
      : "";
  const spyReply =
    meeting !== null && meeting !== undefined && typeof meeting.reply === "string"
      ? meeting.reply.trim()
      : "";
  const hasSpyExchange = spyCall !== "" && spyReply !== "";
  const spyNod =
    meeting !== null && meeting !== undefined && typeof meeting.nod === "string"
      ? meeting.nod.trim()
      : "";
  // Legacy invitations without call/reply may show an opener line; spy-craft call-and-response IS the icebreaker.
  const opener = hasSpyExchange
    ? null
    : (meeting?.opener ??
      (ready && stage !== null && date.meeting === undefined
        ? (stage.icebreakerQuestion ?? date.icebreakerQuestion)
        : null));

  const terminalNote =
    stage?.dateState === "SAFETY_HOLD"
      ? DATES_PAGE.safetyHoldLabel
      : stage !== null && TERMINAL_STATES.has(stage.dateState)
        ? DATES_PAGE.cancelledLabel
        : null;

  return (
    <Glass halo radius={30} style={{ padding: SPACE.xxl, gap: SPACE.md }}>
      <AppText variant="subhead" color="textSecondary">
        {day} · {time}
      </AppText>

      <View style={{ gap: SPACE.xs }}>
        <AppText variant="title" heading>
          {date.venueName}
        </AppText>
        <AppText variant="subhead" color="textSecondary">
          {date.venueAddress}
        </AppText>
      </View>

      {meeting ? (
        hasSpyExchange ? (
          <>
            <FadingRule />
            {meeting.role === "reply" ? (
              <View style={{ gap: SPACE.sm }}>
                <View style={{ gap: 2 }}>
                  <AppText variant="footnote" color="textSecondary">
                    {zh ? "先听对方问" : "Listen for"}
                  </AppText>
                  <AppText variant="body" color="textSecondary">
                    “{spyCall}”
                  </AppText>
                </View>
                <View style={{ gap: 2 }}>
                  <AppText variant="footnote" color="textSecondary">
                    {zh ? "你接暗号" : "You reply"}
                  </AppText>
                  <AppText variant="subtitle" heading>
                    “{spyReply}”
                  </AppText>
                </View>
              </View>
            ) : (
              <View style={{ gap: SPACE.sm }}>
                <View style={{ gap: 2 }}>
                  <AppText variant="footnote" color="textSecondary">
                    {zh ? "你先开口问" : "You ask"}
                  </AppText>
                  <AppText variant="subtitle" heading>
                    “{spyCall}”
                  </AppText>
                </View>
                <View style={{ gap: 2 }}>
                  <AppText variant="footnote" color="textSecondary">
                    {zh ? "听对方接" : "Listen for"}
                  </AppText>
                  <AppText variant="body" color="textSecondary">
                    “{spyReply}”
                  </AppText>
                </View>
              </View>
            )}
            {spyNod !== "" ? (
              <AppText variant="footnote" color="textSecondary">
                {zh ? `暗号彩蛋 · ${spyNod}` : `Nod to ${spyNod}`}
              </AppText>
            ) : null}
            <AppText variant="body" color="textSecondary">
              {meeting.tip}
            </AppText>
          </>
        ) : (
          <>
            <FadingRule />
            <View style={{ gap: SPACE.xs }}>
              <AppText variant="footnote" color="textSecondary">
                {zh ? "见面暗号" : "Your shared phrase"}
              </AppText>
              <AppText variant="subtitle" heading>
                {meeting.phrase}
              </AppText>
            </View>
            <AppText variant="body" color="textSecondary">
              {meeting.tip}
            </AppText>
          </>
        )
      ) : null}
      {opener ? (
        <AppText variant="footnote" color="textSecondary">
          “{opener}”
        </AppText>
      ) : null}

      {terminalNote !== null ? (
        <AppText variant="footnote" color="textSecondary">
          {terminalNote}
        </AppText>
      ) : null}
    </Glass>
  );
}

/**
 * Pure Single-Screen Native 3-Stage Shell (zero 3D orbs, zero tab bar, zero scrolling):
 * - Stage 1 (`bootstrap`): "Let your AI introduce you." / "Connect my AI" + "Other ways to connect"
 * - Stage 2 (`seeking`): pure buttonless Personal Aura canvas ("Your AI is ready." / "Go live your life. We'll take it from here.")
 * - Stage 3 (`date`): Editorial Date Card over a 64-pair harmonic Duo-Blend Aura.
 */
export function LivingCardScreen({
  home,
  api,
  session,
  routeTab,
  onRouteHandled,
  notificationStatus,
  onEnableNotifications,
  pauseBusy,
  pauseError,
  onPauseChange,
  onRefresh,
  onSignOut,
}: {
  readonly home: Home;
  readonly api: Api;
  readonly session: Session;
  readonly routeTab: Tab;
  readonly onRouteHandled: () => void;
  readonly getNow: () => Date;
  readonly notificationStatus: NotificationStatus;
  readonly onOpenNotificationPrimer?: () => void;
  readonly onEnableNotifications: () => void;
  readonly pauseBusy: boolean;
  readonly pauseError: string | null;
  readonly onPauseChange: (paused: boolean) => void;
  readonly onRefresh: () => void;
  readonly onSignOut: () => void;
}) {
  const date = home.upcoming;
  const pendingFeedback = home.pendingFeedback ?? null;
  const { setPairedAura } = useTheme();

  const [modal, setModal] = useState<ActiveModal>({ kind: "none" });
  const [bootstrapMode, setBootstrapMode] = useState<BootstrapMode>("agent");
  const [promptCopied, setPromptCopied] = useState(false);
  const [pastedAiJson, setPastedAiJson] = useState("");

  // Authenticated 1-line AI pairing state for Stage 1 Bootstrap
  const [pair, setPair] = useState<AgentPairStart>({
    pairCode: "K9M4X2",
    expiresAt: "2026-12-31T23:59:59Z",
    command:
      "Read https://api.meetserendip.com/v1/agent/skill.md?pair_code=K9M4X2 and onboard me to Serendip",
  });
  const [pairCopied, setPairCopied] = useState(false);

  // Date stage & inline post-date reflection state
  const [stageState, setStageState] = useState<DateStageView | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [postDateEnergy, setPostDateEnergy] = useState<PostDateEnergy | undefined>(undefined);
  const [postDateSpark, setPostDateSpark] = useState<boolean | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actionLockRef = useRef(false);

  const stage =
    stageState !== null && date !== null && stageState.dateId === date.id ? stageState : null;
  const dateId = date?.id ?? null;

  const refreshStage = useCallback(async () => {
    if (dateId === null || api.getDateStage === undefined) return;
    try {
      const res = await api.getDateStage(session, dateId);
      setStageState(res);
    } catch {
      // Keep card usable if stage enrichment transiently fails.
    }
  }, [api, dateId, session]);

  useEffect(() => {
    let active = true;
    if (dateId === null || api.getDateStage === undefined) return;
    void api
      .getDateStage(session, dateId)
      .then((res) => {
        if (active) {
          setStageState(res);
          setCheckoutUrl(null);
        }
      })
      .catch(() => {
        if (active) setError("Couldn't sync the latest date status. Please try again.");
      });
    return () => {
      active = false;
    };
  }, [api, dateId, session]);

  // Determine active card stage
  const stageInFeedback =
    stage !== null && (stage.revealed || FEEDBACK_READY_STATES.has(stage.dateState));
  const activeFeedbackTarget =
    date !== null && stageInFeedback
      ? {
          dateId: date.id,
          venueName: date.venueName,
          endsAt: stage.endsAt ?? date.endsAt ?? date.startsAt,
        }
      : date === null && pendingFeedback !== null
        ? pendingFeedback
        : null;

  type CardStage = "date" | "feedback" | "connection" | "seeking" | "bootstrap";
  const cardStage: CardStage =
    activeFeedbackTarget !== null
      ? "feedback"
      : date !== null
        ? "date"
        : home.relationships.length > 0
          ? "connection"
          : home.state === "matching" && home.me.profileApproved !== false
            ? "seeking"
            : "bootstrap";

  // Harmonically blend the two matched souls' curated atmospheres while a Date Card is active.
  const activePairedAura =
    cardStage === "date" &&
    date !== null &&
    (stage === null || !TERMINAL_STATES.has(stage.dateState))
      ? stage?.pairedAura !== undefined
        ? stage.pairedAura
        : (date.pairedAura ?? null)
      : null;

  useEffect(() => {
    setPairedAura(activePairedAura);
    return () => {
      setPairedAura(null);
    };
  }, [activePairedAura, setPairedAura]);

  // Start & poll live agent pairing in Stage 1 Bootstrap so phone-signed-in users
  // can connect their AI in 1 line and glide straight into Stage 2 with zero forms.
  useEffect(() => {
    if (cardStage !== "bootstrap" || api.startAgentPair === undefined) return;
    let active = true;
    void api
      .startAgentPair(session)
      .then((started) => {
        if (active && started.pairCode !== "") {
          setPair(started);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, cardStage, session]);

  useEffect(() => {
    if (cardStage !== "bootstrap" || api.pollAgentPair === undefined || pair.pairCode === "") {
      return;
    }
    let active = true;
    const timer = setInterval(() => {
      if (!active || api.pollAgentPair === undefined) return;
      void api
        .pollAgentPair(pair.pairCode, session)
        .then((res) => {
          if (active && res.status === "completed") {
            onRefresh();
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, cardStage, onRefresh, pair.pairCode, session]);

  // Honor incoming deep links (`serendip://me`, `serendip://relationships`, `serendip://dates`)
  const deepLinkModal: ActiveModal | null =
    routeTab === "me"
      ? { kind: "settings" }
      : routeTab === "relationships" && home.relationships[0] !== undefined
        ? {
            kind: "connection",
            relationshipId: home.relationships[0].id,
            initialTab: "contact",
          }
        : null;

  const effectiveModal: ActiveModal =
    modal.kind !== "none" ? modal : (deepLinkModal ?? { kind: "none" });

  // Live 2.5s multi-device sync poll during active Seeking or non-terminal Date states
  const shouldLiveSync =
    effectiveModal.kind === "none" &&
    !busy &&
    ((cardStage === "seeking" && !home.me.matchingPaused) ||
      (cardStage === "date" &&
        date !== null &&
        (stage === null || !TERMINAL_STATES.has(stage.dateState))));

  useEffect(() => {
    if (!shouldLiveSync) return;
    let active = true;
    let inFlight = false;
    const pollSync = async () => {
      inFlight = true;
      try {
        if (dateId !== null) {
          await refreshStage();
        }
        onRefresh();
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => {
      if (!active || inFlight || actionLockRef.current) return;
      if (AppState.currentState === "background" || AppState.currentState === "inactive") {
        return;
      }
      void pollSync();
    }, 2_500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [dateId, onRefresh, refreshStage, shouldLiveSync]);

  const closeActiveModal = useCallback(() => {
    setModal({ kind: "none" });
    if (routeTab !== "ai") {
      onRouteHandled();
    }
  }, [onRouteHandled, routeTab]);

  const runAction = async (fn: () => Promise<void>) => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch {
      setError("That action didn't go through. Please try again.");
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleBootstrapPasteSubmit = async () => {
    const trimmed = pastedAiJson.trim();
    if (trimmed === "") return;
    await runAction(async () => {
      if (api.completeAgentPairWithPayload !== undefined && pair.pairCode !== "") {
        await api.completeAgentPairWithPayload(pair.pairCode, trimmed, "web-ai");
      } else if (api.importExternalPortrait !== undefined) {
        await api.importExternalPortrait(session, trimmed, "other");
        await api.approveProfile?.(session);
      }
      setPastedAiJson("");
      setBootstrapMode("agent");
      onRefresh();
    });
  };

  const ambientMode =
    cardStage === "date" || cardStage === "feedback"
      ? "invite"
      : cardStage === "connection"
        ? "connections"
        : cardStage === "bootstrap"
          ? "signIn"
          : "ai";

  const showAcceptDecline =
    date !== null &&
    stage !== null &&
    stage.invitationStatus === "awaiting_you" &&
    stage.dateState === "INVITED";

  const showPayStep =
    date !== null &&
    stage !== null &&
    PAY_OPEN_STATES.has(stage.dateState) &&
    stage.orderState !== "PAID" &&
    stage.invitationStatus !== "declined" &&
    stage.invitationStatus !== "closed";

  const showCheckin =
    date !== null &&
    stage !== null &&
    !stage.revealed &&
    !FEEDBACK_READY_STATES.has(stage.dateState) &&
    CHECKIN_STATES.has(stage.dateState);

  const primaryConnection = home.relationships[0];
  const selectedConnection: Relationship | undefined =
    effectiveModal.kind === "connection"
      ? (home.relationships.find((r) => r.id === effectiveModal.relationshipId) ??
        primaryConnection)
      : undefined;

  const activeReportDateId =
    date?.id ?? activeFeedbackTarget?.dateId ?? primaryConnection?.dateId ?? null;

  const seekingSubtitle = home.me.matchingPaused
    ? LIVING_CARD.pausedSubtitle
    : (home.schedulingMissing?.length ?? 0) > 0
      ? LIVING_CARD.seekingSchedulingMissingSubtitle
      : LIVING_CARD.seekingSubtitle;

  return (
    <Screen ambient={ambientMode} withTabBar={false} locked>
      {/* Pure Minimal Top Header: quiet `serendip.` wordmark + single `•••` account trigger */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <BrandMark />
        <IconButton
          icon="more"
          label={LIVING_CARD.accountButton}
          onPress={() => {
            setModal({ kind: "settings" });
          }}
        />
      </View>

      {/* CENTERPIECE: ONE CALM VIEWPORT-LOCKED SCENE */}
      <View style={{ gap: SPACE.lg }}>
        {error === null ? null : <Banner message={error} tone="error" />}

        {cardStage === "bootstrap" ? (
          <View style={{ alignItems: "center", gap: SPACE.sm, paddingHorizontal: SPACE.md }}>
            <AppText variant="largeTitle" align="center" heading>
              {LIVING_CARD.bootstrapHeadline}
            </AppText>
            <AppText variant="body" color="textSecondary" align="center">
              {LIVING_CARD.bootstrapSubtitle}
            </AppText>
          </View>
        ) : null}

        {cardStage === "seeking" ? (
          <View style={{ alignItems: "center", gap: SPACE.sm, paddingHorizontal: SPACE.md }}>
            <AppText variant="title" align="center" heading>
              {LIVING_CARD.seekingHeadline}
            </AppText>
            <AppText variant="subhead" color="textSecondary" align="center">
              {seekingSubtitle}
            </AppText>
          </View>
        ) : null}

        {cardStage === "date" && date !== null ? (
          <EditorialDateCard date={date} stage={stage} />
        ) : null}

        {cardStage === "feedback" && activeFeedbackTarget !== null ? (
          <Glass halo radius={30} style={{ padding: SPACE.xxl, gap: SPACE.lg }}>
            <View style={{ gap: SPACE.xs }}>
              <AppText variant="subhead" color="textSecondary">
                {activeFeedbackTarget.venueName}
              </AppText>
              <AppText variant="title" heading>
                {LIVING_CARD.postDateQuestion}
              </AppText>
            </View>

            <View style={{ gap: SPACE.sm }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
                {DATES_PAGE.feedbackEnergyOptions.map((option) => (
                  <Chip
                    key={option.id}
                    label={option.label}
                    selected={postDateEnergy === option.id}
                    disabled={busy}
                    onPress={() => {
                      setPostDateEnergy((prev) => (prev === option.id ? undefined : option.id));
                    }}
                  />
                ))}
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                <Chip
                  label={DATES_PAGE.feedbackSparkLabel}
                  multi
                  selected={postDateSpark === true}
                  disabled={busy}
                  onPress={() => {
                    setPostDateSpark((prev) => (prev === true ? undefined : true));
                  }}
                />
              </View>
            </View>
          </Glass>
        ) : null}

        {cardStage === "connection" && primaryConnection !== undefined ? (
          <Glass halo radius={30} style={{ padding: SPACE.xxl, gap: SPACE.lg }}>
            <AppText variant="subhead" color="textSecondary" heading>
              {LIVING_CARD.connectionBadge}
            </AppText>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE.md }}>
              <MutualAvatars initial={primaryConnection.sharedName.trim().slice(0, 1) || "M"} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="title">{primaryConnection.sharedName}</AppText>
                <AppText variant="footnote" color="textSecondary">
                  {RELATIONSHIPS_PAGE.metOn(formatDay(primaryConnection.metOn))}
                </AppText>
              </View>
            </View>
            <FadingRule />
            <View style={{ gap: SPACE.sm }}>
              <Button
                label={LIVING_CARD.connectionSwapCta}
                spokenLabel={`${LIVING_CARD.connectionSwapCta}: ${primaryConnection.sharedName}`}
                trailing="arrow"
                onPress={() => {
                  setModal({
                    kind: "connection",
                    relationshipId: primaryConnection.id,
                    initialTab: "contact",
                  });
                }}
              />
              <Button
                label={LIVING_CARD.connectionChatCta}
                spokenLabel={`${LIVING_CARD.connectionChatCta}: ${primaryConnection.sharedName}`}
                variant="secondary"
                onPress={() => {
                  setModal({
                    kind: "connection",
                    relationshipId: primaryConnection.id,
                    initialTab: "chat",
                  });
                }}
              />
            </View>
          </Glass>
        ) : null}
      </View>

      {/* BOTTOM ACTION ZONE: FITS CLEANLY INSIDE SINGLE LOCKED VIEWPORT (EMPTY IN STAGE 2 SEEKING) */}
      <View style={{ gap: SPACE.xs }}>
        {cardStage === "bootstrap" ? (
          bootstrapMode === "agent" ? (
            <View style={{ gap: SPACE.sm }}>
              <View style={{ alignItems: "center", gap: SPACE.xs, paddingBottom: SPACE.xs }}>
                <AppText variant="latin" color="textSecondary" align="center">
                  {formatPairCode(pair.pairCode)}
                </AppText>
                <AppText variant="footnote" color="textSecondary" align="center" live="polite">
                  {pairCopied ? LIVING_CARD.bootstrapCommandCopied : SIGN_IN.agentPairHint}
                </AppText>
              </View>
              <Button
                label={LIVING_CARD.bootstrapCopyCommand}
                trailing="arrow"
                disabled={busy}
                onPress={() => {
                  void copyOrShareCommand(pair.command).then(() => {
                    setPairCopied(true);
                  });
                }}
              />
              <View style={{ alignItems: "center" }}>
                <Button
                  label={SIGN_IN.otherWays}
                  variant="plain"
                  disabled={busy}
                  onPress={() => {
                    setError(null);
                    setBootstrapMode("other");
                  }}
                />
              </View>
            </View>
          ) : bootstrapMode === "other" ? (
            <Glass raised radius={RADIUS.xl} style={{ padding: SPACE.xl, gap: SPACE.sm }}>
              <Button
                label={SIGN_IN.pasteAiToggle}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setError(null);
                  setBootstrapMode("paste");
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
                  label={SIGN_IN.backToPrimary}
                  variant="plain"
                  disabled={busy}
                  onPress={() => {
                    setError(null);
                    setBootstrapMode("agent");
                  }}
                />
                {api.completeSandboxAgentPair !== undefined ? (
                  <Button
                    label={SIGN_IN.simulateAgentDone}
                    variant="plain"
                    disabled={busy}
                    onPress={() => {
                      void runAction(async () => {
                        if (api.completeSandboxAgentPair !== undefined) {
                          await api.completeSandboxAgentPair(pair.pairCode, session);
                          onRefresh();
                        }
                      });
                    }}
                  />
                ) : null}
              </View>
            </Glass>
          ) : (
            <Glass raised radius={RADIUS.xl} style={{ padding: SPACE.xl, gap: SPACE.md }}>
              <Button
                label={SIGN_IN.copyAiPrompt}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  void copyOrShareCommand(AI_WEB_PROMPT).then(() => {
                    setPromptCopied(true);
                  });
                }}
              />
              {promptCopied ? (
                <AppText variant="footnote" color="textSecondary" live="polite">
                  {SIGN_IN.aiPromptCopied}
                </AppText>
              ) : null}
              <TextField
                label={SIGN_IN.pasteAiLabel}
                placeholder={SIGN_IN.pasteAiPlaceholder}
                value={pastedAiJson}
                onChangeText={(next) => {
                  setError(null);
                  setPastedAiJson(next);
                }}
                editable={!busy}
                maxLength={8000}
              />
              <Button
                label={SIGN_IN.pasteAiSubmit}
                trailing="arrow"
                disabled={busy || pastedAiJson.trim() === ""}
                onPress={() => {
                  void handleBootstrapPasteSubmit();
                }}
              />
              <View style={{ alignItems: "center" }}>
                <Button
                  label={SIGN_IN.backToPrimary}
                  variant="plain"
                  disabled={busy}
                  onPress={() => {
                    setError(null);
                    setBootstrapMode("agent");
                  }}
                />
              </View>
            </Glass>
          )
        ) : null}

        {cardStage === "date" && date !== null ? (
          <View style={{ gap: SPACE.xs }}>
            {showAcceptDecline ? (
              <>
                <Button
                  label={LIVING_CARD.acceptCta}
                  trailing="arrow"
                  disabled={busy || api.acceptDate === undefined}
                  onPress={() => {
                    void runAction(async () => {
                      if (api.acceptDate !== undefined) {
                        setStageState(await api.acceptDate(session, date.id));
                      }
                    });
                  }}
                />
                <View style={{ alignItems: "center" }}>
                  <Button
                    label={LIVING_CARD.skipCta}
                    variant="plain"
                    disabled={busy || api.declineDate === undefined}
                    onPress={() => {
                      void runAction(async () => {
                        if (api.declineDate !== undefined) {
                          setStageState(await api.declineDate(session, date.id));
                          onRefresh();
                        }
                      });
                    }}
                  />
                </View>
              </>
            ) : null}

            {showPayStep ? (
              <>
                <Button
                  label={
                    !stage.paidBookingEnabled
                      ? DATES_PAGE.freeConfirm
                      : `${LIVING_CARD.lockSeatPrefix} · ${formatCompactPrice(date.amountMinor, date.currency)}`
                  }
                  trailing="arrow"
                  disabled={busy || api.createPayment === undefined}
                  onPress={() => {
                    void runAction(async () => {
                      if (api.createPayment !== undefined) {
                        const res = await api.createPayment(session, date.id);
                        if (isLaunchableHttpsUrl(res.checkoutUrl)) {
                          setCheckoutUrl(res.checkoutUrl);
                          await Linking.openURL(res.checkoutUrl).catch(() => undefined);
                        } else if (api.completeSandboxPayment !== undefined) {
                          await api.completeSandboxPayment(session, date.id);
                        }
                        await refreshStage();
                        onRefresh();
                      }
                    });
                  }}
                />
                {checkoutUrl !== null && isLaunchableHttpsUrl(checkoutUrl) ? (
                  <View style={{ alignItems: "center" }}>
                    <Button
                      label={DATES_PAGE.openCheckout}
                      variant="plain"
                      disabled={busy}
                      onPress={() => {
                        void Linking.openURL(checkoutUrl).catch(() => {
                          setError("Couldn't open checkout page. Please try again.");
                        });
                      }}
                    />
                  </View>
                ) : null}
              </>
            ) : null}

            {showCheckin ? (
              <>
                {stage.myCheckedIn ? (
                  <AppText variant="subhead" color="textSecondary" align="center" live="polite">
                    Checked in · Waiting on arrival…
                  </AppText>
                ) : null}
                <Button
                  label={LIVING_CARD.arrivedCheckinCta}
                  trailing="arrow"
                  disabled={busy}
                  onPress={() => {
                    setModal({ kind: "checkin" });
                  }}
                />
              </>
            ) : null}

            {!showAcceptDecline &&
            !showPayStep &&
            !showCheckin &&
            stage !== null &&
            !TERMINAL_STATES.has(stage.dateState) ? (
              <AppText variant="subhead" color="textSecondary" align="center" live="polite">
                {stage.invitationStatus === "accepted" && stage.dateState === "INVITED"
                  ? "Accepted · Waiting for mutual reply…"
                  : stage.orderState === "PAID"
                    ? "Spot reserved · Confirming table…"
                    : ""}
              </AppText>
            ) : null}
          </View>
        ) : null}

        {cardStage === "feedback" && activeFeedbackTarget !== null ? (
          <View style={{ gap: SPACE.xs }}>
            <Button
              label={LIVING_CARD.wantToMeetAgainCta}
              trailing="arrow"
              disabled={busy || api.submitFeedback === undefined}
              onPress={() => {
                void runAction(async () => {
                  if (api.submitFeedback !== undefined) {
                    await api.submitFeedback(session, activeFeedbackTarget.dateId, {
                      feltSafe: true,
                      comfort: 5,
                      wantsToContinue: true,
                      decision: "yes",
                      ...(postDateEnergy === undefined ? {} : { energyAfter: postDateEnergy }),
                      ...(postDateSpark === undefined
                        ? {}
                        : { feltUnexpectedSpark: postDateSpark }),
                    });
                    onRefresh();
                  }
                });
              }}
            />
            <View style={{ alignItems: "center" }}>
              <Button
                label={LIVING_CARD.doNotContinueCta}
                variant="plain"
                disabled={busy || api.submitFeedback === undefined}
                onPress={() => {
                  void runAction(async () => {
                    if (api.submitFeedback !== undefined) {
                      await api.submitFeedback(session, activeFeedbackTarget.dateId, {
                        feltSafe: true,
                        comfort: 3,
                        wantsToContinue: false,
                        decision: "no",
                        ...(postDateEnergy === undefined ? {} : { energyAfter: postDateEnergy }),
                        ...(postDateSpark === undefined
                          ? {}
                          : { feltUnexpectedSpark: postDateSpark }),
                      });
                      onRefresh();
                    }
                  });
                }}
              />
            </View>
          </View>
        ) : null}

        {cardStage === "connection" && primaryConnection !== undefined ? (
          <View style={{ alignItems: "center" }}>
            <Button
              label={RELATIONSHIPS_PAGE.block}
              spokenLabel={`${RELATIONSHIPS_PAGE.block}: ${primaryConnection.sharedName}`}
              variant="plain"
              onPress={() => {
                setModal({
                  kind: "report",
                  dateId: primaryConnection.dateId ?? primaryConnection.id,
                });
              }}
            />
          </View>
        ) : null}
      </View>

      {/* SINGLE UNIFIED MODAL LAYER (never stacks two iOS UIKit Modals simultaneously!) */}
      <Sheet
        visible={effectiveModal.kind === "settings"}
        title={LIVING_CARD.settingsTitle}
        subtitle={LIVING_CARD.settingsSubtitle}
        onClose={closeActiveModal}
      >
        {cardStage === "date" &&
        date !== null &&
        stage !== null &&
        (showCheckin || PAY_OPEN_STATES.has(stage.dateState)) &&
        api.cancelDate !== undefined ? (
          <Button
            label={DATES_PAGE.cancelDate}
            variant="plain"
            disabled={busy}
            onPress={() => {
              void runAction(async () => {
                if (!api.cancelDate) return;
                await api.cancelDate(session, date.id);
                closeActiveModal();
                onRefresh();
              });
            }}
          />
        ) : null}
        <MeScreen
          inSheet
          me={home.me}
          api={api}
          session={session}
          onRefresh={onRefresh}
          notificationStatus={notificationStatus}
          onEnableNotifications={onEnableNotifications}
          onOpenSettings={() => void Linking.openSettings().catch(() => undefined)}
          pauseBusy={pauseBusy}
          pauseError={pauseError}
          onPauseChange={onPauseChange}
          onSignOut={() => {
            closeActiveModal();
            onSignOut();
          }}
          {...(cardStage === "seeking" && api.simulateSandboxStep !== undefined
            ? {
                onPreviewDateCard: () => {
                  void runAction(async () => {
                    if (api.simulateSandboxStep !== undefined) {
                      await api.simulateSandboxStep(session, "generate_match");
                      closeActiveModal();
                      onRefresh();
                    }
                  });
                },
              }
            : {})}
          {...(activeReportDateId === null
            ? {}
            : {
                onReportActiveDate: () => {
                  setModal({ kind: "report", dateId: activeReportDateId });
                },
              })}
          onOpenSubSheet={(target) => {
            setModal({ kind: "sub", sheet: target, fromSettings: true });
          }}
        />
      </Sheet>

      <ExternalAiImportSheet
        visible={effectiveModal.kind === "sub" && effectiveModal.sheet === "byoAi"}
        api={api}
        session={session}
        verification={home.me.verification}
        onClose={() => {
          if (effectiveModal.kind === "sub" && effectiveModal.fromSettings) {
            setModal({ kind: "settings" });
          } else {
            closeActiveModal();
          }
        }}
        onOpenProfileEditor={() => {
          setModal({ kind: "sub", sheet: "profile", fromSettings: false });
        }}
        onOpenVerify={() => {
          setModal({ kind: "sub", sheet: "verify", fromSettings: false });
        }}
        onApproved={onRefresh}
      />

      <ProfileSheet
        visible={effectiveModal.kind === "sub" && effectiveModal.sheet === "profile"}
        api={api}
        session={session}
        onClose={() => {
          if (effectiveModal.kind === "sub" && effectiveModal.fromSettings) {
            setModal({ kind: "settings" });
          } else {
            closeActiveModal();
          }
          onRefresh();
        }}
        onApproved={() => {
          closeActiveModal();
          onRefresh();
        }}
      />

      <VerifySheet
        visible={effectiveModal.kind === "sub" && effectiveModal.sheet === "verify"}
        verification={home.me.verification}
        api={api}
        session={session}
        onClose={() => {
          if (effectiveModal.kind === "sub" && effectiveModal.fromSettings) {
            setModal({ kind: "settings" });
          } else {
            closeActiveModal();
          }
        }}
        onVerified={onRefresh}
      />

      <DeckSheet
        visible={effectiveModal.kind === "sub" && effectiveModal.sheet === "deck"}
        api={api}
        session={session}
        onClose={() => {
          setModal({ kind: "settings" });
        }}
      />

      <PrivacySheet
        visible={effectiveModal.kind === "sub" && effectiveModal.sheet === "privacy"}
        api={api}
        session={session}
        onClose={() => {
          setModal({ kind: "settings" });
        }}
        onSignedOutAfterDelete={() => {
          closeActiveModal();
          onSignOut();
        }}
      />

      <ResumeSheet
        visible={effectiveModal.kind === "sub" && effectiveModal.sheet === "resume"}
        api={api}
        session={session}
        onClose={() => {
          setModal({ kind: "settings" });
        }}
        onResumed={onRefresh}
      />

      <ReportsSheet
        visible={effectiveModal.kind === "sub" && effectiveModal.sheet === "reports"}
        api={api}
        session={session}
        onClose={() => {
          setModal({ kind: "settings" });
        }}
      />

      <InterviewSheet
        visible={effectiveModal.kind === "interview"}
        mode="text"
        api={api}
        session={session}
        onClose={() => {
          closeActiveModal();
          onRefresh();
        }}
        onOpenProfile={() => {
          setModal({ kind: "sub", sheet: "profile", fromSettings: false });
        }}
      />

      {date !== null && stage !== null ? (
        <CheckinSheet
          visible={effectiveModal.kind === "checkin"}
          dateId={date.id}
          venueName={date.venueName}
          stage={stage}
          api={api}
          session={session}
          onClose={closeActiveModal}
          onUpdated={(next) => {
            setStageState(next);
            onRefresh();
          }}
        />
      ) : null}

      {effectiveModal.kind === "feedback" ? (
        <FeedbackSheet
          visible
          dateId={effectiveModal.dateId}
          venueName={effectiveModal.venueName}
          api={api}
          session={session}
          onClose={closeActiveModal}
          onResult={() => {
            closeActiveModal();
            onRefresh();
          }}
        />
      ) : null}

      {effectiveModal.kind === "report" ? (
        <ReportSheet
          visible
          dateId={effectiveModal.dateId}
          api={api}
          session={session}
          onClose={closeActiveModal}
          onSubmitted={() => {
            void refreshStage();
            onRefresh();
          }}
        />
      ) : null}

      {effectiveModal.kind === "connection" && selectedConnection !== undefined ? (
        <Sheet
          visible
          title={selectedConnection.sharedName}
          subtitle={LIVING_CARD.connectionBadge}
          onClose={closeActiveModal}
        >
          <RelationshipDetailScreen
            inSheet
            initialTab={effectiveModal.initialTab}
            relationship={selectedConnection}
            api={api}
            session={session}
            onBack={closeActiveModal}
            onEnded={() => {
              closeActiveModal();
              onRefresh();
            }}
          />
        </Sheet>
      ) : null}
    </Screen>
  );
}
