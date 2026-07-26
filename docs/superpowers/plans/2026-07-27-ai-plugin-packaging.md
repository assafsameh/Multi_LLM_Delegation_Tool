# AI Claude Code Plugin Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship an installable Claude Code plugin named `ai` that exposes `/ai:review`, `/ai:rescue`, `/ai:delegate`, `/ai:capabilities`, `/ai:setup`, etc., deterministically wrapping the existing `ai-orch` CLI — no global npm install, all commands synchronous, provider-native auth guided by a doctor.

**Architecture:** The repo becomes a single-plugin marketplace. A bundled bash launcher (`bin/ai-orch`) bootstraps deps/build on first use and execs the existing `dist/cli/bin.js`. Slash-command markdown files invoke the launcher via `!` (deterministic) and summarize the JSON envelope. One additive, declarative provider `auth` descriptor lets `/ai:setup` render onboarding generically. Core orchestration is otherwise untouched.

**Tech Stack:** TypeScript (Node ≥ 20, ESM), bash, Claude Code plugin manifests, vitest.

**Design spec:** `docs/superpowers/specs/2026-07-27-ai-plugin-packaging-design.md`

---

## File Structure

**Core (additive only):**
- `src/core/providers/provider.ts` — add `ProviderAuth` type + optional `auth` on `LlmProvider`.
- `src/core/capabilities/capability-discovery.ts` — add `auth?` to `ProviderDiscovery`, populate in every `describe()` branch (including unavailable providers, so the doctor can guide fixes).
- `src/providers/{fake,codex,claude,glm}/*-provider.ts` — attach an `auth` descriptor.

**Plugin packaging (new, at repo root):**
- `.claude-plugin/plugin.json` — plugin manifest, name `ai`.
- `.claude-plugin/marketplace.json` — single-plugin marketplace.
- `bin/ai-orch` — bootstrap launcher (executable bash).
- `commands/{setup,review,challenge,delegate,consult,rescue,handoff,capabilities,native,workflow}.md` — slash commands.
- `docs/plugin.md` — install + usage reference.
- `.gitignore` — add `.ai-orch/`.

**Tests:**
- `tests/unit/provider-auth.test.ts` — auth descriptor shape + discovery surfacing.
- `tests/unit/plugin-manifests.test.ts` — manifest lint.
- `tests/unit/plugin-launcher.test.ts` — launcher static lint.
- `tests/unit/plugin-commands.test.ts` — command-file lint.
- `tests/integration/plugin-launcher-e2e.test.ts` — end-to-end launcher run (INTEGRATION-gated).

---

## Task 1: Provider `auth` descriptor surfaced through discovery

**Files:**
- Modify: `src/core/providers/provider.ts`
- Modify: `src/core/capabilities/capability-discovery.ts`
- Modify: `src/providers/fake/fake-provider.ts`
- Test: `tests/unit/provider-auth.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/provider-auth.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { CapabilityDiscovery } from '../../src/core/capabilities/capability-discovery.js';
import { ProviderRegistry } from '../../src/core/providers/provider-registry.js';
import { FakeProvider } from '../../src/providers/fake/fake-provider.js';
import type {
  LlmProvider,
  ProviderCapabilities,
  ProviderHealth,
} from '../../src/core/providers/provider.js';

describe('provider auth descriptor via discovery', () => {
  it('surfaces the auth descriptor for an available provider', async () => {
    const reg = new ProviderRegistry();
    reg.register(new FakeProvider());
    const out = await new CapabilityDiscovery(reg).discoverProvider('fake');
    expect(out.available).toBe(true);
    expect(out.auth).toEqual({ kind: 'session' });
  });

  it('surfaces the auth descriptor even when the provider is unavailable', async () => {
    const unavailable: LlmProvider = {
      id: 'needs-key',
      auth: { kind: 'env', envVar: 'NEEDS_KEY' },
      getCapabilities(): ProviderCapabilities {
        return { common: [], native: [] };
      },
      async healthCheck(): Promise<ProviderHealth> {
        return { providerId: 'needs-key', available: false, reason: 'no key' };
      },
      async executeCommon() {
        throw new Error('unused');
      },
    };
    const reg = new ProviderRegistry();
    reg.register(unavailable);
    const out = await new CapabilityDiscovery(reg).discoverProvider('needs-key');
    expect(out.available).toBe(false);
    expect(out.auth).toEqual({ kind: 'env', envVar: 'NEEDS_KEY' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/provider-auth.test.ts`
