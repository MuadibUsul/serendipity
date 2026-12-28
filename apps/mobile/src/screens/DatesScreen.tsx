import { RADIUS, SPACE } from "@serendipity/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { isLocalOrPlaceholderHost } from "../api/http";
import type { Api, CancelResult, DateStageView, Home, UpcomingDate } from "../api/types";
import { COMMON, DATES_PAGE } from "../copy";
import {
  dateParts,
  daysUntil,
  feedbackDeadlineIso,
  formatMoney,
  formatRemainingTime,
} from "../format";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Badge } from "../ui/Badge";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Glass } from "../ui/Glass";
import { Illustration } from "../ui/Illustration";
import { EmptyState, Screen } from "../ui/Screen";
import { useMaterials, usePalette } from "../ui/theme";
import { CheckinSheet } from "./CheckinSheet";
import { FeedbackSheet } from "./FeedbackSheet";
import { ReportSheet } from "./ReportSheet";

/** A hairline that fades out at both ends. Decorative. */
function FadingRule() {
  const palette = usePalette();
  return (
    <View aria-hidden style={{ height: 1, marginVertical: SPACE.sm }}>
      <Svg width="100%" height={1} preserveAspectRatio="none" viewBox="0 0 100 1">
        <Defs>
          <LinearGradient id="invitation-rule" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={palette.ink} stopOpacity={0} />
            <Stop offset="0.5" stopColor={palette.ink} stopOpacity={0.14} />
            <Stop offset="1" stopColor={palette.ink} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width={100} height={1} fill="url(#invitation-rule)" />
      </Svg>
    </View>
  );
}

/**
 * Pure Swiss-grid Liquid Glass invitation card:
 * date + countdown, oversized ultra-light time, venue, AA share and cancel rule.
 */
function Invitation({ date, now }: { readonly date: UpcomingDate; readonly now: Date }) {
  const { day, time } = dateParts(date.startsAt, date.timeZone);
  const days = daysUntil(date.startsAt, date.timeZone, now);
  const price = formatMoney(date.amountMinor, date.currency);
  const materials = useMaterials();
  return (
    <Glass halo radius={30} style={{ padding: SPACE.xxl, gap: SPACE.xs }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE.sm,
        }}
      >
        <AppText variant="subtitle" color="textSecondary">
          {day}
        </AppText>
        <View
          style={{
            backgroundColor: materials.accentFill,
            borderRadius: RADIUS.pill,
            paddingHorizontal: SPACE.md,
            paddingVertical: SPACE.xs,
          }}
        >
          <AppText variant="footnote" color="accentText">
            {DATES_PAGE.countdown(days)}
          </AppText>
        </View>
      </View>

      <View accessible aria-label={`${DATES_PAGE.when}: ${day} ${time}`}>
        <AppText variant="numeral">{time}</AppText>
      </View>

      <View
        accessible
        aria-label={`${DATES_PAGE.where}: ${date.venueName}, ${date.venueAddress}`}
        style={{ gap: SPACE.xs, marginTop: SPACE.md }}
      >
        <AppText variant="headline">{date.venueName}</AppText>
        <AppText variant="subhead" color="textSecondary">
          {date.venueAddress}
        </AppText>
      </View>

      <View style={{ marginVertical: SPACE.md }}>
        <FadingRule />
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: SPACE.lg,
        }}
      >
        <View
          accessible
          aria-label={`${DATES_PAGE.pkg}: ${date.packageName}`}
          style={{ flex: 1, gap: SPACE.xs }}
        >
          <AppText variant="footnote" color="textSecondary">
            {DATES_PAGE.pkg}
          </AppText>
          <AppText variant="label">{date.packageName}</AppText>
        </View>
        <View
          accessible
          aria-label={`${DATES_PAGE.yourShare}: ${price}`}
          style={{ gap: SPACE.xs, alignItems: "flex-end" }}
        >
          <AppText variant="footnote" color="textSecondary">
            {DATES_PAGE.yourShare}
          </AppText>
          <AppText variant="amount">{price}</AppText>
        </View>
      </View>

      <View
        accessible
        aria-label={`${DATES_PAGE.cancelRule}: ${date.cancelRule}`}
        style={{ marginTop: SPACE.sm }}
      >
        <AppText variant="footnote" color="textSecondary">
          {date.cancelRule}
        </AppText>
      </View>
    </Glass>
  );
}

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

