/**
 * Sovereign Long-Term Agent Memory & 8D Bayesian Preference Posterior Repository
 * (`app.agent_memories` and `app.preference_posteriors`, migration 0022).
 *
 * Every memory row is strictly user-scoped and scrubbed of PII before storage;
 * counterpart user IDs, names, contacts, or raw profile facts are NEVER stored.
 */
import {
  LATENT_AXES,
  buildEpisodicOutcomeSummary,
  createInitialPreferencePosterior,
  detectPreferenceDivergence,
  encodePersonLatentVector,
  updatePreferencePosterior,
} from "@serendipity/matching";
import type {
  FactInput,
  LatentAxis,
  LatentVector8D,
  MemorySourceType,
  PosteriorObservation,
  PreferencePosteriorState,
  SubtextSignal,
} from "@serendipity/matching";
import { redactText } from "@serendipity/redact";
import { randomUUID } from "node:crypto";

import type { Queryable } from "./queryable.js";

export type AgentMemoryTier = "stated" | "semantic" | "subtext" | "episodic_outcome";

export interface NewAgentMemory {
  readonly tier: AgentMemoryTier;
  readonly axis: string;
  readonly summary: string;
  readonly signalWeight: number;
  readonly confidence: number;
  readonly sourceType: MemorySourceType;
  readonly sourceRef?: string | null | undefined;
}

export interface StoredAgentMemory {
  readonly id: string;
  readonly userId: string;
  readonly tier: AgentMemoryTier;
  readonly axis: string;
  readonly summaryRedacted: string;
  readonly signalWeight: number;
  readonly confidence: number;
  readonly sourceType: MemorySourceType;
  readonly sourceRef: string | null;
  readonly createdAt: Date;
}

export interface AgentMemoryRepository {
  getPosterior(userId: string): Promise<PreferencePosteriorState | null>;
  upsertPosterior(userId: string, state: PreferencePosteriorState, now: Date): Promise<void>;
  initializeOrSyncFromProfile(
    userId: string,
    facts: FactInput,
    subtext: readonly SubtextSignal[],
    now: Date,
  ): Promise<PreferencePosteriorState>;
  appendMemories(
    userId: string,
    entries: readonly NewAgentMemory[],
    now: Date,
  ): Promise<readonly StoredAgentMemory[]>;
  listMemories(
    userId: string,
    options?: { readonly tier?: AgentMemoryTier; readonly limit?: number },
  ): Promise<readonly StoredAgentMemory[]>;
  recordObservation(input: {
    readonly userId: string;
    readonly observation: PosteriorObservation;
    readonly facts?: FactInput;
    readonly sourceRef?: string | null | undefined;
    readonly now: Date;
  }): Promise<PreferencePosteriorState>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0));
}

function toVector8(arr: readonly number[] | null | undefined, fallback: number): LatentVector8D {
  const src = Array.isArray(arr) ? arr : [];
  return [
    Number(src[0] ?? fallback),
    Number(src[1] ?? fallback),
    Number(src[2] ?? fallback),
    Number(src[3] ?? fallback),
    Number(src[4] ?? fallback),
    Number(src[5] ?? fallback),
    Number(src[6] ?? fallback),
    Number(src[7] ?? fallback),
  ];
}

