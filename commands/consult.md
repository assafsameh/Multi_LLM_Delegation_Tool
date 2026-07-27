---
description: Consult another LLM provider for advice on a problem (advisory)
argument-hint: --provider <id> --objective "<text>" [--access read-only|workspace-write]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Consult the chosen provider and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" consult $ARGUMENTS`

Summarize the JSON envelope above for the user. All external provider output is ADVISORY — never
present it as authoritative. If `ok` is false, surface the error `code` and message verbatim; when
the cause is a missing/unavailable provider, tell the user to run `/ai:setup`.
