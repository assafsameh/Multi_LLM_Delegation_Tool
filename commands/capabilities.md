---
description: Show which providers and capabilities are currently available
argument-hint: [--provider <id>]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Report available providers and their common/native capabilities.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" capabilities $ARGUMENTS`

Summarize the JSON envelope above: for each provider, its availability and capabilities. Do not
fabricate availability — report only what the envelope states. If `ok` is false, surface the error
`code` and message verbatim.
