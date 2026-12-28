import type { Dataset, WebhookEventRow } from "@serendipity/fixtures";
import type pg from "pg";

type Row = Record<string, unknown>;

/** Multi-row INSERT; `casts` wraps a column's placeholder, e.g. { location: "ST_GeogFromText" }. */
async function insert(
  client: pg.ClientBase,
  table: string,
  rows: readonly Row[],
  casts: Record<string, string> = {},
): Promise<void> {
  const first = rows[0];
  if (first === undefined) return;
  const columns = Object.keys(first);
  const values: unknown[] = [];
  const tuples = rows.map((row) => {
    const placeholders = columns.map((column) => {
      values.push(row[column]);
      const placeholder = `$${String(values.length)}`;
      const cast = casts[column];
      return cast === undefined ? placeholder : `${cast}(${placeholder})`;
    });
    return `(${placeholders.join(", ")})`;
  });
  await client.query(
    `INSERT INTO app.${table} (${columns.join(", ")}) VALUES ${tuples.join(", ")}`,
    values,
  );
}

export interface LaunchVenueSeed {
  readonly name: string;
  readonly region: string;
  readonly category: "public_cafe" | "bookstore_cafe" | "museum_cafe" | "hotel_lounge";
  readonly neighborhood: string;
  readonly address: string;
  readonly longitude: number;
  readonly latitude: number;
  readonly isPublicSpace: true;
  readonly safeStartMinute: number;
  readonly safeEndMinute: number;
  readonly amountMinor: number;
  readonly currency: "USD" | "CAD" | "CNY";
  readonly safetyBadge: string;
  readonly accommodates: readonly string[];
}

const ALL_CAFE_DIETARY_ACCOMMODATIONS = [
  "vegetarian",
  "vegan",
  "halal",
  "kosher",
  "no_pork",
  "no_beef",
  "no_alcohol",
  "lactose_free",
  "gluten_free",
  "nut_allergy",
  "seafood_allergy",
  "shellfish_allergy",
  "egg_allergy",
] as const;

