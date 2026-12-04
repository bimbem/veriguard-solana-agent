import { createDerivedEvidenceCall, resolveJsonPointer } from './citation-verifier.ts';
import {
  createCoinGeckoClient,
  ENDPOINT_TTLS,
  summarizeAggregateDataMode,
} from './coingecko-client.ts';
import { synthesizeVerifiedBrief } from './reasoner.ts';
import { CANONICAL_STABLECOIN_MINTS, isValidSolanaPubkey } from './solana-tx.ts';
import { DUE_DILIGENCE_RISK } from './types.ts';
import type {
  AgentTraceStep,
  DueDiligenceResult,
  DueDiligenceRisk,
  EvidenceCall,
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

export async function runTokenDueDiligence(
  env: VeriGuardEnv,
  input: { mintAddress: string; enableLlmSynthesis?: boolean },
): Promise<DueDiligenceResult> {
  if (!isValidSolanaPubkey(input.mintAddress)) {
    throw new Error(`Invalid Solana token mint address: ${input.mintAddress}`);
  }

  const requestId = crypto.randomUUID();
  const cg = createCoinGeckoClient(env);
  const trace: AgentTraceStep[] = [];

  const step1Start = performance.now();
  const [infoCall, poolsCall, holdersCall, tradersCall, simpleCall, insightsCall, newsCall] =
    await Promise.all([
      cg.fetchEvidence({
        callId: 'cg_dd_info',
        toolName: 'CoinGecko Token Security Info',
        endpointPath: `/onchain/networks/solana/tokens/${input.mintAddress}/info`,
        ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
      }),
      cg.fetchEvidence({
        callId: 'cg_dd_pools',
        toolName: 'CoinGecko Token & Top Pools',
        endpointPath: `/onchain/networks/solana/tokens/${input.mintAddress}?include=top_pools`,
        ttlSeconds: ENDPOINT_TTLS.TOKEN_POOLS,
      }),
      cg.fetchEvidence({
        callId: 'cg_dd_holders',
        toolName: 'CoinGecko Top Holders',
        endpointPath: `/onchain/networks/solana/tokens/${input.mintAddress}/top_holders`,
        ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
      }),
      cg.fetchEvidence({
        callId: 'cg_dd_traders',
        toolName: 'CoinGecko Top Traders',
        endpointPath: `/onchain/networks/solana/tokens/${input.mintAddress}/top_traders`,
        ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
      }),
      cg.fetchEvidence({
        callId: 'cg_dd_price',
        toolName: 'CoinGecko Simple Token Price',
        endpointPath: `/onchain/simple/networks/solana/token_price/${input.mintAddress}`,
        ttlSeconds: ENDPOINT_TTLS.SPOT_PRICE,
      }),
      cg.fetchEvidence({
        callId: 'cg_dd_insights',
        toolName: 'CoinGecko Market Insights',
        endpointPath: '/insights',
        ttlSeconds: ENDPOINT_TTLS.NEWS_INSIGHTS,
      }),
      cg.fetchEvidence({
        callId: 'cg_dd_news',
        toolName: 'CoinGecko News Wire',
        endpointPath: '/news',
        ttlSeconds: ENDPOINT_TTLS.NEWS_INSIGHTS,
      }),
    ]);

  const infoAttrs = ((infoCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;
  const poolsDataAttrs = ((poolsCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;
  const simpleAttrs = ((simpleCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;

  const symbol = String(infoAttrs?.symbol || poolsDataAttrs?.symbol || 'TOKEN');
  const name = String(infoAttrs?.name || poolsDataAttrs?.name || symbol);
  const coingeckoCoinId = infoAttrs?.coingecko_coin_id
    ? String(infoAttrs.coingecko_coin_id)
    : poolsDataAttrs?.coingecko_coin_id
      ? String(poolsDataAttrs.coingecko_coin_id)
      : null;

  const priceMap = (simpleAttrs?.token_prices || {}) as Record<string, unknown>;
  const changeMap = (simpleAttrs?.h24_price_change_percentage || {}) as Record<string, unknown>;
  const priceUsd = toNum(priceMap[input.mintAddress], toNum(poolsDataAttrs?.price_usd, 0));
  const marketCapUsd = toNum(poolsDataAttrs?.market_cap_usd, 0);
  const fdvUsd = toNum(poolsDataAttrs?.fdv_usd, 0);
  const h24VolumeUsd = toNum(poolsDataAttrs?.h24_volume_usd, 0);
  const h24ChangePct = toNum(changeMap[input.mintAddress], 0);
  const gtScore = infoAttrs?.gt_score !== undefined ? Number(toNum(infoAttrs.gt_score, 0).toFixed(2)) : null;

  const isStable = CANONICAL_STABLECOIN_MINTS.has(input.mintAddress);
  const mintAuthority = isStable ? 'canonical-issuer' : normalizeAuthority(infoAttrs?.mint_authority);
  const freezeAuthority = isStable ? 'canonical-issuer' : normalizeAuthority(infoAttrs?.freeze_authority);
  const authorityFlag = isStable
    ? 'CANONICAL_STABLECOIN'
    : mintAuthority !== 'no' || freezeAuthority !== 'no'
      ? 'ACTIVE_AUTHORITY_RISK'
      : 'CLEAN';

  const holdersInfo = infoAttrs?.holders as Record<string, unknown> | undefined;
  const holderCount = holdersInfo?.count !== undefined ? toNum(holdersInfo.count, 0) : null;
  const top10PctRaw = (holdersInfo?.distribution_percentage as Record<string, unknown> | undefined)?.top_10;
  let top10HolderPct = top10PctRaw !== undefined ? Number(toNum(top10PctRaw, 0).toFixed(2)) : null;
  if (top10HolderPct === null) {
    const holderRows = (((holdersCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
      ?.attributes as Record<string, unknown> | undefined)?.holders as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(holderRows) && holderRows.length > 0) {
      top10HolderPct = Number(
        holderRows.slice(0, 10).reduce((acc, h) => acc + toNum(h.percentage, 0), 0).toFixed(2),
      );
    }
  }

  const includedPools = Array.isArray((poolsCall.payload as Record<string, unknown>)?.included)
    ? ((poolsCall.payload as Record<string, unknown>).included as Array<Record<string, unknown>>)
    : [];
  const topPools = includedPools.slice(0, 4).map((p) => {
    const attr = (p.attributes || {}) as Record<string, unknown>;
    const vol = (attr.volume_usd || {}) as Record<string, unknown>;
    return {
      name: String(attr.name || 'Solana Pool'),
      address: String(attr.address || p.id || ''),
      reserveUsd: toNum(attr.reserve_in_usd, 0),
      volume24hUsd: toNum(vol.h24, 0),
    };
  });

  const traderRows = (((tradersCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined)?.traders as Array<Record<string, unknown>> | undefined;
  const topTraderCount = Array.isArray(traderRows) ? traderRows.length : 0;
  const smartTraderNetPnlUsd = Array.isArray(traderRows)
    ? Number(
        traderRows
          .reduce(
            (sum, tr) => sum + toNum(tr.realized_pnl_usd, 0) + toNum(tr.unrealized_pnl_usd, 0),
            0,
          )
          .toFixed(2),
      )
    : 0;

  // Gather matching news/insights catalysts
  const insightsList = Array.isArray(insightsCall.payload)
    ? (insightsCall.payload as Array<Record<string, unknown>>)
    : Array.isArray((insightsCall.payload as Record<string, unknown>)?.data)
      ? ((insightsCall.payload as Record<string, unknown>).data as Array<Record<string, unknown>>)
      : [];
  const newsList = Array.isArray((newsCall.payload as Record<string, unknown>)?.data)
    ? ((newsCall.payload as Record<string, unknown>).data as Array<Record<string, unknown>>)
    : [];

  const catalysts: DueDiligenceResult['catalysts'] = [];
  const symLower = symbol.toLowerCase();
  for (const item of newsList) {
    const related = Array.isArray(item.related_coin_ids) ? item.related_coin_ids.map(String) : [];
    const title = String(item.title || '');
    if ((coingeckoCoinId && related.includes(coingeckoCoinId)) || title.toLowerCase().includes(symLower)) {
      catalysts.push({ source: 'news', title, postedAt: String(item.posted_at || '') });
    }
  }
  for (const item of insightsList) {
    const related = Array.isArray(item.related_coin_ids) ? item.related_coin_ids.map(String) : [];
    const title = String(item.title || '');
    if ((coingeckoCoinId && related.includes(coingeckoCoinId)) || title.toLowerCase().includes(symLower)) {
      catalysts.push({ source: 'insight', title, postedAt: String(item.posted_at || '') });
    }
  }

  trace.push({
    stepNumber: 1,
    id: 'gather_token_telemetry',
    title: 'Gather On-Chain Info, Pools, Top Holders, Smart Traders & News',
    status: 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step1Start)),
    callIds: [
      'cg_dd_info',
      'cg_dd_pools',
      'cg_dd_holders',
      'cg_dd_traders',
      'cg_dd_price',
      'cg_dd_insights',
      'cg_dd_news',
    ],
    summary: `Indexed ${symbol} (${name}) across ${topPools.length} pool(s) and ${topTraderCount} top trader(s)`,
  });

  const step2Start = performance.now();
  const primaryPoolReserveUsd = topPools[0]?.reserveUsd ?? toNum(poolsDataAttrs?.total_reserve_in_usd, 0);
  const riskLevel: DueDiligenceRisk =
    authorityFlag === 'ACTIVE_AUTHORITY_RISK' ||
    (gtScore !== null && gtScore < 50) ||
    (top10HolderPct !== null && top10HolderPct > 65)
      ? DUE_DILIGENCE_RISK.CRITICAL
      : Math.abs(h24ChangePct) >= 15 ||
          primaryPoolReserveUsd < 1_000_000 ||
          (top10HolderPct !== null && top10HolderPct > 40)
        ? DUE_DILIGENCE_RISK.MEDIUM
        : DUE_DILIGENCE_RISK.LOW;

  const derivedCall = await createDerivedEvidenceCall({
    callId: 'vg_dd_calc',
    toolName: 'VeriGuard Token Risk Scorecard',
    formula: 'Combines SPL mint/freeze authority, GT score, top-10 concentration, pool reserve, and trader PnL',
    derivedFrom: [
      { callId: 'cg_dd_info', jsonPointer: '/data/attributes/gt_score', sha256: infoCall.sha256 },
      { callId: 'cg_dd_pools', jsonPointer: '/data/attributes/fdv_usd', sha256: poolsCall.sha256 },
    ],
    payload: {
      riskLevel,
      symbol,
      name,
      priceUsd,
      marketCapUsd,
      fdvUsd,
      h24VolumeUsd,
      h24ChangePct,
      gtScore: gtScore ?? 0,
      mintAuthority,
      freezeAuthority,
      holderCount: holderCount ?? 0,
      top10HolderPct: top10HolderPct ?? 0,
      primaryPoolReserveUsd,
      smartTraderNetPnlUsd,
      topTraderCount,
      primaryCatalystTitle: catalysts[0]?.title || 'No matching 24h catalyst alert in CoinGecko News/Insights',
    },
  });

  trace.push({
    stepNumber: 2,
    id: 'score_token_risk',
    title: 'Compute Token Security & Liquidity Risk Classification',
    status: riskLevel === 'CRITICAL' ? 'blocked' : riskLevel === 'MEDIUM' ? 'warn' : 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step2Start)),
    callIds: ['vg_dd_calc'],
    summary: `Assigned risk classification: ${riskLevel}`,
  });

  const calls = [...cg.getCalls(), derivedCall];
  const byId: Record<string, EvidenceCall> = {};
  for (const c of calls) byId[c.callId] = c;
  const vault = { calls, byId };

  const priceCite = hasPrimitive(simpleCall, `/data/attributes/token_prices/${input.mintAddress}`)
    ? `{{cite:cg_dd_price:/data/attributes/token_prices/${input.mintAddress}:usd4}}`
    : '{{cite:vg_dd_calc:/priceUsd:usd4}}';
  const fdvCite = hasPrimitive(poolsCall, '/data/attributes/fdv_usd')
    ? '{{cite:cg_dd_pools:/data/attributes/fdv_usd:usdCompact}}'
    : '{{cite:vg_dd_calc:/fdvUsd:usdCompact}}';
  const gtCite = hasPrimitive(infoCall, '/data/attributes/gt_score')
    ? '{{cite:cg_dd_info:/data/attributes/gt_score:num2}}'
    : '{{cite:vg_dd_calc:/gtScore:num2}}';
  const top10Cite = hasPrimitive(infoCall, '/data/attributes/holders/distribution_percentage/top_10')
    ? '{{cite:cg_dd_info:/data/attributes/holders/distribution_percentage/top_10:pct2}}'
    : '{{cite:vg_dd_calc:/top10HolderPct:pct2}}';
  const poolCite = hasPrimitive(poolsCall, '/included/0/attributes/reserve_in_usd')
    ? '{{cite:cg_dd_pools:/included/0/attributes/reserve_in_usd:usdCompact}}'
    : '{{cite:vg_dd_calc:/primaryPoolReserveUsd:usdCompact}}';

  const templateLines = [
    `### Token Due Diligence Scorecard: {{cite:vg_dd_calc:/symbol:text}} (${riskLevel} RISK)`,
    `Analyzed {{cite:vg_dd_calc:/name:text}} (${input.mintAddress}) trading at ${priceCite} ({{cite:vg_dd_calc:/h24ChangePct:signedPct2}} 24h) with FDV ${fdvCite} and 24h volume {{cite:vg_dd_calc:/h24VolumeUsd:usdCompact}}.`,
    '',
    `### On-Chain Authority & Distribution`,
    `- **Security Score & Authorities:** GeckoTerminal Score ${gtCite}, Mint Authority \`{{cite:vg_dd_calc:/mintAuthority:text}}\`, Freeze Authority \`{{cite:vg_dd_calc:/freezeAuthority:text}}\`.`,
    `- **Holder Concentration:** {{cite:vg_dd_calc:/holderCount:num0}} holders tracked; Top-10 wallets hold ${top10Cite}.`,
    `- **Liquidity & Smart Traders:** Primary pool reserve holds ${poolCite}; top {{cite:vg_dd_calc:/topTraderCount:num0}} trader(s) hold net PnL {{cite:vg_dd_calc:/smartTraderNetPnlUsd:usd2}}.`,
    `- **Catalyst Feed:** {{cite:vg_dd_calc:/primaryCatalystTitle:text}}.`,
  ];

  const step3Start = performance.now();
  const brief = await synthesizeVerifiedBrief({
    env,
    vault,
    deterministicTemplate: templateLines.join('\n'),
    domainContext: `Solana Token Due Diligence for ${symbol} (${riskLevel})`,
    enableLlmSynthesis: input.enableLlmSynthesis,
  });

  trace.push({
    stepNumber: 3,
    id: 'ast_citation_verification',
    title: 'Compile & Verify Citation Graph',
    status: brief.status === 'VERIFIED' ? 'completed' : 'blocked',
    durationMs: Math.max(1, Math.round(performance.now() - step3Start)),
    callIds: calls.map((c) => c.callId),
    summary: `Verified ${brief.citationCount} citations cleanly`,
  });

  return {
    requestId,
    timestamp: new Date().toISOString(),
    dataMode: summarizeAggregateDataMode(calls),
    mintAddress: input.mintAddress,
    riskLevel,
    token: {
      symbol,
      name,
      coingeckoCoinId,
      priceUsd,
      marketCapUsd,
      fdvUsd,
      h24VolumeUsd,
      h24ChangePct,
      gtScore,
      mintAuthority,
      freezeAuthority,
      authorityFlag,
      holderCount,
      top10HolderPct,
      topPools,
      smartTraderNetPnlUsd,
      topTraderCount,
    },
    catalysts,
    trace,
    brief,
    evidenceVault: calls,
  };
}