const ACTIVE_PRE_DATE_STATES: ReadonlySet<string> = new Set([
  "BOTH_ACCEPTED",
  "PAYMENT_PENDING",
  "BOTH_PAID",
  "VENUE_RESERVED",
  "CONFIRMED",
  "CHECKIN_PARTIAL",
]);

const NON_CANCELLABLE_STATES: ReadonlySet<string> = new Set([
  "BOTH_CHECKED_IN",
  "REVEALED",
  "COMPLETED",
  "POST_DATE_FEEDBACK",
  "ENDED",
  "CLOSED",
  "EXPIRED",
  "CANCELLED_BEFORE_PAYMENT",
  "CANCELLED_REFUND_PENDING",
  "REFUND_SETTLED",
  "NO_SHOW_UNDER_REVIEW",
  "SAFETY_HOLD",
  "VENUE_UNAVAILABLE",
  "PARTIAL_REFUND",
  "DISPUTED",
]);

function isLaunchableHttpsUrl(url: string | null): url is string {
  if (url === null || url.trim() === "") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !isLocalOrPlaceholderHost(parsed.hostname);
  } catch {
    return false;
  }
}

export interface DateStagePresentation {
  readonly badge: string;
  readonly tone: "accent" | "neutral";
  readonly banner?: {
    readonly message: string;
    readonly tone: "info" | "success" | "error";
  };
}

/**
 * Exhaustive UX presentation mapping across every `DateState` in the date
 * state machine (`INVITED` through `CLOSED`, plus all refund, expiry, and
 * safety-hold side states).
 */
