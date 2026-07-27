---
description: Hand off redacted context to another provider, reporting the achieved mode
argument-hint: --provider <id> --objective "<text>" [--mode context-only|new-provider-session|native-session-transfer] [--timeout-ms <n>]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Run the handoff workflow and report the ACHIEVED mode.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" workflow handoff $ARGUMENTS`

Summarize the JSON envelope above. Report the achieved mode exactly as returned — context copying
is never a session transfer, and secrets are never transferred. If `ok` is false, surface the error
`code` and message verbatim; for a missing provider, point the user to `/ai:setup`.
