import { buildSnapshotPayload } from './snapshots.ts';
import { sha256Hex } from './solana-tx.ts';
import type {
  AggregateDataMode,
  DataSourceMode,
  EvidenceCall,
  EvidenceVault,
  VeriGuardEnv,
} from './types.ts';

export const PRO_COINGECKO_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
export const DEMO_COINGECKO_BASE_URL = 'https://api.coingecko.com/api/v3';

// CoinGecko API TOS §6 prohibits caching market data >= 24 hours (86400s).
export const MIN_CACHE_TTL_SECONDS = 30;
export const MAX_CACHE_TTL_SECONDS = 86_399;
export const DEFAULT_CACHE_TTL_SECONDS = 120;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB bounded stream read
const MAX_CACHE_ENTRIES = 250;

export const ENDPOINT_TTLS = {
  SPOT_PRICE: 30,
  WALLET_PORTFOLIO: 120,
  TOKEN_POOLS: 120,
  MARKET_MOVERS: 120,
  TOKEN_METADATA: 300,
  NEWS_INSIGHTS: 300,
} as const;

export function clampCacheTtlSeconds(rawTtl: number | string | undefined): number {
  const parsed = typeof rawTtl === 'string' ? Number.parseInt(rawTtl, 10) : rawTtl;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CACHE_TTL_SECONDS;
  }
  if (parsed < MIN_CACHE_TTL_SECONDS) return MIN_CACHE_TTL_SECONDS;
  if (parsed >= 86_400) return MAX_CACHE_TTL_SECONDS;
  return Math.floor(parsed);
}

