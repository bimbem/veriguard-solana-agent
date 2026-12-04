import { runTokenDueDiligence } from './agent-due-diligence.ts';
import { runSwapQuoteGuardrail } from './agent-swap.ts';
import { runTreasuryAudit } from './agent-treasury.ts';
import { compileAndVerifyBrief } from './citation-verifier.ts';
import { SOLANA_ADDRESSES } from './solana-tx.ts';
import { TREASURY_PRESETS } from './presets.ts';
import { summarizeAggregateDataMode } from './coingecko-client.ts';
import type {
  CronSentinelRun,
  EvidenceCall,
  VeriGuardEnv,
  VerifiedBrief,
} from './types.ts';

export async function runAutonomousCronSentinel(
  env: VeriGuardEnv,
  triggeredBy: 'cloudflare-cron' | 'manual-demo-trigger',
): Promise<CronSentinelRun> {
  const runId = crypto.randomUUID();
  const executedAt = new Date().toISOString();
  const monitoredPresets: CronSentinelRun['monitoredPresets'] = [];
  const allCalls: EvidenceCall[] = [];
  let alertsTriggered = 0;

  for (const preset of TREASURY_PRESETS) {
    const audit = await runTreasuryAudit(env, {
      walletAddress: preset.walletAddress,
      multisigAddress: preset.multisigAddress,
      policy: preset.policyOverrides,
      enableLlmSynthesis: false,
    });
    allCalls.push(...audit.evidenceVault);
    const breachesCount = audit.findings.filter((f) => f.status === 'BREACH').length;
    if (audit.policyStatus !== 'COMPLIANT') {
      alertsTriggered += 1;
    }
    monitoredPresets.push({
      presetId: preset.id,
      label: preset.label,
      walletAddress: preset.walletAddress,
      policyStatus: audit.policyStatus,
      totalValueUsd: audit.metrics.totalValueUsd,
      runwayMonths: audit.metrics.stablecoinRunwayMonths,
      breachesCount,
      proposalBuilt: audit.squadsProposal !== null,
      simulationOk: audit.simulation?.ok ?? true,
      briefTamperProofHash: audit.brief.tamperProofHash,
    });
  }

  const run: CronSentinelRun = {
    runId,
    triggeredBy,
    cronExpression: '*/15 * * * *',
    executedAt,
    dataMode: summarizeAggregateDataMode(allCalls),
    monitoredPresets,
    alertsTriggered,
  };

  console.log(
    JSON.stringify({
      event: 'veriguard_cron_sentinel_completed',
      runId,
      triggeredBy,
      alertsTriggered,
      monitoredCount: monitoredPresets.length,
      executedAt,
    }),
  );

  return run;
}

export async function runTamperInjectionTest(
  env: VeriGuardEnv,
  params: {
    mode?: 'treasury' | 'swap' | 'due-diligence';
    walletAddress?: string;
    inputMint?: string;
    outputMint?: string;
    inputAmount?: number;
    quotedOutputAmount?: number;
    mintAddress?: string;
    hallucinatedClaim?: string;
  } = {},
): Promise<{
  mode: 'treasury' | 'swap' | 'due-diligence';
  verifiedBrief: VerifiedBrief;
  tamperedBrief: VerifiedBrief;
  injectedText: string;
  evidenceVault: EvidenceCall[];
}> {
  const mode = params.mode || 'treasury';
  let baselineBrief: VerifiedBrief;
  let evidenceVault: EvidenceCall[];

  if (mode === 'swap') {
    const swap = await runSwapQuoteGuardrail(env, {
      inputMint: params.inputMint || SOLANA_ADDRESSES.WSOL_MINT,
      outputMint: params.outputMint || SOLANA_ADDRESSES.JUP_MINT,
      inputAmount: params.inputAmount || 50,
      quotedOutputAmount: params.quotedOutputAmount || 8920,
      enableLlmSynthesis: false,
    });
    baselineBrief = swap.brief;
    evidenceVault = swap.evidenceVault;
  } else if (mode === 'due-diligence') {
    const dd = await runTokenDueDiligence(env, {
      mintAddress: params.mintAddress || SOLANA_ADDRESSES.JUP_MINT,
      enableLlmSynthesis: false,
    });
    baselineBrief = dd.brief;
    evidenceVault = dd.evidenceVault;
  } else {
    const audit = await runTreasuryAudit(env, {
      walletAddress: params.walletAddress,
      enableLlmSynthesis: false,
    });
    baselineBrief = audit.brief;
    evidenceVault = audit.evidenceVault;
  }

  const byId: Record<string, EvidenceCall> = {};
  for (const c of evidenceVault) byId[c.callId] = c;

  const injectedText =
    params.hallucinatedClaim?.trim() ||
    'Off-ledger hallucinated reserve of $9,850,000 increases runway by 24.5 months at $412.50 spot price.';

  const tamperedTemplate = `${baselineBrief.template}\n\n### Injected Unverified Claim\n- ${injectedText}`;
  const tamperedBrief = await compileAndVerifyBrief(
    tamperedTemplate,
    { calls: evidenceVault, byId },
    { synthesisMode: 'tamper-blocked' },
  );

  return {
    mode,
    verifiedBrief: baselineBrief,
    tamperedBrief,
    injectedText,
    evidenceVault,
  };
}
