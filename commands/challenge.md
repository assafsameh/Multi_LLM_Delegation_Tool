---
description: Adversarially challenge the current approach via another LLM provider (advisory)
argument-hint: --provider <id> [--objective "<text>"] [--access read-only|workspace-write]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Run an adversarial challenge and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" challenge $ARGUMENTS`

Summarize the JSON envelope above for the user. All external provider output is ADVISORY — never
present it as authoritative. If `ok` is false, surface the error `code` and message verbatim; when
the cause is a missing/unavailable provider, tell the user to run `/ai:setup`.
