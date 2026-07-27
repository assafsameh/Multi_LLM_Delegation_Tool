---
description: Run the rescue workflow (diagnose → propose → apply → verify) via a provider
argument-hint: --provider <id> --prompt "<problem>" [--access read-only|workspace-write] [--verify-command "<cmd>"]... [--timeout-ms <n>]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Run the bounded rescue workflow and summarize the advisory result and verification evidence.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" workflow rescue $ARGUMENTS`

Summarize the JSON envelope above. The `apply` step runs ONLY with explicit
`--access workspace-write` and a provider-supported write capability; otherwise it is skipped
transparently. Report the `verification` field (not-verified / partially-verified / verified) from
the deterministic evidence — an LLM opinion is never verification. If `ok` is false, surface the
error `code` and message verbatim; for a missing provider, point the user to `/ai:setup`.
