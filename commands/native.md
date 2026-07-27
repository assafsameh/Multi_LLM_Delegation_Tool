---
description: Invoke a provider-native capability (e.g. codex apply-diff)
argument-hint: --provider <id> --capability <id> [--input <json>] [--allow-write] [--allow-unredacted]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Invoke the named provider-native capability and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" native $ARGUMENTS`

Summarize the JSON envelope above. Native capability sets differ per provider by design. Writes
require explicit `--allow-write`. If `ok` is false, surface the error `code` and message verbatim;
for a missing provider or capability, point the user to `/ai:capabilities` and `/ai:setup`.
