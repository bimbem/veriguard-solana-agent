import { createDerivedEvidenceCall, resolveJsonPointer } from './citation-verifier.ts';
import {
  createCoinGeckoClient,
  ENDPOINT_TTLS,
  summarizeAggregateDataMode,
} from './coingecko-client.ts';
import {
  DEFAULT_TREASURY_POLICY,
  findTreasuryPresetByWalletOrId,
} from './presets.ts';
import { synthesizeVerifiedBrief } from './reasoner.ts';
import {
  buildSquadsV4RebalanceProposal,
  CANONICAL_STABLECOIN_MINTS,
  isValidSolanaPubkey,
  simulateSolanaTransaction,
  SOLANA_ADDRESSES,
} from './solana-tx.ts';
import { POLICY_STATUSES, RULE_STATUSES } from './types.ts';
import type {
  AgentTraceStep,
  EvidenceCall,
  EvidenceDependency,
  PolicyRuleFinding,
  PolicyStatus,
  RebalanceClipPlan,
  TreasuryAuditResult,
  TreasuryHoldingAnalysis,
  TreasuryPolicy,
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

function normalizeAuthority(value: unknown): string {
  if (value === null || value === undefined || value === false || value === 'no' || value === '') {
    return 'no';
  }
  return String(value);
}

function hasPrimitive(call: EvidenceCall | undefined, pointer: string): boolean {
  if (!call) return false;
  const res = resolveJsonPointer(call.payload, pointer);
  return res.found && res.value !== null && res.value !== undefined && typeof res.value !== 'object';
}

export interface AuditTreasuryInput {
  walletAddress?: string;
  multisigAddress?: string;
  policy?: Partial<TreasuryPolicy>;
  enableLlmSynthesis?: boolean;
}

export async function runTreasuryAudit(
  env: VeriGuardEnv,
  input: AuditTreasuryInput = {},
): Promise<TreasuryAuditResult> {
  const requestId = crypto.randomUUID();
  const preset = findTreasuryPresetByWalletOrId(
    input.walletAddress || env.DEFAULT_TREASURY_PRESET || 'dao-sentinel-alpha',
  );
  const walletAddress =
    input.walletAddress && isValidSolanaPubkey(input.walletAddress)
      ? input.walletAddress
      : preset?.walletAddress || '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

  if (!isValidSolanaPubkey(walletAddress)) {
    throw new Error(`Invalid Solana wallet or vault address: ${walletAddress}`);
  }

  const multisigAddress =
    input.multisigAddress && isValidSolanaPubkey(input.multisigAddress)
      ? input.multisigAddress
      : preset?.multisigAddress || walletAddress;

  const policy: TreasuryPolicy = {
    ...DEFAULT_TREASURY_POLICY,
    ...(preset?.policyOverrides || {}),
    ...(input.policy || {}),
  };

  const cg = createCoinGeckoClient(env);
  const trace: AgentTraceStep[] = [];

  // Step 1: Fetch wallet balances and PnL concurrently
  const step1Start = performance.now();
  const [balancesCall, pnlCall] = await Promise.all([
    cg.fetchEvidence({
      callId: 'cg_balances',
      toolName: 'CoinGecko Wallet Balances',
      endpointPath: `/onchain/wallets/${walletAddress}/balances?networks=solana`,
      ttlSeconds: ENDPOINT_TTLS.WALLET_PORTFOLIO,
    }),
    cg.fetchEvidence({
      callId: 'cg_pnl',
      toolName: 'CoinGecko Wallet PnL',
      endpointPath: `/onchain/wallets/${walletAddress}/pnl?networks=solana`,
      ttlSeconds: ENDPOINT_TTLS.WALLET_PORTFOLIO,
    }),
  ]);

  const balAttrs = ((balancesCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;
  const rawBalances = Array.isArray(balAttrs?.balances)
    ? (balAttrs.balances as Array<Record<string, unknown>>)
    : [];
  const totalValueUsd = Math.max(
    toNum(balAttrs?.total_value_usd, 0),
    rawBalances.reduce((sum, b) => sum + toNum(b.value_usd, 0), 0),
  );

  const pnlAttrs = ((pnlCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
    ?.attributes as Record<string, unknown> | undefined;
  const rawTokenPnl = Array.isArray(pnlAttrs?.token_pnl)
    ? (pnlAttrs.token_pnl as Array<Record<string, unknown>>)
    : [];
  const pnlByMint = new Map<string, { realized: number; unrealized: number }>();
  for (const row of rawTokenPnl) {
    pnlByMint.set(String(row.address || ''), {
      realized: toNum(row.realized_pnl_usd, 0),
      unrealized: toNum(row.unrealized_pnl_usd, 0),
    });
  }

  trace.push({
    stepNumber: 1,
    id: 'fetch_wallet_telemetry',
    title: 'Fetch Solana Wallet Balances & Historical PnL',
    status: 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step1Start)),
    callIds: ['cg_balances', 'cg_pnl'],
    summary: `Indexed ${rawBalances.length} Solana holdings totaling $${totalValueUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
  });

  // Step 2: Inspect top holdings (info, top_holders, top_pools)
  const step2Start = performance.now();
  const sortedBalances = [...rawBalances]
    .sort((a, b) => toNum(b.value_usd, 0) - toNum(a.value_usd, 0))
    .slice(0, 6);

  const nonStableTargets = sortedBalances
    .filter((b) => !CANONICAL_STABLECOIN_MINTS.has(String(b.address || '')))
    .slice(0, 4);

  const tokenInspectionMap = new Map<
    string,
    {
      infoCall: EvidenceCall;
      holdersCall: EvidenceCall;
      poolsCall: EvidenceCall;
    }
  >();

  await Promise.all(
    nonStableTargets.map(async (b, idx) => {
      const mint = String(b.address || '');
      const [infoCall, holdersCall, poolsCall] = await Promise.all([
        cg.fetchEvidence({
          callId: `cg_token_info_${idx}`,
          toolName: `Token Info (${String(b.symbol || mint.slice(0, 4))})`,
          endpointPath: `/onchain/networks/solana/tokens/${mint}/info`,
          ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
        }),
        cg.fetchEvidence({
          callId: `cg_top_holders_${idx}`,
          toolName: `Top Holders (${String(b.symbol || mint.slice(0, 4))})`,
          endpointPath: `/onchain/networks/solana/tokens/${mint}/top_holders`,
          ttlSeconds: ENDPOINT_TTLS.TOKEN_METADATA,
        }),
        cg.fetchEvidence({
          callId: `cg_top_pools_${idx}`,
          toolName: `Top Pools (${String(b.symbol || mint.slice(0, 4))})`,
          endpointPath: `/onchain/networks/solana/tokens/${mint}?include=top_pools`,
          ttlSeconds: ENDPOINT_TTLS.TOKEN_POOLS,
        }),
      ]);
      tokenInspectionMap.set(mint, { infoCall, holdersCall, poolsCall });
    }),
  );

  trace.push({
    stepNumber: 2,
    id: 'inspect_token_security_and_pools',
    title: 'Inspect Token Authorities, Top Holders & Pool Reserves',
    status: 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step2Start)),
    callIds: Array.from(tokenInspectionMap.values()).flatMap((v) => [
      v.infoCall.callId,
      v.holdersCall.callId,
      v.poolsCall.callId,
    ]),
    summary: `Verified authority flags, holder concentration, and pool liquidity for ${nonStableTargets.length} non-stable positions`,
  });

  // Step 3: Fetch market movers, insights, and news for sharp volatility attribution
  const step3Start = performance.now();
  const [gainersCall, insightsCall, newsCall] = await Promise.all([
    cg.fetchEvidence({
      callId: 'cg_gainers',
      toolName: 'CoinGecko Top Gainers & Losers',
      endpointPath: '/coins/top_gainers_losers?vs_currency=usd&duration=24h',
      ttlSeconds: ENDPOINT_TTLS.MARKET_MOVERS,
    }),
    cg.fetchEvidence({
      callId: 'cg_insights',
      toolName: 'CoinGecko Market Insights',
      endpointPath: '/insights',
      ttlSeconds: ENDPOINT_TTLS.NEWS_INSIGHTS,
    }),
    cg.fetchEvidence({
      callId: 'cg_news',
      toolName: 'CoinGecko News Wire',
      endpointPath: '/news',
      ttlSeconds: ENDPOINT_TTLS.NEWS_INSIGHTS,
    }),
  ]);

  const insightsList = Array.isArray(insightsCall.payload)
    ? (insightsCall.payload as Array<Record<string, unknown>>)
    : Array.isArray((insightsCall.payload as Record<string, unknown>)?.data)
      ? ((insightsCall.payload as Record<string, unknown>).data as Array<Record<string, unknown>>)
      : [];

  const newsList = Array.isArray((newsCall.payload as Record<string, unknown>)?.data)
    ? ((newsCall.payload as Record<string, unknown>).data as Array<Record<string, unknown>>)
    : [];

  const gainersPayload = gainersCall.payload as Record<string, unknown>;
  const marketMovers = [
    ...(Array.isArray(gainersPayload?.top_gainers)
      ? (gainersPayload.top_gainers as Array<Record<string, unknown>>)
      : []),
    ...(Array.isArray(gainersPayload?.top_losers)
      ? (gainersPayload.top_losers as Array<Record<string, unknown>>)
      : []),
  ];

  // Analyze each holding thoroughly
  const holdings: TreasuryHoldingAnalysis[] = sortedBalances.map((b) => {
    const mint = String(b.address || '');
    const symbol = String(b.symbol || 'UNKNOWN');
    const name = String(b.name || symbol);
    const coinId = b.coingecko_coin_id ? String(b.coingecko_coin_id) : null;
    const balance = toNum(b.balance, 0);
    const priceUsd = toNum(b.price_usd, 0);
    const valueUsd = toNum(b.value_usd, balance * priceUsd);
    const weightPct = totalValueUsd > 0 ? Number(((valueUsd / totalValueUsd) * 100).toFixed(2)) : 0;
    const h24ChangePct = toNum(b.h24_price_change_percentage, 0);
    const isStable = CANONICAL_STABLECOIN_MINTS.has(mint);

    const inspected = tokenInspectionMap.get(mint);
    const infoAttrs = ((inspected?.infoCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
      ?.attributes as Record<string, unknown> | undefined;
    const poolsIncluded = Array.isArray((inspected?.poolsCall.payload as Record<string, unknown>)?.included)
      ? ((inspected?.poolsCall.payload as Record<string, unknown>).included as Array<Record<string, unknown>>)
      : [];
    const topPoolAttrs = poolsIncluded[0]?.attributes as Record<string, unknown> | undefined;

    const topPoolName = topPoolAttrs?.name ? String(topPoolAttrs.name) : `${symbol} / USDC Primary Pool`;
    const topPoolAddress = topPoolAttrs?.address ? String(topPoolAttrs.address) : null;
    const topPoolReserveUsd = Math.max(
      toNum(topPoolAttrs?.reserve_in_usd, 0),
      toNum(b.total_reserve_in_usd, 0),
    );
    const reserveRatio = valueUsd > 0 ? Number((topPoolReserveUsd / valueUsd).toFixed(2)) : 999;

    const mintAuthority = isStable ? 'canonical-issuer' : normalizeAuthority(infoAttrs?.mint_authority);
    const freezeAuthority = isStable ? 'canonical-issuer' : normalizeAuthority(infoAttrs?.freeze_authority);
    const authorityFlag: TreasuryHoldingAnalysis['authorityFlag'] = isStable
      ? 'CANONICAL_STABLECOIN'
      : mintAuthority !== 'no' || freezeAuthority !== 'no'
        ? 'ACTIVE_AUTHORITY_RISK'
        : 'CLEAN';

    const gtScore = infoAttrs?.gt_score !== undefined ? Number(toNum(infoAttrs.gt_score, 0).toFixed(2)) : null;
    const distPct = (infoAttrs?.holders as Record<string, unknown> | undefined)?.distribution_percentage as
      | Record<string, unknown>
      | undefined;
    let top10HolderPct = distPct?.top_10 !== undefined ? Number(toNum(distPct.top_10, 0).toFixed(2)) : null;
    if (top10HolderPct === null && inspected) {
      const holderRows = (((inspected.holdersCall.payload as Record<string, unknown>)?.data as Record<string, unknown>)
        ?.attributes as Record<string, unknown> | undefined)?.holders as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(holderRows) && holderRows.length > 0) {
        top10HolderPct = Number(
          holderRows.slice(0, 10).reduce((acc, h) => acc + toNum(h.percentage, 0), 0).toFixed(2),
        );
      }
    }

    const pnlEntry = pnlByMint.get(mint);

    // Match volatile moves >= volatilityMoveThresholdPct against news, insights, and gainers/losers
    const triggered = Math.abs(h24ChangePct) >= policy.volatilityMoveThresholdPct;
    let attrHeadline: string | null = null;
    let attrSourceType: 'news' | 'insight' | 'gainers_losers' | null = null;
    let attrCallId: string | null = null;
    let attrPointer: string | null = null;

    if (triggered) {
      const symLower = symbol.toLowerCase();
      const newsIdx = newsList.findIndex((item) => {
        const related = Array.isArray(item.related_coin_ids) ? item.related_coin_ids.map(String) : [];
        const title = String(item.title || '').toLowerCase();
        return (coinId && related.includes(coinId)) || title.includes(symLower);
      });

      if (newsIdx >= 0) {
        attrHeadline = String(newsList[newsIdx].title || '');
        attrSourceType = 'news';
        attrCallId = 'cg_news';
        attrPointer = `/data/${newsIdx}/title`;
      } else {
        const insightIdx = insightsList.findIndex((item) => {
          const related = Array.isArray(item.related_coin_ids) ? item.related_coin_ids.map(String) : [];
          const title = String(item.title || '').toLowerCase();
          return (coinId && related.includes(coinId)) || title.includes(symLower);
        });
        if (insightIdx >= 0) {
          attrHeadline = String(insightsList[insightIdx].title || '');
          attrSourceType = 'insight';
          attrCallId = 'cg_insights';
          attrPointer = Array.isArray(insightsCall.payload)
            ? `/${insightIdx}/title`
            : `/data/${insightIdx}/title`;
        } else {
          const mover = marketMovers.find(
            (m) =>
              (coinId && String(m.id || '') === coinId) ||
              String(m.symbol || '').toLowerCase() === symLower,
          );
          if (mover) {
            attrHeadline = `${String(mover.name || symbol)} flagged in 24h CoinGecko top movers (${toNum(mover.usd_24h_change, h24ChangePct).toFixed(2)}%)`;
            attrSourceType = 'gainers_losers';
            attrCallId = 'cg_gainers';
            attrPointer = '/top_losers/0/name';
          }
        }
      }
    }

    return {
      mint,
      symbol,
      name,
      coingeckoCoinId: coinId,
      balance,
      priceUsd,
      valueUsd,
      weightPct,
      h24ChangePct,
      topPoolName,
      topPoolAddress,
      topPoolReserveUsd,
      reserveRatio,
      gtScore,
      mintAuthority,
      freezeAuthority,
      authorityFlag,
      top10HolderPct,
      realizedPnlUsd: pnlEntry ? pnlEntry.realized : null,
      unrealizedPnlUsd: pnlEntry ? pnlEntry.unrealized : null,
      volatilityAttribution: {
        triggered,
        headline: attrHeadline,
        sourceType: attrSourceType,
        callId: attrCallId,
        jsonPointer: attrPointer,
      },
    };
  });

  const volatileMoves = holdings.filter((h) => h.volatilityAttribution.triggered);
  trace.push({
    stepNumber: 3,
    id: 'attribute_volatility_catalysts',
    title: 'Cross-Reference Volatility Moves Against News & Insights',
    status: volatileMoves.length > 0 ? 'warn' : 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step3Start)),
    callIds: ['cg_gainers', 'cg_insights', 'cg_news'],
    summary:
      volatileMoves.length > 0
        ? `Attributed ${volatileMoves.length} sharp move(s) (${volatileMoves.map((v) => `${v.symbol} ${v.h24ChangePct.toFixed(2)}%`).join(', ')})`
        : `No holdings breached the ${policy.volatilityMoveThresholdPct}% 24h move threshold`,
  });

  // Step 4: Evaluate Treasury Policy & Compute Liquidity-Clipped Rebalance Plan
  const step4Start = performance.now();
  const stablecoinValueUsd = holdings
    .filter((h) => CANONICAL_STABLECOIN_MINTS.has(h.mint))
    .reduce((acc, h) => acc + h.valueUsd, 0);
  const stablecoinRunwayMonths =
    policy.monthlyBurnUsd > 0
      ? Number((stablecoinValueUsd / policy.monthlyBurnUsd).toFixed(2))
      : 999;

  const nonStableHoldings = holdings.filter((h) => !CANONICAL_STABLECOIN_MINTS.has(h.mint));
  const highestNonStable = [...nonStableHoldings].sort((a, b) => b.weightPct - a.weightPct)[0];
  const lowestReserveHolding = [...nonStableHoldings].sort((a, b) => a.reserveRatio - b.reserveRatio)[0];
  const riskyAuthorityHoldings = nonStableHoldings.filter(
    (h) => h.authorityFlag === 'ACTIVE_AUTHORITY_RISK',
  );

  const totalRealizedPnlUsd = toNum(pnlAttrs?.total_realized_pnl_usd, 0);
  const totalUnrealizedPnlUsd = toNum(pnlAttrs?.total_unrealized_pnl_usd, 0);

  // Determine target rebalance trades
  const rebalancePlan: RebalanceClipPlan[] = [];
  const targetStablecoinUsd = policy.minStablecoinRunwayMonths * policy.monthlyBurnUsd;
  let remainingRunwayDeficitUsd = Math.max(0, targetStablecoinUsd - stablecoinValueUsd);

  // Priority 1: Exit any risky active-authority token
  for (const h of riskyAuthorityHoldings) {
    if (!policy.blockActiveAuthorities) continue;
    const maxSafeClipUsd = Math.max(
      100,
      Number(((h.topPoolReserveUsd * policy.maxPoolClipPct) / 100).toFixed(2)),
    );
    const clipUsd = Number(Math.min(h.valueUsd, maxSafeClipUsd).toFixed(2));
    const clipTokens = h.priceUsd > 0 ? Number((clipUsd / h.priceUsd).toFixed(4)) : 0;
    const estimatedClipCount = Math.max(1, Math.ceil(h.valueUsd / maxSafeClipUsd));
    rebalancePlan.push({
      action: 'SELL_TO_USDC',
      fromMint: h.mint,
      fromSymbol: h.symbol,
      toMint: SOLANA_ADDRESSES.USDC_MINT,
      toSymbol: 'USDC',
      targetReduceUsd: Number(h.valueUsd.toFixed(2)),
      recommendedClipUsd: clipUsd,
      recommendedClipTokenAmount: clipTokens,
      expectedUsdcOut: clipUsd,
      estimatedClipCount,
      maxSafeClipUsd,
      poolReserveUsd: h.topPoolReserveUsd,
      poolName: h.topPoolName || `${h.symbol} Pool`,
      rationale: `Active mint/freeze authority detected on ${h.symbol}; exit staged in ${estimatedClipCount} pool-safe clip(s) <= ${policy.maxPoolClipPct}% of pool reserve.`,
    });
    remainingRunwayDeficitUsd = Math.max(0, remainingRunwayDeficitUsd - clipUsd);
  }

  // Priority 2: Trim overweight single-token positions and/or fund USDC runway deficit
  for (const h of nonStableHoldings) {
    if (rebalancePlan.some((p) => p.fromMint === h.mint)) continue;
    const maxAllowedUsd = (policy.maxSingleTokenWeightPct / 100) * totalValueUsd;
    const overweightUsd = Math.max(0, h.valueUsd - maxAllowedUsd);
    const neededUsd = Math.max(overweightUsd, remainingRunwayDeficitUsd > 0 ? Math.min(h.valueUsd * 0.5, remainingRunwayDeficitUsd) : 0);

    if (neededUsd >= 500) {
      const maxSafeClipUsd = Math.max(
        250,
        Number(((h.topPoolReserveUsd * policy.maxPoolClipPct) / 100).toFixed(2)),
      );
      const clipUsd = Number(Math.min(neededUsd, maxSafeClipUsd).toFixed(2));
      const clipTokens = h.priceUsd > 0 ? Number((clipUsd / h.priceUsd).toFixed(4)) : 0;
      const estimatedClipCount = Math.max(1, Math.ceil(neededUsd / maxSafeClipUsd));
      rebalancePlan.push({
        action: 'SELL_TO_USDC',
        fromMint: h.mint,
        fromSymbol: h.symbol,
        toMint: SOLANA_ADDRESSES.USDC_MINT,
        toSymbol: 'USDC',
        targetReduceUsd: Number(neededUsd.toFixed(2)),
        recommendedClipUsd: clipUsd,
        recommendedClipTokenAmount: clipTokens,
        expectedUsdcOut: clipUsd,
        estimatedClipCount,
        maxSafeClipUsd,
        poolReserveUsd: h.topPoolReserveUsd,
        poolName: h.topPoolName || `${h.symbol} Pool`,
        rationale:
          overweightUsd > 0
            ? `Reduce ${h.symbol} concentration (${h.weightPct.toFixed(2)}% > ${policy.maxSingleTokenWeightPct}% policy cap) and replenish USDC runway.`
            : `Replenish USDC operating runway toward ${policy.minStablecoinRunwayMonths} months.`,
      });
      remainingRunwayDeficitUsd = Math.max(0, remainingRunwayDeficitUsd - clipUsd);
    }
  }

  // Create Derived Deterministic Policy Calculation Evidence Call
  const dependencies: EvidenceDependency[] = [
    {
      callId: 'cg_balances',
      jsonPointer: '/data/attributes/total_value_usd',
      sha256: balancesCall.sha256,
    },
    {
      callId: 'cg_pnl',
      jsonPointer: '/data/attributes/total_realized_pnl_usd',
      sha256: pnlCall.sha256,
    },
  ];
  for (const inspected of tokenInspectionMap.values()) {
    dependencies.push({
      callId: inspected.infoCall.callId,
      jsonPointer: '/data/attributes/gt_score',
      sha256: inspected.infoCall.sha256,
    });
  }

  const primaryVolatile = volatileMoves[0] || nonStableHoldings[0] || holdings[0];
  const primaryClip = rebalancePlan[0] || null;
  const derivedPayload: Record<string, unknown> = {
    policyConfig: {
      minStablecoinRunwayMonths: policy.minStablecoinRunwayMonths,
      monthlyBurnUsd: policy.monthlyBurnUsd,
      maxSingleTokenWeightPct: policy.maxSingleTokenWeightPct,
      minPoolReserveRatio: policy.minPoolReserveRatio,
      volatilityMoveThresholdPct: policy.volatilityMoveThresholdPct,
      maxPoolClipPct: policy.maxPoolClipPct,
    },
    metrics: {
      totalValueUsd: Number(totalValueUsd.toFixed(2)),
      stablecoinValueUsd: Number(stablecoinValueUsd.toFixed(2)),
      stablecoinRunwayMonths,
      totalRealizedPnlUsd: Number(totalRealizedPnlUsd.toFixed(2)),
      totalUnrealizedPnlUsd: Number(totalUnrealizedPnlUsd.toFixed(2)),
      highestWeightPct: highestNonStable?.weightPct ?? 0,
      highestWeightSymbol: highestNonStable?.symbol ?? 'N/A',
      lowestReserveRatio: lowestReserveHolding?.reserveRatio ?? 0,
      lowestReserveSymbol: lowestReserveHolding?.symbol ?? 'N/A',
      activeRiskyAuthoritiesCount: riskyAuthorityHoldings.length,
      volatileMovesCount: volatileMoves.length,
      primaryVolatileSymbol: primaryVolatile?.symbol ?? 'NONE',
      primaryVolatilePriceUsd: primaryVolatile?.priceUsd ?? 0,
      primaryVolatileChangePct: primaryVolatile?.h24ChangePct ?? 0,
      primaryVolatileValueUsd: primaryVolatile?.valueUsd ?? 0,
      primaryVolatileGtScore: primaryVolatile?.gtScore ?? 0,
      primaryVolatileMintAuthority: primaryVolatile?.mintAuthority ?? 'no',
      primaryVolatileFreezeAuthority: primaryVolatile?.freezeAuthority ?? 'no',
      primaryVolatileTop10Pct: primaryVolatile?.top10HolderPct ?? 0,
      primaryVolatilePoolReserveUsd: primaryVolatile?.topPoolReserveUsd ?? 0,
      rebalanceTradesCount: rebalancePlan.length,
      primaryClipUsd: primaryClip?.recommendedClipUsd ?? 0,
      primaryClipFromSymbol: primaryClip?.fromSymbol ?? 'NONE',
      primaryClipTargetReduceUsd: primaryClip?.targetReduceUsd ?? 0,
      primaryClipPoolReserveUsd: primaryClip?.poolReserveUsd ?? 0,
      primaryClipCount: primaryClip?.estimatedClipCount ?? 0,
    },
  };

  const derivedCall = await createDerivedEvidenceCall({
    callId: 'vg_policy_calc',
    toolName: 'VeriGuard Deterministic Policy Ledger',
    formula:
      'runway = stablecoinUsd / monthlyBurnUsd; weight = holdingUsd / totalValueUsd * 100; clipUsd <= maxPoolClipPct * poolReserveUsd',
    derivedFrom: dependencies,
    payload: derivedPayload,
  });

  // Build policy rule findings citing exact evidence pointers
  const findings: PolicyRuleFinding[] = [
    {
      ruleId: 'MIN_STABLECOIN_RUNWAY',
      label: 'Stablecoin Operating Runway',
      status:
        stablecoinRunwayMonths >= policy.minStablecoinRunwayMonths
          ? RULE_STATUSES.PASS
          : RULE_STATUSES.BREACH,
      observed: `${stablecoinRunwayMonths.toFixed(2)} months ($${stablecoinValueUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })})`,
      threshold: `>= ${policy.minStablecoinRunwayMonths} months`,
      citationCallId: 'vg_policy_calc',
      citationPointer: '/metrics/stablecoinRunwayMonths',
    },
    {
      ruleId: 'MAX_SINGLE_TOKEN_WEIGHT',
      label: 'Single-Token Concentration Cap',
      status:
        (highestNonStable?.weightPct ?? 0) <= policy.maxSingleTokenWeightPct
          ? RULE_STATUSES.PASS
          : RULE_STATUSES.BREACH,
      observed: `${highestNonStable?.symbol ?? 'N/A'} ${highestNonStable?.weightPct.toFixed(2) ?? '0.00'}%`,
      threshold: `<= ${policy.maxSingleTokenWeightPct}%`,
      citationCallId: 'vg_policy_calc',
      citationPointer: '/metrics/highestWeightPct',
    },
    {
      ruleId: 'MIN_POOL_RESERVE_RATIO',
      label: 'DEX Pool Depth / Position Ratio',
      status:
        (lowestReserveHolding?.reserveRatio ?? 999) >= policy.minPoolReserveRatio
          ? RULE_STATUSES.PASS
          : RULE_STATUSES.BREACH,
      observed: `${lowestReserveHolding?.symbol ?? 'N/A'} ${lowestReserveHolding?.reserveRatio.toFixed(2) ?? 'N/A'}x`,
      threshold: `>= ${policy.minPoolReserveRatio.toFixed(1)}x`,
      citationCallId: 'vg_policy_calc',
      citationPointer: '/metrics/lowestReserveRatio',
    },
    {
      ruleId: 'AUTHORITY_HYGIENE',
      label: 'Mint & Freeze Authority Guard',
      status:
        riskyAuthorityHoldings.length === 0
          ? RULE_STATUSES.PASS
          : policy.blockActiveAuthorities
            ? RULE_STATUSES.BREACH
            : RULE_STATUSES.WARN,
      observed:
        riskyAuthorityHoldings.length === 0
          ? '0 risky non-stable authorities'
          : `${riskyAuthorityHoldings.length} token(s): ${riskyAuthorityHoldings.map((r) => r.symbol).join(', ')}`,
      threshold: policy.blockActiveAuthorities ? '0 active authorities' : 'Monitor only',
      citationCallId: 'vg_policy_calc',
      citationPointer: '/metrics/activeRiskyAuthoritiesCount',
    },
    {
      ruleId: 'VOLATILITY_ATTRIBUTION',
      label: '24h Sharp Move Attribution',
      status: volatileMoves.length > 0 ? RULE_STATUSES.WARN : RULE_STATUSES.PASS,
      observed:
        volatileMoves.length > 0
          ? `${volatileMoves.length} asset(s) >= ${policy.volatilityMoveThresholdPct}% move`
          : `All assets within ±${policy.volatilityMoveThresholdPct}%`,
      threshold: `|24h| >= ${policy.volatilityMoveThresholdPct}% triggers news/insights scan`,
      citationCallId: 'vg_policy_calc',
      citationPointer: '/metrics/volatileMovesCount',
    },
  ];

  const hasBreach = findings.some((f) => f.status === RULE_STATUSES.BREACH);
  const hasWarn = findings.some((f) => f.status === RULE_STATUSES.WARN);
  const policyStatus: PolicyStatus = hasBreach
    ? POLICY_STATUSES.BREACH
    : hasWarn
      ? POLICY_STATUSES.WARNING
      : POLICY_STATUSES.COMPLIANT;

  trace.push({
    stepNumber: 4,
    id: 'evaluate_policy_and_clip_sizing',
    title: 'Evaluate Treasury Policy & Compute Pool-Safe Rebalance Clips',
    status: hasBreach ? 'blocked' : hasWarn ? 'warn' : 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step4Start)),
    callIds: ['vg_policy_calc'],
    summary: hasBreach
      ? `Detected policy breach(es); computed ${rebalancePlan.length} liquidity-clipped rebalance plan(s)`
      : 'All treasury policy thresholds satisfied cleanly',
  });

  // Step 5: Build Squads v4 Multisig Proposal + simulateTransaction
  const step5Start = performance.now();
  const allowRpc = env.SOLANA_RPC_SIMULATE !== 'false';
  const rpcUrl = env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
  const squadsProposal =
    rebalancePlan.length > 0
      ? await buildSquadsV4RebalanceProposal({
          walletAddress,
          multisigAddress,
          rebalancePlan,
          rpcUrl,
          allowRpc,
          memoSummary: `VeriGuard Rebalance: ${rebalancePlan.map((p) => `${p.fromSymbol}->USDC $${p.recommendedClipUsd}`).join('; ')}`,
        })
      : null;

  const simulation = squadsProposal
    ? await simulateSolanaTransaction({
        txBase64: squadsProposal.outerCreateTxBase64,
        rpcUrl,
        allowRpc,
      })
    : null;

  trace.push({
    stepNumber: 5,
    id: 'build_squads_v4_and_simulate',
    title: 'Compile Squads v4 VersionedTransaction & Run simulateTransaction',
    status: squadsProposal ? 'completed' : 'completed',
    durationMs: Math.max(1, Math.round(performance.now() - step5Start)),
    callIds: [],
    summary: squadsProposal
      ? `Compiled ${squadsProposal.decodedHeader.byteLength}-byte Squads v4 v0 tx (${simulation?.simulationMode})`
      : 'Treasury compliant — no Squads v4 rebalance transaction needed',
  });

  // Register derived call in vault and construct strictly cited executive brief template
  const calls = [...cg.getCalls(), derivedCall];
  const byId: Record<string, EvidenceCall> = {};
  for (const c of calls) byId[c.callId] = c;
  const vault = { calls, byId };

  // Find index of primary volatile or top non-stable holding in rawBalances for direct cg_balances citation
  const primaryBalIdx = Math.max(
    0,
    rawBalances.findIndex((b) => String(b.address) === primaryVolatile?.mint),
  );
  const inspectedPrimary = primaryVolatile ? tokenInspectionMap.get(primaryVolatile.mint) : undefined;

  const totalValCite = hasPrimitive(balancesCall, '/data/attributes/total_value_usd')
    ? '{{cite:cg_balances:/data/attributes/total_value_usd:usd2}}'
    : '{{cite:vg_policy_calc:/metrics/totalValueUsd:usd2}}';
  const realizedCite = hasPrimitive(pnlCall, '/data/attributes/total_realized_pnl_usd')
    ? '{{cite:cg_pnl:/data/attributes/total_realized_pnl_usd:usd2}}'
    : '{{cite:vg_policy_calc:/metrics/totalRealizedPnlUsd:usd2}}';
  const unrealizedCite = hasPrimitive(pnlCall, '/data/attributes/total_unrealized_pnl_usd')
    ? '{{cite:cg_pnl:/data/attributes/total_unrealized_pnl_usd:usd2}}'
    : '{{cite:vg_policy_calc:/metrics/totalUnrealizedPnlUsd:usd2}}';

  const lines: string[] = [
    `### Autonomous Treasury Audit Summary (${policyStatus})`,
    `VeriGuard audited Solana wallet ${walletAddress} with total on-chain valuation ${totalValCite}, cumulative realized PnL ${realizedCite}, and unrealized PnL ${unrealizedCite}.`,
    '',
    `### Policy Guardrail Evaluation`,
    `- **Stablecoin Runway:** Liquid stablecoins total {{cite:vg_policy_calc:/metrics/stablecoinValueUsd:usd2}}, yielding {{cite:vg_policy_calc:/metrics/stablecoinRunwayMonths:num2}} months against the {{cite:vg_policy_calc:/policyConfig/minStablecoinRunwayMonths:num2}}-month policy floor (at {{cite:vg_policy_calc:/policyConfig/monthlyBurnUsd:usd2}}/month burn).`,
    `- **Concentration Posture:** Largest holding is {{cite:vg_policy_calc:/metrics/highestWeightSymbol:text}} at {{cite:vg_policy_calc:/metrics/highestWeightPct:pct2}} vs the {{cite:vg_policy_calc:/policyConfig/maxSingleTokenWeightPct:pct2}} single-asset cap.`,
    `- **Pool Liquidity Depth:** Lowest DEX reserve-to-position ratio is {{cite:vg_policy_calc:/metrics/lowestReserveSymbol:text}} at {{cite:vg_policy_calc:/metrics/lowestReserveRatio:num2}}x vs the {{cite:vg_policy_calc:/policyConfig/minPoolReserveRatio:num2}}x minimum depth requirement.`,
    `- **Authority Hygiene:** Detected {{cite:vg_policy_calc:/metrics/activeRiskyAuthoritiesCount:num0}} non-stablecoin token(s) with active mint or freeze authority.`,
  ];

  if (primaryVolatile && rawBalances[primaryBalIdx]) {
    const symCite = hasPrimitive(balancesCall, `/data/attributes/balances/${primaryBalIdx}/symbol`)
      ? `{{cite:cg_balances:/data/attributes/balances/${primaryBalIdx}/symbol:text}}`
      : '{{cite:vg_policy_calc:/metrics/primaryVolatileSymbol:text}}';
    const priceCite = hasPrimitive(balancesCall, `/data/attributes/balances/${primaryBalIdx}/price_usd`)
      ? `{{cite:cg_balances:/data/attributes/balances/${primaryBalIdx}/price_usd:usd4}}`
      : '{{cite:vg_policy_calc:/metrics/primaryVolatilePriceUsd:usd4}}';
    const changeCite = hasPrimitive(
      balancesCall,
      `/data/attributes/balances/${primaryBalIdx}/h24_price_change_percentage`,
    )
      ? `{{cite:cg_balances:/data/attributes/balances/${primaryBalIdx}/h24_price_change_percentage:signedPct2}}`
      : '{{cite:vg_policy_calc:/metrics/primaryVolatileChangePct:signedPct2}}';
    const valCite = hasPrimitive(balancesCall, `/data/attributes/balances/${primaryBalIdx}/value_usd`)
      ? `{{cite:cg_balances:/data/attributes/balances/${primaryBalIdx}/value_usd:usd2}}`
      : '{{cite:vg_policy_calc:/metrics/primaryVolatileValueUsd:usd2}}';

    lines.push('');
    lines.push('### Volatility & Risk Attribution');
    lines.push(
      `- **Spotlight Asset (${symCite}):** Spot price ${priceCite} with 24h change ${changeCite} and position value ${valCite}.`,
    );
    if (inspectedPrimary) {
      const gtCite = hasPrimitive(inspectedPrimary.infoCall, '/data/attributes/gt_score')
        ? `{{cite:${inspectedPrimary.infoCall.callId}:/data/attributes/gt_score:num2}}`
        : '{{cite:vg_policy_calc:/metrics/primaryVolatileGtScore:num2}}';
      const mintCite = hasPrimitive(inspectedPrimary.infoCall, '/data/attributes/mint_authority')
        ? `{{cite:${inspectedPrimary.infoCall.callId}:/data/attributes/mint_authority:text}}`
        : '{{cite:vg_policy_calc:/metrics/primaryVolatileMintAuthority:text}}';
      const freezeCite = hasPrimitive(inspectedPrimary.infoCall, '/data/attributes/freeze_authority')
        ? `{{cite:${inspectedPrimary.infoCall.callId}:/data/attributes/freeze_authority:text}}`
        : '{{cite:vg_policy_calc:/metrics/primaryVolatileFreezeAuthority:text}}';
      const top10Cite = hasPrimitive(
        inspectedPrimary.infoCall,
        '/data/attributes/holders/distribution_percentage/top_10',
      )
        ? `{{cite:${inspectedPrimary.infoCall.callId}:/data/attributes/holders/distribution_percentage/top_10:pct2}}`
        : '{{cite:vg_policy_calc:/metrics/primaryVolatileTop10Pct:pct2}}';
      const poolCite = hasPrimitive(inspectedPrimary.poolsCall, '/included/0/attributes/reserve_in_usd')
        ? `{{cite:${inspectedPrimary.poolsCall.callId}:/included/0/attributes/reserve_in_usd:usdCompact}}`
        : '{{cite:vg_policy_calc:/metrics/primaryVolatilePoolReserveUsd:usdCompact}}';
      lines.push(
        `- **On-Chain Security:** GeckoTerminal Score ${gtCite}, Mint Authority \`${mintCite}\`, Freeze Authority \`${freezeCite}\`, Top-10 concentration ${top10Cite}, and primary pool reserve ${poolCite}.`,
      );
    }
    if (primaryVolatile.volatilityAttribution.callId && primaryVolatile.volatilityAttribution.jsonPointer) {
      lines.push(
        `- **Market Move Catalyst:** Attributed to CoinGecko evidence headline "{{cite:${primaryVolatile.volatilityAttribution.callId}:${primaryVolatile.volatilityAttribution.jsonPointer}:text}}".`,
      );
    }
  }

  if (primaryClip) {
    lines.push('');
    lines.push('### Squads v4 Liquidity-Clipped Rebalance Proposal');
    lines.push(
      `- Recommended reducing {{cite:vg_policy_calc:/metrics/primaryClipFromSymbol:text}} by {{cite:vg_policy_calc:/metrics/primaryClipTargetReduceUsd:usd2}} into USDC across {{cite:vg_policy_calc:/metrics/primaryClipCount:num0}} staged clip(s), capping the initial Squads v4 \`vault_transaction_create\` execution at {{cite:vg_policy_calc:/metrics/primaryClipUsd:usd2}} ({{cite:vg_policy_calc:/policyConfig/maxPoolClipPct:pct2}} of {{cite:vg_policy_calc:/metrics/primaryClipPoolReserveUsd:usdCompact}} pool reserve).`,
    );
  }

  const step6Start = performance.now();
  const brief = await synthesizeVerifiedBrief({
    env,
    vault,
    deterministicTemplate: lines.join('\n'),
    domainContext: `Solana Treasury Audit for ${walletAddress} (${policyStatus})`,
    enableLlmSynthesis: input.enableLlmSynthesis,
  });

  trace.push({
    stepNumber: 6,
    id: 'ast_citation_verification',
    title: 'Compile AST Citation Graph & Verify Zero Ungrounded Claims',
    status: brief.status === 'VERIFIED' ? 'completed' : 'blocked',
    durationMs: Math.max(1, Math.round(performance.now() - step6Start)),
    callIds: calls.map((c) => c.callId),
    summary:
      brief.status === 'VERIFIED'
        ? `Verified ${brief.citationCount} cryptographic citations across ${calls.length} SHA-256 evidence records`
        : brief.errorBanner || 'Citation verification blocked',
  });

  return {
    requestId,
    timestamp: new Date().toISOString(),
    dataMode: summarizeAggregateDataMode(calls),
    walletAddress,
    multisigAddress,
    presetId: preset?.id || null,
    policyStatus,
    policy,
    metrics: {
      totalValueUsd: Number(totalValueUsd.toFixed(2)),
      stablecoinValueUsd: Number(stablecoinValueUsd.toFixed(2)),
      stablecoinRunwayMonths,
      monthlyBurnUsd: policy.monthlyBurnUsd,
      totalRealizedPnlUsd: Number(totalRealizedPnlUsd.toFixed(2)),
      totalUnrealizedPnlUsd: Number(totalUnrealizedPnlUsd.toFixed(2)),
      highestSingleTokenWeightPct: highestNonStable?.weightPct ?? 0,
      highestSingleTokenSymbol: highestNonStable?.symbol ?? 'N/A',
      lowestPoolReserveRatio: lowestReserveHolding?.reserveRatio ?? 0,
      activeRiskyAuthoritiesCount: riskyAuthorityHoldings.length,
      volatileMovesCount: volatileMoves.length,
    },
    holdings,
    findings,
    rebalancePlan,
    squadsProposal,
    simulation,
    trace,
    brief,
    evidenceVault: calls,
  };
}
