# Design: `ai` Claude Code Plugin (Packaging over `ai-orch`)

**Date:** 2026-07-27
**Status:** Proposed (awaiting spec approval)
**Scope:** Packaging + host integration only. No changes to `src/core/**` except one additive,
declarative provider-`auth` descriptor.

## 1. Goal

Give the Multi-LLM Orchestrator an installation and onboarding experience comparable to
[`openai/codex-plugin-cc`](https://github.com/openai/codex-plugin-cc): a user installs a Claude
Code plugin and immediately runs `/ai:review`, `/ai:rescue`, `/ai:delegate`, `/ai:capabilities`
— without manually invoking the `ai-orch` CLI.

`ai-orch` remains the execution engine. The plugin is a thin, deterministic wrapper.

### Non-goals (v1)

- No detached background jobs, worker, or daemon (all commands are synchronous/blocking).
- No `/ai:status`, `/ai:result`, `/ai:cancel` — these are background-lifecycle commands that
  cannot return live state in the one-shot CLI model and would report `TASK_NOT_FOUND`. Deferred
  to a future v2 that ships a long-lived runtime.
- No secret capture, no secret storage, no OS keychain. (See §6.)

## 2. Architecture

The repository itself becomes a single-plugin Claude Code marketplace. Command flow:

```
/ai:review …
  → commands/review.md            (slash command; deterministic `!` invocation)
  → !"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" review …   (bundled launcher)
  → node "$ROOT/dist/cli/bin.js" review …           (existing CLI entry, package.json bin)
  → ClaudeCodeHost.dispatch("review", …)            (existing core; unchanged)
```

`${CLAUDE_PLUGIN_ROOT}` resolves to the installed clone. The launcher runs the CLI that already
exists in that clone. The model never chooses whether to run the CLI — the `!` prefix executes
it deterministically and injects the JSON envelope into the command context.

## 3. New files

Nothing under `src/core/**` is modified except the additive `auth` descriptor (§6.4).

```
.claude-plugin/marketplace.json     # single-plugin marketplace manifest
.claude-plugin/plugin.json          # plugin manifest; name "ai" ⇒ /ai:* namespace
bin/ai-orch                         # bootstrap launcher (bash, executable)
commands/setup.md                   # /ai:setup       (doctor + bootstrap + guided auth)
commands/review.md                  # /ai:review
commands/challenge.md               # /ai:challenge   (adversarial review)
commands/delegate.md                # /ai:delegate
commands/consult.md                 # /ai:consult
commands/rescue.md                  # /ai:rescue      → ai-orch workflow rescue
commands/handoff.md                 # /ai:handoff     → ai-orch workflow handoff
commands/capabilities.md            # /ai:capabilities
commands/native.md                  # /ai:native
commands/workflow.md                # /ai:workflow    (list|inspect|resume-plan|resume|resolve-interruption)
docs/plugin.md                      # install + usage reference
.gitignore                          # add .ai-orch/ (launcher data dir; DB + logs)
```

## 4. The launcher `bin/ai-orch`

A bash script that is deterministic, idempotent, and self-bootstrapping.

1. **Resolve root.** `ROOT="${CLAUDE_PLUGIN_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"`.
2. **Idempotent bootstrap** (self-contained; no global npm install):
   - If `node_modules/` is missing → `npm install` (in `$ROOT`).
   - If `dist/cli/bin.js` is missing or older than `src/` → `npm run build`.
   - All install/build output goes to **stderr** so stdout stays a clean JSON envelope.
   - `better-sqlite3` is a native dependency, so this local install/build step is required — it
     cannot be replaced by committing prebuilt artifacts portably.
3. **Durable-by-default persistence.** If `AI_ORCH_DB` is unset, default it to
   `$ROOT/.ai-orch/orchestrator.db` (gitignored) so `/ai:workflow inspect|resume` work out of
   the box. A user-supplied `AI_ORCH_DB` always wins.
4. **Exec.** `exec node "$ROOT/dist/cli/bin.js" "$@"` — inherits the environment (so
   `GLM_API_KEY`, `codex login` state, etc. flow through) and passes the CLI exit code through.

The launcher never reads, prints, or stores any secret value.

## 5. Command files

Each `commands/*.md` has frontmatter and a deterministic body.

Frontmatter:
- `description` — one line shown in the slash menu.
- `argument-hint` — mirrors the CLI usage (e.g. `--provider <id> [--objective "<text>"] [--access <mode>]`).
- `allowed-tools` — scoped to the launcher invocation so the `!` call runs without a broad Bash grant.

Body pattern (example, `review.md`):

```markdown
Run a Multi-LLM review of the current change and summarize the advisory result.

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-orch" review $ARGUMENTS`

Summarize the JSON envelope above for the user. All external provider output is ADVISORY —
never present it as authoritative. If the envelope is a typed error (`ok: false`), surface the
error `code` and message verbatim and, when the cause is a missing provider, point the user to
`/ai:setup`.
```

Every command:
- passes `$ARGUMENTS` straight through to the corresponding `ai-orch` subcommand (no `--background`),
- instructs the model to preserve advisory framing and surface typed error envelopes verbatim,
- never asks the user to paste a secret into the conversation.

Command → CLI mapping:

| Slash command | `ai-orch` invocation |
|---|---|
| `/ai:review` | `review` |
| `/ai:challenge` | `challenge` |
| `/ai:delegate` | `delegate` |
| `/ai:consult` | `consult` |
| `/ai:rescue` | `workflow rescue` |
| `/ai:handoff` | `workflow handoff` |
| `/ai:capabilities` | `capabilities` |
| `/ai:native` | `native` |
| `/ai:workflow` | `workflow list\|inspect\|resume-plan\|resume\|resolve-interruption` (pass-through) |
| `/ai:setup` | doctor (see §6) |

## 6. Credentials & onboarding — "like codex-plugin-cc"

Credentials are handled the way the reference plugin handles them: **provider-native auth,
guided by a doctor command, never captured or stored by the plugin.** This preserves the
project's core invariant (README: *"Secrets are never stored in config files"*; the
`context-redactor` boundary keeps keys off disk and out of transcripts).

### 6.1 Rejected alternatives (and why)

- **Interactive key prompt in a slash command** — a slash command has no masked input; the key
  would enter the Claude Code transcript, be sent to the model, and possibly be logged. This is
  exactly the leak the redaction boundary exists to prevent. Rejected.
- **Storing the key in plugin config** — plaintext secret on disk; violates the no-secrets-in-config
  invariant. Rejected.
- **Auto-continuing the original command after a mid-command credential step** — pressures users
  to paste secrets into chat to "unblock" the run. Rejected.
- **OS keychain storage** — the only legitimate "store securely" option, but heavy cross-platform
  work that competes with provider-owned auth. Deferred to a possible v2 (keychain-only, never a
  config file, never the transcript).

### 6.2 Behavior on missing credentials

Commands **fail helpfully, never silently.** When a provider is unavailable, the command surfaces
the CLI's typed error and names the exact provider-native fix, then points to `/ai:setup`:

> `glm` is unavailable: set `GLM_API_KEY` in your environment, then re-run. See `/ai:setup`.

Execution and onboarding are decoupled: detect → guide → user configures → re-run. Same step
count as codex-plugin-cc; no secret ever transits the model.

### 6.3 `/ai:setup` (the doctor — closes gap F-03)

Runs the launcher's bootstrap and reports readiness. It is advisory and offers provider-native
actions; it never mutates or captures a credential value.

- Checks Node ≥ 20; triggers the launcher bootstrap (install + build).
- Runs `ai-orch capabilities` and renders per-provider readiness.
- For each unavailable provider, prints the exact native fix from the `auth` descriptor:
  - Codex → offer to run `codex login` (native OAuth, stored by the Codex CLI).
  - Claude → "uses your Claude Code session; no key required."
  - GLM → "set `GLM_API_KEY` in your shell environment."
- Reports the effective `AI_ORCH_DB` path.

### 6.4 Provider `auth` descriptor (the one sanctioned core touch — multi-provider future)

Add a declarative, additive field to the provider contract so onboarding is **data, not code**:

```ts
auth: {
  kind: 'cli-login' | 'env' | 'session';
  envVar?: string;        // e.g. 'GLM_API_KEY'
  setupCommand?: string;  // e.g. 'codex login'
  helpUrl?: string;
}
```

`capabilities` and `/ai:setup` render it generically. Adding Gemini/OpenAI later is a single
descriptor entry (`{ kind: 'env', envVar: 'OPENAI_API_KEY' }`) with zero new onboarding logic.
This is the only change outside packaging, and it is purely additive metadata — no behavioral or
boundary change to core orchestration.

## 7. Security & honesty guarantees (preserved)

- Read-only default is unchanged; `apply`/write still requires explicit `--access workspace-write`
  and a provider-supported write capability.
- Advisory framing is carried into every command prompt.
- The launcher forwards `capabilities` truthfully — it never fabricates provider availability.
- No secret is ever read into, printed by, or stored by the plugin; `.ai-orch/` (DB + logs) is
  gitignored.

## 8. Testing (outside core)

- **Smoke test:** invoke `bin/ai-orch capabilities` (or `help`) and assert an `ok` JSON envelope
  on stdout with the fake provider available; assert install/build chatter went to stderr only.
- **Manifest/command lint:** every `commands/*.md` exists, has required frontmatter, and references
  the launcher; `plugin.json` / `marketplace.json` parse and their names line up (`ai` ⇒ `/ai:`).
- **`auth` descriptor test:** each registered provider exposes a well-formed `auth` descriptor;
  `/ai:setup` rendering is driven only by that data.
- **Manual verification (documented in `docs/plugin.md`):**
  `/plugin marketplace add .` → `/plugin install ai` → `/ai:setup` → `/ai:capabilities` →
  `/ai:review --provider fake --objective "smoke"`.

## 9. Open decisions (baked in unless the reviewer objects)

1. `AI_ORCH_DB` defaults to a gitignored per-plugin path (durable-by-default) — **decided: yes**.
2. Omit `/ai:status|result|cancel` in v1 — **decided: yes** (honesty; background deferred).
3. Add the additive provider `auth` descriptor to core — **decided: yes** (enables generic doctor
   + multi-provider onboarding-as-data).
