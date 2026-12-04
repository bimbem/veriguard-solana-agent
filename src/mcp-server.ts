import fs from 'node:fs';
import path from 'node:path';
import { runTokenDueDiligence } from './core/agent-due-diligence.ts';
import { runSwapQuoteGuardrail } from './core/agent-swap.ts';
import { runTreasuryAudit } from './core/agent-treasury.ts';
import type { VeriGuardEnv } from './core/types.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function loadEnvForMcp(): VeriGuardEnv {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') merged[k] = v;
  }
  for (const filename of ['.env', '.dev.vars']) {
    const filePath = path.join(ROOT_DIR, filename);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!merged[key]) {
        merged[key] = val;
      }
    }
  }
  return merged as VeriGuardEnv;
}

const MCP_TOOLS = [
  {
    name: 'veriguard_check_swap_quote',
    description:
      'Cross-checks a proposed Solana token swap quote against CoinGecko spot prices, pool reserve depth, SPL mint/freeze authorities, top-10 holder concentration, and top-trader PnL skew. Returns ALLOW | WARN | BLOCK with SHA-256 citation receipts.',
    inputSchema: {
      type: 'object',
      properties: {
        inputMint: { type: 'string', description: 'Solana input token mint address (Base58)' },
        outputMint: { type: 'string', description: 'Solana output token mint address (Base58)' },
        inputAmount: { type: 'number', description: 'Human-readable input token quantity' },
        quotedOutputAmount: { type: 'number', description: 'Quoted output token quantity from DEX/aggregator' },
        warnDeviationBps: { type: 'number', description: 'Optional warning slippage threshold in bps (default 50)' },
        blockDeviationBps: { type: 'number', description: 'Optional block slippage threshold in bps (default 250)' },
      },
      required: ['inputMint', 'outputMint', 'inputAmount', 'quotedOutputAmount'],
    },
  },
  {
    name: 'veriguard_token_due_diligence',
    description:
      'Runs an autonomous Solana token due-diligence audit via CoinGecko on-chain endpoints (info, top_pools, top_holders, top_traders, insights, news) with citation-verified security & liquidity scoring.',
    inputSchema: {
      type: 'object',
      properties: {
        mintAddress: { type: 'string', description: 'Solana token mint address (Base58)' },
      },
      required: ['mintAddress'],
    },
  },
  {
    name: 'veriguard_audit_treasury',
    description:
      'Audits a Solana DAO/foundation wallet or Squads v4 vault against runway, concentration, pool-depth, and authority guardrails, building a wire-serialized Squads v4 VersionedTransaction rebalance proposal + simulation.',
    inputSchema: {
      type: 'object',
      properties: {
        walletAddress: { type: 'string', description: 'Solana wallet or vault public key (Base58)' },
        multisigAddress: { type: 'string', description: 'Optional Squads v4 multisig PDA (Base58)' },
        policy: {
          type: 'object',
          description: 'Optional policy threshold overrides (minStablecoinRunwayMonths, monthlyBurnUsd, maxSingleTokenWeightPct, minPoolReserveRatio, volatilityMoveThresholdPct)',
        },
      },
    },
  },
] as const;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

