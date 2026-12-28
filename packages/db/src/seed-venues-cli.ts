// npm run db:seed:venues
// Idempotently upserts BAY_AREA_LAUNCH_VENUES (`US_SV` + `US_SF`) and
// NORTH_AMERICA_SEED_VENUES into `app.venues` without requiring an empty database.
import pg from "pg";

import { NORTH_AMERICA_SEED_VENUES, seedLaunchVenues } from "./seed.js";

const url = process.env["DATABASE_URL"];
if (url === undefined || url === "") {
  throw new Error("DATABASE_URL is not set");
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const result = await seedLaunchVenues(client, NORTH_AMERICA_SEED_VENUES);
  process.stdout.write(
    `seeded launch venues: ${String(result.inserted)} inserted, ${String(result.updated)} updated (${String(result.total)} total across US_SV, US_SF, US_NYC, CA_TOR)\n`,
  );
} finally {
  await client.end();
}