export function resolveCoinGeckoConfig(env: VeriGuardEnv): {
  baseUrl: string;
  tier: 'pro' | 'demo';
  headerName: 'x-cg-pro-api-key' | 'x-cg-demo-api-key';
  apiKey: string;
  hasKey: boolean;
} {
  const candidate = (env.COINGECKO_BASE_URL || env.COINGECKO_API_BASE || PRO_COINGECKO_BASE_URL).trim();
  let normalized = PRO_COINGECKO_BASE_URL;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'pro-api.coingecko.com' || parsed.hostname === 'api.coingecko.com')
    ) {
      normalized = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '') || '/api/v3'}`;
    }
  } catch {
    normalized = PRO_COINGECKO_BASE_URL;
  }

  const isDemoHost = normalized.startsWith('https://api.coingecko.com');
  const apiKey = (env.COINGECKO_API_KEY || '').trim();
  return {
    baseUrl: normalized,
    tier: isDemoHost ? 'demo' : 'pro',
    headerName: isDemoHost ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key',
    apiKey,
    hasKey: apiKey.length > 0,
  };
}

interface CacheEntry {
  expiresAtMs: number;
  ttlSeconds: number;
  sourceMode: DataSourceMode;
  httpStatus: number;
  sha256: string;
  payload: Record<string, unknown> | unknown[];
  fallbackReason?: string;
}

export class PublicMarketCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<CacheEntry>>();

  get(key: string, nowMs: number = Date.now()): CacheEntry | null {
    const item = this.entries.get(key);
    if (!item) return null;
    if (nowMs >= item.expiresAtMs) {
      this.entries.delete(key);
      return null;
    }
    return item;
  }

  set(key: string, entry: CacheEntry): void {
    if (this.entries.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    this.entries.set(key, entry);
  }

  getInflight(key: string): Promise<CacheEntry> | undefined {
    return this.inflight.get(key);
  }

  setInflight(key: string, promise: Promise<CacheEntry>): void {
    this.inflight.set(key, promise);
  }

  clearInflight(key: string): void {
    this.inflight.delete(key);
  }

  size(): number {
    return this.entries.size;
  }
}

const sharedPublicMarketCache = new PublicMarketCache();

async function readBoundedResponseBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength && Number.parseInt(declaredLength, 10) > maxBytes) {
    throw new Error(`CoinGecko response exceeded ${maxBytes} byte cap`);
  }

  if (!response.body) {
    const text = await response.text();
    const encoded = new TextEncoder().encode(text);
    if (encoded.byteLength > maxBytes) {
      throw new Error(`CoinGecko response exceeded ${maxBytes} byte cap`);
    }
    return encoded;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`CoinGecko stream exceeded ${maxBytes} byte cap`);
      }
      chunks.push(value);
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export interface CoinGeckoFetchSpec {
  callId: string;
  toolName: string;
  endpointPath: string;
  ttlSeconds?: number;
}

export interface CoinGeckoClient {
  fetchEvidence: (spec: CoinGeckoFetchSpec) => Promise<EvidenceCall>;
  createVault: () => EvidenceVault;
  getCalls: () => EvidenceCall[];
  getEffectiveTtlCap: () => number;
}

export function summarizeAggregateDataMode(calls: EvidenceCall[]): AggregateDataMode {
  const cgCalls = calls.filter((c) => c.sourceMode !== 'veriguard-derived');
  if (cgCalls.length === 0) return 'sample-snapshot';
  const liveCount = cgCalls.filter(
    (c) => c.sourceMode === 'live-pro-api' || c.sourceMode === 'live-demo-api',
  ).length;
  if (liveCount === 0) return 'sample-snapshot';
  if (liveCount === cgCalls.length) return 'live-pro-api';
  return 'hybrid-live-coingecko';
}

export function createCoinGeckoClient(
  env: VeriGuardEnv,
  options?: {
    cache?: PublicMarketCache;
    fetchImpl?: typeof fetch;
  },
): CoinGeckoClient {
  const config = resolveCoinGeckoConfig(env);
  const cache = options?.cache ?? sharedPublicMarketCache;
  const fetchFn = options?.fetchImpl ?? fetch;
  const envMaxTtl = clampCacheTtlSeconds(env.CACHE_TTL_SECONDS);
  const recordedCalls: EvidenceCall[] = [];

  async function fetchEvidence(spec: CoinGeckoFetchSpec): Promise<EvidenceCall> {
    const startedMs = performance.now();
    const normalizedPath = spec.endpointPath.startsWith('/')
      ? spec.endpointPath
      : `/${spec.endpointPath}`;
    const canonicalUrl = `${config.baseUrl}${normalizedPath}`;
    const requestedTtl = clampCacheTtlSeconds(spec.ttlSeconds ?? envMaxTtl);
    const effectiveTtl = Math.min(requestedTtl, MAX_CACHE_TTL_SECONDS);
    // Never include API key in cache key; tier+url uniquely identifies public response shape
    const cacheKey = `${config.hasKey ? config.tier : 'snapshot'}:${canonicalUrl}`;

    const cached = cache.get(cacheKey);
    if (cached) {
      const latencyMs = Math.max(1, Math.round(performance.now() - startedMs));
      const call: EvidenceCall = {
        callId: spec.callId,
        toolName: spec.toolName,
        endpointPath: normalizedPath,
        endpointUrl: canonicalUrl,
        sourceMode: cached.sourceMode,
        fetchedAt: new Date().toISOString(),
        cacheHit: true,
        ttlSeconds: cached.ttlSeconds,
        latencyMs,
        httpStatus: cached.httpStatus,
        sha256: cached.sha256,
        fallbackReason: cached.fallbackReason,
        payload: structuredClone(cached.payload),
      };
      recordedCalls.push(call);
      return call;
    }

    let pending = cache.getInflight(cacheKey);
    if (!pending) {
      pending = (async (): Promise<CacheEntry> => {
        if (!config.hasKey) {
          const snapshot = buildSnapshotPayload(normalizedPath);
          const rawJson = JSON.stringify(snapshot);
          const sha256 = await sha256Hex(rawJson);
          const entry: CacheEntry = {
            expiresAtMs: Date.now() + effectiveTtl * 1000,
            ttlSeconds: effectiveTtl,
            sourceMode: 'sample-snapshot',
            httpStatus: 200,
            sha256,
            payload: snapshot,
          };
          cache.set(cacheKey, entry);
          return entry;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetchFn(canonicalUrl, {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              [config.headerName]: config.apiKey,
            },
            signal: controller.signal,
          });

          if (response.ok) {
            const bytes = await readBoundedResponseBytes(response, MAX_RESPONSE_BYTES);
            const sha256 = await sha256Hex(bytes);
            const parsed = JSON.parse(new TextDecoder().decode(bytes)) as
              | Record<string, unknown>
              | unknown[];
            const sourceMode: DataSourceMode =
              config.tier === 'demo' ? 'live-demo-api' : 'live-pro-api';
            const entry: CacheEntry = {
              expiresAtMs: Date.now() + effectiveTtl * 1000,
              ttlSeconds: effectiveTtl,
              sourceMode,
              httpStatus: response.status,
              sha256,
              payload: parsed,
            };
            cache.set(cacheKey, entry);
            return entry;
          }

          // Per-endpoint fallback on 401/403/404/429/5xx (e.g., Demo key calling Analyst endpoint)
          const fallbackReason = `HTTP ${response.status} from ${config.tier === 'demo' ? 'api.coingecko.com (Demo tier)' : 'pro-api.coingecko.com'} — per-endpoint snapshot fallback`;
          const snapshot = buildSnapshotPayload(normalizedPath);
          const sha256 = await sha256Hex(JSON.stringify(snapshot));
          const entry: CacheEntry = {
            expiresAtMs: Date.now() + effectiveTtl * 1000,
            ttlSeconds: effectiveTtl,
            sourceMode: 'sample-snapshot',
            httpStatus: response.status,
            sha256,
            payload: snapshot,
            fallbackReason,
          };
          cache.set(cacheKey, entry);
          return entry;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const snapshot = buildSnapshotPayload(normalizedPath);
          const sha256 = await sha256Hex(JSON.stringify(snapshot));
          const entry: CacheEntry = {
            expiresAtMs: Date.now() + effectiveTtl * 1000,
            ttlSeconds: effectiveTtl,
            sourceMode: 'sample-snapshot',
            httpStatus: 503,
            sha256,
            payload: snapshot,
            fallbackReason: `Upstream fetch error (${msg}) — per-endpoint snapshot fallback`,
          };
          cache.set(cacheKey, entry);
          return entry;
        } finally {
          clearTimeout(timeout);
        }
      })();
      cache.setInflight(cacheKey, pending);
    }

    try {
      const resolved = await pending;
      const latencyMs = Math.max(1, Math.round(performance.now() - startedMs));
      const call: EvidenceCall = {
        callId: spec.callId,
        toolName: spec.toolName,
        endpointPath: normalizedPath,
        endpointUrl: canonicalUrl,
        sourceMode: resolved.sourceMode,
        fetchedAt: new Date().toISOString(),
        cacheHit: false,
        ttlSeconds: resolved.ttlSeconds,
        latencyMs,
        httpStatus: resolved.httpStatus,
        sha256: resolved.sha256,
        fallbackReason: resolved.fallbackReason,
        payload: structuredClone(resolved.payload),
      };
      recordedCalls.push(call);
      return call;
    } finally {
      cache.clearInflight(cacheKey);
    }
  }

  function createVault(): EvidenceVault {
    const byId: Record<string, EvidenceCall> = {};
    for (const call of recordedCalls) {
      byId[call.callId] = call;
    }
    return {
      calls: recordedCalls,
      byId,
    };
  }

  return {
    fetchEvidence,
    createVault,
    getCalls: () => recordedCalls,
    getEffectiveTtlCap: () => envMaxTtl,
  };
}
