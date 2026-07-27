# Claude Code Plugin (`ai`)

Install the Multi-LLM Orchestrator as a Claude Code plugin and drive it with `/ai:*` slash
commands — no manual `ai-orch` CLI calls, no global npm install. `ai-orch` remains the engine.

## Install

From a Claude Code session, add this repository as a marketplace and install the plugin:

```
/plugin marketplace add /absolute/path/to/Multi_LLM_Delegation_Tool
/plugin install ai
```

On first use the bundled launcher (`bin/ai-orch`) installs dependencies and builds the CLI
locally (progress prints to the terminal). Nothing is installed globally.

## First run

```
/ai:setup
```

`/ai:setup` reports which providers are available and, for any that are not, prints the exact
provider-native fix:

- **Codex** — run `codex login` yourself in a terminal.
- **Claude** — uses your current Claude Code session; no key required.
- **GLM** — set `GLM_API_KEY` in your shell environment.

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
