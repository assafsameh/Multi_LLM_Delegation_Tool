# Claude Code Plugin (`ai`)

Install the Multi-LLM Orchestrator as a Claude Code plugin and drive it with `/ai:*` slash
commands — no manual `ai-orch` CLI calls, no global npm install. `ai-orch` remains the engine.

## Prerequisites

- **Node.js ≥ 20** — the bundled launcher hard-requires it and exits with a clear message otherwise.
- **git**.
- A **C toolchain** for the first `npm install` — `better-sqlite3` is a native module (Linux:
  `build-essential python3`; macOS: Xcode Command Line Tools; Windows: VS Build Tools).
- **Claude Code** installed (for the plugin surface).

## Install

From a Claude Code session, add this repository as a marketplace, then install the plugin. Use
whichever source matches where the repo lives.

**From GitHub** (recommended):

```
/plugin marketplace add assafsameh/Multi_LLM_Delegation_Tool
/plugin install ai
```

**From a local checkout** (development, or an air-gapped device):

```
/plugin marketplace add /absolute/path/to/Multi_LLM_Delegation_Tool
/plugin install ai
```

Claude Code reads `.claude-plugin/marketplace.json` (marketplace `multi-llm-orchestrator`, plugin
`ai`). On first use the bundled launcher (`bin/ai-orch`) installs dependencies and builds the CLI
locally (progress prints to the terminal). Nothing is installed globally.

### Standalone CLI (without Claude Code)

To use the `ai-orch` engine directly on a new device:

```bash
git clone https://github.com/assafsameh/Multi_LLM_Delegation_Tool.git
cd Multi_LLM_Delegation_Tool
npm install                        # builds better-sqlite3 (needs the C toolchain above)
npm run build                      # compiles TypeScript → dist/
node dist/cli/bin.js capabilities  # verify it runs
# optional: `npm link` to expose the `ai-orch` command globally
```

A credential-free sanity check that the install works: `npm test` should be green (no provider
keys required).

## First run

```
/ai:setup
```

`/ai:setup` reports which providers are available and, for any that are not, prints the exact
provider-native fix:

- **Codex** — run `codex login` yourself in a terminal.
- **Claude** — uses your current Claude Code session; no key required.
- **GLM** — set `GLM_API_KEY` in your shell environment.
- **Kimi** — set `MOONSHOT_API_KEY` in your shell environment (optionally `KIMI_BASE_URL` / `KIMI_MODEL`).

Secrets are never requested in chat and never stored by the plugin.

## Commands

- `/ai:review --provider <id> [--objective "<text>"]` — advisory review of the current change.
- `/ai:challenge …` — adversarial challenge.
- `/ai:delegate --provider <id> --objective "<text>"` — delegate a coding task.
- `/ai:consult --provider <id> --objective "<text>"` — consult for advice.
- `/ai:rescue --provider <id> --prompt "<problem>" [--access workspace-write]` — bounded
  diagnose→propose→apply→verify workflow (writes require explicit `--access workspace-write`).
- `/ai:handoff --provider <id> --objective "<text>"` — hand off redacted context.
- `/ai:capabilities [--provider <id>]` — availability + capability discovery.
- `/ai:native --provider <id> --capability <id>` — provider-native capability.
- `/ai:workflow <list|inspect|resume-plan|resume|resolve-interruption>` — durable run recovery.

All external provider output is advisory. Commands are synchronous in v1 (no detached background
jobs; `status`/`result`/`cancel` are deferred).

## Persistence

Durable persistence defaults to `<plugin>/.ai-orch/orchestrator.db` (gitignored). Override with
`AI_ORCH_DB=/absolute/path.db` in your environment.
