# Multi-LLM Orchestrator (V1)

A provider-agnostic orchestrator that lets a primary AI coding agent use other LLM providers as
peers through two separate capability layers — portable **common capabilities** and explicit
**provider-native capabilities** — with a bounded task manager, secret redaction, and honest
availability/cancellation reporting. All external provider output is **advisory**.

See the full spec under [`specs/001-multi-llm-orchestrator/`](specs/001-multi-llm-orchestrator/)
(spec, plan, contracts, capability matrix) and the governing
[constitution](.specify/memory/constitution.md).

## Installation

> This tool is **not published to npm** — don't `npm install multi-llm-orchestrator`.
> Install it either as a Claude Code plugin (recommended) or as a standalone CLI, both from
> this Git repository.

### Prerequisites

- **Node.js ≥ 20** (20 LTS).
- **git**.
- A **C toolchain** for the first install — `better-sqlite3` is a native module:
  - Linux: `build-essential python3`
  - macOS: Xcode Command Line Tools (`xcode-select --install`)
  - Windows: VS Build Tools
- **Claude Code** — only for the plugin path (Option A).

### Option A — Claude Code plugin (recommended)

Drive everything with `/ai:*` slash commands, no manual CLI calls. From a Claude Code session:

```
/plugin marketplace add assafsameh/Multi_LLM_Delegation_Tool
/plugin install ai
/ai:setup            # reports which providers are available + how to fix any that aren't
```

On first use the bundled launcher installs dependencies and builds the CLI locally — nothing is
installed globally. Full reference: **[docs/plugin.md](docs/plugin.md)**.

### Option B — standalone CLI (without Claude Code)

```bash
git clone https://github.com/assafsameh/Multi_LLM_Delegation_Tool.git
cd Multi_LLM_Delegation_Tool
npm install                        # builds better-sqlite3 (needs the C toolchain above)
npm run build                      # compiles TypeScript → dist/
node dist/cli/bin.js capabilities  # verify it runs
npm link                           # optional: expose `ai-orch` globally
```

### Providers (optional, auto-detected)

Real providers are auto-detected; unavailable ones are simply not advertised. None are required to
run the tool or its tests.

- **Codex** — `codex` CLI, authenticated (`codex login`)
- **Claude** — `claude` CLI (uses your current Claude Code session; no key)
- **GLM** — HTTP API, `GLM_API_KEY` in the environment
- **Kimi** — Moonshot HTTP API, `MOONSHOT_API_KEY` in the environment

## Build & test (contributors)

```bash
npm install
npm run build
npm test               # deterministic, credential-free (FakeProvider + fakes)
npm run lint:boundaries  # enforces core independence (dependency-cruiser)
INTEGRATION=1 npm test   # + opt-in live availability checks
INTEGRATION=1 LIVE_LLM=1 npm test   # + real provider round-trips (uses quota)
```

## Commands (`ai-orch`)

```
ai-orch help
ai-orch review|challenge|delegate|consult --provider <id> [--objective <text>] [--access <mode>] [--background]
ai-orch capabilities [--provider <id>]
ai-orch native --provider <id> --capability <id> [--input <json>] [--allow-write] [--allow-unredacted] [--background]
ai-orch workflow rescue  --provider <id> --prompt "<problem>" [--access read-only|workspace-write] [--verify-command "<cmd>"]... [--verify-required] [--timeout-ms <n>]
ai-orch workflow handoff --provider <id> --objective "<text>" [--mode context-only|new-provider-session|native-session-transfer] [--allow-unredacted] [--timeout-ms <n>]
ai-orch workflow resume-plan <runId>
ai-orch workflow resume <runId> [--access read-only|workspace-write]
ai-orch workflow resolve-interruption <runId> --write-outcome applied|not-applied|unknown [--evidence <text>]...
ai-orch status|result|cancel <taskId>
```

Every command returns a JSON result envelope or a typed error envelope on stdout; structured,
secret-safe logs go to stderr. Exit code is `0` on `ok`, `1` otherwise.

## Claude Code plugin (`/ai:*`)

Prefer slash commands over manual CLI calls? Install the bundled plugin and use `/ai:review`,
`/ai:delegate`, `/ai:rescue`, `/ai:capabilities`, and `/ai:setup` directly inside Claude Code.
See **[docs/plugin.md](docs/plugin.md)**. `ai-orch` remains the execution engine.

An **optional MCP tool surface** mirrors the same operations as MCP tools for programmatic hosts — a
thin JSON-RPC front over the identical dispatch path. See **[docs/mcp.md](docs/mcp.md)**.

## Providers & capability mapping

Common capabilities are portable; native capabilities are provider-specific and invoked only via
`ai-orch native`. Native sets differ per provider **by design** (no forced parity).

| Provider | Transport | Common | Native (verified) |
|----------|-----------|--------|-------------------|
| `codex` | Codex CLI (`codex exec`) | review, challenge, delegate, consult | `apply-diff` (`codex apply`, **write**, requires git repo) |
| `claude` | Claude CLI (`claude -p`, separate process) | review, challenge, delegate, consult | *(none advertised — pending live native verification)* |
| `glm` | HTTP API | review, challenge, delegate, consult | *(none advertised)* |
| `kimi` | Moonshot HTTP API (OpenAI-compatible) | review, challenge, delegate, consult | *(none advertised)* |
| `fake` | in-process | review, challenge | deterministic fixtures (testing) |

