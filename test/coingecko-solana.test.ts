import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampCacheTtlSeconds,
  createCoinGeckoClient,
  DEMO_COINGECKO_BASE_URL,
  PRO_COINGECKO_BASE_URL,
  PublicMarketCache,
  resolveCoinGeckoConfig,
  summarizeAggregateDataMode,
} from '../src/core/coingecko-client.ts';
import {
  buildSquadsV4RebalanceProposal,
  decodeBase58,
  decodeVersionedTransactionBase64,
  encodeBase58,
  sha256Hex,
  simulateSolanaTransaction,
  SOLANA_ADDRESSES,
} from '../src/core/solana-tx.ts';

test('CoinGecko cache TTL strictly enforces < 24h (86400s) cap per TOS §6', () => {
  assert.equal(clampCacheTtlSeconds(120), 120);
  assert.equal(clampCacheTtlSeconds(5), 30);
  assert.equal(clampCacheTtlSeconds(86_400), 86_399);
  assert.equal(clampCacheTtlSeconds('999999'), 86_399);
  assert.ok(clampCacheTtlSeconds(100_000) < 86_400);
});

test('CoinGecko client selects x-cg-demo-api-key vs x-cg-pro-api-key and performs per-endpoint fallback', async () => {
  const proCfg = resolveCoinGeckoConfig({
    COINGECKO_API_KEY: 'test-pro-placeholder',
    COINGECKO_BASE_URL: PRO_COINGECKO_BASE_URL,
  });
  assert.equal(proCfg.headerName, 'x-cg-pro-api-key');

  const demoCfg = resolveCoinGeckoConfig({
    COINGECKO_API_KEY: 'test-demo-placeholder',
    COINGECKO_BASE_URL: DEMO_COINGECKO_BASE_URL,
  });
  assert.equal(demoCfg.headerName, 'x-cg-demo-api-key');

  const seenHeaders: Array<{ url: string; headerVal: string | null }> = [];
  const mockFetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const headers = new Headers(init?.headers);
    seenHeaders.push({ url: u, headerVal: headers.get('x-cg-demo-api-key') });

    if (u.includes('/onchain/simple/networks/solana/token_price/')) {
      return new Response(
        JSON.stringify({
          data: {
            id: 'live-demo-price',
            type: 'simple_token_price',
            attributes: {
              token_prices: { [SOLANA_ADDRESSES.WSOL_MINT]: '191.25' },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // Analyst-exclusive endpoint returns 403 on Demo tier
    return new Response(JSON.stringify({ error: 'Analyst plan required' }), { status: 403 });
  }) as typeof fetch;

  const client = createCoinGeckoClient(
    {
      COINGECKO_API_KEY: 'test-demo-placeholder',
      COINGECKO_BASE_URL: DEMO_COINGECKO_BASE_URL,
    },
    { cache: new PublicMarketCache(), fetchImpl: mockFetch },
  );

  const liveCall = await client.fetchEvidence({
    callId: 'cg_price',
    toolName: 'Simple Price',
    endpointPath: `/onchain/simple/networks/solana/token_price/${SOLANA_ADDRESSES.WSOL_MINT}`,
  });
  const fallbackCall = await client.fetchEvidence({
    callId: 'cg_holders',
    toolName: 'Top Holders',
    endpointPath: `/onchain/networks/solana/tokens/${SOLANA_ADDRESSES.WSOL_MINT}/top_holders`,
  });

  assert.equal(seenHeaders[0].headerVal, 'test-demo-placeholder');
  assert.equal(liveCall.sourceMode, 'live-demo-api');
  assert.equal(fallbackCall.sourceMode, 'sample-snapshot');
  assert.match(fallbackCall.fallbackReason || '', /403/);
  assert.equal(summarizeAggregateDataMode(client.getCalls()), 'hybrid-live-coingecko');
});

test('CoinGecko client coalesces concurrent identical requests and caches subsequent calls', async () => {
  let networkHits = 0;
  const mockFetch = (async () => {
    networkHits += 1;
    await new Promise((r) => setTimeout(r, 15));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  const client = createCoinGeckoClient(
    {
      COINGECKO_API_KEY: 'test-pro-placeholder',
      COINGECKO_BASE_URL: PRO_COINGECKO_BASE_URL,
    },
    { cache: new PublicMarketCache(), fetchImpl: mockFetch },
  );

  const [a, b] = await Promise.all([
    client.fetchEvidence({
      callId: 'c1',
      toolName: 'News',
      endpointPath: '/news',
    }),
    client.fetchEvidence({
      callId: 'c2',
      toolName: 'News',
      endpointPath: '/news',
    }),
  ]);
  const c = await client.fetchEvidence({
    callId: 'c3',
    toolName: 'News',
    endpointPath: '/news',
  });

  assert.equal(networkHits, 1);
  assert.equal(a.sha256, b.sha256);
  assert.equal(c.cacheHit, true);
});

test('Base58 codec round-trips System Program zeros and Squads v4 VersionedTransaction wire format', async () => {
  const sysBytes = decodeBase58(SOLANA_ADDRESSES.SYSTEM_PROGRAM);
  assert.equal(sysBytes.length, 32);
  assert.equal(sysBytes.every((b) => b === 0), true);
  assert.equal(encodeBase58(sysBytes), SOLANA_ADDRESSES.SYSTEM_PROGRAM);

  const proposal = await buildSquadsV4RebalanceProposal({
    walletAddress: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
    multisigAddress: '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM',
    rpcUrl: '',
    allowRpc: false,
    memoSummary: 'VeriGuard test rebalance',
    rebalancePlan: [
      {
        action: 'SELL_TO_USDC',
        fromMint: SOLANA_ADDRESSES.JUP_MINT,
        fromSymbol: 'JUP',
        toMint: SOLANA_ADDRESSES.USDC_MINT,
        toSymbol: 'USDC',
        targetReduceUsd: 292_500,
        recommendedClipUsd: 292_500,
        recommendedClipTokenAmount: 298_469.3878,
        expectedUsdcOut: 292_500,
        estimatedClipCount: 1,
        maxSafeClipUsd: 740_000,
        poolReserveUsd: 14_800_000,
        poolName: 'JUP / USDC',
        rationale: 'Test clip',
      },
    ],
  });

  const expectedDiscriminator = await sha256Hex('global:vault_transaction_create');
  assert.equal(proposal.discriminatorHex, expectedDiscriminator.slice(0, 16));
  assert.equal(proposal.accounts.length, 5);
  assert.equal(proposal.accounts[4].pubkey, SOLANA_ADDRESSES.SYSTEM_PROGRAM);

  const decoded = decodeVersionedTransactionBase64(proposal.outerCreateTxBase64);
  assert.equal(decoded.messageVersion, 0);
  assert.equal(decoded.signatureSlots, decoded.numRequiredSignatures);
  assert.equal(decoded.instructions.length, 2);
  assert.equal(decoded.instructions[0].programId, SOLANA_ADDRESSES.COMPUTE_BUDGET_PROGRAM);
  assert.equal(decoded.instructions[1].programId, SOLANA_ADDRESSES.SQUADS_V4_PROGRAM);

  const sim = await simulateSolanaTransaction({
    txBase64: proposal.outerCreateTxBase64,
    rpcUrl: '',
    allowRpc: false,
  });
  assert.equal(sim.simulationMode, 'wire-preflight-fallback');
  assert.equal(sim.ok, true);
  assert.equal(sim.wireDecoded.instructionsCount, 2);
});
