# Agentia Fleet Coordinator + Simulation Engine

Before Copado promotes anything, the fleet takes **every in-flight user story together**, builds the org as it would look after all of them, and tells you:

- what breaks,
- which stories collide, and
- the order to promote them in.

After a person approves that exact plan, it drives the stories through Copado with the Agentia CLI, wave by wave.

**Copado Agentia does the real work at every stage:**

- **Stories:** the in-flight stories come from Copado.
- **AI review:** five Copado AI agents review the batch.
- **Dependencies:** Copado's dependency analyzer checks each story branch.
- **Delivery:** Copado runs quality gates, back-promotion sync, validation and deployment.
- **Conflicts:** promotion conflicts are resolved through Copado.

Third-party AI (Claude Code, Codex, Cursor, Copilot) is optional, for fallback and second opinions.

| Doc | What's in it |
|---|---|
| [SETUP_GUIDE.md](SETUP_GUIDE.md) | Step-by-step setup: clone, sample check, your Salesforce repo, Copado AI key and org id or Agentia CLI, Fleet Control |
| [USER_GUIDE.md](USER_GUIDE.md) | End-to-end use: simulate, read results in Fleet Control, fix, approve, validate and deploy through Copado |
| [docs/AGENTIA.md](docs/AGENTIA.md) | Every Agentia command the fleet uses, at which stage, and why |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, design decisions, simulation rules |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | Each agent/tool, how it is invoked, sources |
| [docs/COPADO_AI.md](docs/COPADO_AI.md) | **Copado AI MCP server** (your "Claude MCP access"): Org Intelligence in Claude Code; stories + approved deployment without the Agentia CLI |

## What's built

| Phase | What | State |
|---|---|---|
| 1 Core | Registry/router, planner, simulation, explainable risk, approval, hash-chained audit | ✅ tested |
| 2 Real metadata | XML parser, SFDX importer (fields, validation rules, flows, Apex, triggers, profiles, permission sets, reports, dashboards), overlay file, branch diff → change ops, Git loader | ✅ tested |
| 3 Agentia everywhere | Copado stories, 5 Copado AI agents, dependency analyzer, delivery loop, conflicts, RCA, doctor | ✅ tested against a CLI **stub**; not yet run against a real Copado org |
| 4 Web UI | Local page: verdict, strip board, findings, before/after, blast-radius graph, risk, commands, approve | ✅ tested |
| 3b Copado AI MCP | AI Context Hub MCP client: stories, promote → deploy after approval; `copado-ai` server for Claude Code with write tools denied | ✅ tested against an MCP **stub**; argument names read from Copado's schemas at runtime |
| 5 Agent surfaces | MCP server (no approve tool), Agent Skill, AGENTS.md rules, Agentia plugin | MCP + skill ✅ tested; plugin **compiles** against Copado's public plugin SDK, not yet run inside the Agentia CLI |
| 6 Docs | This README, reference docs, sample repos | ✅ |

`npm test`: 69 tests, no runtime dependencies.

## Hackathon fit

The official judging criteria weren't public when this was written. These are the themes earlier Copado hackathons and entrants' write-ups point to.

| Theme | How this entry answers it |
|---|---|
| **Uses Agentia heavily** | Agentia handles every action in Copado (stories, quality gates, back-promotion sync, validation, deployment, conflicts) and every AI answer through its five agents (Plan, Build, Test, Release, Operate). In VS Code, Claude Code drives Copado through **Agentia's own MCP server**. See docs/AGENTIA.md |
| **Innovation** | Simulates *all in-flight stories together* and forecasts collisions down to single permission entries. It catches breakage that only appears when stories combine, which per-story review, code review and single-story conflict tools can't see |
| **Business value** | Fewer failed UAT and production deployments, fewer manual merge fixes, a correct promotion and back-promotion order, and an evidence trail for release managers and auditors |
| **Governance and safety** | The engine's decisions are deterministic and explainable. AI findings are labeled and can't override rules. Human approval is tied to the exact plan; the MCP server has no approve tool; writes are never retried; mocks are labeled. Tamper-evident audit |
| **Extensibility** | Agents plug in by capability (Copado AI, Claude Code, Codex, Cursor, Copilot). Ships an MCP server, an Agent Skill, AGENTS.md rules and an Agentia CLI plugin |