Common-capability wiring:
- `review` → `codex exec review` / `claude -p` / GLM / Kimi chat-completions
- `challenge` / `consult` / `delegate` → `codex exec` / `claude -p` / GLM / Kimi with capability-specific
  instructions; **read-only sandbox by default**, workspace-write only with explicit `--access workspace-write`.

## Orchestrator Workflows

A third layer composes common + native capabilities into bounded, multi-step workflows
(**provider-agnostic**, resolved via capability discovery). See **[docs/workflows.md](docs/workflows.md)**
for the full contract. V1 ships two:

- **`rescue`** — `diagnose → propose → apply → verify-execution → verify-review`. Default read-only;
  `apply` runs only with explicit `--access workspace-write` **and** a provider-supported write
  capability (else skipped transparently). **`verify-execution` runs deterministic commands** (via
  `--verify-command`, project config, or high-confidence detection) and sets
  `verification ∈ {not-verified, partially-verified, verified}` from **evidence, not opinion** — the
  advisory `verify-review` can't override it. **An LLM opinion is not verification evidence.**
- **`handoff`** — transfers redacted context to another provider, reporting the **achieved mode**
  (`context-only` / `new-provider-session` / `native-session-transfer`). Context copying is never
  labelled a session transfer; secrets are never transferred.

All workflow results are advisory. Cancellation/timeouts reuse the single `TaskManager` authority and
never claim provider-process termination that isn't confirmed.

## Durable persistence & recovery

Task and workflow-run state (metadata, step results, verification evidence, terminal state) can be
persisted so it survives host restarts. See **[docs/task-persistence.md](docs/task-persistence.md)**
and **[docs/workflow-resume.md](docs/workflow-resume.md)** for the full resume reference.

- **Modes:** `taskStore.type = memory` (default) or `sqlite` (durable, via `better-sqlite3`). One
  atomic row per run ⇒ no contradictory records after a crash. Redaction is applied **before** the
  disk write (secrets never reach disk).
- **Recovery, not continuation:** on restart, unfinished runs/steps/tasks are classified
  **`interrupted`** (reason `host-restarted`, or `write-outcome-unknown` for an in-flight write step).
  Completed steps, outputs, evidence, and opaque provider-session metadata are preserved. Recovery is
  idempotent and never resumes execution, reattaches to, or kills any old process.
- **Explicit retry or resume:** after recovery, two options are available:
  - `/ai:workflow retry <runId>` — creates a new linked run that re-runs from the first step
    (`retryOf`, `attempt+1`); **write authorization must be re-supplied**.
  - `/ai:workflow resume <runId>` — continues the **same** run from the next safe step, preserving
    completed step outputs. Write authorization must still be re-supplied. Never runs automatically
    at startup. See **[docs/workflow-resume.md](docs/workflow-resume.md)**.
- **Inspect:** `/ai:workflow list|inspect|retry|resume-plan|resume|resolve-interruption`, `/ai:task list|inspect|cleanup`.
- **Durable persistence does not mean automatic workflow continuation.**

## Authentication

Secrets are **never** stored in config files. Providers authenticate via their own mechanisms:
`codex login` (Codex), the Claude Code session (Claude), `GLM_API_KEY` in the environment (GLM), and
`MOONSHOT_API_KEY` in the environment (Kimi). Outbound context and all logs pass a secret-redaction
boundary.

Kimi's endpoint and model are overridable without code changes: set `KIMI_BASE_URL`
(e.g. `https://api.moonshot.cn/v1` for the China endpoint) and/or `KIMI_MODEL` (default
`kimi-k2-0711-preview`).

## Known limitations & provider asymmetries (V1)

- **No `transfer`/`rescue` native capabilities.** They do not exist in the Codex CLI (0.145.0) — they
  were `codex-plugin-cc` concepts. They are **not** fabricated. Multi-step behaviors like these will be
  built as **Orchestrator Workflows** (a separate layer), not as invented provider natives.
- **Provider output is captured as advisory summary text**, not parsed into structured findings —
  Codex/Claude structured-output JSON schemas are not yet verified, so we keep the trustworthy fallback.
- **Cancellation:** neither CLI has a cancel command, so provider-level `/ai:cancel` on a *running*
  task returns `unsupported` (honest). Timeouts/cancel abort the subprocess via `AbortSignal`; the
  orchestrator never claims graceful provider termination it cannot confirm.
- **`codex exec` is slow** (a full agent turn even for trivial prompts); `claude -p` is fast (~5s).
- **Background** tasks run in-memory within a host session. **Durable persistence** (opt-in
  `taskStore.type = sqlite`) makes run/task *metadata and terminal state* survive restarts, but
  unfinished work recovers as `interrupted` and needs explicit retry — there is **no** automatic
  mid-workflow resume or reattachment to old provider processes.
- **GLM** is unavailable unless `GLM_API_KEY` is set; discovery reflects this truthfully.

## Architecture (layers & boundaries)

```
Host Adapter (Claude Code)  →  Core Orchestrator  →  Providers  →  Transports (CLI/HTTP)
```

`src/core/**` depends on nothing in `src/providers`, `src/hosts`, or `src/transports` — enforced in CI
by `dependency-cruiser`. Host ≠ Provider; the core is host- and provider-independent, and contains no
provider-name branching. See `specs/001-multi-llm-orchestrator/contracts/` for the provider, capability,
result-envelope, error, and host-command contracts.
