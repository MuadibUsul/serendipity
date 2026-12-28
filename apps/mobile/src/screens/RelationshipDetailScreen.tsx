import { RADIUS, SPACE } from "@serendipity/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import type {
  Api,
  ChatMessageItem,
  ContactKind,
  ContactSwapView,
  Relationship,
  RevealDeckView,
} from "../api/types";
import { COMMON, ME_PAGE, RELATIONSHIPS_PAGE } from "../copy";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Badge } from "../ui/Badge";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { CardFlip } from "../ui/CardFlip";
import { Chip } from "../ui/Chip";
import { Glass } from "../ui/Glass";
import { HeaderBar } from "../ui/HeaderBar";
import { Screen } from "../ui/Screen";
import { TextField } from "../ui/TextField";
import { useMaterials } from "../ui/theme";
import { useBackHandler } from "../ui/useBackHandler";
import { ReportSheet } from "./ReportSheet";

export type DetailTab = "chat" | "cards" | "contact";

type ContactPresetId = "wechat" | "phone" | "instagram" | "other";

const CONTACT_PRESETS: readonly { id: ContactPresetId; kind: ContactKind; label: string }[] = [
  { id: "phone", kind: "phone", label: "Phone" },
  { id: "instagram", kind: "other", label: "Instagram" },
  { id: "wechat", kind: "wechat", label: "WeChat" },
  { id: "other", kind: "other", label: "Other" },
];

const CONTACT_KIND_LABELS: Readonly<Record<ContactKind, string>> = {
  phone: "Phone",
  wechat: "WeChat",
  other: "Social / Other",
};

function categoryTitle(category: string): string {
  return ME_PAGE.cardCategories.find((c) => c.id === category)?.label ?? category;
}

