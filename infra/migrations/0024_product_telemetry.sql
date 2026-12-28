-- First-party privacy-safe product telemetry for onboarding funnel, channel
-- attribution, curated aura distribution, and date lifecycle analytics.
--
-- Privacy invariants:
--   * Strictly closed-vocabulary `event_name` values.
--   * `properties` holds anonymous aggregate dimensions only — never phone
--     numbers, names, emails, chat messages, tokens, or pairing/claim codes.
--   * `ON DELETE SET NULL` on `user_id` (plus explicit anonymization in account
--     deletion) preserves aggregate funnel counts without retaining identity.

-- Up Migration

CREATE TABLE app.product_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name text NOT NULL
    CONSTRAINT product_events_event_name_check
    CHECK (event_name IN (
      'skill_md_fetched',
      'pair_code_created',
      'pair_completed',
      'agent_registered',
      'claim_redeemed',
      'web_ai_imported',
      'date_arranged',
      'date_checked_in',
      'date_revealed',
      'mutual_connection_unlocked',
      'contact_swapped'
    )),
  user_id uuid REFERENCES app.users (id) ON DELETE SET NULL,
  region text,
  channel text,
  aura_id text,
  spy_domain text,
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX product_events_created_idx
  ON app.product_events (created_at DESC);

CREATE INDEX product_events_name_created_idx
  ON app.product_events (event_name, created_at DESC);

-- Down Migration

DROP TABLE app.product_events;
