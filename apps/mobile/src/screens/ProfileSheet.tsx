import { SPACE } from "@serendipity/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";

import type { Api, FactPatch, ProfileFactItem, ProfileOverview } from "../api/types";
import { AI_PAGE, COMMON } from "../copy";
import type { Session } from "../shell/state";
import { AppText } from "../ui/AppText";
import { Banner } from "../ui/Banner";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Group } from "../ui/Screen";
import { Sheet } from "../ui/Sheet";

const AVAILABILITY_SLOTS = [
  {
    id: "sun-morn",
    label: "Sun morning · 10:30 AM–1:00 PM",
    slot: { day: "sun", from: "10:30", to: "13:00" },
  },
  {
    id: "sat-aft",
    label: "Sat afternoon · 2:00–6:00 PM",
    slot: { day: "sat", from: "14:00", to: "18:00" },
  },
  {
    id: "sun-aft",
    label: "Sun afternoon · 2:00–6:00 PM",
    slot: { day: "sun", from: "14:00", to: "18:00" },
  },
  {
    id: "fri-eve",
    label: "Fri evening · 7:00–9:30 PM",
    slot: { day: "fri", from: "19:00", to: "21:30" },
  },
  {
    id: "sat-eve",
    label: "Sat evening · 6:30–9:30 PM",
    slot: { day: "sat", from: "18:30", to: "21:30" },
  },
] as const;

const AGE_PRESETS = [
  { label: "22–28", value: { min: 22, max: 28 } },
  { label: "25–33", value: { min: 25, max: 33 } },
  { label: "28–36", value: { min: 28, max: 36 } },
  { label: "32–42", value: { min: 32, max: 42 } },
] as const;

const REQUIRED_FACT_KEYS = [
  "self.city_region",
  "self.relationship_goal",
  "self.availability",
  "seeking.age_range",
  "seeking.relationship_goals",
  "date.budget_per_person",
] as const;

type SupportedCurrency = "CNY" | "USD" | "CAD";

function readFact(facts: readonly ProfileFactItem[], key: string): ProfileFactItem | undefined {
  return facts.find((f) => f.key === key);
}

function sameAgeRange(val: unknown, target: { min: number; max: number }): boolean {
  if (typeof val !== "object" || val === null) return false;
  const r = val as { min?: unknown; max?: unknown };
  return r.min === target.min && r.max === target.max;
}

function sameBudget(val: unknown, currency: string, minor: number): boolean {
  if (typeof val !== "object" || val === null) return false;
  const b = val as { currency?: unknown; max_minor?: unknown };
  const cur = typeof b.currency === "string" ? b.currency : "USD";
  return cur === currency && b.max_minor === minor;
}

function readBudgetCurrency(val: unknown, cityCode: unknown): SupportedCurrency {
  if (typeof val === "object" && val !== null) {
    const cur = (val as { currency?: unknown }).currency;
    if (cur === "USD" || cur === "CAD" || cur === "CNY") return cur;
  }
  if (typeof cityCode === "string") {
    const city = AI_PAGE.cities.find((c) => c.code === cityCode);
    if (city !== undefined) return city.currency;
  }
  return "USD";
}

function readSlots(val: unknown): readonly { day: string; from: string; to: string }[] {
  if (!Array.isArray(val)) return [];
  return val.filter(
    (x): x is { day: string; from: string; to: string } =>
      typeof x === "object" &&
      x !== null &&
      typeof (x as { day?: unknown }).day === "string" &&
      typeof (x as { from?: unknown }).from === "string" &&
      typeof (x as { to?: unknown }).to === "string",
  );
}

function readStringArray(val: unknown): readonly string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((x): x is string => typeof x === "string");
}

function labelFor(key: string): string {
  return AI_PAGE.factLabels[key] ?? key;
}

