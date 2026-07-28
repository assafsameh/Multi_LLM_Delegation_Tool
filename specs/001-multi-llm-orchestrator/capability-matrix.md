# Provider Capability Matrix (Phase 8 Audit — T061)

**Audited**: 2026-07-25 in this environment. Grounded in real runtime probes (`--help`,
`codex doctor`, `codex login status`, `claude --help`). Capabilities are **not** invented; anything
unverified is marked and not advertised as available (Constitution: Capability Verification).

## Environment findings

| Runtime | Present | Version | Auth | Transport |
|---------|---------|---------|------|-----------|
| `codex` CLI | ✅ | 0.145.0 | Logged in (ChatGPT) | CLI subprocess |
| `claude` CLI | ✅ | 2.1.170 | (Claude Code session) | CLI subprocess (`claude -p`) |
| GLM | ❌ not installed | — | no key/env present | HTTP API (when configured) |
| Kimi (Moonshot) | ❌ no key | — | no `MOONSHOT_API_KEY` present | HTTP API, OpenAI-compatible (when configured) |

## Codex (verified from CLI 0.145.0)

- **Mechanism**: `codex exec [--json] [--output-last-message FILE] [--output-schema FILE] [-s <sandbox>] [-C <dir>] [-m <model>]`; prompt via arg or stdin.
- **Auth**: `codex login` / `logout` / `login status` (ChatGPT or API key).
- **Health/availability probe**: `codex doctor` (version, git-repo detection, install/auth health).
- **Common mapping**:
  - `review` → `codex exec review [--uncommitted] [--base <branch>]` (real repo code review). **Common.**
  - `challenge` → `codex exec` with adversarial instructions (read-only sandbox). **Common.**
  - `consult` → `codex exec` with a focused question (read-only sandbox). **Common.**
  - `delegate` → `codex exec` (read-only sandbox by default; write via sandbox mode). **Common.**
- **Native (verified, provider-specific)**:
  - `apply-diff` → `codex apply` (apply latest agent diff via `git apply`; **write**, requires git repo). Registered as native.
  - Session continuation (`resume` / `fork` / `archive`) — real, candidate native (`session-resume`); implement incrementally.
- **NOT present (do not fabricate)**: no `transfer`, no `rescue` subcommands in Codex CLI 0.145.0. Those were `codex-plugin-cc` concepts, **not** native Codex CLI capabilities.
- **Sandbox/read-only**: `-s <sandbox_mode>` (read-only default for read-only capabilities); `--dangerously-bypass-approvals-and-sandbox` exists but is not used.
- **Background/cancel**: no dedicated cancel command → running-task cancellation is **unsupported** at the provider level (honest). Timeouts/cancel are enforced via `AbortSignal` → subprocess kill; we do not claim graceful provider termination.
- **Result format**: JSONL events via `--json` / final text via `--output-last-message`.

## Claude (verified from CLI 2.1.170)

- **Mechanism**: `claude -p/--print --output-format json|stream-json --model <m> [--resume] [-c/--continue] [--json-schema <s>] [--agents <json>]`.
- **Independence**: a freshly spawned `claude -p` process is a genuinely separate session/process → legitimately independent from the current primary Claude Code session. The current primary session is **not** treated as an independent provider invocation.
- **Common mapping**: `review` / `challenge` / `consult` / `delegate` via `claude -p` with capability-specific instructions and `--output-format json`.
- **Native (candidate, to verify on implementation)**: `--agents` (custom subagents), `--resume` (session continuation), `--json-schema` structured output.
- **Auth**: Claude Code session credentials.

## GLM (not present in this environment)

- **Mechanism**: HTTP API (no CLI installed here).
- **Availability**: reports **unavailable** here (no API key / endpoint configured). Adapter implemented against an injectable HTTP transport; live tests opt-in and credential-gated.
- **Common mapping**: `review` / `challenge` / `consult` / `delegate` via chat-completions once configured.
- **Native**: to be discovered against the live GLM API (reasoning controls, model selection); not fabricated.

## Kimi / Moonshot (not present in this environment)

