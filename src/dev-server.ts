import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { VeriGuardEnv } from './core/types.ts';
import worker from './worker.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export function loadLocalEnvFiles(rootDir: string): VeriGuardEnv {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') merged[k] = v;
  }

  for (const filename of ['.env', '.dev.vars']) {
    const filePath = path.join(rootDir, filename);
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

export function resolveStaticAsset(reqPath: string, publicDir = PUBLIC_DIR): {
  status: number;
  mime: string;
  body: Buffer | string;
} {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(publicDir, `.${cleanPath}`);
  if (!resolved.startsWith(publicDir + path.sep) && resolved !== path.join(publicDir, 'index.html')) {
    return { status: 403, mime: 'text/plain; charset=utf-8', body: 'Forbidden' };
  }

  let targetFile = resolved;
  if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
    targetFile = path.join(publicDir, 'index.html');
  }
  if (!fs.existsSync(targetFile)) {
    return { status: 404, mime: 'text/plain; charset=utf-8', body: 'Not found' };
  }

  const ext = path.extname(targetFile).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  return { status: 200, mime, body: fs.readFileSync(targetFile) };
}

function serveStaticAsset(reqPath: string, res: http.ServerResponse): void {
  const asset = resolveStaticAsset(reqPath, PUBLIC_DIR);
  res.writeHead(asset.status, {
    'Content-Type': asset.mime,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(asset.body);
}

async function readIncomingBody(req: http.IncomingMessage): Promise<Uint8Array | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 64 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  if (total === 0) return undefined;
  return new Uint8Array(Buffer.concat(chunks));
}

export function startDevServer(): http.Server {
  const env = loadLocalEnvFiles(ROOT_DIR);
  const port = Number.parseInt(env.PORT || '4104', 10) || 4104;
  const backgroundPromises: Promise<unknown>[] = [];

  const devExecutionContext = {
    waitUntil(promise: Promise<unknown>): void {
      backgroundPromises.push(promise);
      promise.finally(() => {
        const idx = backgroundPromises.indexOf(promise);
        if (idx >= 0) backgroundPromises.splice(idx, 1);
      });
    },
    passThroughOnException(): void {
      // Intentionally unused per Workers best practices
    },
  };

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || `127.0.0.1:${port}`;
      const url = new URL(req.url || '/', `http://${host}`);

      if (!url.pathname.startsWith('/api/')) {
        serveStaticAsset(url.pathname, res);
        return;
      }

      const bodyBytes = await readIncomingBody(req);
      const headers = new Headers();
      for (const [key, val] of Object.entries(req.headers)) {
        if (Array.isArray(val)) {
          headers.set(key, val.join(', '));
        } else if (typeof val === 'string') {
          headers.set(key, val);
        }
      }
      if (!headers.has('x-forwarded-for') && req.socket.remoteAddress) {
        headers.set('x-forwarded-for', req.socket.remoteAddress);
      }

      const webReq = new Request(url.toString(), {
        method: req.method || 'GET',
        headers,
        body: bodyBytes ? Buffer.from(bodyBytes) : undefined,
      });

      const webRes = await worker.fetch(webReq, env, devExecutionContext);
      const resHeaders: Record<string, string> = {};
      webRes.headers.forEach((v, k) => {
        resHeaders[k] = v;
      });

      const buf = Buffer.from(await webRes.arrayBuffer());
      res.writeHead(webRes.status, resHeaders);
      res.end(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Server error';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'DEV_SERVER_ERROR', message: msg }));
    }
  });

  server.listen(port, '127.0.0.1', () => {
    const modeLabel = env.COINGECKO_API_KEY
      ? env.COINGECKO_BASE_URL?.includes('api.coingecko.com')
        ? 'hybrid-live-coingecko (Demo tier + per-endpoint fallback)'
        : 'live-pro-api'
      : 'sample-snapshot';
    console.log(
      JSON.stringify({
        event: 'veriguard_dev_server_listening',
        url: `http://127.0.0.1:${port}`,
        dataMode: modeLabel,
      }),
    );
  });

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      server.close(() => process.exit(0));
    });
  }
  return server;
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  startDevServer();
}
