import { runTokenDueDiligence } from './agent-due-diligence.ts';
import { runSwapQuoteGuardrail } from './agent-swap.ts';
import { runTreasuryAudit } from './agent-treasury.ts';
import {
  clampCacheTtlSeconds,
  resolveCoinGeckoConfig,
} from './coingecko-client.ts';
import {
  DEFAULT_TREASURY_POLICY,
  DUE_DILIGENCE_PRESETS,
  SWAP_PRESETS,
  TREASURY_PRESETS,
} from './presets.ts';
import { detectAvailableLlmProvider } from './reasoner.ts';
import { runAutonomousCronSentinel, runTamperInjectionTest } from './sentinel.ts';
import type { CronSentinelRun, VeriGuardEnv } from './types.ts';

const MAX_JSON_BODY_BYTES = 32 * 1024;
const MAX_RATE_BUCKETS = 1000;

interface RateBucket {
  count: number;
  resetAtMs: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  consume(
    ip: string,
    maxPerMin: number,
    nowMs: number = Date.now(),
  ): { allowed: boolean; limit: number; remaining: number; resetEpochSeconds: number } {
    const limit = Math.max(1, maxPerMin);
    const existing = this.buckets.get(ip);
    if (!existing || nowMs >= existing.resetAtMs) {
      if (this.buckets.size >= MAX_RATE_BUCKETS) {
        const oldest = this.buckets.keys().next().value;
        if (oldest) this.buckets.delete(oldest);
      }
      const resetAtMs = nowMs + 60_000;
      this.buckets.set(ip, { count: 1, resetAtMs });
      return {
        allowed: true,
        limit,
        remaining: limit - 1,
        resetEpochSeconds: Math.ceil(resetAtMs / 1000),
      };
    }

    existing.count += 1;
    const allowed = existing.count <= limit;
    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - existing.count),
      resetEpochSeconds: Math.ceil(existing.resetAtMs / 1000),
    };
  }
}

const sharedRateLimiter = new SlidingWindowRateLimiter();
const recentCronRuns: CronSentinelRun[] = [];

export function recordCronRun(run: CronSentinelRun): void {
  recentCronRuns.unshift(run);
  if (recentCronRuns.length > 10) {
    recentCronRuns.length = 10;
  }
}

export function getRecentCronRuns(): CronSentinelRun[] {
  return [...recentCronRuns];
}

function securityHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    ...(extra || {}),
  };
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: securityHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extraHeaders || {}),
    }),
  });
}

async function readBoundedJsonBody(request: Request): Promise<Record<string, unknown>> {
  const cl = request.headers.get('content-length');
  if (cl && Number.parseInt(cl, 10) > MAX_JSON_BODY_BYTES) {
    throw new Error(`Request body exceeded ${MAX_JSON_BODY_BYTES} bytes limit`);
  }
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_JSON_BODY_BYTES) {
        await reader.cancel();
        throw new Error(`Request body exceeded ${MAX_JSON_BODY_BYTES} bytes limit`);
      }
      chunks.push(value);
    }
  }
  if (total === 0) return {};
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder().decode(combined).trim();
  if (!text) return {};
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON request body must be an object');
  }
  return parsed as Record<string, unknown>;
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'local-client';
}

export function buildLegalDisclosurePayload() {
  return {
    product: 'VeriGuard (veriguard-solana-agent)',
    version: '1.0.0',
    nonCustodialDisclaimer:
      'Policy verdicts, swap guardrails & rebalance proposals are computed by VeriGuard — not CoinGecko fields. Autonomous simulation only; not financial advice.',
    attributions: [
      {
        label: 'Powered by Coingecko API',
        url: 'https://www.coingecko.com/en/api',
      },
      {
        label: 'On-chain data provided by GeckoTerminal',
        url: 'https://www.geckoterminal.com',
      },
    ],
    compliance: {
      tosSection4_1_6:
        'VeriGuard never exposes a raw CoinGecko API proxy (/api/cg/* is explicitly forbidden). Only structured domain agent telemetry endpoints are served.',
      tosSection6:
        'All CoinGecko API market responses are cached strictly below 24 hours (30s–300s default, hard capped at < 86400s).',
      tosSection7:
        'VeriGuard is an independent open-source hackathon application with no implied endorsement or partnership with CoinGecko.',
      localMcpPrivacy:
        'External MCP consumers run `npm run mcp` locally with their own COINGECKO_API_KEY; keys never leave the caller machine.',
      walletSigning:
        'Solana Squads v4 VersionedTransactions are compiled unsigned for inspection and simulateTransaction verification; VeriGuard never requests private keys or executes custody transfers.',
    },
  };
}

