import assert from 'node:assert/strict';
import test from 'node:test';
import { runTokenDueDiligence } from '../src/core/agent-due-diligence.ts';
import { runSwapQuoteGuardrail } from '../src/core/agent-swap.ts';
import { runTreasuryAudit } from '../src/core/agent-treasury.ts';
import { RUGX_MINT, TREASURY_PRESETS } from '../src/core/presets.ts';
import { SOLANA_ADDRESSES } from '../src/core/solana-tx.ts';
import type { VeriGuardEnv } from '../src/core/types.ts';

const OFFLINE_ENV: VeriGuardEnv = {
  SOLANA_RPC_SIMULATE: 'false',
};

test('Treasury audit detects runway + concentration breach, attributes volatile move, and sizes clip safely', async () => {
  const preset = TREASURY_PRESETS[0]; // dao-sentinel-alpha
  const audit = await runTreasuryAudit(OFFLINE_ENV, {
    walletAddress: preset.walletAddress,
    multisigAddress: preset.multisigAddress,
    policy: preset.policyOverrides,
  });

  assert.equal(audit.dataMode, 'sample-snapshot');
  assert.equal(audit.policyStatus, 'BREACH');
  assert.equal(audit.brief.status, 'VERIFIED');
  assert.ok(audit.metrics.stablecoinRunwayMonths < 6);
  assert.ok(audit.metrics.highestSingleTokenWeightPct > 35);

  const jup = audit.holdings.find((h) => h.symbol === 'JUP');
  assert.ok(jup);
  assert.equal(jup.volatilityAttribution.triggered, true);
  assert.ok(jup.volatilityAttribution.headline);

  assert.ok(audit.rebalancePlan.length >= 1);
  const clip = audit.rebalancePlan[0];
  assert.ok(clip.recommendedClipUsd <= clip.poolReserveUsd * 0.05 + 0.01);
  assert.ok(audit.squadsProposal);
  assert.ok(audit.simulation?.ok);
});

test('Treasury audit flags active Mint/Freeze authority risk on non-stablecoin while passing Fortress Treasury', async () => {
  const memeVault = TREASURY_PRESETS[1]; // meme-trap-vault
  const breachAudit = await runTreasuryAudit(OFFLINE_ENV, {
    walletAddress: memeVault.walletAddress,
    policy: memeVault.policyOverrides,
  });
  assert.equal(breachAudit.policyStatus, 'BREACH');
  assert.equal(breachAudit.metrics.activeRiskyAuthoritiesCount, 1);
  assert.equal(breachAudit.brief.status, 'VERIFIED');

  const fortress = TREASURY_PRESETS[2]; // fortress-treasury
  const cleanAudit = await runTreasuryAudit(OFFLINE_ENV, {
    walletAddress: fortress.walletAddress,
    policy: fortress.policyOverrides,
  });
  assert.equal(cleanAudit.policyStatus, 'COMPLIANT');
  assert.equal(cleanAudit.rebalancePlan.length, 0);
  assert.equal(cleanAudit.squadsProposal, null);
  assert.equal(cleanAudit.brief.status, 'VERIFIED');
});

test('Swap quote guardrail returns ALLOW, WARN, and BLOCK accurately with citation receipts', async () => {
  // ALLOW: 10 SOL @ $184.60 = $1846 -> quoted 1842.50 USDC (-18.96 bps, canonical stablecoin authority exempt)
  const allowRes = await runSwapQuoteGuardrail(OFFLINE_ENV, {
    inputMint: SOLANA_ADDRESSES.WSOL_MINT,
    outputMint: SOLANA_ADDRESSES.USDC_MINT,
    inputAmount: 10,
    quotedOutputAmount: 1842.5,
  });
  assert.equal(allowRes.verdict, 'ALLOW');
  assert.ok(Math.abs(allowRes.metrics.quoteDeviationBps) < 50);
  assert.equal(allowRes.brief.status, 'VERIFIED');

  // WARN: 50 SOL -> 8920 JUP vs fair ~9418.37 JUP (-529 bps)
  const warnRes = await runSwapQuoteGuardrail(OFFLINE_ENV, {
    inputMint: SOLANA_ADDRESSES.WSOL_MINT,
    outputMint: SOLANA_ADDRESSES.JUP_MINT,
    inputAmount: 50,
    quotedOutputAmount: 8920,
    blockDeviationBps: 800,
  });
  assert.equal(warnRes.verdict, 'WARN');
  assert.ok(warnRes.metrics.quoteDeviationBps < -50);
  assert.equal(warnRes.brief.status, 'VERIFIED');

  // BLOCK: active mint/freeze + 78.6% top10 + severe deviation
  const blockRes = await runSwapQuoteGuardrail(OFFLINE_ENV, {
    inputMint: SOLANA_ADDRESSES.WSOL_MINT,
    outputMint: RUGX_MINT,
    inputAmount: 25,
    quotedOutputAmount: 84290,
  });
  assert.equal(blockRes.verdict, 'BLOCK');
  assert.equal(blockRes.outputToken.authorityFlag, 'ACTIVE_AUTHORITY_RISK');
  assert.equal(blockRes.brief.status, 'VERIFIED');
});

test('Token due diligence scores RUGX as CRITICAL and JTO as LOW risk with verified citations', async () => {
  const critical = await runTokenDueDiligence(OFFLINE_ENV, { mintAddress: RUGX_MINT });
  assert.equal(critical.riskLevel, 'CRITICAL');
  assert.equal(critical.brief.status, 'VERIFIED');

  const safe = await runTokenDueDiligence(OFFLINE_ENV, { mintAddress: SOLANA_ADDRESSES.JTO_MINT });
  assert.equal(safe.riskLevel, 'LOW');
  assert.equal(safe.brief.status, 'VERIFIED');
});