export const BAY_AREA_LAUNCH_VENUES: readonly LaunchVenueSeed[] = [
  // Silicon Valley (`US_SV`: Menlo Park / Palo Alto / Stanford / Mountain View / Los Altos / South Bay) — 9 real venues
  {
    name: "Kepler's Books & Literary Café",
    region: "US_SV",
    category: "bookstore_cafe",
    neighborhood: "Menlo Park",
    address: "1010 El Camino Real, Menlo Park, CA 94025",
    longitude: -122.1833,
    latitude: 37.4529,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Bell's Books & Café",
    region: "US_SV",
    category: "bookstore_cafe",
    neighborhood: "Palo Alto",
    address: "536 Emerson St, Palo Alto, CA 94301",
    longitude: -122.1614,
    latitude: 37.4443,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Verve Coffee Roasters",
    region: "US_SV",
    category: "public_cafe",
    neighborhood: "Palo Alto",
    address: "162 University Ave, Palo Alto, CA 94301",
    longitude: -122.1636,
    latitude: 37.4445,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Cantor Arts Center Café",
    region: "US_SV",
    category: "museum_cafe",
    neighborhood: "Stanford",
    address: "328 Lomita Dr, Stanford, CA 94305",
    longitude: -122.1707,
    latitude: 37.4337,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Blue Bottle HanaHaus",
    region: "US_SV",
    category: "public_cafe",
    neighborhood: "Palo Alto",
    address: "456 University Ave, Palo Alto, CA 94301",
    longitude: -122.1592,
    latitude: 37.4478,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Books Inc. Castro St",
    region: "US_SV",
    category: "bookstore_cafe",
    neighborhood: "Mountain View",
    address: "317 Castro St, Mountain View, CA 94041",
    longitude: -122.0789,
    latitude: 37.3923,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Red Rock Coffee",
    region: "US_SV",
    category: "public_cafe",
    neighborhood: "Mountain View",
    address: "201 Castro St, Mountain View, CA 94041",
    longitude: -122.0781,
    latitude: 37.3935,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Linden Tree Books & Espresso",
    region: "US_SV",
    category: "bookstore_cafe",
    neighborhood: "Los Altos",
    address: "265 State St, Los Altos, CA 94022",
    longitude: -122.1165,
    latitude: 37.3788,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Voyager Craft Coffee",
    region: "US_SV",
    category: "public_cafe",
    neighborhood: "South Bay",
    address: "3985 Stevens Creek Blvd, Santa Clara, CA 95051",
    longitude: -121.9708,
    latitude: 37.3237,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  // San Francisco (`US_SF`) — 7 real venues
  {
    name: "City Lights & Vesuvio Espresso",
    region: "US_SF",
    category: "bookstore_cafe",
    neighborhood: "North Beach",
    address: "261 Columbus Ave, San Francisco, CA 94133",
    longitude: -122.4065,
    latitude: 37.7976,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Green Apple Books on the Park",
    region: "US_SF",
    category: "bookstore_cafe",
    neighborhood: "Inner Richmond",
    address: "1231 9th Ave, San Francisco, CA 94122",
    longitude: -122.4664,
    latitude: 37.7654,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Dog Eared Books & Café Valencia",
    region: "US_SF",
    category: "bookstore_cafe",
    neighborhood: "Mission",
    address: "900 Valencia St, San Francisco, CA 94110",
    longitude: -122.4214,
    latitude: 37.7583,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "SFMOMA Sightglass Museum Café",
    region: "US_SF",
    category: "museum_cafe",
    neighborhood: "SoMa",
    address: "151 3rd St, San Francisco, CA 94103",
    longitude: -122.4011,
    latitude: 37.7857,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Ritual Coffee Hayes Valley",
    region: "US_SF",
    category: "public_cafe",
    neighborhood: "Hayes Valley",
    address: "432B Octavia St, San Francisco, CA 94102",
    longitude: -122.4243,
    latitude: 37.7764,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "The Booksmith Haight",
    region: "US_SF",
    category: "bookstore_cafe",
    neighborhood: "Haight-Ashbury",
    address: "1727 Haight St, San Francisco, CA 94117",
    longitude: -122.4505,
    latitude: 37.7694,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Saint Frank Coffee Russian Hill",
    region: "US_SF",
    category: "public_cafe",
    neighborhood: "Russian Hill",
    address: "2340 Polk St, San Francisco, CA 94109",
    longitude: -122.4221,
    latitude: 37.7984,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
] as const;

export const NORTH_AMERICA_SEED_VENUES = [
  ...BAY_AREA_LAUNCH_VENUES,
  {
    name: "McNally Jackson Books Café",
    region: "US_NYC",
    category: "bookstore_cafe",
    neighborhood: "SoHo",
    address: "134 Prince St, New York, NY 10012",
    longitude: -74.0005,
    latitude: 40.7253,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 1_800,
    currency: "USD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
  {
    name: "Type Books & Coffee",
    region: "CA_TOR",
    category: "bookstore_cafe",
    neighborhood: "Trinity Bellwoods",
    address: "883 Queen St W, Toronto, ON M6J 1G5",
    longitude: -79.412,
    latitude: 43.6461,
    isPublicSpace: true,
    safeStartMinute: 600,
    safeEndMinute: 1260,
    amountMinor: 2_000,
    currency: "CAD",
    safetyBadge: "Verified Public Venue",
    accommodates: ALL_CAFE_DIETARY_ACCOMMODATIONS,
  },
] as const;

/**
 * Idempotently upserts verified public launch venues (`BAY_AREA_LAUNCH_VENUES` +
 * `NORTH_AMERICA_SEED_VENUES`) into `app.venues` by `(region, lower(name))`.
 * Safe to run repeatedly on live/non-empty production databases.
 */
export async function seedLaunchVenues(
  client: pg.ClientBase,
  venues: readonly LaunchVenueSeed[] = NORTH_AMERICA_SEED_VENUES,
): Promise<{ readonly inserted: number; readonly updated: number; readonly total: number }> {
  let inserted = 0;
  let updated = 0;
  await client.query("BEGIN");
  try {
    for (const v of venues) {
      const pointWkt = `SRID=4326;POINT(${String(v.longitude)} ${String(v.latitude)})`;
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM app.venues WHERE region = $1 AND lower(name) = lower($2) ORDER BY created_at ASC LIMIT 1`,
        [v.region, v.name],
      );
      const existingId = existing.rows[0]?.id;
      if (existingId !== undefined) {
        await client.query(
          `UPDATE app.venues
           SET name = $2,
               address = $3,
               location = ST_GeogFromText($4),
               status = 'active',
               category = $5,
               neighborhood = $6,
               safety_badge = $7,
               is_public_space = true,
               safe_start_minute = $8,
               safe_end_minute = $9,
               amount_minor = $10,
               currency = $11,
               accommodates = $12::text[],
               updated_at = now()
           WHERE id = $1`,
          [
            existingId,
            v.name,
            v.address,
            pointWkt,
            v.category,
            v.neighborhood,
            v.safetyBadge,
            v.safeStartMinute,
            v.safeEndMinute,
            v.amountMinor,
            v.currency,
            [...v.accommodates],
          ],
        );
        updated += 1;
      } else {
        await client.query(
          `INSERT INTO app.venues (
             name, region, address, location, status, category, neighborhood,
             safety_badge, is_public_space, safe_start_minute, safe_end_minute,
             amount_minor, currency, accommodates
           )
           VALUES (
             $1, $2, $3, ST_GeogFromText($4), 'active', $5, $6,
             $7, true, $8, $9, $10, $11, $12::text[]
           )`,
          [
            v.name,
            v.region,
            v.address,
            pointWkt,
            v.category,
            v.neighborhood,
            v.safetyBadge,
            v.safeStartMinute,
            v.safeEndMinute,
            v.amountMinor,
            v.currency,
            [...v.accommodates],
          ],
        );
        inserted += 1;
      }
    }
    await client.query("COMMIT");
    return { inserted, updated, total: venues.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/** The row for one provider callback, as `seedDataset` writes it. */
export function webhookRow(event: WebhookEventRow): Row {
  return {
    id: event.id,
    provider: event.provider,
    event_id: event.eventId,
    event_type: event.eventType,
    signature_valid: event.signatureValid,
    payload_redacted: JSON.stringify(event.payloadRedacted),
    received_at: event.receivedAt,
    processed_at: event.processedAt,
  };
}

/** Inserts one callback; the database refuses a replay of one already stored. */
export async function insertWebhookEvent(
  client: pg.ClientBase,
  event: WebhookEventRow,
): Promise<void> {
  await insert(client, "payment_webhook_events", [webhookRow(event)]);
}

/**
 * Loads a fixtures dataset into a migrated, empty database in one
 * transaction. Refuses a database that already holds users, so fixture rows
 * never mix with other data. For local development and tests only.
 */
export async function seedDataset(client: pg.ClientBase, data: Dataset): Promise<void> {
  const existing = await client.query<{ count: string }>(`SELECT count(*) FROM app.users`);
  if (existing.rows[0]?.count !== "0") {
    throw new Error("refusing to seed: app.users is not empty (seed an empty, migrated database)");
  }
  await client.query("BEGIN");
  try {
    await insert(
      client,
      "users",
      data.users.map((u) => ({
        id: u.id,
        status: u.status,
        created_at: u.createdAt,
        deleted_at: u.deletedAt,
      })),
    );
    await insert(
      client,
      "venues",
      data.venues.map((v) => ({
        id: v.id,
        name: v.name,
        region: v.region,
        address: v.address,
        location: `SRID=4326;POINT(${String(v.longitude)} ${String(v.latitude)})`,
        status: v.status,
      })),
      { location: "ST_GeogFromText" },
    );
    await insert(
      client,
      "venue_slots",
      data.venueSlots.map((s) => ({
        id: s.id,
        venue_id: s.venueId,
        starts_at: s.startsAt,
        ends_at: s.endsAt,
        capacity: s.capacity,
        reserved: s.reserved,
        status: s.status,
      })),
    );
    await insert(
      client,
      "dates",
      data.dates.map((d) => ({
        id: d.id,
        user_a: d.userA,
        user_b: d.userB,
        venue_id: d.venueId,
        venue_slot_id: d.venueSlotId,
        status: d.status,
        machine_version: d.machineVersion,
        revision: d.revision,
        machine_context: JSON.stringify(d.machineContext),
        start_at: d.startAt,
        end_at: d.endAt,
        booking_ref: d.bookingRef,
        policy_snapshot_hash: d.policySnapshotHash,
      })),
    );
    await insert(
      client,
      "date_invites",
      data.dateInvites.map((i) => ({
        id: i.id,
        date_id: i.dateId,
        user_id: i.userId,
        status: i.status,
        responded_at: i.respondedAt,
        expires_at: i.expiresAt,
      })),
    );
    await insert(
      client,
      "checkins",
      data.checkins.map((c) => ({
        id: c.id,
        date_id: c.dateId,
        user_id: c.userId,
        method: c.method,
        verified_at: c.verifiedAt,
        venue_attested: c.venueAttested,
      })),
    );
    await insert(
      client,
      "payment_orders",
      data.paymentOrders.map((o) => ({
        id: o.id,
        date_id: o.dateId,
        user_id: o.userId,
        amount_minor: o.amountMinor,
        currency: o.currency,
        state: o.state,
        provider: o.provider,
        provider_order_id: o.providerOrderId,
        idempotency_key: o.idempotencyKey,
        paid_at: o.paidAt,
      })),
    );
    await insert(client, "payment_webhook_events", data.webhookEvents.map(webhookRow));
    await insert(
      client,
      "refunds",
      data.refunds.map((r) => ({
        id: r.id,
        payment_order_id: r.paymentOrderId,
        amount_minor: r.amountMinor,
        state: r.state,
        reason: r.reason,
        requested_by: r.requestedBy,
        idempotency_key: r.idempotencyKey,
      })),
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