Expected: FAIL — `out.auth` is `undefined` (property does not exist yet) / type error on `auth` in the inline provider.

- [ ] **Step 3: Add the `ProviderAuth` type and the optional field**

In `src/core/providers/provider.ts`, add the type just above the `LlmProvider` interface:

```typescript
/**
 * Declarative description of how a provider authenticates. Onboarding is data, not code:
 * `/ai:setup` renders guidance from this descriptor. The orchestrator NEVER reads, stores,
 * or transmits a credential value — it only points the user at the provider-native mechanism.
 */
export interface ProviderAuth {
  kind: 'cli-login' | 'env' | 'session';
  /** Environment variable holding the credential (kind: 'env'). */
  envVar?: string;
  /** Native login command the user runs themselves (kind: 'cli-login'). */
  setupCommand?: string;
  /** Optional documentation URL. */
  helpUrl?: string;
}
```

Then add the optional field to `LlmProvider` (after `readonly id: string;`):

```typescript
  /** How this provider authenticates (declarative; see ProviderAuth). */
  readonly auth?: ProviderAuth;
```

- [ ] **Step 4: Surface `auth` in discovery**

In `src/core/capabilities/capability-discovery.ts`:

Add the import (extend the existing `provider.js` type import):

```typescript
import type { LlmProvider, ProviderAuth } from '../providers/provider.js';
```

Add `auth` to the `ProviderDiscovery` interface (after `native: NativeCapabilityView[];`):

```typescript
  auth?: ProviderAuth;
```

In `describe()`, populate `auth` in **all three** return branches (disabled, unhealthy, available). For the disabled branch:

```typescript
    if (!enabled) {
      return {
        id: provider.id,
        enabled: false,
        available: false,
        common: [],
        native: [],
        ...(provider.auth ? { auth: provider.auth } : {}),
      };
    }
```

For the unhealthy branch, add `if (provider.auth) down.auth = provider.auth;` before `return down;`.

For the available branch (final `return`), add:

```typescript
      ...(provider.auth ? { auth: provider.auth } : {}),
```

- [ ] **Step 5: Give FakeProvider an auth descriptor**

In `src/providers/fake/fake-provider.ts`, add the field right after `readonly id = 'fake';`:

```typescript
  readonly auth = { kind: 'session' as const };
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run tests/unit/provider-auth.test.ts`
Expected: PASS (both cases).

- [ ] **Step 7: Commit**

```bash
git add src/core/providers/provider.ts src/core/capabilities/capability-discovery.ts src/providers/fake/fake-provider.ts tests/unit/provider-auth.test.ts
git commit -m "feat(core): declarative provider auth descriptor surfaced via discovery"
```

---

## Task 2: Auth descriptors on the real providers

**Files:**
- Modify: `src/providers/codex/codex-provider.ts`
- Modify: `src/providers/claude/claude-provider.ts`
- Modify: `src/providers/glm/glm-provider.ts`
- Test: `tests/unit/provider-auth.test.ts` (extend)

- [ ] **Step 1: Extend the failing test**

Append to `tests/unit/provider-auth.test.ts`:

```typescript
import { CodexProvider } from '../../src/providers/codex/codex-provider.js';
import { ClaudeProvider } from '../../src/providers/claude/claude-provider.js';
import { GlmProvider } from '../../src/providers/glm/glm-provider.js';
import { ExecaCliRunner } from '../../src/transports/cli/cli-runner.js';
import { FetchHttpTransport } from '../../src/transports/http/http-transport.js';

describe('real provider auth descriptors', () => {
  it('codex authenticates via cli-login (codex login)', () => {
    const p = new CodexProvider(new ExecaCliRunner('codex'));
    expect(p.auth).toEqual({ kind: 'cli-login', setupCommand: 'codex login' });
  });

  it('claude authenticates via the current session', () => {
    const p = new ClaudeProvider(new ExecaCliRunner('claude'));
    expect(p.auth).toEqual({ kind: 'session' });
  });

  it('glm authenticates via the GLM_API_KEY environment variable', () => {
    const p = new GlmProvider(new FetchHttpTransport());
    expect(p.auth).toEqual({ kind: 'env', envVar: 'GLM_API_KEY' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/provider-auth.test.ts`
