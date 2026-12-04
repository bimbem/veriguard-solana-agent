export const SWAP_VERDICTS = {
  ALLOW: 'ALLOW',
  WARN: 'WARN',
  BLOCK: 'BLOCK',
} as const;

export type SwapVerdict = (typeof SWAP_VERDICTS)[keyof typeof SWAP_VERDICTS];

export const POLICY_STATUSES = {
  COMPLIANT: 'COMPLIANT',
  WARNING: 'WARNING',
  BREACH: 'BREACH',
} as const;

export type PolicyStatus = (typeof POLICY_STATUSES)[keyof typeof POLICY_STATUSES];

export const RULE_STATUSES = {
  PASS: 'PASS',
  WARN: 'WARN',
  BREACH: 'BREACH',
} as const;

export type RuleStatus = (typeof RULE_STATUSES)[keyof typeof RULE_STATUSES];

export const DUE_DILIGENCE_RISK = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  CRITICAL: 'CRITICAL',
} as const;

export type DueDiligenceRisk = (typeof DUE_DILIGENCE_RISK)[keyof typeof DUE_DILIGENCE_RISK];

export const VERIFICATION_STATUSES = {
  VERIFIED: 'VERIFIED',
  BLOCKED: 'BLOCKED',
} as const;

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[keyof typeof VERIFICATION_STATUSES];

export const CITATION_ERROR_CODES = {
  UNGROUNDED_NUMERIC_CLAIM: 'UNGROUNDED_NUMERIC_CLAIM',
  UNKNOWN_EVIDENCE_CALL: 'UNKNOWN_EVIDENCE_CALL',
  INVALID_JSON_POINTER: 'INVALID_JSON_POINTER',
  EVIDENCE_DIGEST_MISMATCH: 'EVIDENCE_DIGEST_MISMATCH',
  NUMERIC_VALUE_MISMATCH: 'NUMERIC_VALUE_MISMATCH',
  TYPE_MISMATCH: 'TYPE_MISMATCH',
  EMPTY_BRIEF: 'EMPTY_BRIEF',
} as const;

export type CitationErrorCode = (typeof CITATION_ERROR_CODES)[keyof typeof CITATION_ERROR_CODES];

export type DataSourceMode = 'live-pro-api' | 'live-demo-api' | 'sample-snapshot' | 'veriguard-derived';

export type AggregateDataMode = 'live-pro-api' | 'hybrid-live-coingecko' | 'sample-snapshot';

export type CitationFormat =
  | 'usd2'
  | 'usd4'
  | 'usdCompact'
  | 'pct2'
  | 'signedPct2'
  | 'bps1'
  | 'num0'
  | 'num2'
  | 'num4'
  | 'text'
  | 'isoDate';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface VeriGuardEnv {
  ASSETS?: AssetsFetcher;
  COINGECKO_API_KEY?: string;
  COINGECKO_BASE_URL?: string;
  COINGECKO_API_BASE?: string;
  SOLANA_RPC_URL?: string;
  SOLANA_RPC_SIMULATE?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GROQ_API_KEY?: string;
  CACHE_TTL_SECONDS?: string;
  RATE_LIMIT_MAX_PER_MIN?: string;
  DEFAULT_TREASURY_PRESET?: string;
  PORT?: string;
}

export interface EvidenceDependency {
  callId: string;
  jsonPointer: string;
  sha256: string;
}

export interface EvidenceCall {
  callId: string;
  toolName: string;
  endpointPath: string;
  endpointUrl: string;
  sourceMode: DataSourceMode;
  fetchedAt: string;
  cacheHit: boolean;
  ttlSeconds: number;
  latencyMs: number;
  httpStatus: number;
  sha256: string;
  fallbackReason?: string;
  derivedFrom?: EvidenceDependency[];
  formula?: string;
  payload: Record<string, unknown> | unknown[];
}

export interface EvidenceVault {
  calls: EvidenceCall[];
  byId: Record<string, EvidenceCall>;
}

export interface BriefTextSegment {
  type: 'text';
  text: string;
}

export interface BriefCitationSegment {
  type: 'citation';
  citeId: string;
  callId: string;
  jsonPointer: string;
  jsonPath: string;
  format: CitationFormat;
  rawValue: string | number | boolean;
  renderedValue: string;
  pillLabel: string;
  sha256: string;
  endpointUrl: string;
  latencyMs: number;
  sourceMode: DataSourceMode;
  ttlSeconds: number;
  derivedFrom?: EvidenceDependency[];
}

