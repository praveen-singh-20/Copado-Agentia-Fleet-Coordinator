# Security

This file lists the findings from the Armis security scan of this repository and how each one was fixed. The tests are in `test/security.test.ts`.

## Findings and fixes

| # | Finding | Where | Fix |
|---|---|---|---|
| 1 | **Credentials printed in clear text** (CWE-522) | `src/cli.ts`, `fleet copado headers` | The command prints the JSON headers only when stdout is piped, which is how Claude Code's `headersHelper` runs it. On a terminal it prints a masked summary (`X-Authorization: ****abcd`, org id masked the same way) and a note that the command is meant for Claude Code. Copado AI error messages and the CLI's error output mask the key, org id and workspace id. A placeholder-only `.fleet/copado-ai.env.example` is committed, and `.gitignore` ignores `.fleet/*` except that file. `fleet init --copado-ai` copies the example to `.fleet/copado-ai.env` with mode 600, and `<...>` placeholders count as "not configured". |
| 2 | **Missing authentication on the local web UI** (CWE-306) | `src/ui/server.ts`, `src/ui/page.html` | `fleet ui` uses `FLEET_UI_TOKEN` or a random `crypto.randomBytes(24)` base64url token and prints `http://127.0.0.1:<port>/?token=…`. Every `/api` request (GET and POST) must send `X-Fleet-Token`, which is compared with `crypto.timingSafeEqual`; otherwise the server returns 401. The `X-Fleet: 1` and JSON checks on POSTs stay. Requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` get 421, which blocks DNS rebinding. The page reads the token from the URL once, keeps it in memory, removes it from the address bar with `history.replaceState` and sends it on every fetch. Responses set `Referrer-Policy: no-referrer`. |
| 3 | **Uncontrolled resource consumption** (CWE-770) | `src/ui/server.ts` | Request bodies are capped at 1 MB, checked against `Content-Length` and while streaming. Larger bodies get 413. |
| 4 | **Vulnerable dependency (minimatch)** | `agentia-plugin/package.json` | `"overrides": { "minimatch": "^11.0.1" }`, and the lockfile was refreshed with `npm install --package-lock-only`. minimatch now resolves to 11.0.12, and `npm audit` reports 0 vulnerabilities. |
| 5 | **Path traversal / external control of file names** (CWE-22, CWE-73) | `src/cli.ts`, `src/app.ts`, `src/coordinator/coordinator.ts`, `src/mcp/server.ts`, `src/ui/server.ts` | `safeResolve(root, p)` in `src/security.ts` resolves a path and throws if it leaves `root`. It is used for `--snapshot`, story files, `fleet import` and `--out`, and run folders (`<workDir>/runs/<runId>`). `--work-dir` must be inside the current folder or be a Git repository's `.fleet` folder, which is what `fleet init` writes. `--repo` may name any existing Git repository. |
| 6 | **Improper input validation** (CWE-20) | `src/sources/gitSource.ts`, `src/scenario/scenario.ts`, `src/importer/git.ts`, `src/mcp/server.ts` | Story, run and promotion ids are checked against an allow-list (`^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$`, no `..`). Branch names and `--base` go through an allow-list and then `git check-ref-format --branch`. git always runs through `spawn` with an argument array, never a shell, and `rev-parse` and `merge-base` use `--end-of-options`. MCP tool handlers validate `repo` (must be a Git repository), `base`, `stories`, run ids and `limit`. |
| 7 | **Log injection** (CWE-117) | `src/audit/auditLog.ts`, `src/report/render.ts`, `src/sources/gitSource.ts`, `src/cli.ts` | `logSafe` removes CR/LF, ANSI escapes and other control characters and caps length. It is applied to story titles, commit subjects, batch names, approver names and notes, every string in the audit log, and console output. Markdown reports also HTML-escape `& < > " '`, and the Fleet Control page already escapes everything it renders. |

## Re-scan

A second Armis scan of `main` reported three more findings. All three are fixed, and `test/rescan.test.ts` covers them.

| # | Finding | Where | Fix |
|---|---|---|---|
| R1 | **Unbounded input to the scheduler** (CWE-770, HIGH) | `src/coordinator/planner.ts`, `schedule()` | The scheduler compares every pair of stories (O(n²)). `MAX_STORIES = 200` lives in `src/security.ts`, and `schedule()` checks it first, before any loop. The same check (`checkStoryCount`) runs early, with a clear message, wherever stories come in: `fleet run --stories`, stories files (CLI, `fleet_simulate_file`, web UI), the MCP tool handlers, the coordinator, the Git source, and the story lists from Copado (`agentia cicd work list`) and Copado AI (`copado_cicd_list_user_stories`, which is also asked for at most 200). A list of 201 stories is refused at each of these. |
| R2 | **Path traversal in a recursive delete** (CWE-22, HIGH) | `scripts/make-sample-repo.ts` | The script deleted whatever folder was named on the command line. The target must now be strictly inside `<repo>/demo/`, compared by real path so a symlink can't lead outside. `/`, the home folder, the repo, `demo/` itself and any folder that contains one of them are refused. The script writes a `.fleet-sample` marker (excluded from the sample repo's Git history) into each folder it creates, and only replaces a folder that has the marker. The same guard (`guardedTarget` and `removeDir` in `src/security.ts`) covers the other recursive deletes in `src/`: temporary folders in `src/importer/git.ts` and `src/adapters/externalAgents.ts` must be inside the OS temp folder and carry the fleet's `fleet-ref-` or `fleet-wt-` prefix. Single-file deletes in the sample script and `src/scenario/scenario.ts` go through `safeResolve`. `npm run sample:repos` now writes to `demo/acme-org` (git-ignored). |
| R3 | **Unbounded retries** (CWE-770, MEDIUM) | `src/registry/registry.ts`, `invoke()` | `retries` is clamped to an integer from 0 to `MAX_RETRIES = 3`; NaN, non-numbers and negative values become 0. Agents that write or deploy are still tried once, and a failed real write still never falls back to another agent. |

## Demo video kit

The demo video kit (`video/`: `capture.py`, `build.py`) is not part of this repository. Wherever it is kept, it must open Fleet Control with the tokened URL that `fleet ui` prints (`http://127.0.0.1:<port>/?token=…`), or start the UI with a known `FLEET_UI_TOKEN` and build that URL. Without the token, every API call returns 401 and the page shows no runs. Any script in that kit that creates and deletes demo folders (for example `make-demo-repo.ts` or `setup-demo-workspace.ts`) should use `guardedTarget` and `removeDir` from `src/security.ts` the same way `scripts/make-sample-repo.ts` does.

## Unchanged by design

- Approval is human-only. No MCP tool approves, deploys or resolves conflicts. Live delivery runs through `fleet execute <runId> --live`, which a person starts.
- The web UI binds to 127.0.0.1 only.

## Reporting a vulnerability

Please open a private security advisory on this GitHub repository rather than a public issue.
