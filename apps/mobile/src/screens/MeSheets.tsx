import { SPACE } from "@serendipity/ui";
import { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";

import { isLocalOrPlaceholderHost } from "../api/http";
import type {
  Api,
  ConsentItem,
  DeckSettingsView,
  DeletionReceiptView,
  IdentityStartResult,
  ResumeStatusView,
  SafetyReportSummary,
  VerificationStatus,
} from "../api/types";
import { AI_PAGE, COMMON, DATES_PAGE, ME_PAGE } from "../copy";
import { formatDay, formatMoney } from "../format";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Badge } from "../ui/Badge";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Group, Row } from "../ui/Screen";
import { Sheet } from "../ui/Sheet";
import { SwitchRow } from "../ui/SwitchRow";

function consentLabelFor(item: ConsentItem): string {
  const direct = ME_PAGE.consentLabels[item.scope];
  if (direct !== undefined) return direct;
  if (item.scope.endsWith("_disclosure")) {
    return ME_PAGE.consentLabels["a2a_signal_disclosure"] ?? item.scope;
  }
  return item.description !== "" ? item.description : item.scope;
}

function isLaunchableHttpsUrl(url: string): boolean {
  if (url.trim() === "") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !isLocalOrPlaceholderHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function VerifySheet({
  visible,
  verification,
  api,
  session,
  onClose,
  onVerified,
}: {
  readonly visible: boolean;
  readonly verification: VerificationStatus;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onVerified: () => void;
}) {
  const [started, setStarted] = useState<IdentityStartResult | null>(null);
  const [overrideStatus, setOverrideStatus] = useState<VerificationStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  const status = overrideStatus ?? verification;

  const start = async () => {
    if (lockRef.current || api.startIdentityVerification === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      setStarted(await api.startIdentityVerification(session));
      setOverrideStatus("pending");
    } catch {
      setError("Couldn't start identity verification. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const sandboxComplete = async () => {
    if (lockRef.current || started === null || api.completeSandboxVerification === undefined) {
      return;
    }
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await api.completeSandboxVerification(session, started.providerRef);
      setOverrideStatus(next);
      onVerified();
    } catch {
      setError("Couldn't confirm verification. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title={ME_PAGE.verifyTitle} onClose={onClose}>
      <Badge
        label={ME_PAGE.verificationStatus[status]}
        tone={status === "verified" ? "accent" : "neutral"}
      />
      {error === null ? null : <Banner message={error} tone="error" />}
      {status === "verified" ? (
        <Banner message="18+ adulthood and real-person verification complete." tone="success" />
      ) : (
        <View style={{ gap: SPACE.md }}>
          {started === null ? (
            <Button
              label={ME_PAGE.verifyStart}
              disabled={busy || api.startIdentityVerification === undefined}
              onPress={() => {
                void start();
              }}
            />
          ) : (
            <View style={{ gap: SPACE.md }}>
              <Banner
                message={`Reference: ${started.providerRef}. Follow the link below to finish.`}
                tone="info"
              />
              {isLaunchableHttpsUrl(started.url) ? (
                <Button
                  label={ME_PAGE.verifyOpenUrl}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => {
                    void Linking.openURL(started.url).catch(() => {
                      setError("Couldn't open verification link. Please try again.");
                    });
                  }}
                />
              ) : null}
              {api.completeSandboxVerification !== undefined ? (
                <Button
                  label={ME_PAGE.verifySandboxComplete}
                  disabled={busy}
                  onPress={() => {
                    void sandboxComplete();
                  }}
                />
              ) : null}
            </View>
          )}
        </View>
      )}
    </Sheet>
  );
}

const OPT_IN_CARD_CATEGORIES: ReadonlySet<string> = new Set(["date.dietary_restrictions"]);

function isCardCategoryEnabled(settings: DeckSettingsView, id: string): boolean {
  return OPT_IN_CARD_CATEGORIES.has(id)
    ? settings.included.includes(id)
    : !settings.excluded.includes(id);
}

export function DeckSheet({
  visible,
  api,
  session,
  onClose,
}: {
  readonly visible: boolean;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
}) {
  const [settings, setSettings] = useState<DeckSettingsView>({ excluded: [], included: [] });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  useEffect(() => {
    if (!visible || api.getDeckSettings === undefined) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setSaved(false);
      setError(null);
      try {
        const res = await api.getDeckSettings?.(session);
        if (active && res !== undefined) setSettings(res);
      } catch {
        if (active) setError(COMMON.loadFailed);
      } finally {
        if (active) setLoading(false);
      }
    };
    void Promise.resolve().then(load);
    return () => {
      active = false;
    };
  }, [api, session, visible]);

  const toggle = async (id: string) => {
    if (lockRef.current || api.setDeckSettings === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setSaved(false);
    setError(null);

    const next: DeckSettingsView = OPT_IN_CARD_CATEGORIES.has(id)
      ? {
          excluded: settings.excluded.filter((c) => c !== id),
          included: settings.included.includes(id)
            ? settings.included.filter((c) => c !== id)
            : [...settings.included, id],
        }
      : {
          excluded: settings.excluded.includes(id)
            ? settings.excluded.filter((c) => c !== id)
            : [...settings.excluded, id],
          included: settings.included.filter((c) => c !== id),
        };

    try {
      setSettings(await api.setDeckSettings(session, next));
      setSaved(true);
    } catch {
      setError("Couldn't save deck settings. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title={ME_PAGE.deckTitle} onClose={onClose}>
      {error === null ? null : <Banner message={error} tone="error" />}
      {saved ? <Banner message={COMMON.saved} tone="success" /> : null}
      {loading ? (
        <AppText variant="footnote" color="textSecondary" live="polite">
          {COMMON.loading}
        </AppText>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm }}>
        {ME_PAGE.cardCategories.map((cat) => (
          <Chip
            key={cat.id}
            label={cat.label}
            multi
            selected={isCardCategoryEnabled(settings, cat.id)}
            disabled={busy || loading}
            onPress={() => {
              void toggle(cat.id);
            }}
          />
        ))}
      </View>
    </Sheet>
  );
}

export function PrivacySheet({
  visible,
  api,
  session,
  onClose,
  onSignedOutAfterDelete,
}: {
  readonly visible: boolean;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onSignedOutAfterDelete: () => void;
}) {
  const [consents, setConsents] = useState<readonly ConsentItem[]>([]);
  const [exportJson, setExportJson] = useState<string | null>(null);
  const [deletion, setDeletion] = useState<DeletionReceiptView | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      setConfirmDelete(false);
      try {
        const [list, del] = await Promise.all([
          api.getConsents?.(session) ?? Promise.resolve([]),
          api.getDeletionStatus?.(session) ?? Promise.resolve(null),
        ]);
        if (active) {
          setConsents(list);
          setDeletion(del);
        }
      } catch {
        if (active) setError(COMMON.loadFailed);
      } finally {
        if (active) setLoading(false);
      }
    };
    void Promise.resolve().then(load);
    return () => {
      active = false;
    };
  }, [api, session, visible]);

  const toggleConsent = async (scope: string, granted: boolean) => {
    if (lockRef.current || api.setConsent === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.setConsent(session, scope, granted);
      setConsents((prev) =>
        prev.map((c) =>
          c.scope === scope
            ? {
                ...updated,
                description: updated.description !== "" ? updated.description : c.description,
              }
            : c,
        ),
      );
    } catch {
      setError("Couldn't update consent. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (lockRef.current || api.exportMyData === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const payload = await api.exportMyData(session);
      setExportJson(JSON.stringify(payload, null, 2));
    } catch {
      setError("Couldn't export data right now. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (lockRef.current || api.requestDeletion === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const receipt = await api.requestDeletion(session);
      setDeletion(receipt);
      onSignedOutAfterDelete();
    } catch {
      setError("Couldn't submit account deletion request. Please try again.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title={ME_PAGE.privacyTitle} onClose={onClose}>
      {error === null ? null : <Banner message={error} tone="error" />}
      {loading ? (
        <AppText variant="footnote" color="textSecondary" live="polite">
          {COMMON.loading}
        </AppText>
      ) : null}

      {consents.filter((item) => item.scope !== "voice_processing").length > 0 ? (
        <Group title="Data permissions">
          {consents
            .filter((item) => item.scope !== "voice_processing")
            .map((item) => (
              <SwitchRow
                key={item.scope}
                label={consentLabelFor(item)}
                value={item.granted}
                disabled={busy}
                onValueChange={(next) => {
                  void toggleConsent(item.scope, next);
                }}
              />
            ))}
        </Group>
      ) : null}

      <Button
        label={ME_PAGE.exportData}
        variant="secondary"
        disabled={busy || api.exportMyData === undefined}
        onPress={() => {
          void handleExport();
        }}
      />

      {exportJson === null ? null : (
        <Group title="Export preview">
          <View style={{ paddingVertical: SPACE.md }}>
            <AppText variant="footnote" color="textSecondary">
              {exportJson.slice(0, 600)}
            </AppText>
          </View>
        </Group>
      )}

      {deletion !== null ? (
        <Banner
          message={`Deletion status: ${deletion.status} (requested ${deletion.requestedAt})`}
          tone="info"
        />
      ) : !confirmDelete ? (
        <Button
          label={ME_PAGE.requestDeletion}
          variant="danger"
          disabled={busy || api.requestDeletion === undefined}
          onPress={() => {
            setConfirmDelete(true);
          }}
        />
      ) : (
        <View style={{ gap: SPACE.sm }}>
          <Banner
            message="Confirming permanent deletion immediately revokes all sessions, AI tokens, and permissions and queues your personal data for erasure."
            tone="error"
          />
          <View style={{ flexDirection: "row", gap: SPACE.sm, flexWrap: "wrap" }}>
            <View style={{ flexGrow: 1 }}>
              <Button
                label={COMMON.cancel}
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setConfirmDelete(false);
                }}
              />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Button
                label={ME_PAGE.confirmDeletion}
                variant="danger"
                disabled={busy}
                onPress={() => {
                  void handleDelete();
                }}
              />
            </View>
          </View>
        </View>
      )}
    </Sheet>
  );
}

function formatPreferenceValue(key: string, value: unknown): string {
  if (typeof value === "string") {
    const city = AI_PAGE.cities.find((c) => c.code === value);
    if (city !== undefined) return city.label;
    const goal = AI_PAGE.goals.find((g) => g.code === value);
    if (goal !== undefined) return goal.label;
    return value;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if (typeof rec["min"] === "number" && typeof rec["max"] === "number") {
      return `${String(rec["min"])}–${String(rec["max"])}`;
    }
    if (typeof rec["max_minor"] === "number") {
      const currency = typeof rec["currency"] === "string" ? rec["currency"] : "USD";
      return `Up to ${formatMoney(rec["max_minor"], currency)}`;
    }
  }
  if (key !== "" && Array.isArray(value)) {
    return `${String(value.length)} selected`;
  }
  return JSON.stringify(value);
}

export function ResumeSheet({
  visible,
  api,
  session,
  onClose,
  onResumed,
}: {
  readonly visible: boolean;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onResumed: () => void;
}) {
  const [status, setStatus] = useState<ResumeStatusView | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  useEffect(() => {
    if (!visible || api.getResumeStatus === undefined) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getResumeStatus?.(session);
        if (active && res !== undefined) setStatus(res);
      } catch {
        if (active) setError(COMMON.loadFailed);
      } finally {
        if (active) setLoading(false);
      }
    };
    void Promise.resolve().then(load);
    return () => {
      active = false;
    };
  }, [api, session, visible]);

  const confirmResume = async () => {
    if (lockRef.current || api.resumeMatching === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.resumeMatching(session);
      onResumed();
      onClose();
    } catch {
      setError("Complete 18+ verification and required preferences before resuming.");
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  };

  const prefs = status?.keyPreferences ?? {};
  const entries = Object.entries(prefs);
  const needs = status?.needs ?? [];

  return (
    <Sheet visible={visible} title={ME_PAGE.resumeTitle} onClose={onClose}>
      {error === null ? null : <Banner message={error} tone="error" />}
      {loading ? (
        <AppText variant="footnote" color="textSecondary" live="polite">
          {COMMON.loading}
        </AppText>
      ) : null}
      {needs.length > 0 ? (
        <Banner
          message="Finish 18+ verification and required preferences in Account before resuming."
          tone="info"
        />
      ) : null}
      {entries.length > 0 ? (
        <Group title="Active preferences">
          {entries.map(([k, v]) => (
            <Row key={k} label={AI_PAGE.factLabels[k] ?? k} value={formatPreferenceValue(k, v)} />
          ))}
        </Group>
      ) : null}
      <Button
        label={ME_PAGE.resumeConfirm}
        disabled={busy || loading || needs.length > 0 || api.resumeMatching === undefined}
        onPress={() => {
          void confirmResume();
        }}
      />
    </Sheet>
  );
}

export function reportCategoryLabel(id: string): string {
  return DATES_PAGE.reportCategories.find((c) => c.id === id)?.label ?? id;
}

export function reportStatusLabel(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (
    normalized === "resolved" ||
    normalized === "closed" ||
    normalized === "handled" ||
    normalized === "actioned" ||
    normalized === "dismissed" ||
    normalized === "overturned" ||
    normalized === "upheld"
  ) {
    return "Resolved";
  }
  if (normalized === "under_review" || normalized === "reviewing" || normalized === "in_review") {
    return "Under review";
  }
  return "Received";
}

export function ReportsSheet({
  visible,
  api,
  session,
  onClose,
}: {
  readonly visible: boolean;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
}) {
  const [items, setItems] = useState<readonly SafetyReportSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    if (!visible || api.listMyReports === undefined) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.listMyReports?.(session);
        if (active && res !== undefined) setItems(res);
      } catch {
        if (active) setError(COMMON.loadFailed);
      } finally {
        if (active) setLoading(false);
      }
    };
    void Promise.resolve().then(load);
    return () => {
      active = false;
    };
  }, [api, reloadCount, session, visible]);

  return (
    <Sheet visible={visible} title={ME_PAGE.myReports} onClose={onClose}>
      {error === null ? null : <Banner message={error} tone="error" />}
      {loading ? (
        <AppText variant="footnote" color="textSecondary" live="polite">
          {COMMON.loading}
        </AppText>
      ) : items.length === 0 ? (
        <Banner message="No reports filed." tone="info" />
      ) : (
        <Group title="Submitted reports">
          {items.map((item) => {
            const datePrefix =
              item.createdAt.length >= 10 ? `${formatDay(item.createdAt.slice(0, 10))} · ` : "";
            return (
              <Row
                key={item.id}
                label={reportCategoryLabel(item.category)}
                value={`${datePrefix}${reportStatusLabel(item.status)}`}
              />
            );
          })}
        </Group>
      )}
      <Button
        label="Refresh"
        variant="secondary"
        disabled={loading}
        onPress={() => {
          setReloadCount((n) => n + 1);
        }}
      />
    </Sheet>
  );
}