export type BriefSegment = BriefTextSegment | BriefCitationSegment;

export interface VerificationViolation {
  code: CitationErrorCode;
  message: string;
  offendingToken: string;
  offset: number;
}

export interface VerifiedBrief {
  status: VerificationStatus;
  errorCode: CitationErrorCode | null;
  errorBanner: string | null;
  template: string;
  renderedMarkdown: string;
  segments: BriefSegment[];
  citationCount: number;
  violations: VerificationViolation[];
  tamperProofHash: string;
  synthesisMode: 'deterministic-verified' | 'llm-verified' | 'tamper-blocked';
  llmGuardrailCaughtViolation?: string;
}

export interface AgentTraceStep {
  stepNumber: number;
  id: string;
  title: string;
  status: 'completed' | 'warn' | 'blocked';
  durationMs: number;
  callIds: string[];
  summary: string;
}

export interface TreasuryPolicy {
  minStablecoinRunwayMonths: number;
  monthlyBurnUsd: number;
  maxSingleTokenWeightPct: number;
  minPoolReserveRatio: number;
  blockActiveAuthorities: boolean;
  volatilityMoveThresholdPct: number;
  maxPoolClipPct: number;
  exemptCanonicalStablecoinAuthorities: boolean;
}

export interface TreasuryHoldingAnalysis {
  mint: string;
  symbol: string;
  name: string;
  coingeckoCoinId: string | null;
  balance: number;
  priceUsd: number;
  valueUsd: number;
  weightPct: number;
  h24ChangePct: number;
  topPoolName: string | null;
  topPoolAddress: string | null;
  topPoolReserveUsd: number;
  reserveRatio: number;
  gtScore: number | null;
  mintAuthority: string;
  freezeAuthority: string;
  authorityFlag: 'CLEAN' | 'CANONICAL_STABLECOIN' | 'ACTIVE_AUTHORITY_RISK';
  top10HolderPct: number | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  volatilityAttribution: {
    triggered: boolean;
    headline: string | null;
    sourceType: 'news' | 'insight' | 'gainers_losers' | null;
    callId: string | null;
    jsonPointer: string | null;
  };
}

export interface PolicyRuleFinding {
  ruleId: string;
  label: string;
  status: RuleStatus;
  observed: string;
  threshold: string;
  citationCallId: string;
  citationPointer: string;
}

export interface RebalanceClipPlan {
  action: 'SELL_TO_USDC';
  fromMint: string;
  fromSymbol: string;
  toMint: string;
  toSymbol: string;
  targetReduceUsd: number;
  recommendedClipUsd: number;
  recommendedClipTokenAmount: number;
  expectedUsdcOut: number;
  estimatedClipCount: number;
  maxSafeClipUsd: number;
  poolReserveUsd: number;
  poolName: string;
  rationale: string;
}