**Next steps after the hackathon:** an MCP-based connection from the fleet to Agentia (once Copado publishes the tool names), more metadata types, and data-volume checks.

## Get the code

You need **Node.js 22.18 or newer** and **git**. Nothing else is required to simulate; the Agentia CLI and Copado AI are optional (see below).

```bash
git clone https://github.com/praveen-singh-20/Copado-Agentia-Fleet-Coordinator.git
cd Copado-Agentia-Fleet-Coordinator
npm test                       # 69 tests; no npm install needed (Node runs the TypeScript directly)
npm link                       # optional: puts a `fleet` command on your PATH
```

Without `npm link`, use `node <path-to-clone>/bin/fleet.js` wherever this README says `fleet`. Run `npm install` only if you want `npm run typecheck`.

## Use it on your own repository (works before Agentia is set up)

Run these in your Salesforce repo, on a clean working tree, with the `fleet` command from [Get the code](#get-the-code):

```bash
fleet init . --copado-ai                       # MCP config, skill, rules for Claude Code (add --no-agentia until Agentia works)
#   then replace the <placeholders> in .fleet/copado-ai.env (Copado AI key + org id) and run: fleet doctor
fleet scenario seed .                          # writes the sample baseline into force-app + fleet.overlay.json
sf project deploy start --source-dir force-app --target-org <each pipeline org>
git add -A && git commit -m "Fleet sample baseline" && git push   # then merge into every environment branch
fleet scenario stories . --base <dev branch> --ids <5 Copado story IDs, in order>
git push origin feature/US-…                   # the five story branches
fleet run --git . --base <dev branch> --stories <the 5 IDs>   # → REVISE
fleet ui                                       # open the printed http://127.0.0.1:4600/?token=… URL
```

`--variant revised` creates the fixed versions of the branches (→ APPLY).

`fleet init` writes `.mcp.json`, the skill, `.claude/settings.json`, the rules in `CLAUDE.md` / `AGENTS.md`, and adds `.fleet/` to your `.gitignore`. With `--copado-ai` it also creates `.fleet/copado-ai.env` (mode 600) from the placeholder template; until you replace the `<…>` values, Copado AI counts as not configured. Runs, approvals and the audit log go to `.fleet/` in the folder you run `fleet` from.

**Without Agentia**, everything in the fleet works except the Copado actions:

| Works now | Works now with Copado AI MCP (`--copado-ai`) | Waits for Agentia |
|---|---|---|
| Simulation, collision forecast, risk, findings, promotion plan, approval, audit, UI, MCP in Claude Code, execution preview | Stories from Copado (`--from-copado-ai`); Org Intelligence and Copado reads inside Claude Code; approved promote + deploy (`fleet execute --live --deploy`) | Validate-only (`fleet execute --live`), back-promotion sync, local gates, `--copado-impact`, Agentia AI agents (`--ai` falls back to the Claude Code CLI), `fleet conflicts` |

Anything with no real agent shows `MOCK`. See [docs/COPADO_AI.md](docs/COPADO_AI.md).

## Quick start (no Copado needed)

From the cloned folder:

```bash
npm run sample:repos           # creates demo/acme-org (+ -revised): main + 5 story branches
npm run sample:git             # five stories from Git → REVISE
npm run sample:git-revised     # fixed stories → APPLY
node src/cli.ts ui             # prints http://127.0.0.1:4600/?token=… (open that exact URL)
```

Approval is always done by a person. Copy the run ID that `sample:git-revised` prints and run:

```bash
node src/cli.ts approve <runId> --by "Your Name"
node src/cli.ts execute <runId>          # dry-run: the exact Agentia commands
node src/cli.ts audit --verify
```

## With Copado (your credentials)

```bash
npm install -g @copado/agentia-cli@beta
agentia setup                                   # CI/CD + AI auth, project defaults
fleet doctor                                    # checks Agentia, health check, AI quota

cd <your Salesforce repo>                       # Source Format pipeline
fleet run --git . --base origin/main --from-copado --copado-impact --ai
fleet approve <runId> --by "Your Name" [--allow-deploy]
fleet execute <runId> --live                    # validate each story through Copado
fleet execute <runId> --live --deploy           # deploy to the next environment (needs --allow-deploy)
fleet conflicts <runId> --promotion <P-id> --apply
```

**Branch naming.** Story branches are read as `feature/<story>`, which is Agentia's local flow. Use `--branch-pattern` (it must contain `{story}`) for anything else. `--base` takes a branch name (`main`, `origin/main`) or a commit sha, not expressions such as `HEAD~1`.

**Files.** With `fleet run <stories.json> --snapshot …` and `fleet import`, the files must be inside the folder you run `fleet` from.

**Overlay file.** Things that aren't Salesforce metadata go in `fleet.overlay.json` at the repo root: integrations, report audiences, PII tags. `demo/acme-org/fleet.overlay.json` (after `npm run sample:repos`) is an example.

## Commands

| Command | What it does |
|---|---|
| `fleet run --git <repo> --base <ref> [--stories …] [--from-copado] [--copado-impact] [--ai] [--second-opinion]` | Simulate story branches together |
| `fleet run <stories.json> --snapshot <file or force-app>` | Simulate hand-written stories |
| `fleet show / runs / compare <a> <b>` | Read runs; compare before and after a revision |
| `fleet approve <run> --by "<name>" [--accept-risk] [--allow-deploy]` | Human approval of the exact plan |
| `fleet execute <run> [--live] [--deploy] [--evidence] [--publish] [--no-gates]` | Governed delivery through Agentia |
| `fleet conflicts <run> --promotion <id> [--apply]` | Forecast-guided conflict resolution |
| `fleet import <folder> [--out f.json]` | Snapshot of a Salesforce project |
| `fleet agents`, `fleet doctor`, `fleet audit [--verify]` | Fleet, environment, audit trail |
| `fleet ui [--port]` | Fleet Control web UI on 127.0.0.1; open the `?token=…` URL it prints |
| `fleet mcp` | MCP server for Claude Code / Cursor (read-only tools, no approve) |
| `fleet init [<repo>] [--no-agentia] [--copado-ai [--copado-region us\|eu\|au\|sg]]` | Wire a repo for Claude Code / Cursor (MCP config, skill, rules, `.gitignore`) |
| `fleet scenario seed [<repo>]`, `fleet scenario stories [<repo>] --base <branch> --ids …` | Sample baseline metadata and five story branches in your own repo |
| `fleet copado tools \| stories` | What the Copado AI MCP server exposes; its in-flight user stories |
| `fleet copado headers` | Used by Claude Code's `headersHelper`; on a terminal it only shows masked values |

**Global flags:**

| Flag | Effect |
|---|---|
| `--work-dir` | Where runs are stored (default `.fleet`). Must be inside the current folder, or a Git repository's `.fleet` folder |
| `--offline` | Never use agents that send data off this machine |
| `--deny <ids>` | Exclude specific agents |
| `--local-only` | Use only the built-in agents |
| `--json` | Machine-readable output |

## Coding agents (Claude Code, Cursor)

`fleet init` (see [Use it on your own repository](#use-it-on-your-own-repository-works-before-agentia-is-set-up)) does all of this for Claude Code. To do it by hand, or for Cursor:

1. Merge `skills/mcp.example.json` into `.mcp.json` (Claude Code) or `.cursor/mcp.json`. That gives the agent both Agentia's tools and the fleet's.
2. Copy `skills/fleet-coordinator/` into `.claude/skills/` or `.cursor/skills/`.
3. Paste `skills/AGENTS.fleet.md` into `AGENTS.md`, outside Agentia's managed markers.

The MCP server has **no approve, live-execute, deploy or conflict-resolve tool**. Those stay with a person.

## Agentia plugin

`agentia-plugin/` adds `agentia fleet check`, which simulates the active story with all in-flight stories. See its README. It compiles against Copado's public plugin SDK (`npm ci && npm run build` in `agentia-plugin/`) but hasn't been run inside the Agentia CLI yet.

## Security

- **Credentials stay local.** `.fleet/copado-ai.env.example` is the only committed credentials file and holds placeholders only. `fleet init --copado-ai` copies it to `.fleet/copado-ai.env` (git-ignored, file mode 600); put your real Copado AI key and org id there. `.gitignore` ignores `.fleet/*` except the example. `fleet copado headers` prints the full headers only when piped to Claude Code's `headersHelper`; on a terminal it shows `****abcd`. Error messages mask the key and the org id.
- **Fleet Control needs a token.** `fleet ui` prints `http://127.0.0.1:4600/?token=…`. Open that exact URL: the page keeps the token in memory, removes it from the address bar and sends it as `X-Fleet-Token` on every API call. Set `FLEET_UI_TOKEN` for a fixed token; otherwise each start creates a new random one.
- **Local only.** The UI listens on 127.0.0.1 only and rejects any `Host` other than `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding). Request bodies are capped at 1 MB.
- **Checked input.** Story ids, run ids and branch names are allow-listed (and checked with `git check-ref-format`); story, snapshot and run files must stay inside the working folder; git runs without a shell; story titles and commit subjects are stripped of control characters before they reach logs and reports.
- **Bounded work.** One run simulates at most 200 stories (`MAX_STORIES`); larger lists are refused up front with a message to split them. Agents are retried at most 3 times, and agents that write or deploy are never retried.
- **Safe sample folders.** `scripts/make-sample-repo.ts` only creates folders inside `demo/` and only deletes a folder it made itself (it carries a `.fleet-sample` marker).
- **Approval is human-only.** No MCP tool or agent can approve, deploy or resolve conflicts. A person runs `fleet approve`, and live delivery goes through `fleet execute <runId> --live`.

See [SECURITY.md](SECURITY.md) for the security scan findings and how each was fixed.

## Project structure

```
bin/fleet.js                      `fleet` launcher (npm link)
src/
  cli.ts  app.ts                  CLI; shared entry points for CLI, MCP and UI
  security.ts                     path, id, branch, log and secret helpers
  core/                           contracts (types.ts), fleet wiring (fleet.ts)
  registry/registry.ts            capability routing, retries, fallback, second opinions
  coordinator/                    workflow, approval, execution, conflicts, planner, pool
  graph/ simulation/ risk/        metadata state + blast radius, simulation rules, risk
  importer/ xml/ sources/         SFDX import, branch diff, git reader, Copado story source
  agentia/client.ts               every Agentia CLI command in one place
  ai/contracts.ts                 JSON contracts for the 5 AI capabilities
  adapters/                       local agents; Agentia, third-party AI, mock adapters
  copado/mcpClient.ts             Copado AI (AI Context Hub) MCP client
  mcp/ ui/ report/ audit/
.fleet/copado-ai.env.example      placeholder credentials template (the real file is git-ignored)
scripts/make-sample-repo.ts       sample Salesforce repo with 5 story branches
agentia-plugin/                   oclif plugin for the Agentia CLI
skills/                           Agent Skill, AGENTS.md section, MCP config
fixtures/  test/  docs/  SECURITY.md
```

## Common errors

| Error | Fix |
|---|---|
| `Unexpected token ':'` / `ERR_UNKNOWN_FILE_EXTENSION ".ts"` | Node older than 22.18. Upgrade |
| `Base ref "origin/main" not found` | `git fetch`, or pass `--base main` |
| `no branch feature/US-…` | Story not started locally, or a different naming. Use `--branch-pattern` |
| `agentia … exited 1: … clean tracked tree` | Commit or stash before `--live` |
| `does not allow deployment` | Approve again with `--allow-deploy` |
| `The plan changed after approval` | Run again, approve again |
| Execution shows `MOCK` | Agentia CLI not found. Nothing was sent to Copado |
| `npm run typecheck` fails | `npm install` once (TypeScript is only needed for type checking) |
| `fleet: command not found` | Run `npm link` in the cloned folder, or use `node <clone>/bin/fleet.js` |
| `Invalid branch name` / `Invalid story id` | Use a plain branch name or commit sha for `--base`; story ids are letters, digits, `.`, `_`, `-` |
| `Path … is outside …` | Run `fleet` from the folder that contains the stories and snapshot files, or copy them there |
| `--work-dir … must be inside …` | Use a folder under the current one, or the `.fleet` folder of a Git repository |
| `Copado AI MCP not configured` | Replace the `<…>` placeholders in `.fleet/copado-ai.env` (or set `COPADO_AI_PAT` / `COPADO_AI_ORG_ID`) |
| Fleet Control shows `Not authorised` (401) | Open the exact `?token=…` URL that `fleet ui` printed; the token changes on each start unless `FLEET_UI_TOKEN` is set |
