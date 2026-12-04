import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { handleApiRequest, SlidingWindowRateLimiter } from '../src/core/http-router.ts';
import { SOLANA_ADDRESSES } from '../src/core/solana-tx.ts';
import type { VeriGuardEnv } from '../src/core/types.ts';
import worker from '../src/worker.ts';

const OFFLINE_ENV: VeriGuardEnv = {
  SOLANA_RPC_SIMULATE: 'false',
  RATE_LIMIT_MAX_PER_MIN: '60',
};

test('HTTP router forbids /api/cg/* raw CoinGecko proxy routes per TOS §4.1.6', async () => {
  const req = new Request('https://veriguard.local/api/cg/coins/bitcoin');
  const res = await handleApiRequest(req, OFFLINE_ENV, {
    rateLimiter: new SlidingWindowRateLimiter(),
  });
  assert.equal(res.status, 403);
  const body = (await res.json()) as { error: string };
  assert.equal(body.error, 'RAW_COINGECKO_PROXY_FORBIDDEN');
});

test('HTTP router enforces per-IP rate limiting (429) and serves legal, health, tamper-test, and cron endpoints', async () => {
  const limiter = new SlidingWindowRateLimiter();
  const tightEnv: VeriGuardEnv = { ...OFFLINE_ENV, RATE_LIMIT_MAX_PER_MIN: '2' };

  const r1 = await handleApiRequest(
    new Request('https://veriguard.local/api/health', { headers: { 'x-forwarded-for': '10.0.0.9' } }),
    tightEnv,
    { rateLimiter: limiter },
  );
  const r2 = await handleApiRequest(
    new Request('https://veriguard.local/api/legal', { headers: { 'x-forwarded-for': '10.0.0.9' } }),
    tightEnv,
    { rateLimiter: limiter },
  );
  const r3 = await handleApiRequest(
    new Request('https://veriguard.local/api/presets', { headers: { 'x-forwarded-for': '10.0.0.9' } }),
    tightEnv,
    { rateLimiter: limiter },
  );

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 429);

  // Tamper test blocks hallucinated figure
  const tamperRes = await handleApiRequest(
    new Request('https://veriguard.local/api/agent/tamper-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'treasury' }),
    }),
    OFFLINE_ENV,
    { rateLimiter: new SlidingWindowRateLimiter() },
  );
  assert.equal(tamperRes.status, 200);
  const tamperBody = (await tamperRes.json()) as {
    verifiedBrief: { status: string };
    tamperedBrief: { status: string; errorCode: string };
  };
  assert.equal(tamperBody.verifiedBrief.status, 'VERIFIED');
  assert.equal(tamperBody.tamperedBrief.status, 'BLOCKED');
  assert.equal(tamperBody.tamperedBrief.errorCode, 'UNGROUNDED_NUMERIC_CLAIM');

  // Trigger cron + Worker scheduled() handler
  const cronRes = await handleApiRequest(
    new Request('https://veriguard.local/api/agent/trigger-cron', { method: 'POST', body: '{}' }),
    OFFLINE_ENV,
    { rateLimiter: new SlidingWindowRateLimiter() },
  );
  assert.equal(cronRes.status, 200);
  const cronBody = (await cronRes.json()) as {
    run: { monitoredPresets: unknown[]; alertsTriggered: number };
  };
  assert.equal(cronBody.run.monitoredPresets.length, 3);
  assert.equal(cronBody.run.alertsTriggered, 2);

  let waitUntilCalled = false;
  await worker.scheduled(
    { cron: '*/15 * * * *', scheduledTime: Date.now(), noRetry() {} },
    OFFLINE_ENV,
    {
      waitUntil(p) {
        waitUntilCalled = true;
        void p;
      },
      passThroughOnException() {},
    },
  );
  assert.equal(waitUntilCalled, true);
});