export function describeDateStage(stage: DateStageView, currency = "USD"): DateStagePresentation {
  const refund = stage.refund ?? null;
  const refundSettled =
    stage.dateState === "REFUND_SETTLED" ||
    (refund !== null && refund.state.toUpperCase() === "SETTLED");

  if (stage.dateState === "SAFETY_HOLD") {
    return {
      badge: DATES_PAGE.safetyHoldLabel,
      tone: "neutral",
      banner: {
        message: "This date is paused while our trust team reviews an active report.",
        tone: "error",
      },
    };
  }

  if (refundSettled && NON_CANCELLABLE_STATES.has(stage.dateState)) {
    const amountText =
      refund !== null && refund.amountMinor > 0
        ? `Your refund of ${formatMoney(refund.amountMinor, currency)} has been returned to your original payment method.`
        : "Your refund has been returned to your original payment method.";
    return {
      badge: DATES_PAGE.refundSettledLabel,
      tone: "neutral",
      banner: { message: amountText, tone: "success" },
    };
  }

  switch (stage.dateState) {
    case "DRAFT":
    case "ELIGIBLE":
      return { badge: DATES_PAGE.preparingLabel, tone: "neutral" };

    case "POST_DATE_FEEDBACK":
      return {
        badge: DATES_PAGE.feedbackOpenLabel,
        tone: "accent",
        banner: { message: DATES_PAGE.feedbackSubtitle, tone: "info" },
      };

    case "COMPLETED":
    case "ENDED":
      return {
        badge: DATES_PAGE.endedLabel,
        tone: "neutral",
        banner: {
          message: "Your date has wrapped up—share a quick reflection to unlock a mutual spark.",
          tone: "info",
        },
      };

    case "REVEALED":
    case "BOTH_CHECKED_IN":
      return { badge: DATES_PAGE.revealedLabel, tone: "accent" };

    case "CHECKIN_PARTIAL":
      return {
        badge: stage.myCheckedIn
          ? DATES_PAGE.checkinPartialLabel
          : DATES_PAGE.checkinWaitingYouLabel,
        tone: "accent",
      };

    case "CONFIRMED":
      return stage.revealed
        ? { badge: DATES_PAGE.revealedLabel, tone: "accent" }
        : { badge: DATES_PAGE.confirmedLabel, tone: "accent" };

    case "BOTH_PAID":
    case "VENUE_RESERVED":
      return {
        badge: DATES_PAGE.venueLockingLabel,
        tone: "accent",
        banner: {
          message:
            "Your spot is reserved—your 6-digit check-in pass will appear as soon as the table locks.",
          tone: "info",
        },
      };

    case "BOTH_ACCEPTED":
    case "PAYMENT_PENDING":
      if (stage.orderState === "PAID") {
        return {
          badge: DATES_PAGE.paidWaitingLabel,
          tone: "accent",
          banner: {
            message: "Your spot is reserved—waiting for final table confirmation.",
            tone: "info",
          },
        };
      }
      return {
        badge: stage.paidBookingEnabled
          ? DATES_PAGE.paymentPendingLabel
          : DATES_PAGE.bothAcceptedFreeLabel,
        tone: "accent",
      };

    case "CANCELLED_REFUND_PENDING":
      return {
        badge: DATES_PAGE.refundPendingLabel,
        tone: "neutral",
        banner: {
          message:
            refund !== null && refund.amountMinor > 0
              ? `Date cancelled—your refund of ${formatMoney(refund.amountMinor, currency)} is on the way.`
              : "Date cancelled—your refund is on the way.",
          tone: "info",
        },
      };

    case "PARTIAL_REFUND":
      return {
        badge: DATES_PAGE.partialRefundLabel,
        tone: "neutral",
        banner: {
          message:
            refund !== null && refund.amountMinor > 0
              ? `Partial refund (${formatMoney(refund.amountMinor, currency)}) processed per cancellation policy.`
              : "Partial refund processed per cancellation policy.",
          tone: "info",
        },
      };

    case "VENUE_UNAVAILABLE":
      return {
        badge: DATES_PAGE.venueUnavailableLabel,
        tone: "neutral",
        banner: {
          message: "The venue was full for this slot—your payment is being refunded 100%.",
          tone: "info",
        },
      };

    case "NO_SHOW_UNDER_REVIEW":
    case "DISPUTED":
      return {
        badge: DATES_PAGE.underReviewLabel,
        tone: "neutral",
        banner: {
          message: "Attendance is currently being verified—your payment remains protected.",
          tone: "info",
        },
      };

    case "EXPIRED":
      return {
        badge: DATES_PAGE.expiredLabel,
        tone: "neutral",
        banner: {
          message: "This invitation expired before confirmation—no charge was made.",
          tone: "info",
        },
      };

    case "CANCELLED_BEFORE_PAYMENT":
    case "CLOSED":
      return {
        badge:
          stage.invitationStatus === "declined"
            ? DATES_PAGE.declinedLabel
            : DATES_PAGE.cancelledLabel,
        tone: "neutral",
      };

    default:
      if (stage.revealed) {
        return { badge: DATES_PAGE.revealedLabel, tone: "accent" };
      }
      if (stage.invitationStatus === "declined") {
        return { badge: DATES_PAGE.declinedLabel, tone: "neutral" };
      }
      if (stage.invitationStatus === "closed") {
        return { badge: DATES_PAGE.cancelledLabel, tone: "neutral" };
      }
      if (stage.invitationStatus === "accepted") {
        return {
          badge: DATES_PAGE.acceptedLabel,
          tone: "accent",
          banner: {
            message: "You accepted—spot reservation opens once both sides confirm.",
            tone: "info",
          },
        };
      }
      return { badge: DATES_PAGE.awaitingLabel, tone: "accent" };
  }
}