- **Mechanism**: HTTP API, OpenAI-compatible chat-completions (mirrors the GLM adapter). Endpoint/model overridable via `KIMI_BASE_URL` / `KIMI_MODEL`; default `https://api.moonshot.ai/v1`, model `kimi-k2-0711-preview`.
- **Availability**: reports **unavailable** here (no `MOONSHOT_API_KEY`). Adapter implemented against an injectable HTTP transport; live tests opt-in and credential-gated.
- **Common mapping**: `review` / `challenge` / `consult` / `delegate` via chat-completions once configured.
- **Native**: none advertised — no Kimi-native capability verified; not fabricated (no forced parity).

## Live verification results (2026-07-25, opt-in)

| Provider | Live check | Result |
|----------|-----------|--------|
| **claude** | real `consult` end-to-end through host → provider → `claude -p` | ✅ **`summary: "PONG"`**, `status: completed`, `independent: true`, `advisory: true`, exitCode 0, ~5.7s round trip |
| **codex** | real `consult` + full read-only `rescue` through host → `codex exec` | ✅ **~7s per `consult`**, read-only rescue `diagnose→propose→verify` complete (apply skipped `write-not-authorized`). **Correction:** earlier "160s timeouts" were a **transport stdin bug** (the child's stdin was left open, blocking `codex exec`/`claude -p`), now fixed by closing stdin. Also fixed: `codex exec review` rejects `--sandbox` (removed from the review args). Both bugs were found by live verification. |
| **glm** | — | ❌ not run — **blocker: no `GLM_API_KEY` configured**; provider truthfully reports `available: false`, discovery advertises nothing. |
| **kimi** | — | ❌ not run — **blocker: no `MOONSHOT_API_KEY` configured**; provider truthfully reports `available: false`, discovery advertises nothing. |

**Verified semantics against a live provider (Claude):** result envelope, execution identity + independence (separate `claude -p` process is genuinely independent), advisory flag, provider exit-code capture, structured lifecycle logging to stderr. Timeout/`AbortSignal`/cancellation are proven deterministically (TaskManager suite); provider-level cancel is honestly `unsupported` for both CLIs (no cancel command).

Opt-in live tests live in `tests/integration/live-providers.test.ts` (run with `INTEGRATION=1`; real LLM calls additionally gated behind `LIVE_LLM=1`). Normal CI remains credential-free (242 tests, integration excluded).

## codex-plugin-cc — fetched & reviewed (2026-07-25)

Correction to an earlier note: the source **was** obtained (cloned from
`github.com/openai/codex-plugin-cc`) and read directly. Findings from the real code:

- **`rescue` and `transfer` are Claude Code plugin commands + Node scripts — NOT Codex CLI
  subcommands.** There is no `codex rescue` / `codex transfer`. This **confirms** our classification:
  they belong in the **Orchestrator Workflow** layer, not as fabricated Codex natives.
- **They rest on a real Codex runtime primitive**: `codex app-server` (the plugin spawns
  `codex ["app-server"]`, a persistent JSON-RPC/stdio server) with a **thread protocol**
  (thread start / resume / import), plus the CLI's `codex resume` / `fork`. Session/thread
  continuation is therefore a genuine Codex-native capability we could expose later (honestly).
- **`transfer`** reads the current **Claude session JSONL** (restricted to `~/.claude/projects`,
  with path-traversal guards), imports it into a **new Codex thread**, and returns a resumable Codex
  session id (`codex resume <id>`). In our taxonomy this is **`new-provider-session`** (a new Codex
  session seeded from transferred context) with a real provider session ref — **not**
  `native-session-transfer` (which would import into an existing session).
- **`rescue`** delegates an investigation/fix task to a Codex thread (foreground/background,
  `--resume`/`--fresh`, model/effort), with a background-job broker + status/result/cancel — the same
  responsibilities our `TaskManager` already owns.

Concrete (deferred) enrichment this unlocks: a Codex-specific handoff/session adapter using
`codex app-server` thread import/resume to raise a Codex handoff from generic `new-provider-session`
to a **seeded, resumable** `new-provider-session` (reading the Claude JSONL, restricted to
`~/.claude/projects`). Still not `native-session-transfer`. Not implemented in this pass.

## Rescue deterministic verification (live, 2026-07-25)

- **Claude read-only rescue + `--verify-command "node --version"`** → `verify-execution` ran the real
  command (exit 0, stdout `v20.20.2` captured in evidence), yielding `verification: verified` **from the
  command, not the LLM**; `verify-review` (advisory) did not produce the verdict. 52s.
- **Codex workspace-write rescue in a disposable git repo** (failing `node test.js`) → **truthfully
  blocked**: `apply` (`codex apply`) failed because our read-only `propose` (a separate `codex exec`
  session) left **no applicable diff** for `codex apply` to pick up (session-coupling limitation, not an
  orchestration failure). The pipeline behaved correctly — apply failed transparently (optional →
  continue), `verify-execution` ran the real test (exit 1) → honest `not-verified`, workflow completed.
- **Bug found + fixed live**: the workflow engine did not pass `execContext.hasGitRepository`, so
  `apply-diff` (which `requiresGitRepository`) was blocked by `PROVIDER_NATIVE_RUNTIME_REQUIREMENT_MISSING`.
  The engine now derives `hasWorkspace`/`hasGitRepository` from the workspace root.

## Codex session-coupled rescue (verified live, 2026-07-26)

- **Verified mechanism**: `codex exec --json` emits `thread.started.thread_id`; `codex exec --json
  --sandbox <mode> resume <thread_id> "<prompt>"` resumes the thread and retains context (confirmed
  live). Apply = resume with `--sandbox workspace-write` and let Codex edit files **in-session** (no
  `codex apply`). See [docs/codex-session.md](../../docs/codex-session.md).
- **Native capability**: Codex now advertises `session-apply` (workspace-write, requires git repo);
  rescue's apply step prefers it over `apply-diff` (capability-driven, no provider-name branching).
- **Session affinity**: carried by an opaque `workflowRunId`; the CodexProvider maps it to one thread
  per run. `diagnose` creates, `propose`/`apply`/`verify-review` resume. The Workflow Engine never sees
  a thread id.
- **Live disposable-repo result**: a failing `add(a,b)=a-b` repo → rescue `completed`, **apply via
  `session-apply` edited add.js in-session** (`a-b` → `a+b`), `node test.js` went **exit 1 → exit 0**,
  `verification: verified` (40s). The earlier stateless propose→`codex apply` failure is resolved; a
  regression test locks it in.

## Durable task persistence & recovery (verified live, 2026-07-26)

- **Mechanism**: opt-in `taskStore.type = sqlite` (via `better-sqlite3`; `node:sqlite` is
  unavailable on Node 20). One atomic row per run (queryable columns + redacted JSON blob holding
  steps/outputs/evidence/opaque provider-session metadata) ⇒ crash-consistent, never contradictory.
  Redaction is applied **before** the disk write. See [docs/task-persistence.md](../../docs/task-persistence.md).
- **Recovery model**: on host restart, non-terminal runs/steps/tasks → **`interrupted`**
  (`host-restarted`, or `write-outcome-unknown` for an in-flight write step). Completed steps,
  outputs, evidence, and provider-session metadata are preserved. Idempotent; no execution resume,
  no process reattach/kill. Explicit `/ai:workflow retry` creates a new linked run (re-run from the
  start; write authorization re-supplied; session not reused).
- **Live result (real process crash)**: a first Node process ran a `rescue` and was **SIGKILLed**
  mid `verify-execution` (a long `sleep`); a second process on the **same SQLite DB** recovered the
  run as `interrupted` with `diagnose`/`propose` **preserved `completed`**, `apply` `skipped`, and
  `verify-execution` `interrupted (host-restarted)`; explicit retry produced a new `completed` run
  linked by `retryOf`/`attempt=2`, original left `interrupted`. Disposable workspace + DB removed.
  **This real crash caught a bug** (settled steps were only flushed at finalize, so a crash lost
  completed steps) — fixed to persist step settlement incrementally, then re-verified.

## Cross-cutting decisions

- All real providers implement `getRuntimeAvailability()` truthfully (installed? authed? version? git-repo? capability-specific).
- Deterministic CI uses injected fake transports; live provider tests are opt-in (`INTEGRATION=1`) and credential-gated.
- No provider parity is forced; native sets differ per provider by design.
