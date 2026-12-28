import { randomUUID } from "node:crypto";

import { redactFields } from "@serendipity/redact";

import type { Queryable } from "./queryable.js";

export const PRODUCT_EVENT_NAMES = [
  "skill_md_fetched",
  "pair_code_created",
  "pair_completed",
  "agent_registered",
  "claim_redeemed",
  "web_ai_imported",
  "date_arranged",
  "date_checked_in",
  "date_revealed",
  "mutual_connection_unlocked",
  "contact_swapped",
] as const;

export type ProductEventName = (typeof PRODUCT_EVENT_NAMES)[number];

export function isProductEventName(value: unknown): value is ProductEventName {
  return typeof value === "string" && (PRODUCT_EVENT_NAMES as readonly string[]).includes(value);
}

export interface NewProductEvent {
  readonly eventName: ProductEventName;
  readonly userId?: string | null | undefined;
  readonly region?: string | null | undefined;
  readonly channel?: string | null | undefined;
  readonly auraId?: string | null | undefined;
  readonly spyDomain?: string | null | undefined;
  readonly properties?: Readonly<Record<string, unknown>> | undefined;
}

export interface StoredProductEvent {
  readonly id: string;
  readonly eventName: ProductEventName;
  readonly userId: string | null;
  readonly region: string | null;
  readonly channel: string | null;
  readonly auraId: string | null;
  readonly spyDomain: string | null;
  readonly properties: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
}

export interface ProductTelemetryRepository {
  record(event: NewProductEvent, now?: Date): Promise<void>;
  listRecent?(limit?: number): Promise<readonly StoredProductEvent[]>;
}

const FORBIDDEN_PROP_KEYS = new Set([
  "phone",
  "raw_phone",
  "email",
  "name",
  "full_name",
  "token",
  "access_token",
  "refresh_token",
  "agent_token",
  "claim_code",
  "pair_code",
  "code",
  "body",
  "details",
  "value",
  "address",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeShortToken(raw: string | null | undefined, max = 64): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, max);
  return trimmed !== "" && /^[A-Za-z0-9._:-]+$/.test(trimmed) ? trimmed : null;
}

function sanitizeProperties(
  raw: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  if (raw === undefined) return {};
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_PROP_KEYS.has(k.toLowerCase())) continue;
    if (typeof v === "number" || typeof v === "boolean" || v === null) {
      filtered[k] = v;
    } else if (typeof v === "string" && v.length <= 120) {
      filtered[k] = v;
    }
  }
  return redactFields(filtered);
}

export function noopProductTelemetryRepository(): ProductTelemetryRepository {
  return {
    record() {
      return Promise.resolve();
    },
    listRecent() {
      return Promise.resolve([]);
    },
  };
}

export interface InMemoryProductTelemetryRepository extends ProductTelemetryRepository {
  readonly events: StoredProductEvent[];
}

export function inMemoryProductTelemetryRepository(): InMemoryProductTelemetryRepository {
  const events: StoredProductEvent[] = [];
  return {
    events,
    record(event, now = new Date()) {
      const safeUserId =
        typeof event.userId === "string" && UUID_RE.test(event.userId) ? event.userId : null;
      events.push({
        id: randomUUID(),
        eventName: event.eventName,
        userId: safeUserId,
        region: sanitizeShortToken(event.region, 32),
        channel: sanitizeShortToken(event.channel, 32),
        auraId: sanitizeShortToken(event.auraId, 32),
        spyDomain: sanitizeShortToken(event.spyDomain, 32),
        properties: sanitizeProperties(event.properties),
        createdAt: now,
      });
      return Promise.resolve();
    },
    listRecent(limit = 200) {
      return Promise.resolve([...events].reverse().slice(0, limit));
    },
  };
}

export function pgProductTelemetryRepository(
  db: Queryable,
  options: { readonly onError?: ((err: unknown) => void) | undefined } = {},
): ProductTelemetryRepository {
  return {
    async record(event, now = new Date()) {
      const safeUserId =
        typeof event.userId === "string" && UUID_RE.test(event.userId) ? event.userId : null;
      const region = sanitizeShortToken(event.region, 32);
      const channel = sanitizeShortToken(event.channel, 32);
      const auraId = sanitizeShortToken(event.auraId, 32);
      const spyDomain = sanitizeShortToken(event.spyDomain, 32);
      const props = sanitizeProperties(event.properties);
      try {
        await db.query(
          `INSERT INTO app.product_events (
             event_name, user_id, region, channel, aura_id, spy_domain, properties, created_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
          [
            event.eventName,
            safeUserId,
            region,
            channel,
            auraId,
            spyDomain,
            JSON.stringify(props),
            now,
          ],
        );
      } catch (error) {
        options.onError?.(error);
      }
    },

    async listRecent(limit = 200) {
      const cap = Math.max(1, Math.min(500, limit));
      const { rows } = await db.query<{
        id: string;
        event_name: ProductEventName;
        user_id: string | null;
        region: string | null;
        channel: string | null;
        aura_id: string | null;
        spy_domain: string | null;
        properties: Record<string, unknown>;
        created_at: Date;
      }>(
        `SELECT id, event_name, user_id, region, channel, aura_id, spy_domain, properties, created_at
         FROM app.product_events
         ORDER BY created_at DESC
         LIMIT $1`,
        [cap],
      );
      return rows.map((r) => ({
        id: r.id,
        eventName: r.event_name,
        userId: r.user_id,
        region: r.region,
        channel: r.channel,
        auraId: r.aura_id,
        spyDomain: r.spy_domain,
        properties: r.properties,
        createdAt: r.created_at,
      }));
    },
  };
}
