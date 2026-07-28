# Optional MCP tool surface

The orchestrator exposes an **optional** MCP (Model Context Protocol) tool surface that mirrors the
CLI, for programmatic hosts that speak MCP instead of slash commands. It is a **thin front over the
same `ClaudeCodeHost.dispatch`** the CLI and `/ai:*` slash commands use — no separate core code path,
no provider-name branching (research R2, Constitution II). The CLI remains the single canonical entry
point.

Source: [`src/hosts/claude-code/mcp/mcp-surface.ts`](../src/hosts/claude-code/mcp/mcp-surface.ts).

## Tools

Each MCP tool maps 1:1 to a primary CLI operation. Tool `arguments` are translated into the same
`--flags` the CLI accepts, then dispatched:

| Tool | Mirrors | Key inputs |
|------|---------|-----------|
| `capabilities` | `ai-orch capabilities` | `provider?` |
| `review` / `challenge` / `consult` / `delegate` | `ai-orch <cap>` | `provider*`, `objective`, `access`, `background` |
| `native` | `ai-orch native` | `provider*`, `capability*`, `input` (JSON), `allowWrite`, `allowUnredacted`, `background` |
| `status` / `result` / `cancel` | `ai-orch <status\|result\|cancel>` | `taskId*` |

`*` = required. The multi-subcommand `workflow` / `task` families stay CLI/slash-command driven in V1
(the MCP surface is intentionally kept minimal).

## Protocol

`McpToolSurface.handle(request)` implements the tool subset of MCP over JSON-RPC 2.0:

- `initialize` → `serverInfo` (`ai-orch`) + a `tools` capability.
- `tools/list` → the `MCP_TOOLS` catalogue (name / description / JSON input schema).
- `tools/call` → dispatches to the host and returns the JSON result envelope as tool `content`, with
  `isError` set honestly from the envelope's `ok` flag.
- Notifications (requests without an `id`, e.g. `notifications/initialized`) get no reply.

Every result is the same advisory JSON envelope the CLI emits; nothing is re-interpreted at the MCP
boundary.