function sendResponse(
  framing: 'ndjson' | 'lsp',
  payload: Record<string, unknown>,
): void {
  const json = JSON.stringify(payload);
  if (framing === 'lsp') {
    const byteLen = Buffer.byteLength(json, 'utf8');
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function dispatchJsonRpc(
  req: JsonRpcRequest,
  env: VeriGuardEnv,
): Promise<Record<string, unknown> | null> {
  // Notifications without an id do not receive a JSON-RPC response
  const hasId = req.id !== undefined;
  const id = req.id ?? null;

  if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') {
    return null;
  }

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'veriguard-solana-agent',
          version: '1.0.0',
        },
      },
    };
  }

  if (req.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (req.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS,
      },
    };
  }

  if (req.method === 'tools/call') {
    const params = req.params || {};
    const toolName = String(params.name || '');
    const args = (params.arguments || {}) as Record<string, unknown>;

    try {
      let data: unknown;
      if (toolName === 'veriguard_check_swap_quote') {
        data = await runSwapQuoteGuardrail(env, {
          inputMint: String(args.inputMint || ''),
          outputMint: String(args.outputMint || ''),
          inputAmount: Number(args.inputAmount),
          quotedOutputAmount: Number(args.quotedOutputAmount),
          warnDeviationBps:
            args.warnDeviationBps !== undefined ? Number(args.warnDeviationBps) : undefined,
          blockDeviationBps:
            args.blockDeviationBps !== undefined ? Number(args.blockDeviationBps) : undefined,
          enableLlmSynthesis: false,
        });
      } else if (toolName === 'veriguard_token_due_diligence') {
        data = await runTokenDueDiligence(env, {
          mintAddress: String(args.mintAddress || ''),
          enableLlmSynthesis: false,
        });
      } else if (toolName === 'veriguard_audit_treasury') {
        data = await runTreasuryAudit(env, {
          walletAddress: typeof args.walletAddress === 'string' ? args.walletAddress : undefined,
          multisigAddress:
            typeof args.multisigAddress === 'string' ? args.multisigAddress : undefined,
          policy:
            args.policy && typeof args.policy === 'object'
              ? (args.policy as Record<string, number | boolean>)
              : undefined,
          enableLlmSynthesis: false,
        });
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32601,
            message: `Unknown MCP tool: ${toolName}`,
          },
        };
      }

      const structured = data as {
        brief?: { status?: string; renderedMarkdown?: string; tamperProofHash?: string };
        dataMode?: string;
      };
      if (structured.brief?.status === 'BLOCKED') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: `VERIFICATION_BLOCKED\n\n${JSON.stringify(data, null, 2)}`,
              },
            ],
            structuredContent: data,
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: `${structured.brief?.renderedMarkdown || ''}\n\n---\nVerification: ${structured.brief?.status} | DataMode: ${structured.dataMode} | ProofHash: ${structured.brief?.tamperProofHash}\n\n${JSON.stringify(data, null, 2)}`,
            },
          ],
          structuredContent: data,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `VeriGuard tool error: ${message}` }],
        },
      };
    }
  }

  if (!hasId) return null;
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${req.method}`,
    },
  };
}

function startMcpServer(): void {
  const env = loadEnvForMcp();
  let buffer = Buffer.alloc(0);
  let queue: Promise<void> = Promise.resolve();

  const processMessage = (framing: 'ndjson' | 'lsp', rawJson: string): void => {
    queue = queue.then(async () => {
      try {
        const req = JSON.parse(rawJson) as JsonRpcRequest;
        const response = await dispatchJsonRpc(req, env);
        if (response) {
          sendResponse(framing, response);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid JSON-RPC payload';
        sendResponse(framing, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: msg },
        });
      }
    });
  };

  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (buffer.length > 0) {
      const asStr = buffer.toString('utf8');
      if (asStr.startsWith('Content-Length:')) {
        const headerEnd = asStr.indexOf('\r\n\r\n');
        if (headerEnd === -1) break;
        const headerBlock = asStr.slice(0, headerEnd);
        const match = headerBlock.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = Buffer.alloc(0);
          break;
        }
        const len = Number.parseInt(match[1], 10);
        const headerByteLen = Buffer.byteLength(asStr.slice(0, headerEnd + 4), 'utf8');
        if (buffer.length < headerByteLen + len) break;
        const bodyJson = buffer.subarray(headerByteLen, headerByteLen + len).toString('utf8');
        buffer = buffer.subarray(headerByteLen + len);
        processMessage('lsp', bodyJson);
      } else {
        const newlineIdx = buffer.indexOf(0x0a);
        if (newlineIdx === -1) break;
        const line = buffer.subarray(0, newlineIdx).toString('utf8').trim();
        buffer = buffer.subarray(newlineIdx + 1);
        if (line.length > 0) {
          processMessage('ndjson', line);
        }
      }
    }
  });

  process.stdin.on('end', () => {
    void queue.finally(() => process.exit(0));
  });
}

startMcpServer();
