-- Hierarchical 3-tier long-term user memory vault and 8D Bayesian preference
-- posterior tracker (ADR-0025).
--
-- Privacy & lifecycle invariants:
--   * Strictly first-party user memory (`summary_redacted` never stores third-party PII).
--   * Explicit audited deletion (`packages/db/src/privacy.ts`), no cascading foreign keys
--     per 0002_people.sql convention.
--   * 8-dimensional latent psychometric vectors enforced at catalog level via
--     `cardinality(...) = 8`.

-- Up Migration

CREATE TABLE app.agent_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.users (id),
  tier text NOT NULL
    CONSTRAINT agent_memories_tier_check
    CHECK (tier IN ('stated', 'semantic', 'subtext', 'episodic_outcome')),
  axis text NOT NULL
    CONSTRAINT agent_memories_axis_check
    CHECK (char_length(axis) BETWEEN 1 AND 64),
  summary_redacted text NOT NULL
    CONSTRAINT agent_memories_summary_check
    CHECK (char_length(summary_redacted) BETWEEN 1 AND 500),
  signal_weight numeric(5, 4) NOT NULL
    CONSTRAINT agent_memories_signal_weight_check
    CHECK (signal_weight BETWEEN -1 AND 1),
  confidence numeric(5, 4) NOT NULL
    CONSTRAINT agent_memories_confidence_check
    CHECK (confidence BETWEEN 0 AND 1),
  source_type text NOT NULL
    CONSTRAINT agent_memories_source_type_check
    CHECK (source_type IN (
      'interview',
      'byo_ai_import',
      'invite_response',
      'post_date_feedback',
      'system_reflection'
    )),
  source_ref uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_memories_user_tier_created_idx
  ON app.agent_memories (user_id, tier, created_at DESC);
CREATE INDEX agent_memories_user_created_idx
  ON app.agent_memories (user_id, created_at DESC);

CREATE TABLE app.preference_posteriors (
  user_id uuid PRIMARY KEY REFERENCES app.users (id),
  stated_mean double precision[] NOT NULL
    CONSTRAINT preference_posteriors_stated_len_check
    CHECK (cardinality(stated_mean) = 8),
  posterior_mean double precision[] NOT NULL
    CONSTRAINT preference_posteriors_mean_len_check
    CHECK (cardinality(posterior_mean) = 8),
  posterior_variance double precision[] NOT NULL
    CONSTRAINT preference_posteriors_var_len_check
    CHECK (cardinality(posterior_variance) = 8),
  observation_count integer NOT NULL DEFAULT 0
    CONSTRAINT preference_posteriors_obs_count_check
    CHECK (observation_count >= 0),
  divergence_score numeric(5, 4) NOT NULL DEFAULT 0
    CONSTRAINT preference_posteriors_divergence_score_check
    CHECK (divergence_score >= 0),
  divergence_insight text
    CONSTRAINT preference_posteriors_divergence_insight_check
    CHECK (divergence_insight IS NULL OR char_length(divergence_insight) BETWEEN 1 AND 500),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Down Migration

DROP TABLE app.preference_posteriors;
DROP TABLE app.agent_memories;