/**
 * Keeps a live clock tick every 30s while an active date or deadline is visible,
 * cleaning up its interval immediately on unmount or when inactive.
 */
function useLiveNow(initialNow: Date, getNow: (() => Date) | undefined, active: boolean): Date {
  const [tickCount, setTickCount] = useState(0);
  useEffect(() => {
    if (!active || getNow === undefined) return;
    const timer = setInterval(() => {
      setTickCount((n) => n + 1);
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, [active, getNow]);

  return tickCount >= 0 && getNow !== undefined ? getNow() : initialNow;
}

/** The next invited or booked date, one calm invitation at a time. */
export function DatesScreen({
  home,
  now,
  getNow,
  api,
  session,
  onRefresh,
  onOpenRelationships,
}: {
  readonly home: Home;
  readonly now: Date;
  readonly getNow?: () => Date;
  readonly api?: Api;
  readonly session?: Session;
  readonly onRefresh?: () => void;
  readonly onOpenRelationships?: (() => void) | undefined;
}) {
  const interactive = api !== undefined && session !== undefined;
  const date = home.upcoming;
  const pendingFeedback = home.pendingFeedback ?? null;
  const liveNow = useLiveNow(now, getNow, date !== null || pendingFeedback !== null);

  const [stageState, setStageState] = useState<DateStageView | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [cancelPreview, setCancelPreview] = useState(false);
  const [cancelled, setCancelled] = useState<CancelResult | null>(null);
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actionLockRef = useRef(false);

  const stage =
    stageState !== null && date !== null && stageState.dateId === date.id ? stageState : null;

  const dateId = date?.id ?? null;

  const refreshStage = useCallback(async () => {
    if (!interactive || dateId === null || api.getDateStage === undefined) return;
    try {
      const res = await api.getDateStage(session, dateId);
      setStageState(res);
    } catch {
      // Stage details enrich the invitation card when available.
    }
  }, [api, dateId, interactive, session]);

  useEffect(() => {
    let active = true;
    if (!interactive || dateId === null || api.getDateStage === undefined) return;
    void api
      .getDateStage(session, dateId)
      .then((res) => {
        if (active) {
          setStageState(res);
          setCheckoutUrl(null);
          setCancelPreview(false);
          setCancelled(null);
        }
      })
      .catch(() => {
        if (active) {
          setError("Couldn't sync the latest date status. Please try again.");
        }
      });
    return () => {
      active = false;
    };
  }, [api, dateId, interactive, session]);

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

  if (date === null) {
    if (pendingFeedback !== null) {
      const fbDeadlineIso = feedbackDeadlineIso(pendingFeedback.endsAt);
      const fbRemaining =
        fbDeadlineIso !== null ? formatRemainingTime(fbDeadlineIso, liveNow) : null;
      return (
        <Screen ambient="invite">
          <View style={{ paddingTop: SPACE.sm }}>
            <AppText variant="title" heading>
              {DATES_PAGE.feedbackTitle}
            </AppText>
          </View>
          <Glass halo radius={30} style={{ padding: SPACE.xxl, gap: SPACE.lg }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
              <Badge label={DATES_PAGE.feedbackOpenLabel} tone="accent" />
              {fbRemaining !== null ? (
                <Badge label={DATES_PAGE.feedbackDeadline(fbRemaining)} tone="neutral" />
              ) : null}
            </View>
            <AppText variant="title">{pendingFeedback.venueName}</AppText>
            <AppText variant="subhead" color="textSecondary">
              {DATES_PAGE.feedbackSubtitle}
            </AppText>
            <Button
              label={DATES_PAGE.feedbackTrigger}
              trailing="arrow"
              disabled={!interactive}
              onPress={() => {
                setFeedbackOpen(true);
              }}
            />
            <View style={{ alignItems: "center" }}>
              <Button
                label={DATES_PAGE.help}
                variant="plain"
                disabled={!interactive}
                onPress={() => {
                  setReportOpen(true);
                }}
              />
            </View>
          </Glass>
          {interactive ? (
            <>
              <FeedbackSheet
                visible={feedbackOpen}
                dateId={pendingFeedback.dateId}
                venueName={pendingFeedback.venueName}
                api={api}
                session={session}
                onClose={() => {
                  setFeedbackOpen(false);
                }}
                onResult={(result) => {
                  onRefresh?.();
                  if (result.status === "mutual") {
                    onOpenRelationships?.();
                  }
                }}
              />
              <ReportSheet
                visible={reportOpen}
                dateId={pendingFeedback.dateId}
                api={api}
                session={session}
                onClose={() => {
                  setReportOpen(false);
                }}
                {...(onRefresh === undefined ? {} : { onSubmitted: onRefresh })}
              />
            </>
          ) : null}
        </Screen>
      );
    }

    return (
      <Screen ambient="invite">
        <View style={{ paddingTop: SPACE.sm }}>
          <AppText variant="title" heading>
            {DATES_PAGE.yourDate}
          </AppText>
        </View>
        <EmptyState
          art={<Illustration name="cups" />}
          line={DATES_PAGE.empty}
          hint={DATES_PAGE.emptyHint}
        />
      </Screen>
    );
  }

  const presentation = stage !== null ? describeDateStage(stage, date.currency) : null;

  const answerDeadlineRemaining =
    stage?.answerBy !== undefined &&
    stage.answerBy !== null &&
    stage.dateState === "INVITED" &&
    (stage.invitationStatus === "awaiting_you" || stage.invitationStatus === "accepted")
      ? formatRemainingTime(stage.answerBy, liveNow)
      : null;

  const startsAtMs = Date.parse(date.startsAt);
  const msUntilStart = Number.isFinite(startsAtMs) ? startsAtMs - liveNow.getTime() : NaN;
  const startsSoonRemaining =
    stage !== null &&
    ACTIVE_PRE_DATE_STATES.has(stage.dateState) &&
    Number.isFinite(msUntilStart) &&
    msUntilStart > 0 &&
    msUntilStart <= 48 * 60 * 60 * 1000
      ? formatRemainingTime(date.startsAt, liveNow)
      : null;

  const feedbackEndsAt = pendingFeedback?.endsAt ?? stage?.endsAt ?? null;
  const stageFeedbackDeadlineIso =
    feedbackEndsAt !== null && stage !== null && FEEDBACK_READY_STATES.has(stage.dateState)
      ? feedbackDeadlineIso(feedbackEndsAt)
      : null;
  const stageFeedbackRemaining =
    stageFeedbackDeadlineIso !== null
      ? formatRemainingTime(stageFeedbackDeadlineIso, liveNow)
      : null;

  const showAcceptDecline =
    interactive &&
    stage !== null &&
    stage.invitationStatus === "awaiting_you" &&
    stage.dateState === "INVITED";

  const showPayStep =
    interactive &&
    stage !== null &&
    PAY_OPEN_STATES.has(stage.dateState) &&
    stage.orderState !== "PAID" &&
    stage.invitationStatus !== "declined" &&
    stage.invitationStatus !== "closed";

  const showCheckin =
    interactive &&
    stage !== null &&
    !FEEDBACK_READY_STATES.has(stage.dateState) &&
    (stage.revealed || CHECKIN_STATES.has(stage.dateState));

  const showFeedbackTrigger =
    interactive && stage !== null && FEEDBACK_READY_STATES.has(stage.dateState);

  const canCancelDate =
    interactive &&
    stage !== null &&
    cancelled === null &&
    !stage.revealed &&
    stage.invitationStatus !== "declined" &&
    !NON_CANCELLABLE_STATES.has(stage.dateState);

  return (
    <Screen ambient="invite">
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: SPACE.sm,
          paddingTop: SPACE.sm,
        }}
      >
        <AppText variant="title" heading>
          {DATES_PAGE.yourDate}
        </AppText>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.xs }}>
          {presentation !== null ? (
            <Badge label={presentation.badge} tone={presentation.tone} />
          ) : null}
          {answerDeadlineRemaining !== null ? (
            <Badge label={DATES_PAGE.answerDeadline(answerDeadlineRemaining)} tone="neutral" />
          ) : null}
          {startsSoonRemaining !== null ? (
            <Badge label={DATES_PAGE.startsSoon(startsSoonRemaining)} tone="accent" />
          ) : null}
          {stageFeedbackRemaining !== null ? (
            <Badge label={DATES_PAGE.feedbackDeadline(stageFeedbackRemaining)} tone="neutral" />
          ) : null}
        </View>
      </View>

      <Invitation date={date} now={liveNow} />

      {error === null ? null : <Banner message={error} tone="error" />}
      {presentation?.banner !== undefined ? (
        <Banner message={presentation.banner.message} tone={presentation.banner.tone} />
      ) : null}
      {checkoutUrl === null ? null : (
        <View style={{ gap: SPACE.sm }}>
          <Banner message={`Checkout ready: ${checkoutUrl}`} tone="info" />
          {isLaunchableHttpsUrl(checkoutUrl) ? (
            <Button
              label={DATES_PAGE.openCheckout}
              variant="secondary"
              disabled={busy}
              onPress={() => {
                void Linking.openURL(checkoutUrl).catch(() => {
                  setError("Couldn't open checkout page. Please try again.");
                });
              }}
            />
          ) : null}
        </View>
      )}
      {cancelled === null ? null : (
        <Banner
          message={`Date cancelled—${String(cancelled.percentage)}% refund (${formatMoney(cancelled.refundMinor, date.currency)}).`}
          tone="success"
        />
      )}

      {showAcceptDecline ? (
        <View style={{ gap: SPACE.sm }}>
          <Button
            label={DATES_PAGE.accept}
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
          <Button
            label={DATES_PAGE.decline}
            variant="secondary"
            disabled={busy || api.declineDate === undefined}
            onPress={() => {
              void runAction(async () => {
                if (api.declineDate !== undefined) {
                  setStageState(await api.declineDate(session, date.id));
                  onRefresh?.();
                }
              });
            }}
          />
        </View>
      ) : null}

      {showPayStep ? (
        <View style={{ gap: SPACE.sm }}>
          {!stage.paidBookingEnabled ? (
            <Button
              label={DATES_PAGE.freeConfirm}
              trailing="arrow"
              disabled={busy || api.createPayment === undefined}
              onPress={() => {
                void runAction(async () => {
                  if (api.createPayment !== undefined) {
                    await api.createPayment(session, date.id);
                    await refreshStage();
                    onRefresh?.();
                  }
                });
              }}
            />
          ) : (
            <View style={{ gap: SPACE.sm }}>
              <Button
                label={DATES_PAGE.payShare}
                trailing="arrow"
                disabled={busy || api.createPayment === undefined}
                onPress={() => {
                  void runAction(async () => {
                    if (api.createPayment !== undefined) {
                      const res = await api.createPayment(session, date.id);
                      if (res.checkoutUrl !== null) setCheckoutUrl(res.checkoutUrl);
                      await refreshStage();
                      onRefresh?.();
                    }
                  });
                }}
              />
              {api.completeSandboxPayment !== undefined ? (
                <Button
                  label={DATES_PAGE.completeSandboxPay}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => {
                    void runAction(async () => {
                      if (api.completeSandboxPayment !== undefined) {
                        await api.completeSandboxPayment(session, date.id);
                        setCheckoutUrl(null);
                        await refreshStage();
                        onRefresh?.();
                      }
                    });
                  }}
                />
              ) : null}
            </View>
          )}
        </View>
      ) : null}

      {showCheckin ? (
        <View style={{ gap: SPACE.sm }}>
          <Button
            label={DATES_PAGE.checkinPass}
            trailing="arrow"
            onPress={() => {
              setCheckinOpen(true);
            }}
          />
          {api.simulateSandboxStep !== undefined ? (
            <Button
              label="Simulate date completed"
              variant="plain"
              disabled={busy}
              onPress={() => {
                void runAction(async () => {
                  if (api.simulateSandboxStep !== undefined) {
                    await api.simulateSandboxStep(session, "advance_to_feedback");
                    onRefresh?.();
                  }
                });
              }}
            />
          ) : null}
        </View>
      ) : null}

      {showFeedbackTrigger ? (
        <Button
          label={DATES_PAGE.feedbackTrigger}
          trailing="arrow"
          disabled={busy}
          onPress={() => {
            setFeedbackOpen(true);
          }}
        />
      ) : null}

      {canCancelDate ? (
        cancelPreview ? (
          <Glass radius={RADIUS.lg} style={{ padding: SPACE.lg, gap: SPACE.md }}>
            <Banner message={`Cancel this date? Policy: ${date.cancelRule}`} tone="error" />
            <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
              <View style={{ flexGrow: 1 }}>
                <Button
                  label={COMMON.cancel}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => {
                    setCancelPreview(false);
                  }}
                />
              </View>
              <View style={{ flexGrow: 1 }}>
                <Button
                  label={COMMON.confirm}
                  variant="danger"
                  disabled={busy || api.cancelDate === undefined}
                  onPress={() => {
                    void runAction(async () => {
                      if (api.cancelDate !== undefined) {
                        const res = await api.cancelDate(session, date.id);
                        setCancelled(res);
                        setCancelPreview(false);
                        onRefresh?.();
                      }
                    });
                  }}
                />
              </View>
            </View>
          </Glass>
        ) : (
          <View
            style={{
              flexDirection: "row",
              justifyContent: "center",
              gap: SPACE.lg,
              flexWrap: "wrap",
            }}
          >
            <Button
              label={DATES_PAGE.cancelDate}
              variant="plain"
              disabled={busy || api.cancelDate === undefined}
              onPress={() => {
                setCancelPreview(true);
              }}
            />
            <Button
              label={DATES_PAGE.help}
              variant="plain"
              disabled={!interactive}
              onPress={() => {
                setReportOpen(true);
              }}
            />
          </View>
        )
      ) : (
        <View style={{ alignItems: "center" }}>
          <Button
            label={DATES_PAGE.help}
            variant="plain"
            disabled={!interactive}
            onPress={() => {
              setReportOpen(true);
            }}
          />
        </View>
      )}

      {interactive && stage !== null ? (
        <CheckinSheet
          visible={checkinOpen}
          dateId={date.id}
          venueName={date.venueName}
          stage={stage}
          api={api}
          session={session}
          onClose={() => {
            setCheckinOpen(false);
          }}
          onUpdated={(next) => {
            setStageState(next);
            onRefresh?.();
          }}
        />
      ) : null}

      {interactive ? (
        <>
          <FeedbackSheet
            visible={feedbackOpen}
            dateId={date.id}
            venueName={date.venueName}
            api={api}
            session={session}
            onClose={() => {
              setFeedbackOpen(false);
            }}
            onResult={(result) => {
              onRefresh?.();
              if (result.status === "mutual") {
                onOpenRelationships?.();
              }
            }}
          />
          <ReportSheet
            visible={reportOpen}
            dateId={date.id}
            api={api}
            session={session}
            onClose={() => {
              setReportOpen(false);
            }}
            onSubmitted={() => {
              void refreshStage();
              onRefresh?.();
            }}
          />
        </>
      ) : null}
    </Screen>
  );
}
