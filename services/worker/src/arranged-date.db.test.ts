import { randomUUID } from "node:crypto";

import {
  migrate,
  pgPaymentRepository,
  pgHomeRepository,
  pgInvitationRepository,
  pgCheckinRepository,
} from "@serendipity/db";
import { createTestDatabase } from "@serendipity/db/test-db";
import { invitationView } from "@serendipity/invitations";
import { createSandboxPaymentProvider } from "@serendipity/payments";
import pg from "pg";
import { expect, it } from "vitest";

import { pgMatchingStore, runMatchingCycle } from "./matching-pipeline.js";

it("arranges a single date, shares one phrase, keeps passes private and releases unused slots", async () => {
  const db = await createTestDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  const now = new Date("2026-11-17T10:00:00Z");
  try {
    await migrate(db.url, "up");
    const a = randomUUID(),
      b = randomUUID();
    for (const id of [a, b]) {
      await pool.query("INSERT INTO app.users (id,status) VALUES ($1,'active')", [id]);
      await pool.query(
        `INSERT INTO app.identity_attestations
        (user_id, provider, provider_ref, age_verified, real_person_verified, verified_at)
        VALUES ($1,'fake',$2,true,true,now())`,
        [id, randomUUID()],
      );
      await pool.query(
        `INSERT INTO app.consent_grants (user_id,scope,recipient_class,purpose,version)
          VALUES ($1,'profile_matching','platform','matching',1),($1,'venue_booking','venue','booking',1)`,
        [id],
      );
      const rules = {
        "self.city_region": "US_NYC",
        "self.relationship_goal": "long_term",
        "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
        "seeking.age_range": { min: 22, max: 35 },
        "seeking.relationship_goals": ["long_term"],
        "self.gender": id === a ? "woman" : "man",
        "seeking.genders": [id === a ? "man" : "woman"],
        "date.budget_per_person": { currency: "USD", max_minor: 3500 },
      };
      const version = randomUUID();
      await pool.query(
        `INSERT INTO app.profile_versions(id,user_id,version,approval_state,structured_json,approved_at)
        VALUES ($1,$2,1,'approved',$3,now())`,
        [version, id, JSON.stringify({ schema_version: 1, hard_rules: rules })],
      );
      for (const [key, val] of Object.entries({
        ...rules,
        "self.birth_year": 1997,
        "self.interests": ["music", "private_marker"],
        "self.social_energy": id === a ? "calm_intimate" : "balanced",
      })) {
        await pool.query(
          `INSERT INTO app.profile_facts(profile_version_id,key,value,provenance,certainty,visibility_scope)
          VALUES ($1,$2,$3,'confirmed','high','matching')`,
          [version, key, JSON.stringify(val)],
        );
      }
    }
    await pool.query(`INSERT INTO app.venues(name,region,address,location,status,category,amount_minor,currency)
      VALUES ('Test Café','US_NYC','Test street',ST_GeogFromText('POINT(-73 41)'),'active','bookstore_cafe',1800,'USD')`);
    const store = pgMatchingStore(pool);
    const run = (paidBooking = false, at = now) =>
      runMatchingCycle(store, at, { a2aNegotiationEnabled: true, paidBooking });
    const concurrent = await Promise.all([run(), run()]);
    expect(concurrent[0].createdDates + concurrent[1].createdDates).toBe(1);
    const home = pgHomeRepository(pool);
    const alice = (await home.forUser(a, now))?.upcoming;
    const bob = (await home.forUser(b, now))?.upcoming;
    if (!alice?.meeting || !bob?.meeting) throw new Error("Missing arranged card");
    expect(alice.dateState).toBe("CONFIRMED");
    expect(alice.meeting.role).not.toBe(bob.meeting.role);
    expect([alice.meeting.role, bob.meeting.role].sort()).toEqual(["ask", "reply"]);
    expect(alice.meeting.call).toBe(bob.meeting.call);
    expect(alice.meeting.reply).toBe(bob.meeting.reply);
    expect(alice.meeting.nod).toBe(bob.meeting.nod);
    expect(alice.meeting.phrase).toBe(`${alice.meeting.call} — ${alice.meeting.reply}`);
    expect(alice.meeting.phrase).toBe(bob.meeting.phrase);
    expect(alice.meeting.opener).toBe("Which song would you play in here?");
    expect(alice.meeting.tip).not.toBe(bob.meeting.tip);
    expect(JSON.stringify(alice.meeting)).not.toContain("private_marker");
    expect(alice.matchReasons).toBeUndefined();
    const invites = pgInvitationRepository(pool);
    const record = await invites.forUserDate(a, alice.id);
    if (!record) throw new Error("Missing detail");
    const view = invitationView(record, now);
    expect(view.status).toBe("confirmed");
    expect(view.meeting).toEqual(alice.meeting);
    expect(view.match_reasons).toEqual([]);
    expect(JSON.stringify(view)).not.toContain(bob.meeting.tip);
    expect(JSON.stringify(view)).not.toContain("private_marker");
    expect(await invites.forUserDate(randomUUID(), alice.id)).toBeNull();
    expect((await invites.answer(a, alice.id, "accept", now)).kind).toBe("not_found");
    expect((await pool.query("SELECT * FROM app.date_invites")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM app.payment_orders")).rowCount).toBe(0);
    const checkins = pgCheckinRepository(pool);
    const pass = await checkins.passForUserDate(a, alice.id, "test");
    expect(pass?.checkinCode).toMatch(/^\d{6}$/);
    expect(pass?.checkinCode).not.toBe(alice.meeting.phrase);
    await checkins.checkIn(a, alice.id, "qr", "test", new Date(alice.startsAt));
    expect((await home.forUser(b, now))?.upcoming?.meeting?.phrase).toBe(alice.meeting.phrase);
    expect(await checkins.advanceEndedDates(new Date("2026-12-01"))).toBe(1);
    expect((await home.forUser(a, now))?.upcoming).toBeNull();
    expect((await run(true, new Date("2026-12-02"))).createdDates).toBe(1);
    expect((await home.forUser(a, now))?.upcoming).toMatchObject({
      dateState: "PAYMENT_PENDING",
      meeting: null,
    });
    expect((await pool.query("SELECT * FROM app.payment_orders")).rowCount).toBe(0);
    const payments = pgPaymentRepository(pool);
    const provider = createSandboxPaymentProvider({
      env: "test",
      secret: "sandbox-test-only-no-provider-needed",
    });
    const pending = (await home.forUser(b, now))?.upcoming;
    if (!pending) throw new Error("Missing prepaid arrangement");
    await payments.cancelAndRefund(a, pending.id, "user_cancel", provider, now);
    expect((await home.forUser(b, now))?.upcoming).toBeNull();

    const next = new Date("2026-12-10");
    expect((await run(false, next)).createdDates).toBe(1);
    const open = (await home.forUser(a, next))?.upcoming;
    if (!open) throw new Error("Missing open arrangement");
    expect(await payments.cancelAndRefund(b, open.id, "user_cancel", provider, next)).toMatchObject(
      {
        kind: "cancelled",
        dateState: "CANCELLED_BEFORE_PAYMENT",
        refundMinor: 0,
      },
    );
    expect((await run(false, next)).createdDates).toBe(0);
    expect((await home.forUser(a, next))?.upcoming).toBeNull();

    const last = new Date("2026-12-17");
    expect((await run(false, last)).createdDates).toBe(1);
    const met = (await home.forUser(a, last))?.upcoming;
    if (!met) throw new Error("Missing date");
    for (const uid of [a, b]) {
      await checkins.checkIn(uid, met.id, "qr", "test", new Date(met.startsAt));
    }
    expect((await home.forUser(a, last))?.upcoming).toMatchObject({
      dateState: "REVEALED",
      meeting: null,
    });
    expect(await checkins.advanceEndedDates(new Date("2027-01-01"))).toBe(1);
    expect((await home.forUser(b, last))?.pendingFeedback?.dateId).toBe(met.id);
  } finally {
    await pool.end();
    await db.drop();
  }
});
