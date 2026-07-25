# Contract: Claude Code Host Command Surface

The host adapter exposes these commands; each maps to a single orchestrator CLI/core operation. The
generic `/ai:native` path is canonical; provider aliases are optional convenience (FR-008). Exact
Claude Code registration (slash command files vs MCP tools) is confirmed by the host audit; the
input/output contract below is stable regardless of surface.

## Common capability commands

| Command | Operation | Key args |
|---------|-----------|----------|
| `/ai:review --provider <id> [--background]` | common `review` | provider, objective/context |
| `/ai:challenge --provider <id> [--background]` | common `challenge` | provider |
| `/ai:delegate --provider <id> [--access <mode>] [--background]` | common `delegate` | provider, access (default read-only) |
| `/ai:consult --provider <id>` | common `consult` | provider |

## Native + discovery + task management

| Command | Operation |
|---------|-----------|
| `/ai:capabilities [--provider <id>]` | runtime-aware capability discovery (FR-013/014) |
| `/ai:native --provider <id> --capability <id> [--input <json>] [--background]` | native invocation |
| `/ai:status <taskId>` | task status (FR-024) |
| `/ai:result <taskId>` | task result envelope |
| `/ai:cancel <taskId>` | cancel (honest outcome — FR-025) |

Optional ergonomic aliases (only if host supports cleanly): `/ai:codex:transfer`, `/ai:codex:rescue`
— thin wrappers over `/ai:native`.

## Contract rules

- Every command returns either an `OrchestratorResult` (see `result-envelope.md`) or an
  `OrchestratorError` (see `error-model.md`) — never partial/ambiguous output.
- `--access` write modes only apply to `delegate`; read-only capabilities reject write flags.
- `--background` only accepted where the target capability `supportsBackground`; otherwise the request
  is rejected rather than silently emulated (FR-023).
- The host adapter contains no capability logic and no provider-name branching — it validates/relays
  to core (Constitution II).
- No invented runtime command registration — surfaces limited to what Claude Code actually supports.