Expected: FAIL — `p.auth` is `undefined` for codex/claude/glm.

- [ ] **Step 3: Add each descriptor**

`src/providers/codex/codex-provider.ts`, after `readonly id = 'codex';`:

```typescript
  readonly auth = { kind: 'cli-login' as const, setupCommand: 'codex login' };
```

`src/providers/claude/claude-provider.ts`, after `readonly id = 'claude';`:

```typescript
  readonly auth = { kind: 'session' as const };
```

`src/providers/glm/glm-provider.ts`, after `readonly id = 'glm';`:

```typescript
  readonly auth = { kind: 'env' as const, envVar: 'GLM_API_KEY' };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/provider-auth.test.ts`
Expected: PASS (all five cases).

- [ ] **Step 5: Verify boundaries still hold**

Run: `npm run lint:boundaries`
Expected: no violations (core still independent of providers/hosts/transports).

- [ ] **Step 6: Commit**

```bash
git add src/providers/codex/codex-provider.ts src/providers/claude/claude-provider.ts src/providers/glm/glm-provider.ts tests/unit/provider-auth.test.ts
git commit -m "feat(providers): declare codex/claude/glm auth descriptors"
```

---

## Task 3: Plugin manifests

**Files:**
- Create: `.claude-plugin/plugin.json`
- Create: `.claude-plugin/marketplace.json`
- Test: `tests/unit/plugin-manifests.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/plugin-manifests.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const readJson = (p: string): unknown => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

describe('plugin manifests', () => {
  it('plugin.json declares the "ai" plugin at the package version', () => {
    const pkg = readJson('package.json') as { version: string };
    const plugin = readJson('.claude-plugin/plugin.json') as {
      name: string;
      version: string;
      description: string;
    };
    expect(plugin.name).toBe('ai');
    expect(plugin.version).toBe(pkg.version);
    expect(plugin.description.length).toBeGreaterThan(0);
  });

  it('marketplace.json lists the "ai" plugin sourced from the repo root', () => {
    const market = readJson('.claude-plugin/marketplace.json') as {
      name: string;
      plugins: Array<{ name: string; source: string }>;
    };
    const ai = market.plugins.find((p) => p.name === 'ai');
    expect(ai).toBeDefined();
    expect(ai?.source).toBe('./');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/plugin-manifests.test.ts`
Expected: FAIL — `ENOENT` (files do not exist).

- [ ] **Step 3: Create `.claude-plugin/plugin.json`**

```json
{
  "name": "ai",
  "version": "0.3.0",
  "description": "Multi-LLM Orchestrator — provider-agnostic review, delegation, rescue, and handoff via the ai-orch engine. All external provider output is advisory.",
  "author": { "name": "Sameh Assaf", "email": "assaf.sameh@gmail.com" }
}
```

- [ ] **Step 4: Create `.claude-plugin/marketplace.json`**

```json
{
  "name": "multi-llm-orchestrator",
  "owner": { "name": "Sameh Assaf", "email": "assaf.sameh@gmail.com" },
  "plugins": [
    {
      "name": "ai",
      "source": "./",
      "description": "Multi-LLM Orchestrator plugin (ai-orch engine): /ai:review, /ai:delegate, /ai:rescue, /ai:handoff, /ai:capabilities, /ai:setup."
    }
  ]
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/unit/plugin-manifests.test.ts`
Expected: PASS.

> Note: keep `plugin.json` `version` in sync with `package.json` (`0.3.0`). If the package version changes, update both — the test enforces it.

- [ ] **Step 6: Commit**

```bash
git add .claude-plugin/plugin.json .claude-plugin/marketplace.json tests/unit/plugin-manifests.test.ts
git commit -m "feat(plugin): add ai plugin and single-plugin marketplace manifests"
```

---

## Task 4: Bootstrap launcher `bin/ai-orch`

