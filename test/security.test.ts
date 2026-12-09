import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFleet } from '../src/core/fleet.ts';
import { startUi } from '../src/ui/server.ts';
import { startRun } from '../src/app.ts';
import { fleetTools, handleMessage } from '../src/mcp/server.ts';
import { checkRefFormat, escapeHtml, logSafe, mask, redact, safeResolve, validBranch, validRunId, validStoryId } from '../src/security.ts';
import { copadoHeadersSummary } from '../src/copado/mcpClient.ts';
import { tmp } from './helpers.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(root, 'src', 'cli.ts');
const files = { stories: 'fixtures/stories-revised.json', snapshot: 'fixtures/snapshot.json' };
// Obviously fake values; the test checks they never reach a terminal.
const FAKE = { COPADO_AI_PAT: 'fake-pat-0000000000000000wxyz', COPADO_AI_ORG_ID: '00D000000000000FAKE', COPADO_AI_REGION: 'us' };

test('safeResolve rejects paths that escape their folder', () => {
  const base = tmp();
  assert.equal(safeResolve(base, 'runs/a.json'), path.join(base, 'runs', 'a.json'));
  assert.throws(() => safeResolve(base, '../outside.json'), /outside/);
  assert.throws(() => safeResolve(base, 'runs/../../outside.json'), /outside/);
  assert.throws(() => safeResolve(base, '/etc/passwd'), /outside/);
  assert.throws(() => safeResolve(base, 'a\0b'), /Invalid path/);
});

test('bad story ids, run ids and branch names are rejected', async () => {
  assert.equal(validStoryId('US-0000101'), 'US-0000101');
  for (const bad of ['', '..', '../US-1', 'US 1', 'US-1;rm -rf /', '-rf', 'a'.repeat(81), 'US-1\n']) assert.throws(() => validStoryId(bad), /Invalid story id/, JSON.stringify(bad));
  assert.throws(() => validRunId('../../etc'), /Invalid run id/);
  assert.equal(validBranch('origin/main'), 'origin/main');
  assert.equal(await checkRefFormat('feature/US-0000101'), 'feature/US-0000101');
  for (const bad of ['--upload-pack=evil', 'main..dev', 'feature//x', 'x.lock', 'a b', '.hidden', 'feature/.x', 'main~1', 'HEAD^', 'a:b', '']) {
    assert.throws(() => validBranch(bad), /Invalid branch name/, bad);
  }
  // Coordinator refuses to touch a folder outside <workDir>/runs.
  const fleet = createFleet({ workDir: tmp(), localOnly: true });
  assert.throws(() => fleet.loadRun('../../secrets'), /Invalid run id/);
});

test('story files outside the working folder are refused', async () => {
  const fleet = createFleet({ workDir: tmp(), localOnly: true });
  await assert.rejects(startRun(fleet, { stories: '../outside.json', snapshot: files.snapshot }), /outside/);
  await assert.rejects(startRun(fleet, { stories: files.stories, snapshot: '/etc/hosts' }), /outside/);
});

test('MCP tool handlers validate their inputs', async () => {
  const tools = fleetTools(createFleet({ workDir: tmp(), localOnly: true }));
  const call = async (name: string, args: Record<string, unknown>) =>
    (await handleMessage(tools, { id: 1, method: 'tools/call', params: { name, arguments: args } }))!.result as { isError?: boolean; content: { text: string }[] };
  assert.match((await call('fleet_report', { runId: '../../x' })).content[0].text, /Invalid run id/);
  assert.match((await call('fleet_simulate_file', { stories: '../../x.json', snapshot: files.snapshot })).content[0].text, /outside/);
  assert.match((await call('fleet_simulate_branches', { repo: root, base: '--upload-pack=x' })).content[0].text, /Invalid branch name/);
  assert.match((await call('fleet_simulate_branches', { repo: tmp(), base: 'main' })).content[0].text, /Git repository/);
});

test('logSafe strips newlines and control characters, caps length; HTML escaping', () => {
  assert.equal(logSafe('Add tier\r\nFAKE ENTRY: approved'), 'Add tier FAKE ENTRY: approved');
  assert.equal(logSafe('a\x1b[31mred\x1b[0m\x07b'), 'aredb');
  assert.ok(!/[\r\n]/.test(logSafe('x y\nz')));
  assert.equal(logSafe('x'.repeat(50), 10).length, 10);
  assert.equal(escapeHtml(`<img src=x onerror="a('&')">`), '&lt;img src=x onerror=&quot;a(&#39;&amp;&#39;)&quot;&gt;');
  assert.equal(mask('abcdefghijklmnop'), '****mnop');
  assert.equal(redact('token abcdefghijklmnop leaked', ['abcdefghijklmnop']), 'token ****mnop leaked');
});

/**
 * Raw HTTP so the test can set Host and announce a large body. The body is not sent: the
 * server must answer from the headers alone, so there is no write/close race.
 */
