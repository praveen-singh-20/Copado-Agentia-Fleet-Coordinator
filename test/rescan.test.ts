// Tests for the Armis re-scan fixes (see SECURITY.md, "Re-scan").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentAdapter, AgentDescriptor, AgentResult, ExecutionContext, TaskInput } from '../src/core/types.ts';
import { AgentRegistry, MAX_RETRIES, clampRetries } from '../src/registry/registry.ts';
import { schedule } from '../src/coordinator/planner.ts';
import { createFleet } from '../src/core/fleet.ts';
import { startRun } from '../src/app.ts';
import { loadFromGit } from '../src/sources/gitSource.ts';
import { fleetTools, handleMessage } from '../src/mcp/server.ts';
import { MAX_STORIES, REPO_ROOT, SAMPLE_MARKER, checkStoryCount, removeDir } from '../src/security.ts';
import { DEMO_ROOT, makeSampleRepo } from '../scripts/make-sample-repo.ts';
import { sampleRepo, snapshot, tmp } from './helpers.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(root, 'src', 'cli.ts');
const ids = (n: number) => Array.from({ length: n }, (_, i) => `US-${String(i + 1).padStart(7, '0')}`);
const tasks = (n: number): TaskInput[] => ids(n).map((id) => ({ id, title: id, changes: [] }));
const TOO_MANY = new RegExp(`Too many stories .*${MAX_STORIES + 1}.*at most ${MAX_STORIES}`);

// ---------- CWE-770: planner input limit ----------

test('MAX_STORIES is 200; schedule() refuses 201 stories before any work and accepts 200', () => {
  assert.equal(MAX_STORIES, 200);
  assert.throws(() => schedule(tasks(201)), TOO_MANY);
  assert.equal(schedule(tasks(200)).waves.flatMap((w) => w.tasks).length, 200);
  assert.doesNotThrow(() => checkStoryCount(200));
  assert.throws(() => checkStoryCount(Number.NaN), /Too many stories/);
});

test('201 stories fail early at every entry point with a friendly message', async () => {
  // Coordinator
  const fleet = createFleet({ workDir: tmp(), localOnly: true });
  await assert.rejects(fleet.run({ name: 'big', tasks: tasks(201) }, snapshot()), TOO_MANY);

  // Stories file (CLI `fleet run <file>`, MCP fleet_simulate_file, web UI)
  const dir = tmp();
  writeFileSync(path.join(dir, 'big.json'), JSON.stringify({ name: 'big', tasks: tasks(201) }));
  copyFileSync(path.join(root, 'fixtures', 'snapshot.json'), path.join(dir, 'snapshot.json'));
  await assert.rejects(startRun(fleet, { stories: 'big.json', snapshot: 'snapshot.json', root: dir }), TOO_MANY);

  // Git source (also used by --from-copado and --from-copado-ai)
  const repo = sampleRepo();
  await assert.rejects(loadFromGit({ repo, base: 'main', stories: ids(201) }), TOO_MANY);

  // MCP tool handler
  const tools = fleetTools(createFleet({ workDir: tmp(), localOnly: true }));
  const res = (await handleMessage(tools, { id: 1, method: 'tools/call', params: { name: 'fleet_simulate_branches', arguments: { repo, base: 'main', stories: ids(201) } } }))!.result as { isError?: boolean; content: { text: string }[] };
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, TOO_MANY);

  // CLI
  const cli = spawnSync(process.execPath, [CLI, 'run', '--git', repo, '--base', 'main', '--stories', ids(201).join(','), '--local-only', '--work-dir', path.join(repo, '.fleet')], { cwd: repo, encoding: 'utf8' });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr + cli.stdout, TOO_MANY);
});

// ---------- CWE-22: guarded deletes in scripts/make-sample-repo.ts and src/ ----------

test('make-sample-repo refuses /, the home folder, the repo, demo/ itself and anything outside demo/', () => {
  assert.equal(DEMO_ROOT, path.join(REPO_ROOT, 'demo'));
  const outside = path.join(tmp(), 'victim');
  for (const bad of ['/', homedir(), REPO_ROOT, path.join(REPO_ROOT, 'src'), DEMO_ROOT, path.join(DEMO_ROOT, '..', 'x'), path.join(DEMO_ROOT, '..', '..'), outside]) {
    assert.throws(() => makeSampleRepo(bad), /Refusing/, bad);
  }
  assert.equal(existsSync(outside), false);

  // A symlink inside the allowed root that points elsewhere is followed and refused.
  const root = tmp();
  const elsewhere = tmp();
  writeFileSync(path.join(elsewhere, 'keep.txt'), 'keep');
  symlinkSync(elsewhere, path.join(root, 'link'));
  assert.throws(() => makeSampleRepo(path.join(root, 'link'), 'original', { root }), /Refusing/);
  assert.throws(() => makeSampleRepo(path.join(root, 'link', 'sub'), 'original', { root }), /Refusing/);
  assert.equal(readFileSync(path.join(elsewhere, 'keep.txt'), 'utf8'), 'keep');

  // The command line refuses too, and creates nothing.
  const cli = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'make-sample-repo.ts'), outside], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /must be inside .*demo/);
  assert.equal(existsSync(outside), false);
});

