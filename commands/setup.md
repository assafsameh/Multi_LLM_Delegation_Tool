---
description: Validate the Multi-LLM Orchestrator environment and guide provider setup
argument-hint: (no arguments)
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Validate the orchestrator environment and guide the user through provider setup. The first run
may take a moment while the launcher installs dependencies and builds the CLI (progress prints to
the terminal, not into this JSON).

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" capabilities`

Using the JSON envelope above, produce a readiness report:

- List each provider and whether it is `available`.
- For every UNAVAILABLE provider, read its `auth` descriptor and give the exact native fix:
  - `kind: "cli-login"` → tell the user to run its `setupCommand` (e.g. `codex login`) themselves
    in a terminal.
  - `kind: "env"` → tell the user to set its `envVar` (e.g. `export GLM_API_KEY=…`) in their shell
    environment, then re-run the command.
  - `kind: "session"` → note it uses the current session; no key required.
- NEVER ask the user to paste a secret into this conversation. NEVER store a credential.
- Note that durable persistence defaults to `${CLAUDE_PLUGIN_ROOT}/.ai-orch/orchestrator.db` unless
  the user sets `AI_ORCH_DB`.
- Finish with the four headline commands: `/ai:review`, `/ai:delegate`, `/ai:rescue`,
  `/ai:capabilities`.
