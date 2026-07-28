#!/usr/bin/env node
import { createLogger } from '../core/logging/logger.js';
import { ProviderRegistry } from '../core/providers/provider-registry.js';
import { ClaudeCodeHost } from '../hosts/claude-code/claude-code-host.js';
import { ClaudeProvider } from '../providers/claude/claude-provider.js';
import { CodexProvider } from '../providers/codex/codex-provider.js';
import { FakeProvider } from '../providers/fake/fake-provider.js';
import { GlmProvider } from '../providers/glm/glm-provider.js';
import { KimiProvider } from '../providers/kimi/kimi-provider.js';
import { ExecaCliRunner } from '../transports/cli/cli-runner.js';
import { FetchHttpTransport } from '../transports/http/http-transport.js';
import { resolveCliConfig } from './cli-config.js';

function emit(output: { ok: boolean }): never {
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  process.exit(output.ok ? 0 : 1);
}

/**
 * `ai-orch` entry point. Registers the real providers behind their transports and the
 * deterministic FakeProvider, then routes through the long-lived Claude Code host adapter.
 * Secrets come from the environment (never config files). Logs go to stderr so stdout stays
 * reserved for the JSON envelope.
 */
async function main(): Promise<void> {
  const registry = new ProviderRegistry();
  registry.register(new CodexProvider(new ExecaCliRunner('codex')));
  registry.register(new ClaudeProvider(new ExecaCliRunner('claude')));
  registry.register(
    new GlmProvider(new FetchHttpTransport(), {
      ...(process.env.GLM_API_KEY ? { apiKey: process.env.GLM_API_KEY } : {}),
    }),
  );
  registry.register(
    new KimiProvider(new FetchHttpTransport(), {
      // Secret from the environment only (never config files). Endpoint/model are
      // overridable for the China endpoint or a pinned model without code changes.
      ...(process.env.MOONSHOT_API_KEY ? { apiKey: process.env.MOONSHOT_API_KEY } : {}),
      ...(process.env.KIMI_BASE_URL ? { baseUrl: process.env.KIMI_BASE_URL } : {}),
      ...(process.env.KIMI_MODEL ? { model: process.env.KIMI_MODEL } : {}),
    }),
  );
  registry.register(new FakeProvider());

  const logger = createLogger({ write: (s) => process.stderr.write(s) });
  // Durable SQLite persistence (and thus workflow recovery/resume across host restarts) is
  // opt-in via AI_ORCH_DB; unset ⇒ in-memory default (unchanged behavior).
  const config = resolveCliConfig(process.env);
  const host = new ClaudeCodeHost({
    registry,
    host: process.env.AI_ORCH_HOST ?? 'claude-code',
    primaryAgent: process.env.AI_ORCH_PRIMARY_AGENT ?? 'claude',
    logger,
    ...(config ? { config } : {}),
  });

  const [command = 'help', ...rest] = process.argv.slice(2);
  // Close the host (and any durable SQLite connection) before emit() exits the process, so the
  // connection is released cleanly rather than relying on abrupt process teardown. close() is a
  // no-op for the in-memory default.
  const output = await host.dispatch(command, rest).finally(() => host.close());
  emit(output);
}

void main();
