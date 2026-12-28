# packages/

Shared TypeScript libraries consumed directly by `apps/*`, `services/*`, and `tests/*`.

| Directory        | Workspace                    | Responsibility                                                                                                                      |
| ---------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `domain/`        | `@serendipity/domain`        | Deterministic 22-state date event machine, `defineLifecycle` primitives & `assertNever` (pure, zero I/O)                            |
| `consent/`       | `@serendipity/consent`       | Default-deny consent engine (`authorize()`), policy versions & audited scope registry                                               |
| `config/`        | `@serendipity/config`        | Fail-fast runtime configuration loader; blocks cross-environment & non-TLS database mistakes                                        |
| `redact/`        | `@serendipity/redact`        | Structured log, error & audit metadata redaction for phones, tokens, PAN/CVV, secrets & PII                                         |
| `db/`            | `@serendipity/db`            | PostgreSQL repositories (including 3-tier `agent_memories` & 8D `preference_posteriors`), transactional guards, seeds & DB suites   |
| `auth/`          | `@serendipity/auth`          | `+86` & `+1` E.164 phone normalization, keyed cryptographic phone hashes, rate-limited OTP challenges, rotating sessions & SMS seam |
| `identity/`      | `@serendipity/identity`      | 18+ real-person KYC provider contract, signed HMAC webhook verification, account lifecycle & fail-closed checks                     |
| `profile/`       | `@serendipity/profile`       | Profile fact catalog (`CNY`/`USD`/`CAD`, CN & NA metros, attachment/conflict-repair/depth/novelty traits), provenance & lifecycle   |
| `matching/`      | `@serendipity/matching`      | Hard `10:00–21:30` safe-time filters, 4-component psychometric soulmate kernel, 8D Bayesian posterior & global optimal solver       |
| `a2a-protocol/`  | `@serendipity/a2a-protocol`  | `a2a-match/0.1` closed-vocabulary coarse-signal messages & 3-round counterfactual 60-min micro-date rehearsal                       |
| `venues/`        | `@serendipity/venues`        | Partner venue commute scoring & purpose-isolated dietary restriction filter                                                         |
| `invitations/`   | `@serendipity/invitations`   | Allowlisted anonymous date invitation view (zero pre-reveal counterpart PII) & accept/decline/expiry lifecycle                      |
| `payments/`      | `@serendipity/payments`      | Licensed AA payment provider contract, signed webhook parsing, idempotency keys, order/refund lifecycles & tiers                    |
| `feedback/`      | `@serendipity/feedback`      | Independent private post-date feedback evaluation; reveals match intent strictly on a mutual affirmative answer                     |
| `relationships/` | `@serendipity/relationships` | Post-date mutual chat, daily reveal cards & bilateral opt-in contact card swap                                                      |
| `safety/`        | `@serendipity/safety`        | High-risk & standard report classification, automatic protective match holds, staff moderation & appeal rules                       |
| `privacy/`       | `@serendipity/privacy`       | Self-service GDPR/CCPA JSON export (including `agentMemories` & `preferencePosterior`) & account deletion purge lifecycle           |
| `media/`         | `@serendipity/media`         | Encrypted private media upload lifecycle, signed URL boundaries & expiry cleanup                                                    |
| `vision/`        | `@serendipity/vision`        | Consent-gated optional visual feature extraction schema & OpenAI vision adapter                                                     |
| `ai-adapters/`   | `@serendipity/ai-adapters`   | Projective Socratic voice/LLM interview providers, subtext excavation & `byo-ai-v2` zero-PII portrait distillation                  |
| `fixtures/`      | `@serendipity/fixtures`      | Deterministic fictional dataset generator (`buildDataset(seed)`) for local dev & automated suites                                   |
| `ui/`            | `@serendipity/ui`            | Shared Liquid Glass / Soft Future colour, typography, spacing & touch-target tokens with WCAG contrast assertions                   |

Changes to `domain/`, `consent/`, `payments/`, and `infra/migrations/` require code-owner review
(see [`../CONTRIBUTING.md`](../CONTRIBUTING.md)).
