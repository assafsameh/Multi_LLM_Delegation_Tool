import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ClaudeCodeHost } from '../../src/hosts/claude-code/claude-code-host.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';

/**
 * T078 — Quickstart scenarios 1–9 (specs/001-.../quickstart.md), run end-to-end
 * against the deterministic FakeProvider with **zero LLM credentials**, driving the
 * real ClaudeCodeHost dispatch surface (the same path the CLI uses). Each `describe`
 * maps to a numbered quickstart scenario and asserts its documented expected outcome.
 */

const flush = () => new Promise((r) => setTimeout(r, 0));

function host(): ClaudeCodeHost {
  const registry = new ProviderRegistry();
  registry.register(new FakeProvider());
  return new ClaudeCodeHost({ registry, workspaceRoot: tmpdir() });
}

interface Discovery {
  ok: boolean;
  providers: { id: string; available: boolean; common: string[]; native: { id: string }[] }[];
}

describe('Quickstart 1 — credential-free core (no provider credentials required)', () => {
  it('the fake provider is available without any credentials', async () => {
    const out = (await host().dispatch('capabilities', ['--provider', 'fake'])) as Discovery;
    expect(out.ok).toBe(true);
    expect(out.providers[0]!.available).toBe(true);
  });
});

describe('Quickstart 2 — capability discovery is runtime-aware (SC-004, FR-013/014)', () => {
  it('advertises available common + native capabilities and hides runtime-unavailable ones', async () => {
    const out = (await host().dispatch('capabilities', ['--provider', 'fake'])) as Discovery;
    const p = out.providers[0]!;
    expect(p.common).toEqual(expect.arrayContaining(['review', 'challenge']));
    const nativeIds = p.native.map((n) => n.id);
    expect(nativeIds).toContain('fake-native-capability');
    // Advertised statically but its runtime requirement is unmet ⇒ must NOT surface.
    expect(nativeIds).not.toContain('fake-native-unavailable');
  });
});

describe('Quickstart 3 — common capability, read-only + normalized result (FR-005/021, SC-002)', () => {
  it('returns a normalized advisory result with shared severity/category findings', async () => {
    const out = (await host().dispatch('review', [
      '--provider',
      'fake',
      '--objective',
      'review sample diff',
    ])) as { ok: boolean; result: { capabilityType: string; metadata: { advisory: boolean }; findings: { severity: string; category: string }[] } };
    expect(out.ok).toBe(true);
    expect(out.result.capabilityType).toBe('common');
    expect(out.result.metadata.advisory).toBe(true);
    expect(out.result.findings[0]).toMatchObject({ severity: 'low', category: 'maintainability' });
  });
});

describe('Quickstart 4 — secret redaction on outbound context (FR-026, SC-003/012)', () => {
  it('never echoes a raw secret from the objective back in the result', async () => {
    const secret = 'sk-abcDEF012345abcDEF012345abcDEF01';
    const out = (await host().dispatch('review', [
      '--provider',
      'fake',
      '--objective',
      `check config ${secret}`,
    ])) as { ok: boolean; result: { summary?: string } };
    expect(out.ok).toBe(true);
    expect(out.result.summary).toBeDefined();
    expect(out.result.summary).not.toContain(secret);
    expect(out.result.summary).toContain('«redacted:api_key»');
  });
});

describe('Quickstart 5 — read-only by default; write is explicit (FR-006, SC-002)', () => {
  it('runs a read-only capability by default', async () => {
    const out = (await host().dispatch('review', ['--provider', 'fake', '--objective', 'x'])) as {
      ok: boolean;
    };
    expect(out.ok).toBe(true);
  });

  it('refuses to run a read-only capability under workspace-write (write never inferred)', async () => {
    const out = (await host().dispatch('review', [
      '--provider',
      'fake',
      '--objective',
      'x',
      '--access',
      'workspace-write',
    ])) as { ok: boolean; error?: { code: string } };
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('INVALID_TASK');
  });
});

describe('Quickstart 6 — native invocation + preservation + transparent failure (FR-010/011/021)', () => {
  it('preserves the nativeResult payload on success', async () => {
    const out = (await host().dispatch('native', [
      '--provider',
      'fake',
      '--capability',
      'fake-native-capability',
      '--input',
      '{"ok":true}',
    ])) as { ok: boolean; result: { nativeResult?: { capability: string; echo: unknown } } };
    expect(out.ok).toBe(true);
    expect(out.result.nativeResult).toMatchObject({
      capability: 'fake-native-capability',
      echo: { ok: true },
    });
  });

  it('fails transparently for an unknown native capability', async () => {
    const out = (await host().dispatch('native', [
      '--provider',
      'fake',
      '--capability',
      'does-not-exist',
    ])) as { ok: boolean; error?: { code: string } };
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('PROVIDER_NATIVE_CAPABILITY_NOT_FOUND');
  });

  it('rejects invalid native input without silent emulation', async () => {
    const out = (await host().dispatch('native', [
      '--provider',
      'fake',
      '--capability',
      'fake-native-capability',
      '--input',
      '{"bad":1}',
    ])) as { ok: boolean; error?: { code: string } };
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('PROVIDER_NATIVE_INPUT_INVALID');
  });
});

describe('Quickstart 7 — background task lifecycle + session scope (FR-035/036/037, SC-010/011)', () => {
  it('moves a background task queued/running → completed, visible via the same session', async () => {
    const h = host();
    const submitted = (await h.dispatch('review', [
      '--provider',
      'fake',
      '--objective',
      'x',
      '--background',
    ])) as { ok: true; result: { taskId: string; status: string } };
    expect(submitted.ok).toBe(true);
    expect(['queued', 'running']).toContain(submitted.result.status);
    const taskId = submitted.result.taskId;

    await flush();
    const status = (await h.dispatch('status', [taskId])) as { ok: boolean; status: { status: string } };
    expect(status.ok).toBe(true);
    expect(status.status.status).toBe('completed');

    const result = (await h.dispatch('result', [taskId])) as { ok: boolean };
    expect(result.ok).toBe(true);
  });

  it('a fresh session does not know a prior background task id (TASK_NOT_FOUND)', async () => {
    const h1 = host();
    const submitted = (await h1.dispatch('review', [
      '--provider',
      'fake',
      '--objective',
      'x',
      '--background',
    ])) as { ok: true; result: { taskId: string } };
    const oldId = submitted.result.taskId;

    const h2 = host(); // new host session, in-memory store
    const status = (await h2.dispatch('status', [oldId])) as { ok: boolean; error?: { code: string } };
    expect(status.ok).toBe(false);
    expect(status.error?.code).toBe('TASK_NOT_FOUND');
  });
});

describe('Quickstart 8 — independence honesty (FR-019)', () => {
  it('surfaces the independence signal on the result', async () => {
    const out = (await host().dispatch('review', ['--provider', 'fake', '--objective', 'x'])) as {
      ok: boolean;
      result: { metadata: { execution: { independent: boolean } } };
    };
    expect(out.ok).toBe(true);
    // Fake provider is not the primary agent ⇒ execution is genuinely independent.
    expect(out.result.metadata.execution.independent).toBe(true);
  });
});

describe('Quickstart 9 — architecture boundary guard is wired (Constitution II, SC-006)', () => {
  it('ships a dependency-cruiser config and a lint:boundaries script', () => {
    const root = process.cwd();
    expect(existsSync(join(root, '.dependency-cruiser.cjs'))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['lint:boundaries']).toBeDefined();
  });
});
