// Small input, path and log helpers shared by the CLI, the MCP server, the web UI,
// the Git source, the audit log and the report renderers.
//   safeResolve       keep a user-supplied path inside a root folder (CWE-22, CWE-73)
//   valid*            allow-list checks for story ids, run ids and branch names (CWE-20)
//   checkRefFormat    `git check-ref-format --branch`, run without a shell
//   logSafe           strip CR/LF and control characters and cap length (CWE-117)
//   escapeHtml        & < > " ' for HTML output
//   mask / redact     never show a secret in full (CWE-522)
//   MAX_STORIES       most stories one run may simulate together (CWE-770)
//   guardedTarget /   delete a folder only when it is strictly inside an allowed root,
//   removeDir         is not /, the home folder or the repo, and carries our marker (CWE-22)

import { existsSync, lstatSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './adapters/exec.ts';

/**
 * Resolve `p` against `root` and make sure the result stays inside `root`.
 * Throws when the path escapes (via `..`, an absolute path elsewhere, or a different drive).
 */
export function safeResolve(root: string, p: string): string {
  if (typeof p !== 'string' || !p.trim()) throw new Error('A path is required');
  if (p.includes('\0')) throw new Error(`Invalid path: ${logSafe(p)}`);
  const base = path.resolve(root);
  const resolved = path.resolve(base, p);
  const rel = path.relative(base, resolved);
  if (rel === '') return resolved;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Path ${logSafe(p)} is outside ${logSafe(base)}`);
  }
  return resolved;
}

/** True when `p` resolves inside `root` (no throw). */
export function isInside(root: string, p: string): boolean {
  try {
    safeResolve(root, p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Most stories one run may simulate together. The planner compares every pair of stories
 * (O(n²)), so the list is capped wherever stories come in and again in the planner itself.
 */
export const MAX_STORIES = 200;

/** Throw a clear error when a story list is longer than MAX_STORIES. */
export function checkStoryCount(n: number, where = 'this run'): void {
  if (!Number.isFinite(n) || n > MAX_STORIES) {
    throw new Error(`Too many stories in ${where}: ${n}. The fleet simulates at most ${MAX_STORIES} stories together; split them into smaller batches (for example by release or team).`);
  }
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

function checkId(kind: string, v: unknown): string {
  if (typeof v !== 'string' || !ID.test(v) || v.includes('..')) throw new Error(`Invalid ${kind}: ${logSafe(String(v), 80)}`);
  return v;
}

/** Copado story names (US-0000101) or any short id made of letters, digits, `.`, `_`, `-`. */
export const validStoryId = (v: unknown): string => checkId('story id', v);
/** Fleet run ids (run-20260101120000-ab12). */
export const validRunId = (v: unknown): string => checkId('run id', v);
/** Copado record ids or names (promotion ids, P-123). */
export const validRecordId = (v: unknown): string => checkId('id', v);

/**
 * Branch or ref names such as `main`, `origin/main`, `feature/US-0000101` or a commit sha.
 * Allow-list only; call `checkRefFormat` as well before giving it to git.
 */
export function validBranch(v: unknown): string {
  const s = typeof v === 'string' ? v : '';
  const ok =
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(s) &&
    !s.includes('..') &&
    !s.includes('//') &&
    !s.endsWith('/') &&
    !s.endsWith('.') &&
    !s.endsWith('.lock') &&
    !s.split('/').some((part) => part.startsWith('.'));
  if (!ok) throw new Error(`Invalid branch name: ${logSafe(String(v), 120)}`);
  return s;
}

/** `git check-ref-format --branch <name>`; throws when git rejects it. */
export async function checkRefFormat(name: string): Promise<string> {
  validBranch(name);
  const r = await run('git', ['check-ref-format', '--branch', name], { timeoutMs: 15_000 });
  if (r.code !== 0) throw new Error(`Invalid branch name: ${logSafe(name, 120)}`);
  return name;
}

/** validBranch + checkRefFormat. */
export async function validRef(v: unknown): Promise<string> {
  return checkRefFormat(validBranch(v));
}

/** Remove CR, LF and other control characters (incl. ANSI escapes) and cap the length. */
export function logSafe(s: unknown, max = 500): string {
  const text = String(s ?? '')
    // ANSI/VT escape sequences first, then any remaining control characters.
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

/** Recursively apply logSafe to every string in a JSON-like value. */
export function logSafeDeep<T>(v: T, max = 2000): T {
  if (typeof v === 'string') return logSafe(v, max) as T;
  if (Array.isArray(v)) return v.map((x) => logSafeDeep(x, max)) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[logSafe(k, 200)] = logSafeDeep(x, max);
    return out as T;
  }
  return v;
}

/** Escape text for HTML (and Markdown that may be rendered as HTML). */
export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** `****abcd`: at most the last 4 characters, and none when the value is short. */
export function mask(secret: string | undefined): string {
  if (!secret) return '(not set)';
  return secret.length >= 12 ? `****${secret.slice(-4)}` : '****';
}

/** Replace every occurrence of each secret in `text` with its masked form. */
export function redact(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join(mask(s));
  return out;
}

/**
 * `--work-dir`: inside the current folder, or the `.fleet` folder of a Git repository
 * (that is what `fleet init` writes into .mcp.json).
 */
export function safeWorkDir(cwd: string, workDir: string): string {
  if (isInside(cwd, workDir)) return safeResolve(cwd, workDir);
  const abs = path.resolve(cwd, workDir);
  if (path.basename(abs) === '.fleet' && existsSync(path.join(path.dirname(abs), '.git'))) return abs;
  throw new Error(`--work-dir ${logSafe(workDir)} must be inside ${logSafe(cwd)} or be the .fleet folder of a Git repository`);
}

// ---------- Guarded deletes (CWE-22) ----------

/** This repository's root folder (src/..). Never deleted, never a delete target's child. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Marker file the sample-repo script writes into every folder it creates. */
export const SAMPLE_MARKER = '.fleet-sample';

/** Real path of `p`, following symlinks in the part that exists (so /var and /private/var agree). */
function realish(p: string): string {
  const abs = path.resolve(p);
  let head = abs;
  const tail: string[] = [];
  while (!existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) break;
    tail.unshift(path.basename(head));
    head = up;
  }
  return path.join(realpathSync(head), ...tail);
}

/** True when `a` is `b` or contains it. */
const covers = (a: string, b: string) => a === b || !path.relative(a, b).startsWith('..') && !path.isAbsolute(path.relative(a, b));

/**
 * Resolve `target` and allow it only when it is strictly inside `root` (not `root` itself).
 * Refuses the filesystem root, the home folder, this repository and any folder containing them.
 */
export function guardedTarget(root: string, target: string): string {
  if (typeof target !== 'string' || !target.trim() || target.includes('\0')) throw new Error('A target folder is required');
  const base = realish(root);
  const dir = realish(path.resolve(target));
  for (const vital of [path.parse(dir).root, realish(homedir()), realish(REPO_ROOT)]) {
    if (covers(dir, vital)) throw new Error(`Refusing to use ${logSafe(target)}: it is or contains ${logSafe(vital)}`);
  }
  const rel = path.relative(base, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing to use ${logSafe(target)}: the folder must be inside ${logSafe(base)}`);
  }
  return dir;
}

/**
 * Delete a folder the fleet created, and nothing else:
 *   - it must be strictly inside `root` (see guardedTarget) and not a symlink;
 *   - with `marker`, the folder must contain that marker file;
 *   - with `prefix`, the folder's name must start with it (temp folders from mkdtemp).
 * A missing folder is a no-op.
 */
export function removeDir(dir: string, guard: { root: string; marker?: string; prefix?: string }): void {
  if (!guard.marker && !guard.prefix) throw new Error('removeDir needs a marker or a prefix');
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    return;
  }
  const abs = guardedTarget(guard.root, dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`Refusing to delete ${logSafe(dir)}: not a plain folder`);
  if (guard.prefix && !path.basename(abs).startsWith(guard.prefix)) throw new Error(`Refusing to delete ${logSafe(dir)}: not a ${guard.prefix}* folder`);
  if (guard.marker && !existsSync(path.join(abs, guard.marker))) {
    throw new Error(`Refusing to delete ${logSafe(dir)}: it has no ${guard.marker} marker, so this tool did not create it. Remove it yourself or pick another folder.`);
  }
  rmSync(abs, { recursive: true, force: true });
}