test('MCP stdio JSON-RPC server executes initialize, tools/list, and all 3 tools/call handlers', async () => {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const child = spawn(process.execPath, [path.join(repoRoot, 'src/mcp-server.ts')], {
    cwd: repoRoot,
    env: {
      ...process.env,
      COINGECKO_API_KEY: '',
      SOLANA_RPC_SIMULATE: 'false',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const responses: Array<Record<string, unknown>> = [];
  let stdoutBuf = '';
  let stderrBuf = '';

  child.stderr.on('data', (chunk: Buffer) => {
    stderrBuf += chunk.toString('utf8');
  });

  const expectedIds = new Set([1, 2, 3, 4, 5]);
  const allReceived = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`MCP timeout; got ${responses.length} responses; stderr=${stderrBuf}`));
    }, 8000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        responses.push(parsed);
        if (typeof parsed.id === 'number') {
          expectedIds.delete(parsed.id);
        }
        if (expectedIds.size === 0) {
          clearTimeout(timer);
          resolve();
        }
      }
    });
  });

  const requests = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'veriguard-test', version: '1.0.0' },
      },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'veriguard_check_swap_quote',
        arguments: {
          inputMint: SOLANA_ADDRESSES.WSOL_MINT,
          outputMint: SOLANA_ADDRESSES.USDC_MINT,
          inputAmount: 10,
          quotedOutputAmount: 1842.5,
        },
      },
    },
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'veriguard_token_due_diligence',
        arguments: { mintAddress: SOLANA_ADDRESSES.JUP_MINT },
      },
    },
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'veriguard_audit_treasury',
        arguments: { walletAddress: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' },
      },
    },
  ];

  for (const r of requests) {
    child.stdin.write(`${JSON.stringify(r)}\n`);
  }

  await allReceived;
  child.stdin.end();
  await new Promise<void>((resolve) => child.on('close', () => resolve()));

  const byId = new Map<number, Record<string, unknown>>();
  for (const r of responses) {
    if (typeof r.id === 'number') byId.set(r.id, r);
  }

  const initRes = byId.get(1)?.result as { serverInfo: { name: string } };
  assert.equal(initRes.serverInfo.name, 'veriguard-solana-agent');

  const listRes = byId.get(2)?.result as { tools: Array<{ name: string }> };
  assert.deepEqual(
    listRes.tools.map((t) => t.name),
    ['veriguard_check_swap_quote', 'veriguard_token_due_diligence', 'veriguard_audit_treasury'],
  );

  const swapRes = byId.get(3)?.result as {
    structuredContent: { verdict: string; brief: { status: string } };
  };
  assert.equal(swapRes.structuredContent.verdict, 'ALLOW');
  assert.equal(swapRes.structuredContent.brief.status, 'VERIFIED');

  const ddRes = byId.get(4)?.result as {
    structuredContent: { token: { symbol: string }; brief: { status: string } };
  };
  assert.equal(ddRes.structuredContent.token.symbol, 'JUP');
  assert.equal(ddRes.structuredContent.brief.status, 'VERIFIED');

  const auditRes = byId.get(5)?.result as {
    structuredContent: { policyStatus: string; brief: { status: string } };
  };
  assert.equal(auditRes.structuredContent.policyStatus, 'BREACH');
  assert.equal(auditRes.structuredContent.brief.status, 'VERIFIED');
});

test('HTTP router rejects malformed Solana pubkeys with 400 BAD_REQUEST', async () => {
  const res = await handleApiRequest(
    new Request('https://veriguard.local/api/agent/due-diligence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mintAddress: 'not-a-valid-solana-pubkey!' }),
    }),
    OFFLINE_ENV,
    { rateLimiter: new SlidingWindowRateLimiter() },
  );
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error: string };
  assert.equal(body.error, 'BAD_REQUEST');
});

import { resolveStaticAsset } from '../src/dev-server.ts';

test('Dev server static asset resolver serves CoinGecko attribution HTML, blocks path traversal, and Worker delegates /api/health', async () => {
  const htmlAsset = resolveStaticAsset('/');
  assert.equal(htmlAsset.status, 200);
  const html = Buffer.isBuffer(htmlAsset.body) ? htmlAsset.body.toString('utf8') : htmlAsset.body;
  assert.match(html, /Powered by Coingecko API/);
  assert.match(html, /On-chain data provided by GeckoTerminal/);

  const traversal = resolveStaticAsset('/../../etc/passwd');
  assert.equal(traversal.status, 403);

  const healthRes = await worker.fetch(
    new Request('http://127.0.0.1:4104/api/health'),
    OFFLINE_ENV,
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as { status: string; maxCacheTtlCapSeconds: number };
  assert.equal(health.status, 'ok');
  assert.ok(health.maxCacheTtlCapSeconds < 86_400);
});
