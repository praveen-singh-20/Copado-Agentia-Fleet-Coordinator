# User Guide

This guide shows how to use the Fleet Coordinator from start to finish: simulate in-flight Copado user stories together, read the result in Fleet Control, fix stories, approve the plan and promote through Copado.

Complete [SETUP_GUIDE.md](SETUP_GUIDE.md) first.

## Contents

1. [How it works](#1-how-it-works)
2. [Walkthrough with the sample data](#2-walkthrough-with-the-sample-data)
3. [Using Fleet Control (web UI)](#3-using-fleet-control-web-ui)
4. [End-to-end with your Copado stories](#4-end-to-end-with-your-copado-stories)
5. [Using the fleet from Claude Code](#5-using-the-fleet-from-claude-code)
6. [Command reference](#6-command-reference)
7. [Limits and rules](#7-limits-and-rules)

---

## 1. How it works

1. **Collect.** The fleet takes the user stories you name, or all in-flight stories from Copado, and reads each story's Git branch.
2. **Simulate.** It builds the org as it would look after all the stories are promoted together, and checks what breaks: missing references, collisions between stories, permission gaps, deleted components still in use.
3. **Recommend.** Every run ends with one of three results:

   | Result | Meaning | Next step |
   |---|---|---|
   | `APPLY` | No blocker or high findings | A person can approve the plan |
   | `REVISE` | High findings that should be fixed | Fix the story branches and run again, or approve with accepted risk |
   | `REJECT` | Blockers | Fix the stories; this run cannot be approved |

4. **Plan.** It splits the stories into waves (the order to promote them in) and lists the tests to run.
5. **Approve.** A person approves the exact plan. If anything changes after approval, the plan must be simulated and approved again.
6. **Deliver.** The fleet runs the Copado steps wave by wave through the Agentia CLI or the Copado AI MCP server, and records every step in a tamper-evident audit log.

Nothing is sent to Copado until a person has approved and started delivery with `--live`.

## 2. Walkthrough with the sample data

Use this to learn the flow without a Copado org. Run everything from the cloned folder.

**Step 1. Create the sample repositories**

```bash
npm run sample:repos
```

This creates `demo/acme-org` (five stories with problems) and `demo/acme-org-revised` (the same five stories, fixed).

**Step 2. Simulate the original stories**

```bash
fleet run --git demo/acme-org --base main --stories US-0000101,US-0000102,US-0000103,US-0000104,US-0000105
```

The result is `REVISE`. The terminal shows the findings, the waves and the run id, for example `run-20261210182603-73ee`.

**Step 3. Simulate the fixed stories**

```bash
fleet run --git demo/acme-org-revised --base main --stories US-0000101,US-0000102,US-0000103,US-0000104,US-0000105
```

The result is `APPLY`.

**Step 4. Compare the two runs**

```bash
fleet runs
fleet compare <first runId> <second runId>
```

This shows which findings were resolved, which are new and which are still open.

**Step 5. Open Fleet Control**

```bash
fleet ui
```

Open the printed `http://127.0.0.1:4600/?token=...` URL. Both runs are listed. See [section 3](#3-using-fleet-control-web-ui) for what each part of the page shows.

**Step 6. Approve the APPLY run**

In Fleet Control, open the `APPLY` run, enter your name under **Approve plan** and click **Approve this plan**. Or use the terminal:

```bash
fleet approve <APPLY runId> --by "Your Name"
```

**Step 7. Preview the Copado commands**

Click **Preview Copado commands** in the UI, or run:

```bash
fleet execute <APPLY runId>
```

Without `--live`, this is a dry run. It prints the exact Copado commands, in order, and sends nothing.

**Step 8. Check the audit trail**

```bash
fleet audit --verify
```

This checks that the audit log has not been changed since it was written.

## 3. Using Fleet Control (web UI)

Start it from the folder whose runs you want to see:

```bash
cd /path/to/your-salesforce-repo
fleet ui
```

Open the full URL it prints, including `?token=...`.

### Run list

The left side lists every run in this folder with its result (`APPLY`, `REVISE` or `REJECT`) and whether it is approved. Click a run to open it.

### Start a new simulation

Fill in the form and click **Simulate**:

| Field | What to enter |
|---|---|
| Repository | Full path to your Salesforce Git repository, for example `/Users/you/work/salesforce-repo` |
| Base ref | The branch of the next environment, for example `main`, `uat` or `origin/main` |
| Stories | Copado story names separated by commas, for example `US-0000101, US-0000102`. Leave empty when you tick the Copado option. |
| add in-flight stories from Copado | Adds the stories Copado lists as in flight (needs the Agentia CLI) |
| run Copado dependency analyzer | Runs Copado's dependency analyzer on each story branch (needs the Agentia CLI) |
| ask Copado AI agents | Asks the Copado AI agents to review the batch |

### Run page

| Section | What it shows |
|---|---|
| Result and Risk | `APPLY`, `REVISE` or `REJECT`, the overall risk level and the reasons for it |
| Findings | Every problem found, with severity, the stories involved and how to fix it. Use the severity filter to narrow the list. |
| Promotion order | The waves. Stories in the same wave can be promoted together; later waves wait for earlier ones. |
| Before and simulated after | The affected metadata as it is today and as it will be after all the stories |
| Blast radius | A graph of the components the stories change and what depends on them |
| Tests to run | The smallest set of tests that covers the changed components |
| Agents that worked on this run | Each agent used, and whether it was real or `MOCK` |
| Copado commands, in order | What the fleet will run in Copado for each story, wave by wave |
| Approve plan | Your name, and the options below. A `REJECT` run shows "Cannot be approved". |
| Audit trail | Every event for this run, in order |

Approval options:

| Option | When to tick it |
|---|---|
| I accept the open high findings | Shown on `REVISE` runs only. Tick it only if you have reviewed the high findings and accept them. |
| Allow deploy to the next environment | Tick it if this approval should also allow deployment, not only validation. |

The UI does not run live delivery. Validation and deployment are started from the terminal with `fleet execute` (see [section 4](#4-end-to-end-with-your-copado-stories)).

## 4. End-to-end with your Copado stories

Run these from your Salesforce repository, on a clean working tree.

**Step 1. Get the latest branches**

```bash
cd /path/to/your-salesforce-repo
git checkout <your dev branch>
git pull
git fetch --all
```

Each story must have its branch, `feature/<story>` by default.

**Step 2. Simulate all in-flight stories against the next environment**

Pick the line that matches your setup:

```bash
# Copado AI MCP (Option A)
fleet run --git . --base origin/<next environment branch> --from-copado-ai

# Agentia CLI (Option B), with Copado's dependency analyzer and AI agents
fleet run --git . --base origin/<next environment branch> --from-copado --copado-impact --ai

# Only the stories you name
fleet run --git . --base origin/<next environment branch> --stories US-0001234,US-0001235
```

Add `--assigned-to-me` with `--from-copado` to use only your stories. Note the run id the command prints.

**Step 3. Review the result**

In Fleet Control:

```bash
fleet ui
```

Or in the terminal:

```bash
fleet show <runId>
```

The full report is also saved as `.fleet/runs/<runId>/report.md`.

**Step 4. Fix and simulate again (REVISE or REJECT)**

1. Fix the problem on the story branch named in the finding.
2. Commit and push the fix.
3. Run the same `fleet run` command again.
4. Compare the new run with the old one:

```bash
fleet compare <old runId> <new runId>
```

Repeat until the result is `APPLY`.

**Step 5. Approve the plan (a person)**

In Fleet Control, use **Approve plan**. Or in the terminal:

```bash
fleet approve <runId> --by "Your Name"                     # validation only
fleet approve <runId> --by "Your Name" --allow-deploy      # validation and deployment
fleet approve <runId> --by "Your Name" --note "CAB-123"    # with a note in the audit log
```

On a `REVISE` run, approval also needs `--accept-risk`. Use it only after you have reviewed the open high findings.

**Step 6. Preview what will run in Copado**

```bash
fleet execute <runId>             # validation preview
fleet execute <runId> --deploy    # deployment preview (approval must allow deploy)
```

Read the commands. They run in this order when you go live. The preview fails if the run is not approved, or if a story branch changed after approval.

**Step 7. Validate in Copado**

```bash
fleet execute <runId> --live
```

For each story, in wave order, the fleet selects the story, syncs earlier waves into its branch where the plan says so (`agentia cicd work environment-sync`), runs the quality gates and submits a Copado validation. If a step fails, the fleet stops; later stories are marked NOT-RUN and the Copado Operate agent explains the failure.

Options:

| Option | Effect |
|---|---|
| `--no-gates` | Skip the local quality gates |
| `--publish` | Register the Copado commit for each story |
| `--evidence` | Add the approval, plan hash and findings to each Copado story as a manual task step |
| `--cwd <repo>` | Run in another repository folder |

**Step 8. Deploy to the next environment**

Only if the plan was approved with `--allow-deploy`:

```bash
fleet execute <runId> --live --deploy
```

Copado runs promotions and deployments as jobs. Check each job in Copado before you continue with the next environment.

**Step 9. Resolve promotion conflicts (if Copado reports any)**

```bash
fleet conflicts <runId> --promotion <promotion id>            # show what can be resolved safely
fleet conflicts <runId> --promotion <promotion id> --apply    # resolve the safe ones
```

The fleet only resolves files where the simulation proved the stories changed different parts. Resolve any others by hand in Copado, then resume the promotion with the command the fleet prints.

**Step 10. Check the audit log**

```bash
fleet audit --verify
fleet audit --run <runId>
```

**Step 11. Next environment**

Repeat from Step 2 with `--base` set to the next environment's branch (for example from `uat` to `main`).

## 5. Using the fleet from Claude Code

After `fleet init`, open the repository in VS Code and ask Claude Code, for example:

- "Simulate US-0001234 and US-0001235 against uat with the fleet."
- "Show me the findings for the last fleet run and which story causes each one."
- "What is the promotion order for the last run?"
- "Preview the Copado commands for run <runId>."

Claude uses these fleet tools:

| Tool | What it does |
|---|---|
| `fleet_simulate_branches` | Simulate story branches together |
| `fleet_simulate_file` | Simulate stories from a JSON file |
| `fleet_report` | Read a run's report |
| `fleet_runs` | List runs |
| `fleet_compare` | Compare two runs |
| `fleet_execution_preview` | Show the Copado commands for an approved run |
| `fleet_agents` | List agents |

Claude cannot approve, deploy or resolve conflicts. When a run is ready, a person approves it and starts `fleet execute`.

## 6. Command reference

| Command | Use |
|---|---|
| `fleet run --git <repo> --base <ref> --stories <ids>` | Simulate named stories |
| `fleet run --git <repo> --base <ref> --from-copado` | Simulate in-flight stories from Agentia |
| `fleet run --git <repo> --base <ref> --from-copado-ai` | Simulate stories from Copado AI |
| `fleet run <stories.json> --snapshot <file or force-app folder>` | Simulate stories described in a file |
| `fleet runs` / `fleet show <runId>` | List runs / show one run |
| `fleet compare <runA> <runB>` | Compare two runs |
| `fleet approve <runId> --by "<name>"` | Approve a plan (a person) |
| `fleet execute <runId>` | Preview the Copado commands (dry run) |
| `fleet execute <runId> --live` | Validate through Copado |
| `fleet execute <runId> --live --deploy` | Deploy through Copado |
| `fleet conflicts <runId> --promotion <id>` | Promotion conflicts |
| `fleet audit --verify` | Check the audit log |
| `fleet ui [--port 4600]` | Start Fleet Control |
| `fleet doctor` / `fleet agents` | Check the setup / list agents |
| `fleet copado tools` / `fleet copado stories` | Copado AI tools / stories |
| `fleet --help` | All commands and options |

Common options:

| Option | Effect |
|---|---|
| `--json` | Machine-readable output |
| `--work-dir <dir>` | Where runs and the audit log are stored (default `.fleet`) |
| `--offline` | Do not use agents that send data off this machine |
| `--local-only` | Use only the built-in agents |
| `--deny <ids>` | Do not use the listed agents |
| `--branch-pattern "<pattern>"` | Story branch naming, must contain `{story}` (default `feature/{story}`) |

## 7. Limits and rules

- **Approval is always done by a person.** No tool or agent can approve, deploy or resolve conflicts.
- **The plan is locked at approval.** If the stories or the base change after approval, run, review and approve again.
- **Writes are never retried.** A failed validation or deployment stops the run, and the fleet does not try another route for that story.
- **Up to 200 stories per run.** Larger lists are refused. Split them, for example by release or team.
- **Story ids** use letters, digits, `.`, `_` and `-`, for example `US-0001234`.
- **`--base`** takes a branch name or a commit id, not expressions such as `HEAD~1`.
- **Files** given to `fleet run` and `fleet import` must be inside the folder you run `fleet` from.
- **`MOCK`** means no real agent was available for that step and nothing was sent to Copado.
- **Credentials** stay in `.fleet/copado-ai.env` or your environment. Never commit them.
- **Fleet Control** only listens on `127.0.0.1` and needs the token from the printed URL.