export interface SquadsAccountMeta {
  index: number;
  role: string;
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface SquadsV4Proposal {
  protocol: 'Squads v4';
  programId: string;
  instructionName: 'vault_transaction_create';
  discriminatorHex: string;
  multisigPda: string;
  vaultPda: string;
  vaultIndex: number;
  ephemeralSigners: number;
  transactionIndex: number;
  proposalTransactionPda: string;
  creatorPubkey: string;
  memo: string;
  accounts: SquadsAccountMeta[];
  innerVaultTransactionMessageBase64: string;
  outerCreateTxBase64: string;
  messageSha256: string;
  decodedHeader: {
    messageVersion: number;
    numRequiredSignatures: number;
    numReadonlySignedAccounts: number;
    numReadonlyUnsignedAccounts: number;
    accountKeysCount: number;
    instructionsCount: number;
    byteLength: number;
  };
  blockhash: string;
  blockhashSource: 'live-rpc' | 'deterministic-offline';
}

export interface SolanaSimulationResult {
  simulationMode: 'live-rpc' | 'wire-preflight-fallback';
  rpcUrl: string;
  ok: boolean;
  err: string | null;
  unitsConsumed: number;
  logs: string[];
  wireDecoded: {
    signatureSlots: number;
    messageVersion: number;
    accountKeysCount: number;
    instructionsCount: number;
    byteLength: number;
    programIds: string[];
  };
}

export interface TreasuryAuditResult {
  requestId: string;
  timestamp: string;
  dataMode: AggregateDataMode;
  walletAddress: string;
  multisigAddress: string;
  presetId: string | null;
  policyStatus: PolicyStatus;
  policy: TreasuryPolicy;
  metrics: {
    totalValueUsd: number;
    stablecoinValueUsd: number;
    stablecoinRunwayMonths: number;
    monthlyBurnUsd: number;
    totalRealizedPnlUsd: number;
    totalUnrealizedPnlUsd: number;
    highestSingleTokenWeightPct: number;
    highestSingleTokenSymbol: string;
    lowestPoolReserveRatio: number;
    activeRiskyAuthoritiesCount: number;
    volatileMovesCount: number;
  };
  holdings: TreasuryHoldingAnalysis[];
  findings: PolicyRuleFinding[];
  rebalancePlan: RebalanceClipPlan[];
  squadsProposal: SquadsV4Proposal | null;
  simulation: SolanaSimulationResult | null;
  trace: AgentTraceStep[];
  brief: VerifiedBrief;
  evidenceVault: EvidenceCall[];
}

export interface SwapQuoteInput {
  inputMint: string;
  outputMint: string;
  inputAmount: number;
  quotedOutputAmount: number;
  warnDeviationBps?: number;
  blockDeviationBps?: number;
  maxTop10ConcentrationPct?: number;
  minPoolReserveRatio?: number;
}

export interface SwapGuardrailResult {
  requestId: string;
  timestamp: string;
  dataMode: AggregateDataMode;
  verdict: SwapVerdict;
  inputToken: {
    mint: string;
    symbol: string;
    priceUsd: number;
    amount: number;
    usdValue: number;
  };
  outputToken: {
    mint: string;
    symbol: string;
    name: string;
    priceUsd: number;
    quotedAmount: number;
    expectedAmount: number;
    quotedUsdValue: number;
    h24ChangePct: number;
    gtScore: number | null;
    mintAuthority: string;
    freezeAuthority: string;
    authorityFlag: 'CLEAN' | 'CANONICAL_STABLECOIN' | 'ACTIVE_AUTHORITY_RISK';
    top10HolderPct: number | null;
    topPoolReserveUsd: number;
    reserveRatio: number;
    smartTraderNetPnlUsd: number;
    smartTraderSellToBuyRatio: number;
  };
  metrics: {
    quoteDeviationBps: number;
    absDeviationBps: number;
    slippageCostUsd: number;
    warnDeviationBps: number;
    blockDeviationBps: number;
  };
  reasons: string[];
  trace: AgentTraceStep[];
  brief: VerifiedBrief;
  evidenceVault: EvidenceCall[];
}

export interface DueDiligenceResult {
  requestId: string;
  timestamp: string;
  dataMode: AggregateDataMode;
  mintAddress: string;
  riskLevel: DueDiligenceRisk;
  token: {
    symbol: string;
    name: string;
    coingeckoCoinId: string | null;
    priceUsd: number;
    marketCapUsd: number;
    fdvUsd: number;
    h24VolumeUsd: number;
    h24ChangePct: number;
    gtScore: number | null;
    mintAuthority: string;
    freezeAuthority: string;
    authorityFlag: 'CLEAN' | 'CANONICAL_STABLECOIN' | 'ACTIVE_AUTHORITY_RISK';
    holderCount: number | null;
    top10HolderPct: number | null;
    topPools: Array<{
      name: string;
      address: string;
      reserveUsd: number;
      volume24hUsd: number;
    }>;
    smartTraderNetPnlUsd: number;
    topTraderCount: number;
  };
  catalysts: Array<{
    source: 'news' | 'insight';
    title: string;
    postedAt: string;
  }>;
  trace: AgentTraceStep[];
  brief: VerifiedBrief;
  evidenceVault: EvidenceCall[];
}

export interface CronSentinelRun {
  runId: string;
  triggeredBy: 'cloudflare-cron' | 'manual-demo-trigger';
  cronExpression: string;
  executedAt: string;
  dataMode: AggregateDataMode;
  monitoredPresets: Array<{
    presetId: string;
    label: string;
    walletAddress: string;
    policyStatus: PolicyStatus;
    totalValueUsd: number;
    runwayMonths: number;
    breachesCount: number;
    proposalBuilt: boolean;
    simulationOk: boolean;
    briefTamperProofHash: string;
  }>;
  alertsTriggered: number;
}
