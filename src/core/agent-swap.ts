import { createDerivedEvidenceCall, resolveJsonPointer } from './citation-verifier.ts';
import {
  createCoinGeckoClient,
  ENDPOINT_TTLS,
  summarizeAggregateDataMode,
} from './coingecko-client.ts';
import { synthesizeVerifiedBrief } from './reasoner.ts';
import { CANONICAL_STABLECOIN_MINTS, isValidSolanaPubkey } from './solana-tx.ts';
import { SWAP_VERDICTS } from './types.ts';
import type {
  AgentTraceStep,
  EvidenceCall,
  SwapGuardrailResult,
  SwapQuoteInput,
  SwapVerdict,
  VeriGuardEnv,
} from './types.ts';

function toNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[$,%\s,]/g, '');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function hasPrimitive(call: EvidenceCall | undefined, pointer: string): boolean {
  if (!call) return false;
  const res = resolveJsonPointer(call.payload, pointer);
  return res.found && res.value !== null && res.value !== undefined && typeof res.value !== 'object';
}

function normalizeAuthority(value: unknown): string {
  if (value === null || value === undefined || value === false || value === 'no' || value === '') {
    return 'no';
  }
  return String(value);
}

export async function runSwapQuoteGuardrail(
  env: VeriGuardEnv,
  input: SwapQuoteInput & { enableLlmSynthesis?: boolean },
): Promise<SwapGuardrailResult> {
  if (!isValidSolanaPubkey(input.inputMint)) {
    throw new Error(`Invalid inputMint Solana pubkey: ${input.inputMint}`);
  }
  if (!isValidSolanaPubkey(input.outputMint)) {
    throw new Error(`Invalid outputMint Solana pubkey: ${input.outputMint}`);
  }
  if (!Number.isFinite(input.inputAmount) || input.inputAmount <= 0) {
    throw new Error('inputAmount must be a positive finite number');
  }
  if (!Number.isFinite(input.quotedOutputAmount) || input.quotedOutputAmount <= 0) {
    throw new Error('quotedOutputAmount must be a positive finite number');
  }

  const requestId = crypto.randomUUID();
  const warnDeviationBps = input.warnDeviationBps ?? 50;
  const blockDeviationBps = input.blockDeviationBps ?? 250;
  const maxTop10ConcentrationPct = input.maxTop10ConcentrationPct ?? 60;
  const minPoolReserveRatio = input.minPoolReserveRatio ?? 3.0;

  const cg = createCoinGeckoClient(env);
  const trace: AgentTraceStep[] = [];

  // Step 1: Fetch simple token prices + output token info/holders/traders/pools in parallel
  const step1Start = performance.now();
  const addressesParam =
    input.inputMint === input.outputMint
      ? input.inputMint
      : `${input.inputMint},${input.outputMint}`;

  const [priceCall, infoCall, holdersCall, tradersCall, poolsCall] = await Promise.all([
    cg.fetchEvidence({
      callId: 'cg_simple_price',
      toolName: 'CoinGecko Simple Token Price',
      endpointPath: `/onchain/simple/networks/solana/token_price/${addressesParam}`,
      ttlSeconds: ENDPOINT_TTLS.SPOT_PRICE,
    }),
    cg.fetchEvidence({
      callId: 'cg_out_info',
      toolName: 'Output Token Info & Authorities',
      endpointPath: `/onchain/networks/solana/tokens/${input.outputMint}/info`,
      ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
    }),
    cg.fetchEvidence({
      callId: 'cg_out_holders',
      toolName: 'Output Token Top Holders',
      endpointPath: `/onchain/networks/solana/tokens/${input.outputMint}/top_holders`,
      ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
    }),
    cg.fetchEvidence({
      callId: 'cg_out_traders',
      toolName: 'Output Token Top Traders',
      endpointPath: `/onchain/networks/solana/tokens/${input.outputMint}/top_traders`,
      ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
    }),
    cg.fetchEvidence({
      callId: 'cg_out_pools',
      toolName: 'Output Token Top Pools',
      endpointPath: `/onchain/networks/solana/tokens/${input.outputMint}?include=top_pools`,
      ttlSeconds: ENDPOINT_TTLS.TOKEN_POOLS,
    }),
  ]);

  const priceAttrs = ((priceCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;
  const tokenPrices = (priceAttrs?.token_prices || {}) as Record<string, unknown>;
  const changeMap = (priceAttrs?.h24_price_change_percentage || {}) as Record<string, unknown>;
  const reserveMap = (priceAttrs?.total_reserve_in_usd || {}) as Record<string, unknown>;

  const poolsDataAttrs = ((poolsCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;
  const poolsIncluded = Array.isArray((poolsCall.payload as Record<string, unknown>)?.included)
    ? ((poolsCall.payload as Record<string, unknown>).included as Array<Record<string, unknown>>)
    : [];
  const topPoolAttrs = poolsIncluded[0]?.attributes as Record<string, unknown> | undefined;

  const inputPriceUsd = toNum(tokenPrices[input.inputMint], 1);
  const outputPriceUsd = Math.max(
    1e-9,
    toNum(tokenPrices[input.outputMint], toNum(poolsDataAttrs?.price_usd, 1)),
  );

  const infoAttrs = ((infoCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;
  const outputSymbol = String(infoAttrs?.symbol || poolsDataAttrs?.symbol || 'OUTPUT');
  const outputName = String(infoAttrs?.name || poolsDataAttrs?.name || outputSymbol);
  const inputSymbol =
    input.inputMint === 'So11111111111111111111111111111111111111112'
      ? 'SOL'
      : input.inputMint === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
        ? 'USDC'
        : input.inputMint.slice(0, 4).toUpperCase();

  trace.push({
    stepNumber: 1,
    id: 'fetch_swap_market_telemetry',
    title: 'Fetch CoinGecko Spot Price, Token Info, Holders, Traders & Pools',
    status: 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step1Start)),
    callIds: ['cg_simple_price', 'cg_out_info', 'cg_out_holders', 'cg_out_traders', 'cg_out_pools'],
    summary: `Cross-checked ${inputSymbol} ($${inputPriceUsd.toFixed(4)}) -> ${outputSymbol} ($${outputPriceUsd.toFixed(4)})`,
  });

  // Step 2: Evaluate quote bps deviation, authorities, holder concentration, smart-trader PnL skew
  const step2Start = performance.now();
  const inputUsdValue = Number((input.inputAmount * inputPriceUsd).toFixed(2));
  const quotedUsdValue = Number((input.quotedOutputAmount * outputPriceUsd).toFixed(2));
  const expectedAmount = Number((inputUsdValue / outputPriceUsd).toFixed(6));
  const quoteDeviationBps = Number(
    (((input.quotedOutputAmount - expectedAmount) / expectedAmount) * 10_000).toFixed(2),
  );
  const absDeviationBps = Number(Math.abs(quoteDeviationBps).toFixed(2));
  const slippageCostUsd = Number((quotedUsdValue - inputUsdValue).toFixed(2));

  const isStable = CANONICAL_STABLECOIN_MINTS.has(input.outputMint);
  const mintAuthority = isStable ? 'canonical-issuer' : normalizeAuthority(infoAttrs?.mint_authority);
  const freezeAuthority = isStable ? 'canonical-issuer' : normalizeAuthority(infoAttrs?.freeze_authority);
  const authorityFlag = isStable
    ? 'CANONICAL_STABLECOIN'
    : mintAuthority !== 'no' || freezeAuthority !== 'no'
      ? 'ACTIVE_AUTHORITY_RISK'
      : 'CLEAN';

  const gtScore = infoAttrs?.gt_score !== undefined ? Number(toNum(infoAttrs.gt_score, 0).toFixed(2)) : null;
  const distPct = (infoAttrs?.holders as Record<string, unknown> | undefined)?.distribution_percentage as
    | Record<string, unknown>
    | undefined;
  let top10HolderPct = distPct?.top_10 !== undefined ? Number(toNum(distPct.top_10, 0).toFixed(2)) : null;
  if (top10HolderPct === null) {
    const holderRows = (((holdersCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
      ?.attributes as Record<string, unknown> | undefined)?.holders as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(holderRows) && holderRows.length > 0) {
      top10HolderPct = Number(
        holderRows.slice(0, 10).reduce((acc, h) => acc + toNum(h.percentage, 0), 0).toFixed(2),
      );
    }
  }

  const topPoolReserveUsd = Math.max(
    toNum(topPoolAttrs?.reserve_in_usd, 0),
    toNum(reserveMap[input.outputMint], 0),
    toNum(poolsDataAttrs?.total_reserve_in_usd, 0),
  );
  const reserveRatio = inputUsdValue > 0 ? Number((topPoolReserveUsd / inputUsdValue).toFixed(2)) : 999;

  const traderRows = (((tradersCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined)?.traders as Array<Record<string, unknown>> | undefined;
  let smartTraderNetPnlUsd = 0;
  let totalTraderBuys = 0;
  let totalTraderSells = 0;
  if (Array.isArray(traderRows)) {
    for (const tr of traderRows) {
      smartTraderNetPnlUsd += toNum(tr.realized_pnl_usd, 0) + toNum(tr.unrealized_pnl_usd, 0);
      totalTraderBuys += toNum(tr.total_buy_usd, 0);
      totalTraderSells += toNum(tr.total_sell_usd, 0);
    }
  }
  const smartTraderSellToBuyRatio =
    totalTraderBuys > 0 ? Number((totalTraderSells / totalTraderBuys).toFixed(2)) : 1.0;

  const h24ChangePct = toNum(changeMap[input.outputMint], 0);
  const isHoneypot = String(infoAttrs?.is_honeypot || 'no').toLowerCase();

  // Compute verdict & structured reasons
  const blockReasons: string[] = [];
  const warnReasons: string[] = [];

  if (authorityFlag === 'ACTIVE_AUTHORITY_RISK') {
    blockReasons.push(
      `Output token ${outputSymbol} retains active SPL mint/freeze authority (${mintAuthority} / ${freezeAuthority})`,
    );
  }
  if (isHoneypot === 'yes' || isHoneypot === 'suspected') {
    blockReasons.push(`CoinGecko on-chain security flag is_honeypot=${isHoneypot}`);
  }
  if (quoteDeviationBps <= -blockDeviationBps) {
    blockReasons.push(
      `Severe unfavorable quote deviation ${quoteDeviationBps.toFixed(1)} bps exceeds -${blockDeviationBps} bps block limit`,
    );
  } else if (quoteDeviationBps <= -warnDeviationBps) {
    warnReasons.push(
      `Unfavorable quote deviation ${quoteDeviationBps.toFixed(1)} bps exceeds -${warnDeviationBps} bps slippage warning limit`,
    );
  }
  if (top10HolderPct !== null && top10HolderPct > maxTop10ConcentrationPct) {
    blockReasons.push(
      `Top-10 holder concentration ${top10HolderPct.toFixed(2)}% exceeds ${maxTop10ConcentrationPct}% safety ceiling`,
    );
  }
  if (reserveRatio < minPoolReserveRatio) {
    warnReasons.push(
      `Pool reserve-to-trade ratio ${reserveRatio.toFixed(2)}x is below ${minPoolReserveRatio.toFixed(1)}x target depth`,
    );
  }
  if (smartTraderNetPnlUsd < -100_000 || smartTraderSellToBuyRatio > 1.35) {
    warnReasons.push(
      `Top-trader flow shows net bearish/exit skew (Net PnL $${smartTraderNetPnlUsd.toFixed(0)}, sell/buy ${smartTraderSellToBuyRatio}x)`,
    );
  }

  const verdict: SwapVerdict =
    blockReasons.length > 0
      ? SWAP_VERDICTS.BLOCK
      : warnReasons.length > 0
        ? SWAP_VERDICTS.WARN
        : SWAP_VERDICTS.ALLOW;

  const reasons =
    verdict === SWAP_VERDICTS.ALLOW
      ? [
          `Quote deviation ${quoteDeviationBps.toFixed(1)} bps is within ±${warnDeviationBps} bps policy band`,
          `Pool reserve depth ($${topPoolReserveUsd.toLocaleString('en-US')}) and security checks passed`,
        ]
      : [...blockReasons, ...warnReasons];

  const derivedCall = await createDerivedEvidenceCall({
    callId: 'vg_swap_calc',
    toolName: 'VeriGuard Swap Quote Math Ledger',
    formula:
      'expectedOut = (inputAmount * inputPriceUsd) / outputPriceUsd; deviationBps = ((quotedOut - expectedOut) / expectedOut) * 10000',
    derivedFrom: [
      {
        callId: 'cg_simple_price',
        jsonPointer: `/data/attributes/token_prices/${input.outputMint}`,
        sha256: priceCall.sha256,
      },
      {
        callId: 'cg_out_info',
        jsonPointer: '/data/attributes/gt_score',
        sha256: infoCall.sha256,
      },
    ],
    payload: {
      verdict,
      inputSymbol,
      inputAmount: input.inputAmount,
      inputPriceUsd,
      inputUsdValue,
      outputSymbol,
      outputPriceUsd,
      quotedOutputAmount: input.quotedOutputAmount,
      expectedAmount,
      quotedUsdValue,
      quoteDeviationBps,
      slippageCostUsd,
      warnDeviationBps,
      blockDeviationBps,
      mintAuthority,
      freezeAuthority,
      gtScore: gtScore ?? 0,
      top10HolderPct: top10HolderPct ?? 0,
      topPoolReserveUsd,
      reserveRatio,
      smartTraderNetPnlUsd: Number(smartTraderNetPnlUsd.toFixed(2)),
      smartTraderSellToBuyRatio,
    },
  });

  trace.push({
    stepNumber: 2,
    id: 'evaluate_swap_guardrail',
    title: 'Evaluate Price Deviation BPS, Authorities & Smart-Trader Flow',
    status: verdict === 'BLOCK' ? 'blocked' : verdict === 'WARN' ? 'warn' : 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step2Start)),
    callIds: ['vg_swap_calc'],
    summary: `Verdict ${verdict} (${quoteDeviationBps.toFixed(1)} bps vs CoinGecko spot)`,
  });

  const calls = [...cg.getCalls(), derivedCall];
  const byId: Record<string, EvidenceCall> = {};
  for (const c of calls) byId[c.callId] = c;
  const vault = { calls, byId };

  const inPriceCite = hasPrimitive(priceCall, `/data/attributes/token_prices/${input.inputMint}`)
    ? `{{cite:cg_simple_price:/data/attributes/token_prices/${input.inputMint}:usd4}}`
    : '{{cite:vg_swap_calc:/inputPriceUsd:usd4}}';
  const outPriceCite = hasPrimitive(priceCall, `/data/attributes/token_prices/${input.outputMint}`)
    ? `{{cite:cg_simple_price:/data/attributes/token_prices/${input.outputMint}:usd4}}`
    : '{{cite:vg_swap_calc:/outputPriceUsd:usd4}}';
  const gtScoreCite = hasPrimitive(infoCall, '/data/attributes/gt_score')
    ? '{{cite:cg_out_info:/data/attributes/gt_score:num2}}'
    : '{{cite:vg_swap_calc:/gtScore:num2}}';
  const top10Cite = hasPrimitive(infoCall, '/data/attributes/holders/distribution_percentage/top_10')
    ? '{{cite:cg_out_info:/data/attributes/holders/distribution_percentage/top_10:pct2}}'
    : '{{cite:vg_swap_calc:/top10HolderPct:pct2}}';
  const reserveCite = hasPrimitive(poolsCall, '/included/0/attributes/reserve_in_usd')
    ? '{{cite:cg_out_pools:/included/0/attributes/reserve_in_usd:usdCompact}}'
    : '{{cite:vg_swap_calc:/topPoolReserveUsd:usdCompact}}';

  const templateLines = [
    `### Pre-Trade Swap Guardrail Verdict: ${verdict}`,
    `Evaluated swap of {{cite:vg_swap_calc:/inputAmount:num2}} {{cite:vg_swap_calc:/inputSymbol:text}} (CoinGecko spot ${inPriceCite}, notional {{cite:vg_swap_calc:/inputUsdValue:usd2}}) for quoted {{cite:vg_swap_calc:/quotedOutputAmount:num2}} {{cite:vg_swap_calc:/outputSymbol:text}} (CoinGecko spot ${outPriceCite}).`,
    '',
    `### Execution Fair-Value & Slippage Check`,
    `- **Fair Benchmark Output:** {{cite:vg_swap_calc:/expectedAmount:num2}} {{cite:vg_swap_calc:/outputSymbol:text}} vs quoted {{cite:vg_swap_calc:/quotedOutputAmount:num2}} {{cite:vg_swap_calc:/outputSymbol:text}} ({{cite:vg_swap_calc:/quotedUsdValue:usd2}}).`,
    `- **Quote Deviation:** {{cite:vg_swap_calc:/quoteDeviationBps:bps1}} ({{cite:vg_swap_calc:/slippageCostUsd:usd2}} USD delta against warn threshold -{{cite:vg_swap_calc:/warnDeviationBps:num0}} bps and block limit -{{cite:vg_swap_calc:/blockDeviationBps:num0}} bps).`,
    '',
    `### On-Chain Rug, Authority & Smart-Trader Signals`,
    `- **Security Posture:** GeckoTerminal Score ${gtScoreCite}, Mint Authority \`{{cite:vg_swap_calc:/mintAuthority:text}}\`, Freeze Authority \`{{cite:vg_swap_calc:/freezeAuthority:text}}\`.`,
    `- **Concentration & Liquidity:** Top-10 holders control ${top10Cite}; primary pool reserve is ${reserveCite} ({{cite:vg_swap_calc:/reserveRatio:num2}}x trade notional).`,
    `- **Smart-Trader Flow:** Top traders show net PnL {{cite:vg_swap_calc:/smartTraderNetPnlUsd:usd2}} with sell-to-buy ratio {{cite:vg_swap_calc:/smartTraderSellToBuyRatio:num2}}x.`,
  ];

  const step3Start = performance.now();
  const brief = await synthesizeVerifiedBrief({
    env,
    vault,
    deterministicTemplate: templateLines.join('\n'),
    domainContext: `Solana Pre-Trade Swap Guardrail (${inputSymbol} -> ${outputSymbol}, verdict ${verdict})`,
    enableLlmSynthesis: input.enableLlmSynthesis,
  });

  trace.push({
    stepNumber: 3,
    id: 'ast_citation_verification',
    title: 'Verify Swap Quote Brief Against EvidenceVault SHA-256 Receipts',
    status: brief.status === 'VERIFIED' ? 'completed' : 'blocked',
    durationMs: Math.max(1, Math.round(performance.now() - step3Start)),
    callIds: calls.map((c) => c.callId),
    summary: `Verified ${brief.citationCount} citations cleanly`,
  });

  return {
    requestId,
    timestamp: new Date().toISOString(),
    dataMode: summarizeAggregateDataMode(calls),
    verdict,
    inputToken: {
      mint: input.inputMint,
      symbol: inputSymbol,
      priceUsd: inputPriceUsd,
      amount: input.inputAmount,
      usdValue: inputUsdValue,
    },
    outputToken: {
      mint: input.outputMint,
      symbol: outputSymbol,
      name: outputName,
      priceUsd: outputPriceUsd,
      quotedAmount: input.quotedOutputAmount,
      expectedAmount,
      quotedUsdValue,
      h24ChangePct,
      gtScore,
      mintAuthority,
      freezeAuthority,
      authorityFlag,
      top10HolderPct,
      topPoolReserveUsd,
      reserveRatio,
      smartTraderNetPnlUsd: Number(smartTraderNetPnlUsd.toFixed(2)),
      smartTraderSellToBuyRatio,
    },
    metrics: {
      quoteDeviationBps,
      absDeviationBps,
      slippageCostUsd,
      warnDeviationBps,
      blockDeviationBps,
    },
    reasons,
    trace,
    brief,
    evidenceVault: calls,
  };
}
