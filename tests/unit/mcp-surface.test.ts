import { describe, it, expect } from 'vitest';
import { tmpdir } from 'node:os';
import { ClaudeCodeHost } from '../../src/hosts/claude-code/claude-code-host.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import { McpToolSurface, MCP_TOOLS } from '../../src/hosts/claude-code/mcp/mcp-surface.js';

/**
 * T071 — Optional MCP tool surface mirroring the CLI (research R2). The MCP surface is a
 * thin JSON-RPC front over the SAME ClaudeCodeHost.dispatch the CLI uses: no new core code
 * path, no provider branching. These tests drive it end-to-end with the FakeProvider.
 */

const flush = () => new Promise((r) => setTimeout(r, 0));

function surface(): McpToolSurface {
  const registry = new ProviderRegistry();
  registry.register(new FakeProvider());
  const host = new ClaudeCodeHost({ registry, workspaceRoot: tmpdir() });
  return new McpToolSurface(host);
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

function parseToolEnvelope(res: JsonRpcResponse): { ok: boolean; [k: string]: unknown } {
  const result = res.result as { content: { type: string; text: string }[]; isError?: boolean };
  return JSON.parse(result.content[0]!.text);
}

describe('MCP_TOOLS catalogue', () => {
  it('mirrors the primary CLI operations as tools with object input schemas', () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['capabilities', 'review', 'native', 'status', 'result', 'cancel']),
    );
    for (const tool of MCP_TOOLS) {
      expect(tool.inputSchema.type).toBe('object');
      expect(typeof tool.description).toBe('string');
    }
  });

  it("native tool declares provider and capability as required inputs", () => {
    const native = MCP_TOOLS.find((t) => t.name === 'native')!;
    expect(native.inputSchema.required).toEqual(
      expect.arrayContaining(['provider', 'capability']),
    );
  });
});

describe('MCP handshake', () => {
  it('responds to initialize with server info and a tools capability', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {},
    })) as JsonRpcResponse;
    const result = res.result as {
      protocolVersion: string;
      capabilities: { tools: unknown };
      serverInfo: { name: string };
    };
    expect(result.protocolVersion).toBeDefined();
    expect(result.capabilities.tools).toBeDefined();
    expect(result.serverInfo.name).toBe('ai-orch');
  });

  it('lists tools via tools/list', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    })) as JsonRpcResponse;
    const result = res.result as { tools: { name: string }[] };
    expect(result.tools.map((t) => t.name)).toContain('review');
  });

  it('ignores notifications (no id) with no response', async () => {
    const res = await surface().handle({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
      params: {},
    });
    expect(res).toBeNull();
  });
});

describe('MCP tools/call → host dispatch', () => {
  it('maps a review call to a normalized common result', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'review', arguments: { provider: 'fake', objective: 'review a diff' } },
    })) as JsonRpcResponse;
    const envelope = parseToolEnvelope(res) as { ok: boolean; result: { capabilityType: string } };
    expect(envelope.ok).toBe(true);
    expect(envelope.result.capabilityType).toBe('common');
    expect((res.result as { isError?: boolean }).isError).toBe(false);
  });

  it('maps a native call with JSON input and preserves nativeResult', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'native',
        arguments: { provider: 'fake', capability: 'fake-native-capability', input: { ok: true } },
      },
    })) as JsonRpcResponse;
    const envelope = parseToolEnvelope(res) as {
      ok: boolean;
      result: { nativeResult: { capability: string } };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.result.nativeResult.capability).toBe('fake-native-capability');
  });

  it('surfaces a typed error envelope with isError=true when the operation fails', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'native', arguments: { provider: 'fake', capability: 'nope' } },
    })) as JsonRpcResponse;
    const envelope = parseToolEnvelope(res) as { ok: boolean; error: { code: string } };
    expect(envelope.ok).toBe(false);
    expect(envelope.error.code).toBe('PROVIDER_NATIVE_CAPABILITY_NOT_FOUND');
    expect((res.result as { isError?: boolean }).isError).toBe(true);
  });

  it('passes the background boolean flag through to a background submission', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'review', arguments: { provider: 'fake', objective: 'x', background: true } },
    })) as JsonRpcResponse;
    const envelope = parseToolEnvelope(res) as { ok: boolean; result: { status: string } };
    expect(envelope.ok).toBe(true);
    expect(['queued', 'running']).toContain(envelope.result.status);
    await flush();
  });

  it('maps a status call (positional taskId) through the shared task manager', async () => {
    const s = surface();
    const submit = (await s.handle({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'review', arguments: { provider: 'fake', objective: 'x', background: true } },
    })) as JsonRpcResponse;
    const taskId = (parseToolEnvelope(submit) as { result: { taskId: string } }).result.taskId;
    await flush();

    const res = (await s.handle({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'status', arguments: { taskId } },
    })) as JsonRpcResponse;
    const envelope = parseToolEnvelope(res) as { ok: boolean; status: { status: string } };
    expect(envelope.ok).toBe(true);
    expect(envelope.status.status).toBe('completed');
  });
});

describe('MCP protocol errors', () => {
  it('returns method-not-found (-32601) for an unknown method', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 9,
      method: 'does/not/exist',
      params: {},
    })) as JsonRpcResponse;
    expect(res.error?.code).toBe(-32601);
  });

  it('returns invalid-params (-32602) for an unknown tool name', async () => {
    const res = (await surface().handle({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'frobnicate', arguments: {} },
    })) as JsonRpcResponse;
    expect(res.error?.code).toBe(-32602);
  });
});