**Files:**
- Create: `bin/ai-orch`
- Modify: `.gitignore`
- Test: `tests/unit/plugin-launcher.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/plugin-launcher.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const launcher = resolve(__dirname, '../../bin/ai-orch');

describe('bin/ai-orch launcher', () => {
  const src = (): string => readFileSync(launcher, 'utf8');

  it('is an executable bash script', () => {
    const mode = statSync(launcher).mode;
    expect(mode & 0o111).not.toBe(0); // at least one execute bit
    expect(src().startsWith('#!/usr/bin/env bash')).toBe(true);
  });

  it('resolves the plugin root and execs the built CLI', () => {
    const s = src();
    expect(s).toContain('CLAUDE_PLUGIN_ROOT');
    expect(s).toContain('dist/cli/bin.js');
    expect(s).toContain('exec node');
  });

  it('bootstraps deps/build with output routed to stderr', () => {
    const s = src();
    expect(s).toContain('npm install');
    expect(s).toContain('npm run build');
    expect(s).toContain('>&2');
  });

  it('defaults AI_ORCH_DB to a per-plugin data dir only when unset', () => {
    const s = src();
    expect(s).toContain('AI_ORCH_DB');
    expect(s).toContain('.ai-orch');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/plugin-launcher.test.ts`
Expected: FAIL — `ENOENT` (launcher does not exist).

- [ ] **Step 3: Create `bin/ai-orch`**

```bash
#!/usr/bin/env bash
# Bundled launcher for the Multi-LLM Orchestrator Claude Code plugin.
# Deterministically runs the local ai-orch CLI, bootstrapping deps/build on first use.
# All bootstrap output goes to stderr so stdout stays a clean JSON envelope.
set -euo pipefail

ROOT="${CLAUDE_PLUGIN_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CLI="$ROOT/dist/cli/bin.js"

log() { printf '[ai-orch launcher] %s\n' "$1" >&2; }

# 1. Dependencies (better-sqlite3 is native; a local install is required).
if [ ! -d "$ROOT/node_modules" ]; then
  log "installing dependencies (first run)…"
  (cd "$ROOT" && npm install --no-fund --no-audit) >&2
fi

# 2. Build if the CLI is missing or older than any TypeScript source.
if [ ! -f "$CLI" ] || [ -n "$(find "$ROOT/src" -name '*.ts' -newer "$CLI" -print -quit 2>/dev/null)" ]; then
  log "building ai-orch…"
  (cd "$ROOT" && npm run build) >&2
fi

# 3. Durable-by-default persistence unless the user configured AI_ORCH_DB.
if [ -z "${AI_ORCH_DB:-}" ]; then
  mkdir -p "$ROOT/.ai-orch"
  export AI_ORCH_DB="$ROOT/.ai-orch/orchestrator.db"
fi

# 4. Hand off to the real CLI (inherits env; passes exit code through).
exec node "$CLI" "$@"
```

- [ ] **Step 4: Make it executable**

Run: `chmod +x bin/ai-orch`

- [ ] **Step 5: Ignore the launcher data dir**

Add to `.gitignore` (new line):

```
.ai-orch/
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run tests/unit/plugin-launcher.test.ts`
Expected: PASS (all four cases).

- [ ] **Step 7: Commit**

```bash
git add bin/ai-orch .gitignore tests/unit/plugin-launcher.test.ts
git commit -m "feat(plugin): bundled bootstrap launcher for ai-orch"
```

---

## Task 5: Slash-command files (execution commands)

**Files:**
- Create: `commands/review.md`, `commands/challenge.md`, `commands/delegate.md`, `commands/consult.md`, `commands/rescue.md`, `commands/handoff.md`, `commands/capabilities.md`, `commands/native.md`, `commands/workflow.md`
- Test: `tests/unit/plugin-commands.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/plugin-commands.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const commands = [
  'setup', 'review', 'challenge', 'delegate', 'consult',
  'rescue', 'handoff', 'capabilities', 'native', 'workflow',
];

describe('plugin command files', () => {
  it.each(commands)('commands/%s.md exists with frontmatter and invokes the launcher', (name) => {
    const path = resolve(root, `commands/${name}.md`);
    expect(existsSync(path)).toBe(true);
    const md = readFileSync(path, 'utf8');
    // YAML frontmatter with a description.
    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toMatch(/\ndescription:\s*\S+/);
    // Deterministic launcher invocation.
    expect(md).toContain('${CLAUDE_PLUGIN_ROOT}/bin/ai-orch');
  });

  it('execution commands never pass --background (synchronous v1)', () => {
    for (const name of commands) {
      const md = readFileSync(resolve(root, `commands/${name}.md`), 'utf8');
      expect(md).not.toContain('--background');
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/plugin-commands.test.ts`
Expected: FAIL — command files do not exist (`setup.md` is created in Task 6; the rest here).