export function ProfileSheet({
  visible,
  api,
  session,
  onClose,
  onApproved,
}: {
  readonly visible: boolean;
  readonly api: Api;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onApproved: () => void;
}) {
  const [overview, setOverview] = useState<ProfileOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const lockRef = useRef(false);

  useEffect(() => {
    if (!visible || api.getProfile === undefined) return;
    let active = true;
    const load = async () => {
      setBusy(true);
      setMessage(null);
      try {
        const res = await api.getProfile?.(session);
        if (active && res !== undefined) setOverview(res);
      } catch {
        if (active) setMessage({ text: COMMON.loadFailed, tone: "error" });
      } finally {
        if (active) setBusy(false);
      }
    };
    void Promise.resolve().then(load);
    return () => {
      active = false;
    };
  }, [api, session, visible]);

  const applyPatch = useCallback(
    async (patches: readonly FactPatch[]) => {
      if (lockRef.current || api.patchProfileFacts === undefined) return;
      lockRef.current = true;
      setBusy(true);
      setMessage(null);
      try {
        const next = await api.patchProfileFacts(session, patches);
        setOverview((prev) => ({
          ...next,
          approved: next.approved ?? prev?.approved ?? null,
        }));
      } catch {
        setMessage({ text: "Couldn't save preference. Please try again.", tone: "error" });
      } finally {
        lockRef.current = false;
        setBusy(false);
      }
    },
    [api, session],
  );

  const facts = useMemo(
    () => overview?.draft?.facts ?? overview?.approved?.facts ?? [],
    [overview],
  );
  const missingValues = REQUIRED_FACT_KEYS.filter((key) => readFact(facts, key) === undefined);

  const cityFact = readFact(facts, "self.city_region");
  const genderFact = readFact(facts, "self.gender");
  const seekingGendersFact = readFact(facts, "seeking.genders");
  const socialEnergyFact = readFact(facts, "self.social_energy");
  const attachmentFact = readFact(facts, "self.attachment_style");
  const conflictRepairFact = readFact(facts, "self.conflict_repair");
  const conversationDepthFact = readFact(facts, "self.conversation_depth");
  const noveltyDriveFact = readFact(facts, "self.novelty_drive");
  const goalFact = readFact(facts, "self.relationship_goal");
  const availFact = readFact(facts, "self.availability");
  const ageFact = readFact(facts, "seeking.age_range");
  const seekingGoalsFact = readFact(facts, "seeking.relationship_goals");
  const budgetFact = readFact(facts, "date.budget_per_person");

  const activeCurrency = readBudgetCurrency(budgetFact?.value, cityFact?.value);
  const budgetPresets = AI_PAGE.budgetsByCurrency[activeCurrency];

  const currentSlots = readSlots(availFact?.value);
  const currentSeekingGoals = readStringArray(seekingGoalsFact?.value);
  const currentSeekingGenders = readStringArray(seekingGendersFact?.value);

  const toggleSlot = (slot: { day: string; from: string; to: string }) => {
    const exists = currentSlots.some(
      (s) => s.day === slot.day && s.from === slot.from && s.to === slot.to,
    );
    const next = exists
      ? currentSlots.filter(
          (s) => !(s.day === slot.day && s.from === slot.from && s.to === slot.to),
        )
      : [...currentSlots, slot];
    if (next.length === 0) return;
    void applyPatch([{ key: "self.availability", value: next, confirm: true }]);
  };

  const toggleSeekingGoal = (code: string) => {
    const exists = currentSeekingGoals.includes(code);
    const next = exists
      ? currentSeekingGoals.filter((c) => c !== code)
      : [...currentSeekingGoals, code];
    if (next.length === 0) return;
    void applyPatch([{ key: "seeking.relationship_goals", value: next, confirm: true }]);
  };

  const toggleSeekingGender = (code: string) => {
    const exists = currentSeekingGenders.includes(code);
    const next = exists
      ? currentSeekingGenders.filter((c) => c !== code)
      : [...currentSeekingGenders, code];
    if (next.length === 0) return;
    void applyPatch([{ key: "seeking.genders", value: next, confirm: true }]);
  };

  const confirmAllAndApprove = useCallback(async () => {
    if (lockRef.current || api.approveProfile === undefined) return;
    lockRef.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const unconfirmed = facts.filter((f) => f.provenance !== "confirmed");
      if (unconfirmed.length > 0 && api.patchProfileFacts !== undefined) {
        const updated = await api.patchProfileFacts(
          session,
          unconfirmed.map((f) => ({ key: f.key, value: f.value, confirm: true })),
        );
        setOverview((prev) => ({
          ...updated,
          approved: updated.approved ?? prev?.approved ?? null,
        }));
      }
      const res = await api.approveProfile(session);
      setOverview(res);
      setMessage({ text: AI_PAGE.profileApproved, tone: "success" });
      onApproved();
    } catch {
      setMessage({ text: "Complete all required preferences before saving.", tone: "error" });
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }, [api, facts, onApproved, session]);

  return (
    <Sheet
      visible={visible}
      title={AI_PAGE.profileTitle}
      subtitle={AI_PAGE.profileSubtitle}
      onClose={onClose}
    >
      {message === null ? null : <Banner message={message.text} tone={message.tone} />}
      {busy && overview === null ? (
        <AppText variant="footnote" color="textSecondary" live="polite">
          {COMMON.loading}
        </AppText>
      ) : null}

      <Group title={labelFor("self.city_region")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.cities.map((c) => (
            <Chip
              key={c.code}
              label={c.label}
              selected={cityFact?.value === c.code}
              disabled={busy}
              onPress={() => {
                void applyPatch([{ key: "self.city_region", value: c.code, confirm: true }]);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("self.gender")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.genders.map((g) => (
            <Chip
              key={g.code}
              label={g.label}
              selected={genderFact?.value === g.code}
              disabled={busy}
              onPress={() => {
                void applyPatch([{ key: "self.gender", value: g.code, confirm: true }]);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("seeking.genders")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.genders.map((g) => (
            <Chip
              key={g.code}
              label={g.label}
              multi
              selected={currentSeekingGenders.includes(g.code)}
              disabled={busy}
              onPress={() => {
                toggleSeekingGender(g.code);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("self.relationship_goal")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.goals.map((g) => (
            <Chip
              key={g.code}
              label={g.label}
              selected={goalFact?.value === g.code}
              disabled={busy}
              onPress={() => {
                void applyPatch([{ key: "self.relationship_goal", value: g.code, confirm: true }]);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("seeking.relationship_goals")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.goals.map((g) => (
            <Chip
              key={g.code}
              label={g.label}
              multi
              selected={currentSeekingGoals.includes(g.code)}
              disabled={busy}
              onPress={() => {
                toggleSeekingGoal(g.code);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("self.availability")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AVAILABILITY_SLOTS.map((item) => {
            const active = currentSlots.some(
              (s) => s.day === item.slot.day && s.from === item.slot.from && s.to === item.slot.to,
            );
            return (
              <Chip
                key={item.id}
                label={item.label}
                multi
                selected={active}
                disabled={busy}
                onPress={() => {
                  toggleSlot(item.slot);
                }}
              />
            );
          })}
        </View>
      </Group>

      <Group title={labelFor("seeking.age_range")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AGE_PRESETS.map((preset) => (
            <Chip
              key={preset.label}
              label={preset.label}
              selected={sameAgeRange(ageFact?.value, preset.value)}
              disabled={busy}
              onPress={() => {
                void applyPatch([{ key: "seeking.age_range", value: preset.value, confirm: true }]);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("date.budget_per_person")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {budgetPresets.map((b) => (
            <Chip
              key={`${activeCurrency}-${String(b.minor)}`}
              label={b.label}
              selected={sameBudget(budgetFact?.value, activeCurrency, b.minor)}
              disabled={busy}
              onPress={() => {
                void applyPatch([
                  {
                    key: "date.budget_per_person",
                    value: { currency: activeCurrency, max_minor: b.minor },
                    confirm: true,
                  },
                ]);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("self.social_energy")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.socialEnergies.map((item) => (
            <Chip
              key={item.code}
              label={item.label}
              selected={socialEnergyFact?.value === item.code}
              disabled={busy}
              onPress={() => {
                void applyPatch([{ key: "self.social_energy", value: item.code, confirm: true }]);
              }}
            />
          ))}
        </View>
      </Group>

      <Group title={labelFor("self.attachment_style")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.attachmentStyles.map((item) => {
            const active = attachmentFact?.value === item.code;
            return (
              <Chip
                key={item.code}
                label={item.label}
                selected={active}
                disabled={busy}
                onPress={() => {
                  void applyPatch([
                    active
                      ? { key: "self.attachment_style", remove: true }
                      : { key: "self.attachment_style", value: item.code, confirm: true },
                  ]);
                }}
              />
            );
          })}
        </View>
      </Group>

      <Group title={labelFor("self.conflict_repair")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.conflictRepairs.map((item) => {
            const active = conflictRepairFact?.value === item.code;
            return (
              <Chip
                key={item.code}
                label={item.label}
                selected={active}
                disabled={busy}
                onPress={() => {
                  void applyPatch([
                    active
                      ? { key: "self.conflict_repair", remove: true }
                      : { key: "self.conflict_repair", value: item.code, confirm: true },
                  ]);
                }}
              />
            );
          })}
        </View>
      </Group>

      <Group title={labelFor("self.conversation_depth")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.conversationDepths.map((item) => {
            const active = conversationDepthFact?.value === item.code;
            return (
              <Chip
                key={item.code}
                label={item.label}
                selected={active}
                disabled={busy}
                onPress={() => {
                  void applyPatch([
                    active
                      ? { key: "self.conversation_depth", remove: true }
                      : { key: "self.conversation_depth", value: item.code, confirm: true },
                  ]);
                }}
              />
            );
          })}
        </View>
      </Group>

      <Group title={labelFor("self.novelty_drive")}>
        <View
          style={{
            paddingVertical: SPACE.md,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE.sm,
          }}
        >
          {AI_PAGE.noveltyDrives.map((item) => {
            const active = noveltyDriveFact?.value === item.code;
            return (
              <Chip
                key={item.code}
                label={item.label}
                selected={active}
                disabled={busy}
                onPress={() => {
                  void applyPatch([
                    active
                      ? { key: "self.novelty_drive", remove: true }
                      : { key: "self.novelty_drive", value: item.code, confirm: true },
                  ]);
                }}
              />
            );
          })}
        </View>
      </Group>

      <Button
        label={AI_PAGE.approveProfile}
        disabled={busy || missingValues.length > 0}
        onPress={() => {
          void confirmAllAndApprove();
        }}
      />
    </Sheet>
  );
}
