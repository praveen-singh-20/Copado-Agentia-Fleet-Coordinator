# Setup Guide

This guide takes you from a fresh clone to a working Fleet Coordinator that can read your Copado user stories, with the Fleet Control web UI running. For day-to-day use after setup, see [USER_GUIDE.md](USER_GUIDE.md).

Commands are shown for macOS and Linux. On Windows, use Git Bash or WSL.

## Contents

1. [What you need](#1-what-you-need)
2. [Clone the repository](#2-clone-the-repository)
3. [Check the install with the sample data](#3-check-the-install-with-the-sample-data)
4. [Prepare your Salesforce repository](#4-prepare-your-salesforce-repository)
5. [Connect to Copado](#5-connect-to-copado)
   - [Option A: Copado AI MCP server (org id and access key)](#option-a-copado-ai-mcp-server-org-id-and-access-key)
   - [Option B: Copado Agentia CLI](#option-b-copado-agentia-cli)
6. [Check the setup](#6-check-the-setup)
7. [Start Fleet Control (web UI)](#7-start-fleet-control-web-ui)
8. [Connect Claude Code in VS Code (optional)](#8-connect-claude-code-in-vs-code-optional)
9. [Setup problems](#9-setup-problems)

---

## 1. What you need

| Item | Required | Notes |
|---|---|---|
| Node.js 22.18 or newer | Yes | Check with `node --version`. Node runs the TypeScript source directly, so there is no build step. |
| git | Yes | Check with `git --version`. |
| A Salesforce DX repository | For real use | Source format, with a `force-app` package directory, connected to a Copado pipeline. Not needed for the sample. |
| Copado AI Context Hub access | Option A | A personal access key, your organization id and your region. |
| Copado Agentia CLI | Option B | Installed and signed in to your Copado org. |
| Salesforce CLI (`sf`) | Optional | Only for deploying the sample baseline to your orgs. |
| VS Code with Claude Code | Optional | Lets Claude use the fleet and Copado tools from the editor. |

You can use Option A, Option B or both. Without either, the fleet still simulates and plans, but anything that would act in Copado shows as `MOCK` and nothing is sent.

## 2. Clone the repository

```bash
git clone https://github.com/praveen-singh-20/Copado-Agentia-Fleet-Coordinator.git
cd Copado-Agentia-Fleet-Coordinator
npm test
```

`npm test` should end with `fail 0`. No `npm install` is needed to run the tool or the tests.

Make the `fleet` command available everywhere:

```bash
npm link
fleet --help
```

If you don't want to use `npm link`, run `node <path-to-clone>/bin/fleet.js` wherever this guide says `fleet`.

Optional, for type checking only:

```bash
npm install
npm run typecheck
```

## 3. Check the install with the sample data

This creates two small Salesforce repositories with five story branches each and simulates them. No Copado account is needed.

Run from the cloned folder:

```bash
npm run sample:repos         # creates demo/acme-org and demo/acme-org-revised
npm run sample:git           # expected: RECOMMENDATION: REVISE
npm run sample:git-revised   # expected: RECOMMENDATION: APPLY
fleet ui
```

`fleet ui` prints a line like this:

```
Fleet Control on http://127.0.0.1:4600/?token=Ab3...
```

Open that exact URL in your browser. You should see the two runs. Press `Ctrl+C` in the terminal to stop the UI.

The `demo/` folder is ignored by git. The sample script only creates folders inside `demo/` and only replaces folders that it created itself.

## 4. Prepare your Salesforce repository

Go to your Salesforce DX repository and make sure the working tree is clean:

```bash
cd /path/to/your-salesforce-repo
git status
```

Then set it up for the fleet. Pick the line that matches how you will connect to Copado:

```bash
fleet init . --copado-ai --copado-region us                  # Option A and Option B
fleet init . --no-agentia --copado-ai --copado-region us     # Option A only (no Agentia CLI yet)
fleet init .                                                 # Option B only
```

Use `us`, `eu`, `au` or `sg` for `--copado-region`, matching your Copado AI Context Hub region.

`fleet init` writes these files:

| File | Purpose |
|---|---|
| `.mcp.json` | MCP servers for Claude Code: `fleet`, plus `agentia` and/or `copado-ai`. No credentials are stored in it. |
| `.claude/settings.json` | Allows Copado read-only tools. Denies the Copado promote, deploy and commit tools, so only the fleet can call them after a person approves. |
| `.claude/skills/fleet-coordinator/` | The fleet skill for Claude Code. |
| `CLAUDE.md`, `AGENTS.md` | Rules for coding agents: simulate first, approval is done by a person. |
| `.gitignore` | Adds `.fleet/`, where runs, approvals, the audit log and credentials are kept. |
| `.fleet/copado-ai.env` | Only with `--copado-ai`. Credentials file with placeholders, file mode 600, ignored by git. |

Commit the setup files (not `.fleet/`):

```bash
git add .mcp.json .claude CLAUDE.md AGENTS.md .gitignore
git commit -m "Add Fleet Coordinator setup"
```

### Story branches

The fleet reads each Copado user story from a Git branch named `feature/<story>`, for example `feature/US-0000101`. This is the branch name the Agentia local flow uses. If your branches are named differently, pass `--branch-pattern`, for example `--branch-pattern "story/{story}"`. The pattern must contain `{story}`.

Fetch the latest branches before a run:

```bash
git fetch --all
```

### Optional: try the sample scenario in your own pipeline

If you want to see the fleet on your own pipeline before using real stories, write the sample metadata and five story branches into your repository:

```bash
fleet scenario seed .
sf project deploy start --source-dir force-app --target-org <alias of each pipeline org>
git add -A && git commit -m "Fleet sample baseline" && git push
# merge the baseline into every environment branch of the pipeline
fleet scenario stories . --base <dev branch> --ids US-1,US-2,US-3,US-4,US-5
git push origin feature/US-1 feature/US-2 feature/US-3 feature/US-4 feature/US-5
```

Replace `US-1` ... `US-5` with five real Copado user story names, in order. Add `--variant revised` to create the corrected versions of the branches.

## 5. Connect to Copado

### Option A: Copado AI MCP server (org id and access key)

This lets the fleet list your Copado user stories and, after a person approves, promote and deploy them. It does not need the Agentia CLI.

**A1. Get your details from the Copado AI Context Hub**

| Value | Where to find it |
|---|---|
| Personal access key | AI Context Hub, your profile, **Personal Access Keys**. Create a key and copy it. |
| Organization id | Your AI Context Hub organization id (a number). |
| Workspace id | Optional. The workspace UUID. Without it, Copado uses your default workspace. |
| Region | `us`, `eu`, `au` or `sg`. |

In the AI Context Hub, also:

- connect the **Copado CI/CD** integration,
- connect the **Salesforce** integration,
- activate **Org Intelligence**.

Without these integrations the Copado tools return no data.

**A2. Add your details to the credentials file**

Open `.fleet/copado-ai.env` in your Salesforce repository (created by `fleet init --copado-ai`) and replace the placeholders:

```
COPADO_AI_PAT=<your personal access key>
COPADO_AI_ORG_ID=<your organization id>
COPADO_AI_REGION=us
COPADO_AI_WORKSPACE_ID=<workspace uuid>      # optional, add this line if you need it
```

Rules for this file:

- Edit `.fleet/copado-ai.env`, never `.fleet/copado-ai.env.example`.
- Never commit it. It is already ignored by git.
- Keep its permissions owner-only: `chmod 600 .fleet/copado-ai.env`.
- Values in `<...>` count as not set.

Instead of the file, you can set the same names as environment variables, for example in a CI job. Environment variables take priority over the file.

**A3. Check the connection**

```bash
fleet doctor            # "Copado AI MCP" should show a tool count
fleet copado tools      # the Copado tools and their arguments
fleet copado stories    # user stories Copado returns for your org
```

`fleet copado headers` is used by Claude Code to send the credentials. If you run it in a terminal, it only shows masked values (`****abcd`). That is expected.

### Option B: Copado Agentia CLI

This gives the fleet the full Copado flow: story list, the five Copado AI agents, the dependency analyzer, quality gates, back-promotion sync, validation, deployment and conflict resolution.

**B1. Install and sign in**

```bash
npm install -g @copado/agentia-cli@beta
agentia setup
```

`agentia setup` signs you in to Copado CI/CD and Copado AI and sets your project defaults. Follow its prompts. Use your normal Copado credentials; the fleet never sees them.

**B2. Check the connection**

```bash
agentia --version
agentia cicd health-check
agentia cicd work list
```

If your user stories are listed, the fleet can read them with `--from-copado`.

## 6. Check the setup

From your Salesforce repository:

```bash
fleet doctor
fleet agents
```

`fleet doctor` checks:

| Check | Needed for |
|---|---|
| Node.js 22.18 or newer | Everything |
| git | Everything |
| Salesforce CLI | Optional |
| Agentia CLI | Option B: Copado actions through Agentia |
| Copado AI MCP | Option A: stories and deployment through Copado AI |

`fleet agents` lists which agents are real and which are mocks. Anything without a real agent behind it is labeled `MOCK` in every result.

Run a first simulation to confirm everything is connected:

```bash
fleet run --git . --base <your dev branch> --from-copado-ai     # Option A
fleet run --git . --base <your dev branch> --from-copado        # Option B
fleet run --git . --base <your dev branch> --stories US-0000101,US-0000102   # named stories
```

Stories that Copado lists but that have no local branch are skipped, with a note in the result.

## 7. Start Fleet Control (web UI)

Start the UI from the folder whose runs you want to see. Runs are stored in `.fleet/` in the folder you run `fleet` from.

```bash
cd /path/to/your-salesforce-repo
fleet ui
```

Open the full URL it prints, including `?token=...`. The token:

- is required for every request the page makes,
- changes each time you start the UI,
- is removed from the address bar after the page loads, so bookmark the page without it and use the printed URL each time.

To use a fixed token, set `FLEET_UI_TOKEN` before starting:

```bash
export FLEET_UI_TOKEN="$(openssl rand -base64 24)"
fleet ui
```

To use another port:

```bash
fleet ui --port 4700
```

The UI only listens on `127.0.0.1`, so it can only be opened on the same machine.

## 8. Connect Claude Code in VS Code (optional)

After `fleet init`:

1. Open your Salesforce repository in VS Code.
2. Reload the window (`Developer: Reload Window`).
3. Open the Claude Code panel and approve the project MCP servers when asked.
4. Type `/mcp`. You should see `fleet` connected, plus `agentia` and/or `copado-ai`.

Claude can then simulate stories, read reports and use Copado read-only tools. It cannot approve, promote or deploy. Those steps stay with a person.

For Cursor, see [Coding agents](README.md#coding-agents-claude-code-cursor) in the README.

## 9. Setup problems

| Problem | Fix |
|---|---|
| `Unexpected token ':'` or `ERR_UNKNOWN_FILE_EXTENSION ".ts"` | Node.js is older than 22.18. Upgrade Node. |
| `fleet: command not found` | Run `npm link` in the cloned folder, or use `node <clone>/bin/fleet.js`. |
| `Copado AI MCP not configured` | Replace every `<...>` value in `.fleet/copado-ai.env`, or set `COPADO_AI_PAT` and `COPADO_AI_ORG_ID`. |
| `fleet copado stories` returns nothing | Connect the Copado CI/CD and Salesforce integrations in the AI Context Hub, and check the workspace id. |
| `Agentia CLI` check fails in `fleet doctor` | Install the Agentia CLI and run `agentia setup`. |
| `Base ref "origin/main" not found` | Run `git fetch`, or pass a local branch such as `--base main`. |
| `no branch feature/US-...` | The story branch is not in your local repository. Fetch it, or use `--branch-pattern`. |
| Fleet Control shows `Not authorised` | Open the exact `?token=...` URL that `fleet ui` printed. The token changes on each start. |
| `npm run typecheck` fails | Run `npm install` once in the cloned folder. |

More errors and fixes are listed under [Common errors](README.md#common-errors) in the README.
