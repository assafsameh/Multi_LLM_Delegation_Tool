import type { ClaudeCodeHost, HostOutput } from '../claude-code-host.js';

/**
 * Optional MCP tool surface (research R2). Exposes the orchestrator's primary operations
 * as MCP tools over JSON-RPC 2.0, routing every call through the SAME
 * `ClaudeCodeHost.dispatch` the CLI uses. It adds no core logic and does no provider-name
 * branching — it is a thin host surface, exactly like the slash commands. The CLI remains
 * the single canonical entry point.
 *
 * Only the primary, single-shot operations are enumerated as tools; the multi-subcommand
 * `workflow`/`task` families stay CLI/slash-command driven in V1 (kept intentionally
 * minimal, per the "thin surface" mandate).
 */

/** A JSON-Schema-ish declaration for one input property. */
interface PropertySchema {
  type: 'string' | 'boolean' | 'object';
  description: string;
}

export interface McpToolInputSchema {
  type: 'object';
  properties: Record<string, PropertySchema>;
  required?: string[];
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: McpToolInputSchema;
}

/** How a single tool input maps onto the host's `dispatch(command, args)` shape. */
interface FlagSpec {
  /** Input property name. */
  name: string;
  /** CLI flag emitted (omitted for positional args). */
  flag?: string;
  kind: 'string' | 'boolean' | 'json' | 'positional';
  required?: boolean;
  description: string;
}

interface ToolSpec {
  name: string;
  /** Host dispatch command (defaults to `name`). */
  command?: string;
  description: string;
  flags: FlagSpec[];
}

const COMMON_FLAGS: FlagSpec[] = [
  { name: 'provider', flag: '--provider', kind: 'string', required: true, description: 'Provider id.' },
  { name: 'objective', flag: '--objective', kind: 'string', description: 'What to ask the provider to do.' },
  { name: 'access', flag: '--access', kind: 'string', description: 'read-only (default) | workspace-write.' },
  { name: 'background', flag: '--background', kind: 'boolean', description: 'Run as a background task.' },
];

const TASK_ID_FLAG: FlagSpec = {
  name: 'taskId',
  kind: 'positional',
  required: true,
  description: 'The task id returned by a background submission.',
};

const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'capabilities',
    description: 'Discover runtime-available common and native capabilities.',
    flags: [{ name: 'provider', flag: '--provider', kind: 'string', description: 'Limit to one provider.' }],
  },
  { name: 'review', description: 'Advisory review by a peer provider (read-only).', flags: COMMON_FLAGS },
  { name: 'challenge', description: 'Ask a peer provider to challenge an approach (read-only).', flags: COMMON_FLAGS },
  { name: 'consult', description: 'Consult a peer provider (read-only).', flags: COMMON_FLAGS },
  { name: 'delegate', description: 'Delegate a task to a peer provider (write requires explicit access).', flags: COMMON_FLAGS },
  {
    name: 'native',
    description: 'Invoke a provider-native capability (no forced parity across providers).',
    flags: [
      { name: 'provider', flag: '--provider', kind: 'string', required: true, description: 'Provider id.' },
      { name: 'capability', flag: '--capability', kind: 'string', required: true, description: 'Native capability id.' },
      { name: 'input', flag: '--input', kind: 'json', description: 'Capability input (JSON).' },
      { name: 'allowWrite', flag: '--allow-write', kind: 'boolean', description: 'Authorize a write-capable native.' },
      { name: 'allowUnredacted', flag: '--allow-unredacted', kind: 'boolean', description: 'Permit an unredacted native.' },
      { name: 'background', flag: '--background', kind: 'boolean', description: 'Run as a background task.' },
    ],
  },
  { name: 'status', description: 'Status of a background task.', flags: [TASK_ID_FLAG] },
  { name: 'result', description: 'Result of a background task.', flags: [TASK_ID_FLAG] },
  { name: 'cancel', description: 'Request cancellation of a task (honest outcome).', flags: [TASK_ID_FLAG] },
];

