---
description: Inspect and resume durable workflow runs (list, inspect, resume-plan, resume, resolve-interruption)
argument-hint: <list [--status <s>] | inspect <runId> | resume-plan <runId> | resume <runId> [--access <mode>] | resolve-interruption <runId> --write-outcome <applied|not-applied|unknown> [--evidence <text>]...>
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Inspect or resume durably-persisted workflow runs.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" workflow $ARGUMENTS`

Summarize the JSON envelope above. Resume is always explicit and never re-runs an interrupted
non-idempotent write (those require `resolve-interruption` or retry). Write authorization must be
re-supplied with `--access workspace-write`. If `ok` is false, surface the error `code` and message
verbatim.