export async function handleApiRequest(
  request: Request,
  env: VeriGuardEnv,
  options?: { rateLimiter?: SlidingWindowRateLimiter },
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  // Enforce strict prohibition on raw CoinGecko proxy endpoints (CoinGecko TOS §4.1.6)
  if (path === '/api/cg' || path.startsWith('/api/cg/')) {
    return jsonResponse(
      {
        error: 'RAW_COINGECKO_PROXY_FORBIDDEN',
        message:
          'VeriGuard prohibits raw CoinGecko proxy routes (/api/cg/*) per CoinGecko API TOS §4.1.6. Use domain agent endpoints or run local MCP (`npm run mcp`).',
      },
      403,
    );
  }

  const limiter = options?.rateLimiter ?? sharedRateLimiter;
  const maxPerMin = Number.parseInt(env.RATE_LIMIT_MAX_PER_MIN || '60', 10) || 60;
  const rl = limiter.consume(getClientIp(request), maxPerMin);
  const rlHeaders = {
    'X-RateLimit-Limit': String(rl.limit),
    'X-RateLimit-Remaining': String(rl.remaining),
    'X-RateLimit-Reset': String(rl.resetEpochSeconds),
  };

  if (!rl.allowed) {
    return jsonResponse(
      {
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Rate limit exceeded (${rl.limit} requests/minute). Please retry shortly.`,
      },
      429,
      rlHeaders,
    );
  }

  try {
    if (request.method === 'GET' && path === '/api/health') {
      const cgConfig = resolveCoinGeckoConfig(env);
      const llm = detectAvailableLlmProvider(env);
      return jsonResponse(
        {
          status: 'ok',
          service: 'veriguard-solana-agent',
          version: '1.0.0',
          dataMode: cgConfig.hasKey
            ? cgConfig.tier === 'demo'
              ? 'hybrid-live-coingecko'
              : 'live-pro-api'
            : 'sample-snapshot',
          coingeckoTier: cgConfig.hasKey ? cgConfig.tier : 'snapshot-fallback',
          coingeckoBaseUrl: cgConfig.baseUrl,
          llmSynthesisAvailable: llm !== null,
          llmProvider: llm ? llm.provider : null,
          cacheTtlSeconds: clampCacheTtlSeconds(env.CACHE_TTL_SECONDS),
          maxCacheTtlCapSeconds: 86_399,
          cronSchedule: '*/15 * * * *',
          recentCronRuns: getRecentCronRuns(),
        },
        200,
        rlHeaders,
      );
    }

    if (request.method === 'GET' && path === '/api/presets') {
      return jsonResponse(
        {
          defaultPolicy: DEFAULT_TREASURY_POLICY,
          treasuryPresets: TREASURY_PRESETS,
          swapPresets: SWAP_PRESETS,
          dueDiligencePresets: DUE_DILIGENCE_PRESETS,
        },
        200,
        rlHeaders,
      );
    }

    if (request.method === 'GET' && path === '/api/legal') {
      return jsonResponse(buildLegalDisclosurePayload(), 200, rlHeaders);
    }

    if (request.method === 'POST' && path === '/api/agent/audit-treasury') {
      const body = await readBoundedJsonBody(request);
      const result = await runTreasuryAudit(env, {
        walletAddress: typeof body.walletAddress === 'string' ? body.walletAddress.trim() : undefined,
        multisigAddress:
          typeof body.multisigAddress === 'string' ? body.multisigAddress.trim() : undefined,
        policy:
          body.policy && typeof body.policy === 'object' && !Array.isArray(body.policy)
            ? (body.policy as Record<string, number | boolean>)
            : undefined,
        enableLlmSynthesis:
          typeof body.enableLlmSynthesis === 'boolean' ? body.enableLlmSynthesis : true,
      });
      console.log(
        JSON.stringify({
          event: 'veriguard_audit_treasury',
          requestId: result.requestId,
          policyStatus: result.policyStatus,
          dataMode: result.dataMode,
          citations: result.brief.citationCount,
        }),
      );
      return jsonResponse(result, 200, rlHeaders);
    }

    if (request.method === 'POST' && path === '/api/agent/check-swap') {
      const body = await readBoundedJsonBody(request);
      const result = await runSwapQuoteGuardrail(env, {
        inputMint: String(body.inputMint || ''),
        outputMint: String(body.outputMint || ''),
        inputAmount: Number(body.inputAmount),
        quotedOutputAmount: Number(body.quotedOutputAmount),
        warnDeviationBps:
          body.warnDeviationBps !== undefined ? Number(body.warnDeviationBps) : undefined,
        blockDeviationBps:
          body.blockDeviationBps !== undefined ? Number(body.blockDeviationBps) : undefined,
        maxTop10ConcentrationPct:
          body.maxTop10ConcentrationPct !== undefined
            ? Number(body.maxTop10ConcentrationPct)
            : undefined,
        minPoolReserveRatio:
          body.minPoolReserveRatio !== undefined ? Number(body.minPoolReserveRatio) : undefined,
        enableLlmSynthesis:
          typeof body.enableLlmSynthesis === 'boolean' ? body.enableLlmSynthesis : true,
      });
      console.log(
        JSON.stringify({
          event: 'veriguard_check_swap',
          requestId: result.requestId,
          verdict: result.verdict,
          quoteDeviationBps: result.metrics.quoteDeviationBps,
          dataMode: result.dataMode,
        }),
      );
      return jsonResponse(result, 200, rlHeaders);
    }

    if (request.method === 'POST' && path === '/api/agent/due-diligence') {
      const body = await readBoundedJsonBody(request);
      const result = await runTokenDueDiligence(env, {
        mintAddress: String(body.mintAddress || ''),
        enableLlmSynthesis:
          typeof body.enableLlmSynthesis === 'boolean' ? body.enableLlmSynthesis : true,
      });
      console.log(
        JSON.stringify({
          event: 'veriguard_due_diligence',
          requestId: result.requestId,
          mintAddress: result.mintAddress,
          riskLevel: result.riskLevel,
          dataMode: result.dataMode,
        }),
      );
      return jsonResponse(result, 200, rlHeaders);
    }

    if (request.method === 'POST' && path === '/api/agent/tamper-test') {
      const body = await readBoundedJsonBody(request);
      const mode =
        body.mode === 'swap' || body.mode === 'due-diligence' ? body.mode : 'treasury';
      const result = await runTamperInjectionTest(env, {
        mode,
        walletAddress: typeof body.walletAddress === 'string' ? body.walletAddress : undefined,
        inputMint: typeof body.inputMint === 'string' ? body.inputMint : undefined,
        outputMint: typeof body.outputMint === 'string' ? body.outputMint : undefined,
        inputAmount: body.inputAmount !== undefined ? Number(body.inputAmount) : undefined,
        quotedOutputAmount:
          body.quotedOutputAmount !== undefined ? Number(body.quotedOutputAmount) : undefined,
        mintAddress: typeof body.mintAddress === 'string' ? body.mintAddress : undefined,
        hallucinatedClaim:
          typeof body.hallucinatedClaim === 'string' ? body.hallucinatedClaim : undefined,
      });
      return jsonResponse(result, 200, rlHeaders);
    }

    if (request.method === 'POST' && path === '/api/agent/trigger-cron') {
      const run = await runAutonomousCronSentinel(env, 'manual-demo-trigger');
      recordCronRun(run);
      return jsonResponse(
        {
          run,
          history: getRecentCronRuns(),
        },
        200,
        rlHeaders,
      );
    }

    return jsonResponse(
      {
        error: 'NOT_FOUND',
        message: `Unknown VeriGuard endpoint: ${request.method} ${path}`,
      },
      404,
      rlHeaders,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected server error';
    const isClientError =
      message.startsWith('Invalid ') ||
      message.includes('must be') ||
      message.includes('exceeded') ||
      message.includes('JSON');
    console.error(
      JSON.stringify({
        event: 'veriguard_api_error',
        path,
        status: isClientError ? 400 : 500,
        error: message,
      }),
    );
    return jsonResponse(
      {
        error: isClientError ? 'BAD_REQUEST' : 'INTERNAL_ERROR',
        message,
      },
      isClientError ? 400 : 500,
      rlHeaders,
    );
  }
}