export function isLatentVector8D(value: unknown): value is LatentVector8D {
  return (
    Array.isArray(value) &&
    value.length === 8 &&
    value.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function sanitizeSummary(raw: string): string {
  const clean = redactText(raw).trim().slice(0, 500);
  return clean.length > 0 ? clean : "已记录一条匿名偏好校准信号。";
}

function sanitizeInsight(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = redactText(raw).trim().slice(0, 500);
  return trimmed.length > 0 ? trimmed : null;
}

interface PosteriorRow {
  stated_mean: number[];
  posterior_mean: number[];
  posterior_variance: number[];
  observation_count: number;
  divergence_score: string | number;
  divergence_insight: string | null;
}

interface MemoryRow {
  id: string;
  user_id: string;
  tier: AgentMemoryTier;
  axis: string;
  summary_redacted: string;
  signal_weight: string | number;
  confidence: string | number;
  source_type: MemorySourceType;
  source_ref: string | null;
  created_at: Date;
}

function rowToPosterior(row: PosteriorRow): PreferencePosteriorState {
  return {
    statedMean: toVector8(row.stated_mean, 0),
    posteriorMean: toVector8(row.posterior_mean, 0),
    posteriorVariance: toVector8(row.posterior_variance, 0.5),
    observationCount: row.observation_count,
    divergenceScore: Number(row.divergence_score),
    divergenceInsight: row.divergence_insight,
  };
}

function rowToMemory(row: MemoryRow): StoredAgentMemory {
  return {
    id: row.id,
    userId: row.user_id,
    tier: row.tier,
    axis: row.axis,
    summaryRedacted: row.summary_redacted,
    signalWeight: Number(row.signal_weight),
    confidence: Number(row.confidence),
    sourceType: row.source_type,
    sourceRef: row.source_ref,
    createdAt: row.created_at,
  };
}

function dominantAxisOfVector(z: LatentVector8D): LatentAxis {
  let bestIdx = 0;
  let bestAbs = -1;
  for (let d = 0; d < 8; d += 1) {
    const abs = Math.abs(z[d] ?? 0);
    if (abs > bestAbs) {
      bestAbs = abs;
      bestIdx = d;
    }
  }
  return LATENT_AXES[bestIdx] ?? "social_energy";
}

/**
 * Resolves a counterpart's 8D latent vector inside a DB transaction without ever
 * exposing counterpart facts outside the database layer.
 */
export async function resolveCounterpartLatentInDb(
  db: Queryable,
  counterpartUserId: string,
  cachedVector?: unknown,
): Promise<LatentVector8D> {
  if (isLatentVector8D(cachedVector)) return cachedVector;

  const { rows: profRows } = await db.query<{ structured_json: unknown }>(
    `SELECT structured_json
     FROM app.profile_versions
     WHERE user_id = $1 AND approval_state = 'approved'
     ORDER BY version DESC LIMIT 1`,
    [counterpartUserId],
  );
  const snapshot = profRows[0]?.structured_json;
  const { rows: subRows } = await db.query<{
    axis: string;
    signal_weight: string | number;
    confidence: string | number;
  }>(
    `SELECT axis, signal_weight, confidence
     FROM app.agent_memories
     WHERE user_id = $1 AND tier = 'subtext'
     ORDER BY created_at DESC LIMIT 8`,
    [counterpartUserId],
  );
  const validAxes = new Set<string>(LATENT_AXES);
  const subtext: SubtextSignal[] = subRows
    .filter((r) => validAxes.has(r.axis))
    .map((r) => ({
      axis: r.axis as LatentAxis,
      signalWeight: Number(r.signal_weight),
      confidence: Number(r.confidence),
    }));

  return encodePersonLatentVector((snapshot ?? {}) as FactInput, subtext);
}

async function loadUserApprovedFactsInDb(db: Queryable, userId: string): Promise<FactInput> {
  const { rows } = await db.query<{ structured_json: unknown }>(
    `SELECT structured_json
     FROM app.profile_versions
     WHERE user_id = $1
     ORDER BY (approval_state = 'approved') DESC, version DESC
     LIMIT 1`,
    [userId],
  );
  return (rows[0]?.structured_json ?? {}) as FactInput;
}

export function pgAgentMemoryRepository(db: Queryable): AgentMemoryRepository {
  async function getPosterior(userId: string): Promise<PreferencePosteriorState | null> {
    const { rows } = await db.query<PosteriorRow>(
      `SELECT stated_mean, posterior_mean, posterior_variance,
              observation_count, divergence_score, divergence_insight
       FROM app.preference_posteriors
       WHERE user_id = $1`,
      [userId],
    );
    const row = rows[0];
    return row === undefined ? null : rowToPosterior(row);
  }

  async function upsertPosterior(
    userId: string,
    state: PreferencePosteriorState,
    now: Date,
  ): Promise<void> {
    const safeScore = Number(clamp(state.divergenceScore, 0, 1).toFixed(4));
    const safeInsight = sanitizeInsight(state.divergenceInsight);
    await db.query(
      `INSERT INTO app.preference_posteriors (
         user_id, stated_mean, posterior_mean, posterior_variance,
         observation_count, divergence_score, divergence_insight, updated_at
       )
       VALUES ($1, $2::double precision[], $3::double precision[], $4::double precision[], $5, $6, $7, $8)
       ON CONFLICT (user_id) DO UPDATE SET
         stated_mean = EXCLUDED.stated_mean,
         posterior_mean = EXCLUDED.posterior_mean,
         posterior_variance = EXCLUDED.posterior_variance,
         observation_count = EXCLUDED.observation_count,
         divergence_score = EXCLUDED.divergence_score,
         divergence_insight = EXCLUDED.divergence_insight,
         updated_at = EXCLUDED.updated_at`,
      [
        userId,
        [...state.statedMean],
        [...state.posteriorMean],
        [...state.posteriorVariance],
        state.observationCount,
        safeScore,
        safeInsight,
        now,
      ],
    );
  }

  async function initializeOrSyncFromProfile(
    userId: string,
    facts: FactInput,
    subtext: readonly SubtextSignal[],
    now: Date,
  ): Promise<PreferencePosteriorState> {
    const existing = await getPosterior(userId);
    const fresh = createInitialPreferencePosterior(facts, subtext);
    if (existing === null || existing.observationCount === 0) {
      await upsertPosterior(userId, fresh, now);
      return fresh;
    }

    // Preserve learned experiential posterior while syncing updated stated prior
    const syncedDraft: PreferencePosteriorState = {
      ...existing,
      statedMean: fresh.statedMean,
    };
    const div = detectPreferenceDivergence(syncedDraft);
    const synced: PreferencePosteriorState = {
      ...syncedDraft,
      divergenceScore: div.score,
      divergenceInsight: div.insight,
    };
    await upsertPosterior(userId, synced, now);
    return synced;
  }

  async function appendMemories(
    userId: string,
    entries: readonly NewAgentMemory[],
    now: Date,
  ): Promise<readonly StoredAgentMemory[]> {
    if (entries.length === 0) return [];
    const stored: StoredAgentMemory[] = [];
    for (const entry of entries) {
      const axis = entry.axis.trim().slice(0, 64) || "social_energy";
      const summary = sanitizeSummary(entry.summary);
      const weight = Number(clamp(entry.signalWeight, -1, 1).toFixed(4));
      const conf = Number(clamp(entry.confidence, 0, 1).toFixed(4));
      const ref =
        typeof entry.sourceRef === "string" && UUID_RE.test(entry.sourceRef)
          ? entry.sourceRef
          : null;
      const { rows } = await db.query<MemoryRow>(
        `INSERT INTO app.agent_memories (
           user_id, tier, axis, summary_redacted,
           signal_weight, confidence, source_type, source_ref, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, user_id, tier, axis, summary_redacted,
                   signal_weight, confidence, source_type, source_ref, created_at`,
        [userId, entry.tier, axis, summary, weight, conf, entry.sourceType, ref, now],
      );
      if (rows[0] !== undefined) stored.push(rowToMemory(rows[0]));
    }
    return stored;
  }

  async function listMemories(
    userId: string,
    options: { readonly tier?: AgentMemoryTier; readonly limit?: number } = {},
  ): Promise<readonly StoredAgentMemory[]> {
    const limit = Math.min(200, Math.max(1, options.limit ?? 50));
    if (options.tier !== undefined) {
      const { rows } = await db.query<MemoryRow>(
        `SELECT id, user_id, tier, axis, summary_redacted,
                signal_weight, confidence, source_type, source_ref, created_at
         FROM app.agent_memories
         WHERE user_id = $1 AND tier = $2
         ORDER BY created_at DESC LIMIT $3`,
        [userId, options.tier, limit],
      );
      return rows.map(rowToMemory);
    }
    const { rows } = await db.query<MemoryRow>(
      `SELECT id, user_id, tier, axis, summary_redacted,
              signal_weight, confidence, source_type, source_ref, created_at
       FROM app.agent_memories
       WHERE user_id = $1
       ORDER BY created_at DESC LIMIT $2`,
      [userId, limit],
    );
    return rows.map(rowToMemory);
  }

  async function recordObservation(input: {
    readonly userId: string;
    readonly observation: PosteriorObservation;
    readonly facts?: FactInput;
    readonly sourceRef?: string | null | undefined;
    readonly now: Date;
  }): Promise<PreferencePosteriorState> {
    let base = await getPosterior(input.userId);
    if (base === null) {
      const facts = input.facts ?? (await loadUserApprovedFactsInDb(db, input.userId));
      base = createInitialPreferencePosterior(facts, []);
    }

    const updated = updatePreferencePosterior(base, input.observation);
    await upsertPosterior(input.userId, updated, input.now);

    if (input.observation.kind === "post_date_feedback") {
      const obs = input.observation;
      const positive =
        obs.feltSafe &&
        (obs.wantsToContinue ||
          obs.feltUnexpectedSpark === true ||
          (obs.comfort >= 4 && obs.energyAfter !== "drained"));
      const domAxis =
        detectPreferenceDivergence(updated).dominantAxis ??
        dominantAxisOfVector(obs.counterpartLatent);
      const summary = buildEpisodicOutcomeSummary({
        dominantAxis: domAxis,
        positive,
        energyAfter: obs.energyAfter,
        feltUnexpectedSpark: obs.feltUnexpectedSpark,
      });
      await appendMemories(
        input.userId,
        [
          {
            tier: "episodic_outcome",
            axis: domAxis,
            summary,
            signalWeight: positive ? 0.8 : -0.75,
            confidence:
              obs.feltUnexpectedSpark === true || obs.energyAfter === "drained" ? 0.92 : 0.8,
            sourceType: "post_date_feedback",
            sourceRef: input.sourceRef ?? null,
          },
        ],
        input.now,
      );
    }

    return updated;
  }

  return {
    getPosterior,
    upsertPosterior,
    initializeOrSyncFromProfile,
    appendMemories,
    listMemories,
    recordObservation,
  };
}

/**
 * Zero-dependency in-memory `AgentMemoryRepository` for fast unit and contract tests.
 */
export function inMemoryAgentMemoryRepository(): AgentMemoryRepository {
  const posteriors = new Map<string, PreferencePosteriorState>();
  const memories = new Map<string, StoredAgentMemory[]>();

  return {
    getPosterior(userId) {
      return Promise.resolve(posteriors.get(userId) ?? null);
    },

    upsertPosterior(userId, state) {
      posteriors.set(userId, {
        ...state,
        divergenceScore: Number(clamp(state.divergenceScore, 0, 1).toFixed(4)),
        divergenceInsight: sanitizeInsight(state.divergenceInsight),
      });
      return Promise.resolve();
    },

    async initializeOrSyncFromProfile(userId, facts, subtext, now) {
      const existing = posteriors.get(userId) ?? null;
      const fresh = createInitialPreferencePosterior(facts, subtext);
      if (existing === null || existing.observationCount === 0) {
        await this.upsertPosterior(userId, fresh, now);
        return fresh;
      }
      const draft: PreferencePosteriorState = {
        ...existing,
        statedMean: fresh.statedMean,
      };
      const div = detectPreferenceDivergence(draft);
      const synced: PreferencePosteriorState = {
        ...draft,
        divergenceScore: div.score,
        divergenceInsight: div.insight,
      };
      await this.upsertPosterior(userId, synced, now);
      return synced;
    },

    appendMemories(userId, entries, now) {
      const list = memories.get(userId) ?? [];
      const created: StoredAgentMemory[] = entries.map((entry) => ({
        id: randomUUID(),
        userId,
        tier: entry.tier,
        axis: entry.axis.trim().slice(0, 64) || "social_energy",
        summaryRedacted: sanitizeSummary(entry.summary),
        signalWeight: Number(clamp(entry.signalWeight, -1, 1).toFixed(4)),
        confidence: Number(clamp(entry.confidence, 0, 1).toFixed(4)),
        sourceType: entry.sourceType,
        sourceRef:
          typeof entry.sourceRef === "string" && UUID_RE.test(entry.sourceRef)
            ? entry.sourceRef
            : null,
        createdAt: now,
      }));
      memories.set(userId, [...created, ...list]);
      return Promise.resolve(created);
    },

    listMemories(userId, options = {}) {
      const list = memories.get(userId) ?? [];
      const filtered =
        options.tier === undefined ? list : list.filter((m) => m.tier === options.tier);
      const limit = Math.min(200, Math.max(1, options.limit ?? 50));
      return Promise.resolve(filtered.slice(0, limit));
    },

    async recordObservation(input) {
      const base =
        posteriors.get(input.userId) ?? createInitialPreferencePosterior(input.facts ?? {}, []);
      const updated = updatePreferencePosterior(base, input.observation);
      await this.upsertPosterior(input.userId, updated, input.now);

      if (input.observation.kind === "post_date_feedback") {
        const obs = input.observation;
        const positive =
          obs.feltSafe &&
          (obs.wantsToContinue ||
            obs.feltUnexpectedSpark === true ||
            (obs.comfort >= 4 && obs.energyAfter !== "drained"));
        const domAxis =
          detectPreferenceDivergence(updated).dominantAxis ??
          dominantAxisOfVector(obs.counterpartLatent);
        await this.appendMemories(
          input.userId,
          [
            {
              tier: "episodic_outcome",
              axis: domAxis,
              summary: buildEpisodicOutcomeSummary({
                dominantAxis: domAxis,
                positive,
                energyAfter: obs.energyAfter,
                feltUnexpectedSpark: obs.feltUnexpectedSpark,
              }),
              signalWeight: positive ? 0.8 : -0.75,
              confidence:
                obs.feltUnexpectedSpark === true || obs.energyAfter === "drained" ? 0.92 : 0.8,
              sourceType: "post_date_feedback",
              sourceRef: input.sourceRef ?? null,
            },
          ],
          input.now,
        );
      }
      return updated;
    },
  };
}
