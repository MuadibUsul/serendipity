# ADR-0025: Latent soulmate engine, 3-tier Bayesian long-term memory, and counterfactual A2A date rehearsal

- Status: accepted
- Date: 2026-12-22
- Inputs: ARCH-001 §3, §7, §8; [ADR-0007](0007-profile-facts-and-versions.md); [ADR-0014](0014-ranking-baseline.md); [ADR-0015](0015-a2a-protocol.md); [ADR-0019](0019-private-feedback.md); [ADR-0024](0024-byo-ai-sovereignty-and-safe-date-invariants.md)

## Context

People frequently mispredict what makes them feel safe, seen, and energized in an enduring
relationship ("stated-vs-revealed preference divergence"). A naive matching engine that optimizes
surface tag cosine similarity ("clone matching") and pairs candidates via a greedy loop exhibits
four failure modes:

1. **Checklist blind spots:** Conscious checklists over-index on superficial novelty or status while
   missing attachment security and Gottman conflict-repair compatibility.
2. **The clone fallacy:** Two `high_energy` talkers or two guarded listeners can score 1.0 on raw
   feature cosine similarity while exhausting or stalling each other in person.
3. **Static cold-start priors:** Without an online statistical memory model, the system repeats
   surface-checklist matches even after real dates leave the user feeling drained.
4. **Greedy cohort sub-optimality:** Greedy top-down sequential pairing leaves significant bilateral
   welfare on the table and strands high-synergy matches across the cohort.

## Decision

Serendipity implements a **5-Layer Latent Soulmate Intelligence Stack** while preserving 100% of
existing consent, zero-PII, and `10:00–21:30` verified-public-venue invariants:

### 1. Socratic Subtext Excavation & `byo-ai-v2` Blind-Spot Distillation

- **Deep psychological catalog (`@serendipity/profile`):** Extends the fact catalog with optional,
  backward-compatible interpersonal dimensions:
  - `self.attachment_style`: `"secure_anchor" | "warm_pursuer" | "calm_independent" | "slow_burn_guarded"`
  - `self.conflict_repair`: `"talk_now" | "pause_then_repair" | "humor_bridge" | "gentle_reassurance"`
  - `self.conversation_depth`: `"deep_philosophical" | "witty_playful" | "warm_storyteller" | "attentive_listener"`
  - `self.novelty_drive`: `"explorer" | "balanced_rhythm" | "cozy_sanctuary"`
- **Projective Socratic interviewing (`@serendipity/ai-adapters`):** Both the live onboarding
  interviewer and `GET /v1/interview/import-prompt` (`version: "byo-ai-v2"`) use projective,
  story-based prompts (effortless 2-hour conversations, post-stress recharge & friction repair, and
  past "great-on-paper" blind spots) to extract explicit draft facts alongside latent
  `subtextInsights` (`{ axis, observation, confidence }`).

### 2. Hierarchical 3-Tier Long-Term User Memory Vault (`0022_agent_long_term_memory.sql`)

- **Database schema (`app.agent_memories`, `app.preference_posteriors`):**
  1. `app.agent_memories`: stores per-user memory entries across three tiers (`'semantic'`,
     `'subtext'`, `'episodic_outcome'`) with `axis`, `summary_redacted`, bounded
     `signal_weight numeric(5,4) ∈ [-1, 1]`, `confidence numeric(5,4) ∈ [0, 1]`, and
     `source_type ∈ ('interview', 'byo_ai_import', 'invite_response', 'post_date_feedback', 'system_reflection')`.
     Entries are strictly first-person and never contain another user's ID, name, or transcript.
  2. `app.preference_posteriors`: maintains an 8-dimensional **Bayesian / Kalman Latent Attractor**
     (`stated_mean`, `posterior_mean`, `posterior_variance` as cardinality-8 `double precision[]`,
     plus `observation_count`, `divergence_score`, `divergence_insight`) over:
     `[social_energy, conversation_depth, novelty_drive, emotional_warmth, conflict_directness,
humor_playfulness, attachment_security, intellectual_curiosity]`.
- **Precision-weighted online learning:**
  - Invitation `accept` / `decline` applies a bounded likelihood nudge ($\eta = 0.10$).
  - Post-date `POST /v1/dates/:id/feedback` accepts optional micro-reflections
    (`energy_after: "energized" | "calm" | "drained"`, `felt_unexpected_spark?: boolean`) and runs a
    Kalman posterior update toward energizing counterparts (or away from draining friction axes),
    monotonically tightening posterior variance $\sigma^2$ on observed axes.
  - When $\|\mu_{\text{post}} - \mu_{\text{stated}}\|_\infty \ge 0.35$ with high confidence,
    `detectPreferenceDivergence` synthesizes a bilingual, privacy-safe **`soul_mirror_insight`**
    surfaced on `GET /v1/home`, while `GET /v1/admin/overview` exposes aggregate non-PII
    `soulmate_intelligence` health metrics (`memory_profiles_active`, `episodic_outcomes_total`,
    `preference_divergences_detected`).
