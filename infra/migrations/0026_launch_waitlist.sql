-- Cold-start launch waitlist (Founding Saturday & iOS TestFlight early access)
-- with per-channel referral attribution (`hn`, `x`, `reddit`, `xhs`, `luma`, `direct`).

-- Up Migration

CREATE TABLE IF NOT EXISTS app.launch_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (char_length(email) BETWEEN 5 AND 254),
  platform text NOT NULL CHECK (platform IN ('ios', 'android', 'both')),
  region text NOT NULL CHECK (region ~ '^[A-Z]{2,4}_[A-Z0-9_]{2,16}$' OR region = 'OTHER'),
  referral_source text NOT NULL DEFAULT 'direct' CHECK (char_length(referral_source) BETWEEN 1 AND 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS launch_waitlist_email_lower_uidx
  ON app.launch_waitlist (lower(email));

CREATE INDEX IF NOT EXISTS launch_waitlist_region_platform_idx
  ON app.launch_waitlist (region, platform, created_at DESC);

-- Down Migration

DROP INDEX IF EXISTS app.launch_waitlist_region_platform_idx;
DROP INDEX IF EXISTS app.launch_waitlist_email_lower_uidx;
DROP TABLE IF EXISTS app.launch_waitlist;
