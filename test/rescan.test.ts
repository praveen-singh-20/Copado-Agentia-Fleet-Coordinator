// Tests for the Armis re-scan fixes (see SECURITY.md, "Re-scan").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TaskInput } from '../src/core/types.ts';
import { schedule } from '../src/coordinator/planner.ts';
import { createFleet } from '../src/core/fleet.ts';
import { startRun } from '../src/app.ts';
import { loadFromGit } from '../src/sources/gitSource.ts';
import { fleetTools, handleMessage } from '../src/mcp/server.ts';
import { MAX_STORIES, checkStoryCount } from '../src/security.ts';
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
