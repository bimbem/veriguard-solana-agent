# VeriGuard (`veriguard-solana-agent`)

**Deterministic, citation-verified autonomous Solana treasury & swap-guardrail agent with Squads v4 rebalance proposal generation and a local CoinGecko quote-verification MCP server.**

Built for Track 2 (AI Agents) of the Long Tail Solana × CoinGecko API Hackathon, VeriGuard enforces a cryptographic **AST Citation Verifier** between market data tools and user-facing agent outputs: **every numeric claim must resolve directly to a SHA-256-hashed CoinGecko response or deterministic derived ledger receipt**. Any ungrounded or tampered number triggers `VERIFICATION_BLOCKED: UNGROUNDED_NUMERIC_CLAIM`.

## Architecture (Zero npm Dependencies · Node 24 + Cloudflare Workers)

Three shared entrypoints consume the exact same core domain modules in `src/core/*`:

1. **`src/worker.ts` + `wrangler.jsonc`** — Cloudflare Worker (`compatibility_date: "2026-12-01"`, `nodejs_compat`, `observability`, `ASSETS`) implementing both `fetch()` and `scheduled()` (`*/15 * * * *` autonomous treasury sentinel).
2. **`src/dev-server.ts` (`npm start`)** — Zero-dependency `node:http` local server on `PORT=4104` serving `./public` and delegating `/api/*` (including `/api/agent/trigger-cron` and `/api/agent/tamper-test`) to `worker.fetch`.
3. **`src/mcp-server.ts` (`npm run mcp`)** — Standards-compliant Model Context Protocol (MCP) stdio JSON-RPC 2.0 server exposing:
   - `veriguard_check_swap_quote`
   - `veriguard_token_due_diligence`
   - `veriguard_audit_treasury`

## Quick Start (< 1s Boot, Zero `npm install` Needed)

Requires **Node v24+** (native `.ts` stripping enabled out of the box):

```bash
# 1. Start the telemetry console & local API (defaults to sample-snapshot mode if no key set)
npm start
# Open http://127.0.0.1:4104

# 2. Run the full test suite
npm test

# 3. Validate Cloudflare Worker bundle via Wrangler
npm run cf:dry-run

# 4. Run the local MCP stdio server (uses caller's .env COINGECKO_API_KEY)
npm run mcp
```

### Environment Variables (`.env.example`)

Copy `.env.example` to `.env` or `.dev.vars` (never commit secrets):

- `COINGECKO_API_KEY` — Optional CoinGecko API key. When unset, VeriGuard runs in deterministic `sample-snapshot` mode.
- `COINGECKO_BASE_URL` — `https://pro-api.coingecko.com/api/v3` (sends `x-cg-pro-api-key`) or `https://api.coingecko.com/api/v3` (Demo tier sending `x-cg-demo-api-key` with automatic per-endpoint fallback to `hybrid-live-coingecko` when Analyst-only endpoints return `403`).
- `SOLANA_RPC_URL` / `SOLANA_RPC_SIMULATE` — Optional Solana RPC endpoint for `getLatestBlockhash` and `simulateTransaction` (falls back to deterministic wire preflight when offline).
- `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `OPENROUTER_API_KEY` / `GROQ_API_KEY` — Optional LLM prose synthesis strictly gated behind VeriGuard's AST Citation Verifier.

## Domain API Endpoints (No Raw Proxy)

- `GET /api/health` — Runtime telemetry, CoinGecko tier/mode, cache TTL cap, cron history
- `GET /api/presets` — Treasury, Swap Guardrail, and Token Due Diligence demo scenarios
- `POST /api/agent/audit-treasury` — Autonomous multi-tool treasury audit, volatility attribution, Squads v4 `vault_transaction_create` `VersionedTransaction`, and `simulateTransaction`
- `POST /api/agent/check-swap` — Pre-trade swap quote guardrail (`ALLOW | WARN | BLOCK`)
- `POST /api/agent/due-diligence` — Token authority, pool liquidity, top holders, smart traders & news/insights scorecard
- `POST /api/agent/tamper-test` — Injects an ungrounded hallucinated figure to prove live `VERIFICATION_BLOCKED` rejection
- `POST /api/agent/trigger-cron` — Triggers the `*/15 * * * *` scheduled sentinel sweep on demand
- `GET /api/legal` — CoinGecko TOS §4.1.6 / §6 / §7 compliance and non-custodial disclosure

## Attribution & Compliance

- [Powered by Coingecko API](https://www.coingecko.com/en/api)
- [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com)
- Market data caching is strictly enforced `< 86400s` (CoinGecko API TOS §6); raw proxy routes (`/api/cg/*`) are explicitly rejected with `403 RAW_COINGECKO_PROXY_FORBIDDEN` (TOS §4.1.6).
- Policy verdicts, swap guardrails & rebalance proposals are computed by VeriGuard — not CoinGecko fields. Autonomous simulation only; not financial advice.