function toInputSchema(spec: ToolSpec): McpToolInputSchema {
  const properties: Record<string, PropertySchema> = {};
  const required: string[] = [];
  for (const flag of spec.flags) {
    properties[flag.name] = {
      type: flag.kind === 'boolean' ? 'boolean' : flag.kind === 'json' ? 'object' : 'string',
      description: flag.description,
    };
    if (flag.required) required.push(flag.name);
  }
  return required.length > 0 ? { type: 'object', properties, required } : { type: 'object', properties };
}

/** The published tool catalogue (name/description/inputSchema), mirroring the CLI. */
export const MCP_TOOLS: McpToolDefinition[] = TOOL_SPECS.map((spec) => ({
  name: spec.name,
  description: spec.description,
  inputSchema: toInputSchema(spec),
}));

const SPEC_BY_NAME = new Map(TOOL_SPECS.map((s) => [s.name, s]));

/** Converts a tool-call `arguments` object into the host's positional `args` array. */
export function toDispatchArgs(spec: ToolSpec, args: Record<string, unknown>): string[] {
  const positionals: string[] = [];
  const flags: string[] = [];
  for (const flag of spec.flags) {
    const value = args[flag.name];
    if (value === undefined || value === null) continue;
    switch (flag.kind) {
      case 'positional':
        positionals.push(String(value));
        break;
      case 'boolean':
        if (value === true) flags.push(flag.flag!);
        break;
      case 'json':
        flags.push(flag.flag!, JSON.stringify(value));
        break;
      case 'string':
        flags.push(flag.flag!, String(value));
        break;
    }
  }
  return [...positionals, ...flags];
}

// ---- JSON-RPC 2.0 plumbing (minimal, dependency-free) -----------------------

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const PROTOCOL_VERSION = '2024-11-05';

/**
 * A thin MCP server over a single long-lived `ClaudeCodeHost`. Implements just the tool
 * subset of the protocol — `initialize`, `tools/list`, `tools/call` — and returns each
 * result envelope as MCP tool `content`. Notifications (requests without an `id`) get no
 * response, per JSON-RPC.
 */
export class McpToolSurface {
  constructor(private readonly host: ClaudeCodeHost) {}

  /** Handles one JSON-RPC request. Returns `null` for notifications (no reply expected). */
  async handle(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const isNotification = request.id === undefined || request.id === null;
    if (isNotification) {
      // Fire-and-forget lifecycle notices (e.g. notifications/initialized) get no reply.
      return null;
    }
    const id = request.id!;
    switch (request.method) {
      case 'initialize':
        return this.ok(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'ai-orch', version: '1.0.0' },
        });
      case 'tools/list':
        return this.ok(id, { tools: MCP_TOOLS });
      case 'tools/call':
        return this.callTool(id, request.params ?? {});
      default:
        return this.fail(id, -32601, `Method not found: ${request.method}`);
    }
  }

  private async callTool(
    id: number | string,
    params: Record<string, unknown>,
  ): Promise<JsonRpcResponse> {
    const name = params.name as string | undefined;
    const spec = name ? SPEC_BY_NAME.get(name) : undefined;
    if (!spec) {
      return this.fail(id, -32602, `Unknown tool: ${String(name)}`);
    }
    const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
    const output = await this.host.dispatch(spec.command ?? spec.name, toDispatchArgs(spec, args));
    return this.ok(id, this.toolContent(output));
  }

  /** Wraps a host envelope as an MCP tool result: JSON text + honest `isError` flag. */
  private toolContent(output: HostOutput): {
    content: { type: 'text'; text: string }[];
    isError: boolean;
  } {
    return {
      content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
      isError: output.ok !== true,
    };
  }

  private ok(id: number | string, result: unknown): JsonRpcResponse {
    return { jsonrpc: '2.0', id, result };
  }

  private fail(id: number | string, code: number, message: string): JsonRpcResponse {
    return { jsonrpc: '2.0', id, error: { code, message } };
  }
}