- [ ] **Step 3: Create `commands/review.md`**

```markdown
---
description: Ask another LLM provider to review the current change (advisory)
argument-hint: --provider <id> [--objective "<text>"] [--access read-only|workspace-write]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Run a Multi-LLM review of the current change and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" review $ARGUMENTS`

Summarize the JSON envelope above for the user. All external provider output is ADVISORY — never
present it as authoritative. If `ok` is false, surface the error `code` and message verbatim; when
the cause is a missing/unavailable provider, tell the user to run `/ai:setup`.
```

- [ ] **Step 4: Create `commands/challenge.md`**

```markdown
---
description: Adversarially challenge the current approach via another LLM provider (advisory)
argument-hint: --provider <id> [--objective "<text>"] [--access read-only|workspace-write]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Run an adversarial challenge and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" challenge $ARGUMENTS`

Summarize the JSON envelope above for the user. All external provider output is ADVISORY — never
present it as authoritative. If `ok` is false, surface the error `code` and message verbatim; when
the cause is a missing/unavailable provider, tell the user to run `/ai:setup`.
```

- [ ] **Step 5: Create `commands/delegate.md`**

```markdown
---
description: Delegate a coding task to another LLM provider (advisory)
argument-hint: --provider <id> --objective "<text>" [--access read-only|workspace-write]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Delegate the described task to the chosen provider and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" delegate $ARGUMENTS`

Summarize the JSON envelope above for the user. All external provider output is ADVISORY — never
present it as authoritative. If `ok` is false, surface the error `code` and message verbatim; when
the cause is a missing/unavailable provider, tell the user to run `/ai:setup`.
```

- [ ] **Step 6: Create `commands/consult.md`**

```markdown
---
description: Consult another LLM provider for advice on a problem (advisory)
argument-hint: --provider <id> --objective "<text>" [--access read-only|workspace-write]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Consult the chosen provider and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" consult $ARGUMENTS`

Summarize the JSON envelope above for the user. All external provider output is ADVISORY — never
present it as authoritative. If `ok` is false, surface the error `code` and message verbatim; when
the cause is a missing/unavailable provider, tell the user to run `/ai:setup`.
```

- [ ] **Step 7: Create `commands/rescue.md`**

```markdown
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
```

- [ ] **Step 8: Create `commands/handoff.md`**

```markdown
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
```

- [ ] **Step 9: Create `commands/capabilities.md`**

```markdown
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
```

- [ ] **Step 10: Create `commands/native.md`**

```markdown
---
description: Invoke a provider-native capability (e.g. codex apply-diff)
argument-hint: --provider <id> --capability <id> [--input <json>] [--allow-write] [--allow-unredacted]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Invoke the named provider-native capability and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" native $ARGUMENTS`

Summarize the JSON envelope above. Native capability sets differ per provider by design. Writes
require explicit `--allow-write`. If `ok` is false, surface the error `code` and message verbatim;
for a missing provider or capability, point the user to `/ai:capabilities` and `/ai:setup`.
```

- [ ] **Step 11: Create `commands/workflow.md`**

```markdown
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
```

- [ ] **Step 12: Run test to verify remaining failures are only `setup.md`**

Run: `npx vitest run tests/unit/plugin-commands.test.ts`
Expected: FAIL only on the `setup` case (`commands/setup.md` missing); all other command cases PASS.

- [ ] **Step 13: Commit**

```bash
git add commands/review.md commands/challenge.md commands/delegate.md commands/consult.md commands/rescue.md commands/handoff.md commands/capabilities.md commands/native.md commands/workflow.md tests/unit/plugin-commands.test.ts
git commit -m "feat(plugin): synchronous execution slash commands over ai-orch"
```

---

## Task 6: `/ai:setup` doctor command

**Files:**
- Create: `commands/setup.md`
- Test: `tests/unit/plugin-commands.test.ts` (already asserts `setup.md`)

- [ ] **Step 1: Confirm the failing case**

Run: `npx vitest run tests/unit/plugin-commands.test.ts`
Expected: FAIL on the `setup` case only.

- [ ] **Step 2: Create `commands/setup.md`**

```markdown
---
description: Validate the Multi-LLM Orchestrator environment and guide provider setup
argument-hint: (no arguments)
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/ai-orch:*)
---
Validate the orchestrator environment and guide the user through provider setup. The first run
may take a moment while the launcher installs dependencies and builds the CLI (progress prints to
the terminal, not into this JSON).

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" capabilities`

