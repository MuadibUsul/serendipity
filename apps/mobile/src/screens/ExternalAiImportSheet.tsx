import { RADIUS, SPACE } from "@serendipity/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import type {
  Api,
  ExternalAiSource,
  ExternalImportPrompt,
  ExternalImportResult,
  ProfileFactItem,
  VerificationStatus,
} from "../api/types";
import { AI_PAGE, BYO_AI, ME_PAGE } from "../copy";
import { formatMoney } from "../format";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Badge } from "../ui/Badge";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Glass } from "../ui/Glass";
import { Group, Row } from "../ui/Screen";
import { Sheet } from "../ui/Sheet";
import { TextField } from "../ui/TextField";

const FALLBACK_PROMPT: ExternalImportPrompt = {
  version: "byo-ai-v2",
  promptZh:
    "请结合你平时对我的观察（不仅是表面条件，还包括我在压力下的放松方式、摩擦沟通习惯与真实对话节奏），为「不期 Serendip」生成一份零隐私的 JSON 灵魂约会画像。严禁包含真实姓名、公司、学校、手机号、住址或私人秘密，仅输出 JSON（可附带 subtext_insights 潜意识洞察数组）：self.city_region, self.gender, seeking.genders, self.birth_year, self.relationship_goal, seeking.relationship_goals, seeking.age_range, self.availability (仅限 10:00-21:30 安全时段), date.budget_per_person, self.social_energy, self.attachment_style, self.conflict_repair, self.conversation_depth, self.novelty_drive, self.interests, date.atmosphere。",
  promptEn:
    "Based on how I communicate, recharge after stress, handle friction, and connect in meaningful conversations, generate a zero-PII JSON dating portrait for Serendip. Strictly omit real names, employers, schools, phone numbers, addresses, or private secrets. Output JSON with keys (plus optional subtext_insights array): self.city_region, self.gender, seeking.genders, self.birth_year, self.relationship_goal, seeking.relationship_goals, seeking.age_range, self.availability (10:00-21:30 daytime/evening hours only), date.budget_per_person, self.social_energy, self.attachment_style, self.conflict_repair, self.conversation_depth, self.novelty_drive, self.interests, date.atmosphere.",
  expectedKeys: [
    "self.city_region",
    "self.gender",
    "seeking.genders",
    "self.birth_year",
    "self.relationship_goal",
    "seeking.relationship_goals",
    "seeking.age_range",
    "self.availability",
    "date.budget_per_person",
    "self.social_energy",
    "self.attachment_style",
    "self.conflict_repair",
    "self.conversation_depth",
    "self.novelty_drive",
  ],
};

