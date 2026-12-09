# agentia-plugin-fleet

Adds `agentia fleet check` to the Agentia CLI: simulate the story you are working on together with the other in-flight Copado stories, before you submit.

```bash
# 1. the fleet CLI must be on PATH
cd ../ && npm link

# 2. build and link the plugin
cd agentia-plugin
npm ci                     # uses the committed lockfile
npm run build
agentia plugins link .

# 3. use it
agentia cicd work set US-0000104
agentia fleet check --base origin/main          # add --ai to ask the Copado AI agents
```

## Status: compiles, not yet run inside the Agentia CLI

`npm ci && npm run build` compiles the plugin against `@copado/agentia-plugin-sdk` from npm (version pinned in `package-lock.json`). It uses only what Copado's docs show (`AgentiaCommand`, `getAgentiaHost`, `host.work.getWorkItem()`, `host.format.table()`, `this.display()`). It has not yet been linked into and run from the Agentia CLI.

Two assumptions to check on first run:

1. **Starting another program.** The `agentia.permissions.commands: ["fleet"]` entry assumes plugins declare the programs they run. If the CLI rejects this, run `fleet run --git . --stories <story> --from-copado` directly. Nothing else changes.
2. **Story field name.** The plugin reads `name` (or `Name`) from `getWorkItem()`. Adjust it if the SDK returns another field.

## Why a thin plugin

Copado's docs list what plugins cannot do yet: call Copado endpoints, receive credentials, wrap existing commands, or register MCP tools. So the simulation runs in the `fleet` CLI, which reaches Copado only through the Agentia CLI. The plugin puts it where Agentia users already work.