- **GDPR / CCPA sovereignty (`@serendipity/privacy`, `packages/db/src/privacy.ts`):** Both
  `agentMemories` and `preferencePosterior` are exported in `POST /v1/privacy/export` and
  permanently erased during account deletion (`POST /v1/privacy/delete`).

### 3. 4-Component Psychometric Soulmate Kernel (`encodePersonLatentVector`, `scoreSoulmatePair`)

Bilateral pair utility combines four interpretable psychometric terms:

1. **Values & Attachment Safety Concordance ($C\_{\text{values}}$):** Rewards aligned relationship
   goals, family plans, and `secure_anchor` stability while penalizing/vetoing Anxious-Avoidant
   traps (`warm_pursuer` + `slow_burn_guarded`) compounded by Gottman conflict-repair clashes
   (`talk_now` vs `pause_then_repair`).
2. **Non-Linear Interpersonal Complementarity ($K\_{\text{dynamic}}$):** Models synergistic role
   pairing (`warm_storyteller` + `attentive_listener`, `witty_playful` + `deep_philosophical`,
   balanced social energy) rather than raw feature cloning.
3. **Bayesian Latent Attractor Fit ($L\_{\text{posterior}}(\mu_A, z_B)$):** Evaluates how closely B's
   8D trait vector $z_B$ matches A's learned revealed posterior $\mu_{\text{post},A}$, annealing
   smoothly from $\mu_{\text{stated},A}$ on Date 0 to $\mu_{\text{post},A}$ as `observation_count`
   grows.
4. **Controlled UCB Serendipity Exploration:** Adds a bounded exploration bonus
   $\beta \sqrt{\sigma_A^2 \cdot |z_B - \mu_{\text{stated},A}|}$ **strictly when**
   $C_{\text{values}} \ge 0.72$—discovering `"unexpected_soulmate"` matches beyond conscious
   checklists without ever gambling on core values or emotional safety.

### 4. Global Maximum-Weight Cohort Assignment (`solveOptimalCohortMatching`)

Replaces greedy sequential pairing in `@serendipity/matching` and `@serendipity/worker` with a
global maximum-weight assignment solver maximizing total bilateral soulmate utility
$\sum \text{score}(A_i, B_i)$ with zero welfare-improving 1-opt/2-opt swaps and zero unmatched
compatible pairs (ordinal Gale-Shapley stability is deliberately traded for total bilateral
welfare).

### 5. 3-Round A2A Counterfactual 60-Minute Micro-Date Rehearsal (`rehearseMicroDateA2A`)

Extends `a2a-match` closed-vocabulary topics with `"conflict_repair"` and
`"conversational_chemistry"` and rehearses three counterfactual phases before issuing an invitation:

1. **Round 1 (Min 0–15):** Café arrival & social-energy cadence check.
2. **Round 2 (Min 15–45):** Deep curiosity & humor wavelength check.
3. **Round 3 (Long-Term Horizon):** Stress response & conflict-repair compatibility check.

Passing rehearsals attach zero-PII `chemistry_archetype` (`"deep_resonance" | "complementary_spark"
| "unexpected_soulmate" | "calm_sanctuary"`), 3 specific bilateral `match_reasons`, and 1 tailored
`icebreaker_question` to the One Living Card (`/v1/home` and `/v1/dates/:id`), always re-verified by
deterministic domain guards (`verifyPass`).

## Consequences

- Serendipity learns what genuinely sustains each user in real life—converging on true latent
  compatibility even when initial self-reported checklists are incomplete or misleading.
- All long-term memory remains first-person, zero-third-party-PII, user-exportable, and
  user-deletable.
