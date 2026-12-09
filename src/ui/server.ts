// Local web UI (Fleet Control). Binds to 127.0.0.1 only.
//   - Every /api request (GET and POST) needs the session token in an X-Fleet-Token header,
//     compared in constant time. The token is FLEET_UI_TOKEN, or a random one per start,
//     printed once as http://127.0.0.1:<port>/?token=…
//   - The Host header must be 127.0.0.1:<port> or localhost:<port> (blocks DNS rebinding).
//   - POST endpoints also require JSON and an X-Fleet header, so a page on another site
//     cannot submit approvals (no simple CORS form posts).
//   - Request bodies are capped at 1 MB (413).
// The UI can simulate, approve and preview; live execution stays in the terminal.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FleetCoordinator } from '../coordinator/coordinator.ts';
import type { AgentiaClient } from '../agentia/client.ts';
import { AuditLog } from '../audit/auditLog.ts';
import { startRun, type StartRunParams } from '../app.ts';
import { logSafe, validRunId } from '../security.ts';

const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'page.html');
export const MAX_BODY = 1_000_000;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > MAX_BODY) throw new HttpError(413, 'request body too large (max 1 MB)');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large (max 1 MB)');
    chunks.push(chunk as Buffer);
  }
  const data = Buffer.concat(chunks).toString('utf8');
  try {
    return data ? (JSON.parse(data) as Record<string, unknown>) : {};
  } catch {
    throw new HttpError(400, 'body is not valid JSON');
  }
}

/** Constant-time token comparison. */
export function tokenMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string' || !given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface UiSecurity {
  token: string;
  /** Port the server listens on; filled in after listen() when port 0 was asked for. */
  port?: number;
}

export function handler(fleet: FleetCoordinator, agentia: AgentiaClient | undefined, sec: UiSecurity) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const send = (code: number, obj: unknown, type = 'application/json') => {
      if (res.headersSent) return;
      res.writeHead(code, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        ...(code === 413 ? { Connection: 'close' } : {}),
      });
      res.end(type === 'application/json' ? JSON.stringify(obj) : (obj as string));
    };
    try {
      const host = String(req.headers.host ?? '').toLowerCase();
      if (!sec.port || (host !== `127.0.0.1:${sec.port}` && host !== `localhost:${sec.port}`)) {
        return send(421, { error: 'unexpected Host header; open Fleet Control at 127.0.0.1 or localhost' });
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      const parts = url.pathname.split('/').filter(Boolean);
      if (req.method === 'GET' && url.pathname === '/') return send(200, readFileSync(PAGE, 'utf8'), 'text/html; charset=utf-8');
      if (parts[0] !== 'api') return send(404, { error: 'not found' });

      if (!tokenMatches(sec.token, req.headers['x-fleet-token'])) return send(401, { error: 'missing or wrong X-Fleet-Token; open the URL that `fleet ui` printed' });
      if (req.method === 'POST' && (req.headers['x-fleet'] !== '1' || !String(req.headers['content-type']).includes('application/json'))) {
        return send(403, { error: 'POST requests need Content-Type: application/json and X-Fleet: 1' });
      }
      if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) return send(413, { error: 'request body too large (max 1 MB)' });

      if (req.method === 'GET' && url.pathname === '/api/runs') {
        const dir = path.join(fleet.opts.workDir, 'runs');
        const ids = existsSync(dir) ? readdirSync(dir).sort() : [];
        return send(200, ids.filter((id) => /^run-[\w-]+$/.test(id) && existsSync(path.join(dir, id, 'run.json'))).map((id) => {
          const r = fleet.loadRun(id);
          return { runId: id, batch: r.batch, status: r.status, decision: r.risk?.decision ?? '—', approved: !!fleet.loadApproval(id) };
        }));
      }
      if (req.method === 'POST' && url.pathname === '/api/runs') {
        const b = (await body(req)) as StartRunParams;
        const run = await startRun(fleet, b, agentia);
        return send(200, { runId: run.runId, status: run.status, decision: run.risk?.decision });
      }
      if (parts[1] === 'runs' && parts[2]) {
        const id = decodeURIComponent(parts[2]);
        if (!/^run-[\w-]+$/.test(id)) return send(400, { error: 'bad run id' });
        validRunId(id);
        if (req.method === 'GET' && parts.length === 3) return send(200, { run: fleet.loadRun(id), approval: fleet.loadApproval(id) ?? null });
        if (req.method === 'POST' && parts[3] === 'approve') {
          const b = await body(req);
          const a = fleet.approve(id, logSafe(b.by ?? '', 120), { acceptRisk: !!b.acceptRisk, allowDeploy: !!b.allowDeploy, channel: 'web ui' });
          return send(200, a);
        }
        if (req.method === 'POST' && parts[3] === 'preview') return send(200, await fleet.execute(id, { live: false }));
      }
      if (req.method === 'GET' && url.pathname === '/api/audit') {
        const run = url.searchParams.get('run');
        return send(200, AuditLog.read(path.join(fleet.opts.workDir, 'audit.jsonl')).filter((e) => !run || e.runId === run));
      }
      return send(404, { error: 'not found' });
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      return send(400, { error: logSafe((e as Error).message) });
    }
  };
}

/** FLEET_UI_TOKEN when set, else a fresh random token. */
export function uiToken(env: NodeJS.ProcessEnv = process.env): string {
  const fixed = env.FLEET_UI_TOKEN?.trim();
  if (fixed && !/^<.*>$/.test(fixed)) return fixed;
  return randomBytes(24).toString('base64url');
}

export async function startUi(
  fleet: FleetCoordinator,
  opts: { port?: number; agentia?: AgentiaClient; token?: string } = {},
): Promise<{ server: Server; url: string; token: string; openUrl: string }> {
  const sec: UiSecurity = { token: opts.token ?? uiToken() };
  const server = createServer(handler(fleet, opts.agentia, sec));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 4600, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  sec.port = typeof addr === 'object' && addr ? addr.port : opts.port;
  const url = `http://127.0.0.1:${sec.port}`;
  return { server, url, token: sec.token, openUrl: `${url}/?token=${encodeURIComponent(sec.token)}` };
}