Using the JSON envelope above, produce a readiness report:

- List each provider and whether it is `available`.
- For every UNAVAILABLE provider, read its `auth` descriptor and give the exact native fix:
  - `kind: "cli-login"` → tell the user to run its `setupCommand` (e.g. `codex login`) themselves
    in a terminal.
  - `kind: "env"` → tell the user to set its `envVar` (e.g. `export GLM_API_KEY=…`) in their shell
    environment, then re-run the command.
  - `kind: "session"` → note it uses the current session; no key required.
- NEVER ask the user to paste a secret into this conversation. NEVER store a credential.
- Note that durable persistence defaults to `${CLAUDE_PLUGIN_ROOT}/.ai-orch/orchestrator.db` unless
  the user sets `AI_ORCH_DB`.
- Finish with the four headline commands: `/ai:review`, `/ai:delegate`, `/ai:rescue`,
  `/ai:capabilities`.
```

- [ ] **Step 3: Run test to verify it passes**

Run: `npx vitest run tests/unit/plugin-commands.test.ts`
Expected: PASS (all command cases including `setup`).

- [ ] **Step 4: Commit**

```bash
git add commands/setup.md
git commit -m "feat(plugin): /ai:setup doctor with provider-native auth guidance"
```

---

## Task 7: End-to-end launcher integration test (INTEGRATION-gated)

**Files:**
- Create: `tests/integration/plugin-launcher-e2e.test.ts`

This test actually executes the launcher (which self-bootstraps) and asserts a clean JSON envelope
on stdout using the credential-free fake provider. It is opt-in (`INTEGRATION=1`) so credential-free
default CI stays fast.

- [ ] **Step 1: Write the test**

Create `tests/integration/plugin-launcher-e2e.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const launcher = resolve(root, 'bin/ai-orch');