test('make-sample-repo deletes an existing folder only when it has the .fleet-sample marker', () => {
  const root = tmp();
  const mine = path.join(root, 'mine');
  mkdirSync(mine);
  writeFileSync(path.join(mine, 'notes.txt'), 'my work');
  assert.throws(() => makeSampleRepo(mine, 'original', { root }), /no \.fleet-sample marker/);
  assert.equal(readFileSync(path.join(mine, 'notes.txt'), 'utf8'), 'my work');

  // A folder the script made is marked, can be re-created, and the marker is never committed.
  const repo = makeSampleRepo(path.join(root, 'repo'), 'original', { root });
  assert.equal(existsSync(path.join(repo, SAMPLE_MARKER)), true);
  writeFileSync(path.join(repo, 'stale.txt'), 'x');
  makeSampleRepo(repo, 'revised', { root });
  assert.equal(existsSync(path.join(repo, 'stale.txt')), false);
  const git = (...a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' }).stdout;
  assert.doesNotMatch(git('ls-files'), /fleet-sample/);
  assert.equal(git('status', '--porcelain'), '');
});

test('removeDir: temp folders need the fleet prefix and must be inside the temp folder', () => {
  const plain = mkdtempSync(path.join(tmpdir(), 'not-fleet-'));
  assert.throws(() => removeDir(plain, { root: tmpdir(), prefix: 'fleet-ref-' }), /not a fleet-ref-\* folder/);
  assert.equal(existsSync(plain), true);
  assert.throws(() => removeDir(REPO_ROOT, { root: tmpdir(), prefix: 'fleet-ref-' }), /Refusing/);
  const ours = mkdtempSync(path.join(tmpdir(), 'fleet-ref-'));
  removeDir(ours, { root: tmpdir(), prefix: 'fleet-ref-' });
  assert.equal(existsSync(ours), false);
  assert.throws(() => removeDir(ours, { root: tmpdir() }), /marker or a prefix/);
});

// ---------- CWE-770: bounded retries in AgentRegistry.invoke ----------

function agent(id: string, opts: { fails?: boolean; write?: boolean; preference?: number } = {}): AgentAdapter & { calls: number } {
  const a = {
    descriptor: {
      id, name: id, provider: 'test', capabilities: ['architecture.review'], mechanism: 'in-process', inputSchema: 'any', outputSchema: 'any',
      permissions: { write: !!opts.write, deploy: false, network: false }, costTier: 'low', latencyTier: 'low', preference: opts.preference ?? 1,
    } as AgentDescriptor,
    calls: 0,
    async isAvailable() {
      return { ok: true };
    },
    async execute(): Promise<AgentResult> {
      a.calls++;
      return opts.fails ? { ok: false, evidence: 'none', error: 'boom' } : { ok: true, output: id, evidence: 'ai-opinion' };
    },
  };
  return a;
}
const ctx: ExecutionContext = { runId: 't', dryRun: true, log: () => {} };

test('invoke() clamps retries to an integer from 0 to MAX_RETRIES (3)', async () => {
  assert.equal(MAX_RETRIES, 3);
  for (const [given, attempts] of [[1e9, 4], [Infinity, 4], [3, 4], [2.7, 3], [1, 2], [0, 1], [-5, 1], [-Infinity, 1], [Number.NaN, 1], ['9' as unknown as number, 1]] as const) {
    const bad = agent('bad', { fails: true });
    const res = await new AgentRegistry().register(bad).invoke('architecture.review', {}, ctx, {}, given);
    assert.equal(res.result.ok, false);
    assert.equal(bad.calls, attempts, `retries=${String(given)}`);
  }
  assert.deepEqual([clampRetries(undefined), clampRetries(null), clampRetries(0.5)], [0, 0, 0]);
});

test('a failed write is still never retried and never falls back, whatever retries says', async () => {
  const writer = agent('writer', { fails: true, write: true, preference: 1 });
  const other = agent('other', { write: true, preference: 2 });
  const res = await new AgentRegistry().register(writer).register(other).invoke('architecture.review', {}, ctx, {}, 1e9);
  assert.equal(res.agent, 'writer');
  assert.equal(res.result.ok, false);
  assert.equal(writer.calls, 1);
  assert.equal(other.calls, 0);
});