export function summarizePortraitFact(key: string, value: unknown): string {
  if (typeof value === "string") {
    const city = AI_PAGE.cities.find((c) => c.code === value);
    if (city !== undefined) return city.label;
    const goal = AI_PAGE.goals.find((g) => g.code === value);
    if (goal !== undefined) return goal.label;
    const gender = AI_PAGE.genders.find((g) => g.code === value);
    if (gender !== undefined) return gender.label;
    const energy = AI_PAGE.socialEnergies.find((e) => e.code === value);
    if (energy !== undefined) return energy.label;
    const attachment = AI_PAGE.attachmentStyles.find((a) => a.code === value);
    if (attachment !== undefined) return attachment.label;
    const repair = AI_PAGE.conflictRepairs.find((r) => r.code === value);
    if (repair !== undefined) return repair.label;
    const depth = AI_PAGE.conversationDepths.find((d) => d.code === value);
    if (depth !== undefined) return depth.label;
    const novelty = AI_PAGE.noveltyDrives.find((n) => n.code === value);
    if (novelty !== undefined) return novelty.label;
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "Not set";
    const mapped = value.map((item) => {
      if (typeof item === "string") {
        return (
          AI_PAGE.genders.find((g) => g.code === item)?.label ??
          AI_PAGE.goals.find((g) => g.code === item)?.label ??
          item
        );
      }
      if (typeof item === "object" && item !== null) {
        const rec = item as { day?: unknown; from?: unknown; to?: unknown; tag?: unknown };
        if (
          typeof rec.day === "string" &&
          typeof rec.from === "string" &&
          typeof rec.to === "string"
        ) {
          return `${rec.day.toUpperCase()} ${rec.from}–${rec.to}`;
        }
        if (typeof rec.tag === "string") return rec.tag;
      }
      return "";
    });
    const clean = mapped.filter((x) => x !== "");
    return clean.length > 0 ? clean.slice(0, 3).join(", ") : `${String(value.length)} items`;
  }
  if (typeof value === "object" && value !== null) {
    const rec = value as Record<string, unknown>;
    if (typeof rec["min"] === "number" && typeof rec["max"] === "number") {
      return `${String(rec["min"])}–${String(rec["max"])}`;
    }
    if (typeof rec["max_minor"] === "number") {
      const currency = typeof rec["currency"] === "string" ? rec["currency"] : "USD";
      return `Up to ${formatMoney(rec["max_minor"], currency)}`;
    }
  }
  return JSON.stringify(value);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const nav = (
    globalThis as {
      navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } };
    }
  ).navigator;
  if (typeof nav?.clipboard?.writeText === "function") {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function ExternalAiImportSheet({
  visible,
  api,
  session,
  verification,
  onClose,
  onOpenProfileEditor,
  onOpenVerify,
  onApproved,
}: {
  readonly visible: boolean;
  readonly api: Api;
  readonly session: Session;
  readonly verification: VerificationStatus;
  readonly onClose: () => void;
  readonly onOpenProfileEditor: () => void;
  readonly onOpenVerify: () => void;
  readonly onApproved: () => void;
}) {
  const [source, setSource] = useState<ExternalAiSource>("chatgpt");
  const [promptLang, setPromptLang] = useState<"zh" | "en">("en");
  const [promptData, setPromptData] = useState<ExternalImportPrompt>(FALLBACK_PROMPT);
  const [copied, setCopied] = useState(false);
  const [rawText, setRawText] = useState("");
  const [imported, setImported] = useState<ExternalImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);
  const pendingConsentTextRef = useRef("");

  useEffect(() => {
    if (!visible || api.getExternalImportPrompt === undefined) return;
    let active = true;
    const loadPrompt = async () => {
      try {
        const res = await api.getExternalImportPrompt?.(session);
        if (active && res !== undefined) {
          setPromptData(res);
        }
      } catch {
        // Keep built-in zero-PII fallback prompt available offline.
      }
    };
    void Promise.resolve().then(loadPrompt);
    return () => {
      active = false;
    };
  }, [api, session, visible]);

  const activePrompt = promptLang === "en" ? promptData.promptEn : promptData.promptZh;

  const handleCopyPrompt = async () => {
    await copyTextToClipboard(activePrompt);
    setCopied(true);
  };

  const handleParseImport = useCallback(async () => {
    const trimmed = rawText.trim();
    if (trimmed === "" || lockRef.current || api.importExternalPortrait === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await api.importExternalPortrait(session, trimmed, source);
      pendingConsentTextRef.current = res.needsConsentFor.length > 0 ? trimmed : "";
      setRawText("");
      setImported(res);
    } catch {
      setError(
        "Couldn't parse that reply. Paste the JSON generated by ChatGPT or Claude and try again.",
      );
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }, [api, rawText, session, source]);

  const handleGrantDietaryAndReimport = async () => {
    if (lockRef.current || api.setConsent === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.setConsent(session, "dietary_restrictions", true);
      const retryText = rawText.trim() !== "" ? rawText.trim() : pendingConsentTextRef.current;
      if (api.importExternalPortrait !== undefined && retryText !== "") {
        pendingConsentTextRef.current = "";
        setImported(await api.importExternalPortrait(session, retryText, source));
      }
    } catch {
      setError("Couldn't enable dietary filtering right now. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const handleApproveNow = async () => {
    if (lockRef.current || api.approveProfile === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const draftFacts: readonly ProfileFactItem[] = imported?.draft?.facts ?? [];
      if (draftFacts.length > 0 && api.patchProfileFacts !== undefined) {
        await api.patchProfileFacts(
          session,
          draftFacts.map((f) => ({ key: f.key, value: f.value, confirm: true })),
        );
      }
      await api.approveProfile(session);
      onApproved();
      onClose();
    } catch {
      setError(
        "A few core preferences still need a quick pick—tap Review remaining details below.",
      );
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const previewFacts = imported?.draft?.facts ?? [];

  return (
    <Sheet visible={visible} title={BYO_AI.title} subtitle={BYO_AI.subtitle} onClose={onClose}>
      {error === null ? null : <Banner message={error} tone="error" />}

      <View style={{ gap: SPACE.sm }}>
        <AppText variant="label">{BYO_AI.sourceLabel}</AppText>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
          {BYO_AI.sources.map((item) => (
            <Chip
              key={item.id}
              label={item.label}
              selected={source === item.id}
              disabled={busy}
              onPress={() => {
                setSource(item.id);
              }}
            />
          ))}
        </View>
      </View>

      <Glass radius={RADIUS.lg} style={{ padding: SPACE.lg, gap: SPACE.md }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          <AppText variant="label">{BYO_AI.step1Title}</AppText>
          <View style={{ flexDirection: "row", gap: SPACE.xs }}>
            <Chip
              label={BYO_AI.langZh}
              selected={promptLang === "zh"}
              onPress={() => {
                setPromptLang("zh");
              }}
            />
            <Chip
              label={BYO_AI.langEn}
              selected={promptLang === "en"}
              onPress={() => {
                setPromptLang("en");
              }}
            />
          </View>
        </View>
        <AppText variant="footnote" color="textSecondary">
          {activePrompt}
        </AppText>
        {copied ? <Banner message={BYO_AI.copiedPromptBadge} tone="success" /> : null}
        <Button
          label={BYO_AI.copyPromptCta}
          variant="secondary"
          disabled={busy}
          onPress={() => {
            void handleCopyPrompt();
          }}
        />
      </Glass>

      <View style={{ gap: SPACE.md }}>
        <TextField
          label={BYO_AI.pasteLabel}
          placeholder={BYO_AI.pastePlaceholder}
          value={rawText}
          onChangeText={setRawText}
          maxLength={16000}
          multiline
          editable={!busy}
        />
        <Button
          label={BYO_AI.parseCta}
          variant={imported === null ? "primary" : "secondary"}
          disabled={busy || rawText.trim() === "" || api.importExternalPortrait === undefined}
          onPress={() => {
            void handleParseImport();
          }}
        />
      </View>

      {imported !== null ? (
        <View style={{ gap: SPACE.md }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.xs }}>
            <Badge
              label={`Extracted ${String(imported.importedKeys.length)} preferences`}
              tone="accent"
            />
            {imported.ignoredCount > 0 ? (
              <Badge
                label={`Filtered ${String(imported.ignoredCount)} private or extra fields`}
                tone="neutral"
              />
            ) : null}
          </View>

          {imported.needsConsentFor.includes("dietary_restrictions") ? (
            <View style={{ gap: SPACE.sm }}>
              <Banner message={AI_PAGE.dietaryConsentBanner} tone="info" />
              <Button
                label={AI_PAGE.grantDietaryConsent}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  void handleGrantDietaryAndReimport();
                }}
              />
            </View>
          ) : null}

          {imported.subtextInsights !== undefined && imported.subtextInsights.length > 0 ? (
            <Glass radius={RADIUS.lg} style={{ padding: SPACE.lg, gap: SPACE.xs }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                <Badge label={BYO_AI.subtextTitle} tone="accent" />
              </View>
              {imported.subtextInsights.slice(0, 3).map((insight, idx) => (
                <AppText key={`${String(idx)}-${insight.axis}`} variant="subhead" color="text">
                  · {insight.observation}
                </AppText>
              ))}
            </Glass>
          ) : null}

          {previewFacts.length > 0 ? (
            <Group title={BYO_AI.previewTitle}>
              {previewFacts.map((fact) => (
                <Row
                  key={fact.key}
                  label={AI_PAGE.factLabels[fact.key] ?? fact.key}
                  value={summarizePortraitFact(fact.key, fact.value)}
                />
              ))}
            </Group>
          ) : (
            <Banner
              message="No structured preferences found yet—copy the prompt above and paste the JSON reply."
              tone="info"
            />
          )}

          {verification !== "verified" ? (
            <Glass radius={RADIUS.lg} style={{ padding: SPACE.lg, gap: SPACE.sm }}>
              <Badge
                label={`18+ check: ${ME_PAGE.verificationStatus[verification]}`}
                tone="neutral"
              />
              <AppText variant="footnote" color="textSecondary">
                Complete your 18+ identity check to receive in-person date cards.
              </AppText>
              <Button
                label="Complete 18+ check"
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  onClose();
                  onOpenVerify();
                }}
              />
            </Glass>
          ) : null}

          {imported.readyToApprove && imported.missingRequired.length === 0 ? (
            <Button
              label={BYO_AI.approveAndStartCta}
              trailing="arrow"
              disabled={busy}
              onPress={() => {
                void handleApproveNow();
              }}
            />
          ) : (
            <View style={{ gap: SPACE.sm }}>
              <Banner
                message={`${String(imported.missingRequired.length)} core preferences left before activating matching.`}
                tone="info"
              />
              <Button
                label={BYO_AI.completeMissingCta}
                trailing="arrow"
                disabled={busy}
                onPress={() => {
                  onClose();
                  onOpenProfileEditor();
                }}
              />
            </View>
          )}
        </View>
      ) : null}
    </Sheet>
  );
}