function raw(url: string, opts: { method?: string; path: string; headers?: Record<string, string | number> }): Promise<number> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, method: opts.method ?? 'GET', path: opts.path, headers: opts.headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
      req.destroy();
    });
    req.setTimeout(10_000, () => req.destroy(new Error('no response within 10s')));
    req.on('error', reject);
    if (opts.method === 'POST') req.flushHeaders();
    else req.end();
  });
}

test('UI API: 401 without or with a wrong token, 200 with it; 421 for a bad Host; 413 for a big body', async () => {
  const fleet = createFleet({ workDir: tmp(), localOnly: true });
  await startRun(fleet, files);
  const { server, url, token } = await startUi(fleet, { port: 0 });
  const port = new URL(url).port;
  try {
    assert.equal((await fetch(`${url}/api/runs`)).status, 401);
    assert.equal((await fetch(`${url}/api/runs`, { headers: { 'X-Fleet-Token': 'wrong' } })).status, 401);
    assert.equal((await fetch(`${url}/api/runs`, { headers: { 'X-Fleet-Token': token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A') } })).status, 401);
    assert.equal((await fetch(`${url}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fleet': '1' }, body: '{}' })).status, 401, 'POST needs the token too');
    assert.equal((await fetch(`${url}/api/runs`, { headers: { 'X-Fleet-Token': token } })).status, 200);
    assert.equal((await fetch(`http://localhost:${port}/api/runs`, { headers: { 'X-Fleet-Token': token } })).status, 200, 'localhost:<port> is fine');

    assert.equal(await raw(url, { path: '/api/runs', headers: { Host: `evil.example:${port}`, 'X-Fleet-Token': token } }), 421);
    assert.equal(await raw(url, { path: '/', headers: { Host: 'evil.example' } }), 421);

    const status = await raw(url, { method: 'POST', path: '/api/runs', headers: { Host: `127.0.0.1:${port}`, 'X-Fleet-Token': token, 'X-Fleet': '1', 'Content-Type': 'application/json', 'Content-Length': 1_100_000 } });
    assert.equal(status, 413);
  } finally {
    server.close();
  }
});

test('copado headers: masked on a terminal, full JSON when piped', () => {
  const env = { ...process.env, ...FAKE, NO_COLOR: '1', COPADO_AI_ENV_FILE: path.join(tmp(), 'none.env') };
  const cwd = tmp();
  // Piped (how Claude Code's headersHelper runs it): the full headers on stdout.
  const piped = spawnSync(process.execPath, [CLI, 'copado', 'headers'], { cwd, env, encoding: 'utf8' });
  assert.equal(piped.status, 0, piped.stderr);
  assert.deepEqual(JSON.parse(piped.stdout), { 'X-Authorization': FAKE.COPADO_AI_PAT, 'X-Organization-Id': FAKE.COPADO_AI_ORG_ID });

  // Simulated terminal: stdout.isTTY forced on before the CLI loads.
  const preload = `data:text/javascript,Object.defineProperty(process.stdout,'isTTY',{value:true})`;
  const tty = spawnSync(process.execPath, ['--import', preload, CLI, 'copado', 'headers'], { cwd, env, encoding: 'utf8' });
  assert.equal(tty.status, 0, tty.stderr);
  for (const out of [tty.stdout, tty.stderr]) {
    assert.ok(!out.includes(FAKE.COPADO_AI_PAT), 'token not printed');
    assert.ok(!out.includes(FAKE.COPADO_AI_ORG_ID), 'org id not printed');
  }
  assert.match(tty.stdout, /X-Authorization: \*\*\*\*wxyz/);
  assert.match(tty.stdout, /X-Organization-Id: \*\*\*\*FAKE/);
  assert.match(tty.stdout, /meant for Claude Code/);
  assert.equal(copadoHeadersSummary({ url: 'u', pat: FAKE.COPADO_AI_PAT, orgId: FAKE.COPADO_AI_ORG_ID }).includes(FAKE.COPADO_AI_PAT), false);
});

test('init --copado-ai copies the placeholder example with mode 600; placeholders are not credentials', async () => {
  const { initRepo } = await import('../src/init.ts');
  const { loadCopadoAiConfig } = await import('../src/copado/mcpClient.ts');
  const { mkdirSync, readFileSync, statSync } = await import('node:fs');
  const repo = tmp();
  mkdirSync(path.join(repo, '.git'));
  const r = initRepo(repo, { agentia: false, copadoAi: true, copadoRegion: 'eu' });
  const env = path.join(repo, '.fleet', 'copado-ai.env');
  assert.equal(r.copadoAiEnv, env);
  assert.equal(statSync(env).mode & 0o777, 0o600);
  const text = readFileSync(env, 'utf8');
  assert.match(text, /^COPADO_AI_PAT=<your-copado-ai-personal-access-token>$/m);
  assert.match(text, /^COPADO_AI_REGION=eu$/m);
  assert.match(loadCopadoAiConfig({}, repo).reason ?? '', /not configured/);
});