export function RelationshipDetailScreen({
  relationship,
  api,
  session,
  initialTab = "chat",
  inSheet = false,
  onBack,
  onEnded,
}: {
  readonly relationship: Relationship;
  readonly api: Api;
  readonly session: Session;
  readonly initialTab?: DetailTab;
  readonly inSheet?: boolean;
  readonly onBack: () => void;
  readonly onEnded: () => void;
}) {
  const materials = useMaterials();
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [messages, setMessages] = useState<readonly ChatMessageItem[]>([]);
  const [draft, setDraft] = useState("");
  const [deck, setDeck] = useState<RevealDeckView | null>(null);
  const [contact, setContact] = useState<ContactSwapView | null>(null);
  const [contactPreset, setContactPreset] = useState<ContactPresetId>("phone");
  const [contactValue, setContactValue] = useState("");
  const [confirmAction, setConfirmAction] = useState<"leave" | "block" | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  // Android hardware Back exits detail view back to relationships list (unless ReportSheet is open).
  useBackHandler(!reportOpen, () => {
    onBack();
  });

  const loadAll = useCallback(async () => {
    const [msgs, cards, swap] = await Promise.all([
      api.listMessages?.(session, relationship.id) ?? Promise.resolve([]),
      api.getCards?.(session, relationship.id) ?? Promise.resolve(null),
      api.getContact?.(session, relationship.id) ?? Promise.resolve(null),
    ]);
    return { msgs, cards, swap };
  }, [api, relationship.id, session]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      setLoading(true);
      try {
        const { msgs, cards, swap } = await loadAll();
        if (!active) return;
        setMessages(msgs);
        setDeck(cards);
        setContact(swap);
        setError(null);
      } catch {
        if (active) setError(COMMON.loadFailed);
      } finally {
        if (active) setLoading(false);
      }
    };
    void Promise.resolve().then(run);
    return () => {
      active = false;
    };
  }, [loadAll]);

  const send = async () => {
    const body = draft.trim();
    if (body === "" || lockRef.current || busy || api.sendMessage === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const created = await api.sendMessage(session, relationship.id, body);
      setMessages((prev) => [...prev, created]);
      setDraft("");
    } catch {
      setError("Couldn't send note. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const flip = async (category: string) => {
    if (lockRef.current || busy || api.flipCard === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.flipCard(session, relationship.id, category);
      if (api.getCards !== undefined) {
        setDeck(await api.getCards(session, relationship.id));
      }
    } catch {
      setError("Couldn't flip card right now. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const offer = async () => {
    const rawVal = contactValue.trim();
    if (rawVal === "" || lockRef.current || busy || api.offerContact === undefined) return;
    const kind: ContactKind = CONTACT_PRESETS.find((p) => p.id === contactPreset)?.kind ?? "wechat";
    const formattedValue =
      contactPreset === "instagram" && !/^ins(?:tagram)?\s*[:：@]/i.test(rawVal)
        ? `Instagram: ${rawVal}`
        : rawVal;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await api.offerContact(session, relationship.id, {
        kind,
        value: formattedValue.slice(0, 64),
      });
      setContact(res);
      setContactValue("");
    } catch {
      setError("Couldn't share contact card. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const withdraw = async () => {
    if (lockRef.current || busy || api.withdrawContact === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      setContact(await api.withdrawContact(session, relationship.id));
    } catch {
      setError("Couldn't withdraw card. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const endRelationship = async (mode: "leave" | "block") => {
    if (lockRef.current || busy) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (mode === "leave") {
        await api.leaveRelationship?.(session, relationship.id);
      } else {
        await api.blockRelationship?.(session, relationship.id);
      }
      onEnded();
    } catch {
      setError("Action failed. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const canSendChat = relationship.chatOpen && relationship.canSend !== false;

  const content = (
    <>
      {inSheet ? (
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Button
            label="Report"
            variant="plain"
            onPress={() => {
              setReportOpen(true);
            }}
          />
        </View>
      ) : (
        <HeaderBar
          title={relationship.sharedName}
          onBack={onBack}
          right={
            <Button
              label="Report"
              variant="plain"
              onPress={() => {
                setReportOpen(true);
              }}
            />
          }
        />
      )}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
        <Chip
          label={RELATIONSHIPS_PAGE.tabChat}
          selected={tab === "chat"}
          onPress={() => {
            setTab("chat");
          }}
        />
        <Chip
          label={RELATIONSHIPS_PAGE.tabCards}
          selected={tab === "cards"}
          onPress={() => {
            setTab("cards");
          }}
        />
        <Chip
          label={RELATIONSHIPS_PAGE.tabContact}
          selected={tab === "contact"}
          onPress={() => {
            setTab("contact");
          }}
        />
      </View>

      {error === null ? null : <Banner message={error} tone="error" />}
      {loading ? (
        <AppText variant="footnote" color="textSecondary" live="polite">
          {COMMON.loading}
        </AppText>
      ) : null}

      {tab === "chat" ? (
        <View style={{ gap: SPACE.md }}>
          {!loading && messages.length === 0 ? (
            <Banner
              message="Your private notes are open—say hello whenever you're ready."
              tone="info"
            />
          ) : null}
          {messages.map((msg) => (
            <View
              key={msg.id}
              style={{
                alignSelf: msg.mine ? "flex-end" : "flex-start",
                maxWidth: "85%",
              }}
            >
              <Glass
                tint={msg.mine ? materials.accentFill : undefined}
                radius={RADIUS.lg}
                style={{ padding: SPACE.md }}
              >
                <AppText variant="body">{msg.body}</AppText>
              </Glass>
            </View>
          ))}
          {!canSendChat ? (
            <Banner message="This connection is closed; past notes remain read-only." tone="info" />
          ) : null}
          <TextField
            label={RELATIONSHIPS_PAGE.messageLabel}
            placeholder={RELATIONSHIPS_PAGE.messagePlaceholder}
            value={draft}
            onChangeText={setDraft}
            maxLength={2000}
            onSubmitEditing={() => {
              void send();
            }}
            editable={!busy && canSendChat}
          />
          <Button
            label={RELATIONSHIPS_PAGE.send}
            disabled={busy || draft.trim() === "" || !canSendChat}
            onPress={() => {
              void send();
            }}
          />
        </View>
      ) : null}

      {tab === "cards" ? (
        <View style={{ gap: SPACE.md }}>
          {deck === null ? null : deck.status === "no_consent" ? (
            <Banner
              message="Both of you need Daily Card Reveal enabled in Privacy & data to flip cards."
              tone="info"
            />
          ) : deck.status === "closed" ? (
            <Banner
              message="This connection is closed; card reveals are unavailable."
              tone="info"
            />
          ) : (
            <>
              {deck.faceDown.map((pile) => (
                <CardFlip
                  key={pile.category}
                  categoryLabel={categoryTitle(pile.category)}
                  remaining={pile.remaining}
                  flipped={false}
                  disabled={busy || !deck.canFlip || pile.remaining <= 0}
                  onPress={() => {
                    void flip(pile.category);
                  }}
                />
              ))}
              {deck.faceDown.length === 0 ? (
                <Banner message={RELATIONSHIPS_PAGE.cardsNoneLeft} tone="info" />
              ) : null}
              {deck.seen.length > 0 ? (
                <View style={{ gap: SPACE.sm, marginTop: SPACE.sm }}>
                  <AppText variant="footnote" color="textSecondary" heading>
                    {RELATIONSHIPS_PAGE.cardsSeenTitle}
                  </AppText>
                  {deck.seen.map((card, idx) => (
                    <CardFlip
                      key={`${card.category}-${String(idx)}`}
                      categoryLabel={categoryTitle(card.category)}
                      itemLabel={card.item}
                      flipped
                    />
                  ))}
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {tab === "contact" ? (
        <View style={{ gap: SPACE.md }}>
          {contact?.status === "closed" ? (
            <Banner message="This connection is closed; contact swap is unavailable." tone="info" />
          ) : contact?.status === "swapped" && contact.theirs !== null ? (
            <Glass
              halo
              tint={materials.tintMint}
              radius={RADIUS.lg}
              style={{ padding: SPACE.xl, gap: SPACE.sm }}
            >
              <Badge label={RELATIONSHIPS_PAGE.contactSwapped} tone="accent" />
              <AppText variant="title">{contact.theirs.value}</AppText>
              <AppText variant="footnote" color="textSecondary">
                Method: {CONTACT_KIND_LABELS[contact.theirs.kind]}
              </AppText>
            </Glass>
          ) : contact?.status === "waiting_other" && contact.mine !== null ? (
            <Glass radius={RADIUS.lg} style={{ padding: SPACE.xl, gap: SPACE.md }}>
              <Banner message={RELATIONSHIPS_PAGE.contactWaiting} tone="info" />
              <AppText variant="label">Your sealed card: {contact.mine.value}</AppText>
              <Button
                label={RELATIONSHIPS_PAGE.withdrawContact}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  void withdraw();
                }}
              />
            </Glass>
          ) : (
            <View style={{ gap: SPACE.md }}>
              <Banner message={RELATIONSHIPS_PAGE.contactIntro} tone="info" />
              <View style={{ gap: SPACE.sm }}>
                <AppText variant="label">{RELATIONSHIPS_PAGE.contactKindLabel}</AppText>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
                  {CONTACT_PRESETS.map((k) => (
                    <Chip
                      key={k.id}
                      label={k.label}
                      selected={contactPreset === k.id}
                      disabled={busy}
                      onPress={() => {
                        setContactPreset(k.id);
                      }}
                    />
                  ))}
                </View>
              </View>
              <TextField
                label={RELATIONSHIPS_PAGE.contactValueLabel}
                placeholder={RELATIONSHIPS_PAGE.contactValuePlaceholder}
                value={contactValue}
                onChangeText={setContactValue}
                maxLength={64}
                editable={!busy}
              />
              <Button
                label={RELATIONSHIPS_PAGE.offerContact}
                disabled={busy || contactValue.trim() === ""}
                onPress={() => {
                  void offer();
                }}
              />
            </View>
          )}
        </View>
      ) : null}

      <Glass radius={RADIUS.lg} style={{ padding: SPACE.lg, gap: SPACE.md, marginTop: SPACE.md }}>
        {confirmAction === null ? (
          <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
            <View style={{ flexGrow: 1 }}>
              <Button
                label={RELATIONSHIPS_PAGE.leaveChat}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setConfirmAction("leave");
                }}
              />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Button
                label={RELATIONSHIPS_PAGE.blockPerson}
                variant="danger"
                disabled={busy}
                onPress={() => {
                  setConfirmAction("block");
                }}
              />
            </View>
          </View>
        ) : (
          <View style={{ gap: SPACE.md }}>
            <Banner
              message={
                confirmAction === "leave"
                  ? RELATIONSHIPS_PAGE.confirmLeave
                  : RELATIONSHIPS_PAGE.confirmBlock
              }
              tone="error"
            />
            <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
              <View style={{ flexGrow: 1 }}>
                <Button
                  label={COMMON.cancel}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => {
                    setConfirmAction(null);
                  }}
                />
              </View>
              <View style={{ flexGrow: 1 }}>
                <Button
                  label={COMMON.confirm}
                  variant="danger"
                  disabled={busy}
                  onPress={() => {
                    void endRelationship(confirmAction);
                  }}
                />
              </View>
            </View>
          </View>
        )}
      </Glass>

      <ReportSheet
        visible={reportOpen}
        dateId={relationship.dateId ?? relationship.id}
        api={api}
        session={session}
        onClose={() => {
          setReportOpen(false);
        }}
      />
    </>
  );

  return inSheet ? (
    <View style={{ gap: SPACE.lg }}>{content}</View>
  ) : (
    <Screen withTabBar={false}>{content}</Screen>
  );
}
