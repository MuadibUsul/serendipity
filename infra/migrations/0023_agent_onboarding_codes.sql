-- Postgres persistence for 6-character `pair_code` and `claim_code` onboarding
-- sessions so multi-instance API workers and container restarts never drop an
-- active passwordless AI pairing or claim flow.

-- Up Migration

CREATE TABLE app.agent_onboarding_codes (
  code text PRIMARY KEY
    CONSTRAINT agent_onboarding_codes_code_check
    CHECK (code ~ '^[A-Z0-9]{6}$'),
  kind text NOT NULL
    CONSTRAINT agent_onboarding_codes_kind_check
    CHECK (kind IN ('pair', 'claim')),
  status text NOT NULL
    CONSTRAINT agent_onboarding_codes_status_check
    CHECK (status IN ('pending', 'completed', 'claimed')),
  initiator_user_id uuid REFERENCES app.users (id) ON DELETE CASCADE,
  completed_user_id uuid REFERENCES app.users (id) ON DELETE CASCADE,
  agent_name text,
  personal_aura text,
  session_json jsonb,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX agent_onboarding_codes_expires_idx
  ON app.agent_onboarding_codes (expires_at);

-- Down Migration

DROP TABLE app.agent_onboarding_codes;
