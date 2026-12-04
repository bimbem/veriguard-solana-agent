import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compileAndVerifyBrief,
  createDerivedEvidenceCall,
} from '../src/core/citation-verifier.ts';
import { sha256Hex } from '../src/core/solana-tx.ts';
import type { EvidenceCall, EvidenceVault } from '../src/core/types.ts';

async function makeTestVault(): Promise<EvidenceVault> {
  const payload1 = {
    data: {
      attributes: {
        total_value_usd: '2450000.00',
        balances: [{ symbol: 'JUP', price_usd: '0.9800', h24_price_change_percentage: '-18.42' }],
      },
    },
  };
  const call1: EvidenceCall = {
    callId: 'cg_balances',
    toolName: 'CoinGecko Balances',
    endpointPath: '/onchain/wallets/test/balances?networks=solana',
    endpointUrl: 'https://pro-api.coingecko.com/api/v3/onchain/wallets/test/balances?networks=solana',
    sourceMode: 'sample-snapshot',
    fetchedAt: '2026-12-04T11:00:00Z',
    cacheHit: false,
    ttlSeconds: 120,
    latencyMs: 5,
    httpStatus: 200,
    sha256: await sha256Hex(JSON.stringify(payload1)),
    payload: payload1,
  };
  const derived = await createDerivedEvidenceCall({
    callId: 'vg_policy_calc',
    toolName: 'Policy Calc',
    formula: 'runway = stablecoinUsd / burn',
    derivedFrom: [
      {
        callId: 'cg_balances',
        jsonPointer: '/data/attributes/total_value_usd',
        sha256: call1.sha256,
      },
    ],
    payload: { runwayMonths: 3.65, tokenSymbol: 'JUP' },
  });
  return {
    calls: [call1, derived],
    byId: { cg_balances: call1, vg_policy_calc: derived },
  };
}

test('AST citation verifier passes when every number uses valid {{cite:...}} tokens', async () => {
  const vault = await makeTestVault();
  const template =
    'Treasury value is {{cite:cg_balances:/data/attributes/total_value_usd:usd2}} with {{cite:vg_policy_calc:/runwayMonths:num2}} months runway; {{cite:cg_balances:$.data.attributes.balances[0].symbol:text}} moved {{cite:cg_balances:/data/attributes/balances/0/h24_price_change_percentage:signedPct2}} over 24h.';

  const result = await compileAndVerifyBrief(template, vault);
  assert.equal(result.status, 'VERIFIED');
  assert.equal(result.errorCode, null);
  assert.equal(result.citationCount, 4);
  assert.equal(result.violations.length, 0);
  assert.match(result.renderedMarkdown, /\$2,450,000\.00/);
  assert.match(result.renderedMarkdown, /3\.65 months runway/);
  assert.match(result.renderedMarkdown, /-18\.42%/);
  assert.match(result.tamperProofHash, /^[a-f0-9]{64}$/);
});

test('AST citation verifier blocks ungrounded numeric claims in prose', async () => {
  const vault = await makeTestVault();
  const tampered =
    'Treasury value is {{cite:cg_balances:/data/attributes/total_value_usd:usd2}}, plus hidden reserve $9,850,000 boosting runway by 24.5 months.';

  const result = await compileAndVerifyBrief(tampered, vault, {
    synthesisMode: 'tamper-blocked',
  });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.errorCode, 'UNGROUNDED_NUMERIC_CLAIM');
  assert.match(result.errorBanner || '', /VERIFICATION_BLOCKED: UNGROUNDED_NUMERIC_CLAIM/);
  assert.ok(result.violations.some((v) => v.offendingToken.includes('9,850,000')));
  assert.ok(result.violations.some((v) => v.offendingToken.includes('24.5')));
});

test('AST citation verifier blocks unknown callId and missing JSON pointers', async () => {
  const vault = await makeTestVault();
  const badCall = await compileAndVerifyBrief(
    'Price {{cite:nonexistent_call:/price:usd2}}.',
    vault,
  );
  assert.equal(badCall.status, 'BLOCKED');
  assert.equal(badCall.errorCode, 'UNKNOWN_EVIDENCE_CALL');

  const badPointer = await compileAndVerifyBrief(
    'Price {{cite:cg_balances:/data/attributes/does_not_exist:usd2}}.',
    vault,
  );
  assert.equal(badPointer.status, 'BLOCKED');
  assert.equal(badPointer.errorCode, 'INVALID_JSON_POINTER');
});

test('AST citation verifier blocks tampered evidence payload SHA-256 mismatch and value mismatch', async () => {
  const vault = await makeTestVault();
  // Mutate payload without updating SHA-256
  (vault.byId.cg_balances.payload as Record<string, unknown>).tampered = true;
  const digestCheck = await compileAndVerifyBrief(
    'Value {{cite:cg_balances:/data/attributes/total_value_usd:usd2}}.',
    vault,
  );
  assert.equal(digestCheck.status, 'BLOCKED');
  assert.equal(digestCheck.errorCode, 'EVIDENCE_DIGEST_MISMATCH');

  const freshVault = await makeTestVault();
  const valueMismatch = await compileAndVerifyBrief(
    'Value {{cite:cg_balances:/data/attributes/total_value_usd:usd2=$9999999.00}}.',
    freshVault,
  );
  assert.equal(valueMismatch.status, 'BLOCKED');
  assert.equal(valueMismatch.errorCode, 'NUMERIC_VALUE_MISMATCH');
});