describe('bin/ai-orch end-to-end', () => {
  it('runs capabilities and returns an ok JSON envelope on stdout', () => {
    // Launcher self-bootstraps (install/build) if needed; build chatter is on stderr.
    const stdout = execFileSync('bash', [launcher, 'capabilities', '--provider', 'fake'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 600_000,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const parsed = JSON.parse(stdout) as { ok: boolean; providers: Array<{ id: string }> };
    expect(parsed.ok).toBe(true);
    expect(parsed.providers.some((p) => p.id === 'fake')).toBe(true);
  });
});
```

- [ ] **Step 2: Run the integration test**

Run: `INTEGRATION=1 npx vitest run tests/integration/plugin-launcher-e2e.test.ts`
Expected: PASS — stdout parses to `{ ok: true, ... }` with the `fake` provider present. (First run may build; output goes to stderr.)

- [ ] **Step 3: Confirm it is excluded from the default run**

Run: `npx vitest run tests/integration/plugin-launcher-e2e.test.ts`
Expected: no tests run (integration excluded unless `INTEGRATION=1`), per `vitest.config.ts`.

- [ ] **Step 4: Commit**

```bash
git add tests/integration/plugin-launcher-e2e.test.ts
git commit -m "test(plugin): INTEGRATION-gated end-to-end launcher smoke test"
```

---

## Task 8: Documentation and final verification

**Files:**
- Create: `docs/plugin.md`
- Modify: `README.md`

- [ ] **Step 1: Create `docs/plugin.md`**

```markdown
# Claude Code Plugin (`ai`)

Install the Multi-LLM Orchestrator as a Claude Code plugin and drive it with `/ai:*` slash
commands — no manual `ai-orch` CLI calls, no global npm install. `ai-orch` remains the engine.

## Install

From a Claude Code session, add this repository as a marketplace and install the plugin:

```
/plugin marketplace add /absolute/path/to/Multi_LLM_Delegation_Tool
/plugin install ai
```

On first use the bundled launcher (`bin/ai-orch`) installs dependencies and builds the CLI
locally (progress prints to the terminal). Nothing is installed globally.

## First run

```
/ai:setup
```

`/ai:setup` reports which providers are available and, for any that are not, prints the exact
provider-native fix:

- **Codex** — run `codex login` yourself in a terminal.
- **Claude** — uses your current Claude Code session; no key required.
- **GLM** — set `GLM_API_KEY` in your shell environment.

Secrets are never requested in chat and never stored by the plugin.

## Commands

- `/ai:review --provider <id> [--objective "<text>"]` — advisory review of the current change.
- `/ai:challenge …` — adversarial challenge.
- `/ai:delegate --provider <id> --objective "<text>"` — delegate a coding task.
- `/ai:consult --provider <id> --objective "<text>"` — consult for advice.
- `/ai:rescue --provider <id> --prompt "<problem>" [--access workspace-write]` — bounded
  diagnose→propose→apply→verify workflow (writes require explicit `--access workspace-write`).
- `/ai:handoff --provider <id> --objective "<text>"` — hand off redacted context.
- `/ai:capabilities [--provider <id>]` — availability + capability discovery.
- `/ai:native --provider <id> --capability <id>` — provider-native capability.
- `/ai:workflow <list|inspect|resume-plan|resume|resolve-interruption>` — durable run recovery.

All external provider output is advisory. Commands are synchronous in v1 (no detached background
jobs; `status`/`result`/`cancel` are deferred).

## Persistence

Durable persistence defaults to `<plugin>/.ai-orch/orchestrator.db` (gitignored). Override with
`AI_ORCH_DB=/absolute/path.db` in your environment.
```

- [ ] **Step 2: Add a pointer in `README.md`**

Add this block immediately after the "Commands (`ai-orch`)" section (after the closing fence of the
command list, before "## Providers & capability mapping"):

```markdown
## Claude Code plugin (`/ai:*`)

Prefer slash commands over manual CLI calls? Install the bundled plugin and use `/ai:review`,
`/ai:delegate`, `/ai:rescue`, `/ai:capabilities`, and `/ai:setup` directly inside Claude Code.
See **[docs/plugin.md](docs/plugin.md)**. `ai-orch` remains the execution engine.
```

- [ ] **Step 3: Run the full deterministic suite**

Run: `npm run build && npm test && npm run lint:boundaries`
Expected: build succeeds; all tests pass; no boundary violations.

- [ ] **Step 4: Manual end-to-end verification (documented, not automated)**

In a Claude Code session:
1. `/plugin marketplace add <repo path>` then `/plugin install ai`.
2. `/ai:setup` — confirm the readiness report renders and unavailable providers show native fixes.
3. `/ai:capabilities` — confirm the fake provider (and any live ones) appear.
4. `/ai:review --provider fake --objective "smoke test"` — confirm an advisory summary, and that the
   `!` invocation runs without an unexpected extra permission prompt. If a prompt appears, adjust the
   `allowed-tools` matcher in the command frontmatter until the scoped launcher call is permitted.

- [ ] **Step 5: Commit**

```bash
git add docs/plugin.md README.md
git commit -m "docs(plugin): install + usage guide and README pointer"
```

---

## Self-Review Notes

- **Spec coverage:** launcher/bootstrap (§4 → Task 4), synchronous commands + omitted status/result/cancel (§5, §6 → Tasks 5–6), provider-native auth + `/ai:setup` (§6 → Tasks 1–2, 6), additive `auth` descriptor (§6.4 → Task 1), manifests (§3 → Task 3), testing (§8 → Tasks 1–7), honesty/security notes carried into command prompts and `docs/plugin.md` (§7 → Tasks 5–6, 8), `AI_ORCH_DB` default + `.ai-orch/` gitignore (§4, §9 → Task 4).
- **Type consistency:** `ProviderAuth` (kind `cli-login|env|session`, `envVar`, `setupCommand`, `helpUrl`) is defined in Task 1 and reused verbatim in Tasks 2 and 6; `ProviderDiscovery.auth` added in Task 1 is consumed by `/ai:setup` (Task 6) and the capabilities command (unchanged — it returns `ProviderDiscovery[]` directly).
- **No placeholders:** every code/markdown artifact is shown in full; command files are listed individually rather than by reference.
```
