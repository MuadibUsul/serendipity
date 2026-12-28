export { ACCOUNT_STATUSES, decidePair } from "./pair.js";
export type {
  AccountStatus,
  Candidate,
  PairCode,
  PairContext,
  PairDecision,
  PersonCode,
  Refusal,
  Side,
} from "./pair.js";
export {
  DEFAULT_DATE_LENGTH_MINUTES,
  MATCHING_GENDERS,
  REQUIRED_RULE_KEYS,
  RULE_KEYS,
  SAFE_DATE_END_MAX_MIN,
  SAFE_DATE_LATEST_START_MIN,
  SAFE_DATE_START_MIN,
  SUPPORTED_PROFILE_SCHEMA,
  WEEKDAYS,
  findSafeDateSlot,
  intersectSafeDateWindows,
  isSafeDateSlot,
  isSafeDateTimeWindow,
  localMinuteOfDay,
  localSlotToUtcRange,
  longestSharedMinutes,
  readHardRules,
  timeZoneForRegion,
} from "./rules.js";
export type {
  HardRules,
  MatchingGender,
  Money,
  ProfileProblem,
  RuleKey,
  RulesResult,
  SafeDateSlot,
  Weekday,
  WeeklyWindow,
} from "./rules.js";
export {
  AVAILABILITY_BITS,
  MIN_DATE_MINUTES,
  QUARTER_MINUTES,
  affords,
  availabilityMask,
  mayRecall,
  recallEntryOf,
  requiredQuarters,
  sharesRun,
} from "./recall.js";
export type {
  EntryResult,
  NoEntryReason,
  RecallContext,
  RecallEntry,
  RecallSource,
} from "./recall.js";
export {
  DEFAULT_WEIGHTS,
  EXPOSURE_SATURATION,
  EXPOSURE_WEIGHT,
  MAX_APPEARANCE_SHARE,
  NEUTRAL,
  UNCERTAINTY_WEIGHT,
  directional,
  rankCandidates,
  scorePair,
} from "./rank.js";
export type {
  Candidate as RankCandidate,
  PairInput,
  PairScore,
  RankOptions,
  RankProfile,
  RankWeights,
  Ranked,
  Wish,
} from "./rank.js";
export { verifyPass } from "./verify.js";
export type {
  Now as VerifyNow,
  ProposedPass,
  Verification,
  VerifyAudit,
  VerifyCode,
  VerifyReason,
} from "./verify.js";
export {
  CURATED_AURA_IDS,
  PRE_CONNECT_AURA,
  isCuratedAuraId,
  isPersonalAuraId,
  parseAestheticAuraHint,
  resolveCounterpartAuraFallback,
  resolvePersonalAura,
} from "./aura.js";
export type { CuratedAuraId, PersonalAuraId, ResolvePersonalAuraInput } from "./aura.js";
export {
  DIVERGENCE_THRESHOLD,
  INVITE_NUDGE_RATE,
  LATENT_AXES,
  MAX_POSTERIOR_VARIANCE,
  MIN_POSTERIOR_VARIANCE,
  axisIndexOf,
  buildEpisodicOutcomeSummary,
  createInitialPreferencePosterior,
  detectPreferenceDivergence,
  encodePersonLatentVector,
  readFactValue,
  updatePreferencePosterior,
} from "./memory.js";
export type {
  DivergenceAssessment,
  EnergyAfterDate,
  FactInput,
  LatentAxis,
  LatentVector8D,
  MemorySourceType,
  MemoryTier,
  PosteriorObservation,
  PreferencePosteriorState,
  SubtextSignal,
} from "./memory.js";
export {
  CHEMISTRY_ARCHETYPES,
  DEFAULT_COHORT_SCORE_FLOOR,
  SERENDIPITY_UCB_BETA,
  SERENDIPITY_VALUES_GATE,
  isChemistryArchetype,
  rehearseMicroDateA2A,
  scoreSoulmatePair,
  solveOptimalCohortMatching,
} from "./soulmate.js";
export type {
  ChemistryArchetype,
  CohortAssignmentOptions,
  CohortAssignmentResult,
  CohortMatchedPair,
  MicroDateRehearsalResult,
  SoulmateDirectionalBreakdown,
  SoulmatePairContext,
  SoulmatePairOutcome,
  SoulmatePerson,
} from "./soulmate.js";
