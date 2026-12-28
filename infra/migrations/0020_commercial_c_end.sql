-- Commercial C-end completion (docs/state-machines.md):
--   app.payment_orders.state  @serendipity/payments PAYMENT_LIFECYCLE
--   app.refunds.state         @serendipity/payments REFUND_LIFECYCLE
--   app.interview_sessions & app.interview_turns    AI onboarding conversations
--   app.push_tokens                                 Mobile/Web push registration

-- Up Migration

CREATE TRIGGER payment_orders_state_guard
  BEFORE UPDATE OF state ON app.payment_orders
  FOR EACH ROW
  EXECUTE FUNCTION app.guard_transition ('state',
    'PAYMENT_CREATED>REQUIRES_ACTION', 'PAYMENT_CREATED>PAID',
    'PAYMENT_CREATED>FAILED', 'PAYMENT_CREATED>EXPIRED',
    'REQUIRES_ACTION>PAID', 'REQUIRES_ACTION>FAILED', 'REQUIRES_ACTION>EXPIRED',
    'PAID>REFUND_REQUESTED', 'PAID>PARTIALLY_REFUNDED', 'PAID>REFUNDED', 'PAID>DISPUTED',
    'REFUND_REQUESTED>PARTIALLY_REFUNDED', 'REFUND_REQUESTED>REFUNDED', 'REFUND_REQUESTED>DISPUTED',
    'PARTIALLY_REFUNDED>REFUNDED', 'PARTIALLY_REFUNDED>DISPUTED',
    'DISPUTED>PARTIALLY_REFUNDED', 'DISPUTED>REFUNDED');

CREATE TRIGGER refunds_state_guard
  BEFORE UPDATE OF state ON app.refunds
  FOR EACH ROW
  EXECUTE FUNCTION app.guard_transition ('state',
    'REQUESTED>PENDING', 'REQUESTED>SUCCEEDED', 'REQUESTED>FAILED',
    'PENDING>SUCCEEDED', 'PENDING>FAILED');

CREATE TABLE app.interview_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.users (id),
  mode text NOT NULL CONSTRAINT interview_sessions_mode_check CHECK (mode IN ('voice', 'text')),
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT interview_sessions_status_check CHECK (status IN ('active', 'completed', 'abandoned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX interview_sessions_user_idx ON app.interview_sessions (user_id, updated_at DESC);

CREATE TABLE app.interview_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES app.interview_sessions (id) ON DELETE CASCADE,
  role text NOT NULL CONSTRAINT interview_turns_role_check CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CONSTRAINT interview_turns_content_check CHECK (char_length(content) BETWEEN 1 AND 4000),
  proposals jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX interview_turns_session_idx ON app.interview_turns (session_id, created_at, id);

CREATE TABLE app.push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.users (id),
  platform text NOT NULL CONSTRAINT push_tokens_platform_check CHECK (platform IN ('ios', 'android', 'web')),
  token text NOT NULL CONSTRAINT push_tokens_token_check CHECK (char_length(token) BETWEEN 1 AND 512),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_tokens_user_token_key UNIQUE (user_id, token)
);
CREATE INDEX push_tokens_user_idx ON app.push_tokens (user_id);

-- Down Migration

DROP TABLE app.push_tokens;
DROP TABLE app.interview_turns;
DROP TABLE app.interview_sessions;
DROP TRIGGER refunds_state_guard ON app.refunds;
DROP TRIGGER payment_orders_state_guard ON app.payment_orders;
