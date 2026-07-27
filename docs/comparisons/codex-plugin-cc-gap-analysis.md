# Comparative Gap Analysis: Multi-LLM Orchestrator vs `openai/codex-plugin-cc`

> Validation / gap-analysis only. No production code, dependencies, or configuration were
> changed. No enhancement is designed here. Findings are classified, not turned into feature
> specs.

## Inspection provenance

| Item | Value |
| ---- | ----- |
| Upstream repo | `https://github.com/openai/codex-plugin-cc` |
| Upstream branch | `main` |
| Upstream commit | `db52e28f4d9ded852ab3942cea316258ae4ef346` |
| Upstream tag / release | `v1.0.6` |
| Upstream commit date | 2026-07-07 |
| Local repo | `multi-llm-orchestrator` (this working tree) |
| Local commit | `8bf689ebff19f9d23d593bc33a49834109c30198` |
| Local commit date | 2026-07-26 |
| Local version | `package.json` `0.3.0` |
| Inspection date | 2026-07-26 |
| Runtime validation | Performed (bounded, credential-free) — see §12.10 |
| Local Codex CLI present | `codex-cli 0.145.0` |
| Local Claude CLI present | yes (on PATH) |

Upstream clone was disposable (`/tmp/codex-plugin-cc-inspect`) and is removed at completion.

---

## 12.1 Executive conclusion

**Only partial/minor limitations found.**

There is **no Critical** finding and **no confirmed (category A) High** limitation. The two
highest-materiality differences are **partial limitations** that both stem from the same root
cause: the two projects are **different product types**.

- `codex-plugin-cc` **is a Claude Code plugin** — a packaged bundle of slash commands, a
  subagent, and lifecycle/Stop hooks whose entire job is "drive Codex from inside Claude
  Code." Its value is the in-editor UX and its detached background job runtime.
- Our tool **is a provider-agnostic orchestration runtime** shipped as the `ai-orch` CLI
  (plus a programmatic `ClaudeCodeHost` adapter). Its value is multi-provider capability
  discovery, deterministic verification, durable persistence/recovery, redaction, and honest
  advisory reporting.

The most material differences:

1. **Claude Code integration packaging (Partial, High).** Our repo ships **no** `plugin.json`,
   `commands/`, `hooks.json`, subagent, or `marketplace.json`. A Claude Code user cannot type
   `/ai:review`; the `/ai:` strings in `src/hosts/claude-code/claude-code-host.ts` are
   help-text labels only. Upstream is installable via `/plugin marketplace add` and exposes 8
   discoverable slash commands + a subagent.
2. **Detached background lifecycle via the shipped CLI (Partial, High).** Upstream truly
   detaches a worker (`spawn(..., { detached: true }).unref()`) so a later `/codex:status`,
   `/codex:result`, `/codex:cancel` invocation reads live/final state from file-backed state.
   Our `ai-orch --background` returns a task id and then the process **exits**, killing the
   in-memory task. Runtime-verified: a separate `ai-orch status <id>` returns `TASK_NOT_FOUND`
   (memory) or `interrupted`/never-completed (SQLite). The background→status→result flow works
   only when the tool is embedded in a long-lived host process, which is not shipped.
3. **Onboarding/setup command (Partial, Medium).** Upstream `/codex:setup` checks Codex
   install + auth, offers `npm install -g @openai/codex`, and toggles the review gate. Our
   tool has capability discovery (`ai-orch capabilities`) but no guided setup/onboarding.

Counterbalancing, our tool is **materially stronger** on deterministic verification,
multi-provider abstraction, durable persistence/recovery, redaction, and honesty guarantees
(§12.7). Several upstream capabilities are genuine **scope differences** (Stop review gate,
session-lifecycle hooks, Claude→Codex session transfer) rather than defects (§12.6).

No item requires immediate corrective work under the category rules (§12.12).

---

## 12.2 Product-scope comparison

**`codex-plugin-cc`** — A Claude Code plugin (Apache-2.0, `@openai/codex-plugin-cc`,
Node ≥18.18). Primary user: a Claude Code user who also has Codex installed/authenticated.
It wraps the **Codex app-server** (`codex app-server`, JSON-RPC over a broker) and exposes:

- Slash commands: `review`, `adversarial-review`, `rescue`, `transfer`, `status`, `result`,
  `cancel`, `setup` (`plugins/codex/commands/*.md`).
- A `codex-rescue` subagent (thin forwarder) + 3 skills (`plugins/codex/agents/codex-rescue.md`,
  `plugins/codex/skills/*`).
- Hooks: `SessionStart`, `SessionEnd`, `Stop` (`plugins/codex/hooks/hooks.json`).
- A single companion runtime `scripts/codex-companion.mjs` (1073 lines) + libs.
- Ephemeral, file-backed state under `CLAUDE_PLUGIN_DATA` (`scripts/lib/state.mjs`,
  `MAX_JOBS = 50`, pruned).

**Multi-LLM Orchestrator** — A provider-agnostic runtime (`multi-llm-orchestrator` 0.3.0,
Node ≥20) shipped as the `ai-orch` CLI (`src/cli/bin.ts`). Layers: Host Adapter → Core
Orchestrator → Providers → Transports, with `src/core/**` forbidden from importing
providers/hosts/transports (enforced by `dependency-cruiser`). Providers: `codex` (via
`codex exec --json`), `claude` (`claude -p`), `glm` (HTTP), `fake`. Capabilities are split
into portable **common** (review/challenge/delegate/consult) and provider-**native** sets
(`apply-diff`, `session-apply` for Codex). A workflow layer composes them (`rescue`, `handoff`)
with deterministic verification, durable SQLite persistence, crash recovery, explicit
retry/resume, and a redaction boundary.

**Comparison type: mostly scope-based.** They overlap on the user goal "get a second AI
(Codex) to review or take on a coding task," but differ fundamentally on host model (in-editor
plugin vs standalone runtime), provider breadth (Codex-only vs multi-provider), Codex transport
(app-server vs `codex exec`), and durability philosophy (ephemeral vs durable). Direct
comparison is valid for the **review**, **rescue/delegation**, and **background job** user
goals; the rest is scope.

---

## 12.3 Capability matrix

| Area | codex-plugin-cc | Our tool | Classification | Materiality | Evidence |
| ---- | --------------- | -------- | -------------- | ----------- | -------- |
| Claude Code plugin packaging | Installable plugin + marketplace | None (CLI + programmatic adapter only) | Partial limitation (scope-rooted) | High | up: `.claude-plugin/marketplace.json`, `plugins/codex/.claude-plugin/plugin.json`; local: no such files (repo scan) |
| Slash commands in Claude Code | 8 commands (`commands/*.md`) | 0 (`/ai:` are help labels) | Partial limitation | High | up: `plugins/codex/commands/`; local: `claude-code-host.ts:213-225` |
| Setup / onboarding | `/codex:setup` (install+auth+gate) | `ai-orch capabilities` (discovery only) | Partial limitation | Medium | up: `commands/setup.md`, `codex-companion.mjs:215-239`; local: `cli/capabilities-command.ts` |
| Standard review | app-server `review/start`, structured JSON findings | `codex exec review`, advisory summary text | Partial limitation | Medium | up: `codex.mjs:1002` + `schemas/review-output.schema.json`; local: `codex-provider.ts:199-201`, README "advisory summary text" |
| Adversarial review | Steerable, structured schema, severity-ordered | `challenge` capability, advisory text | Partial limitation | Medium | up: `prompts/adversarial-review.md`, `codex-companion.mjs:409-457`; local: `codex-provider.ts:224` |
| Review gate (auto-review on Stop) | Opt-in Stop hook | Absent (no CC interception) | Scope difference | — | up: `stop-review-gate-hook.mjs`; local: none |
| Rescue (delegate + optional fix + verify) | Subagent → `task`; write-by-default | `rescue` workflow: diagnose→propose→apply→verify×2 | Equivalent (ours adds deterministic verify) | — | up: `agents/codex-rescue.md`; local: `workflows/definitions/rescue.ts` |
| Delegation (arbitrary task to Codex) | `/codex:rescue`, `task` | `ai-orch delegate` / `workflow rescue` | Equivalent | — | up: `codex-companion.mjs:461`; local: `common-commands.ts` |
| Background execution | Detached OS worker (`unref`) survives caller | In-memory; dies with process (CLI) | Partial limitation | High | up: `codex-companion.mjs:671-710`; local: verified `TASK_NOT_FOUND` (§12.10) |
| Status | Cross-invocation, live phase/progress | Same-process only (CLI); interrupted after restart | Partial limitation | High | up: `codex-companion.mjs:883`; local: `task-commands.ts`, verified |
| Result retrieval | Cross-invocation stored payload | Same-process; not produced if backgrounded via CLI | Partial limitation | High | up: `codex-companion.mjs:910`; local: verified |
| Cancellation | app-server `turn/interrupt` + process-tree kill | `AbortSignal` subprocess kill; CLI can't reach bg task | Partial limitation | Medium | up: `codex.mjs:960`, `codex-companion.mjs:963`; local: `task-manager.ts:259`, `codex-provider.ts:134` |
| Timeout | 15 min stop-gate, 4 min status wait | Configurable per-task/global; deterministic | Equivalent | — | up: `stop-review-gate-hook.mjs:16`; local: `task-manager.ts:188`, `common-engine.ts:149` |
| Session continuity | Codex thread resume-last across rescues | Codex thread affinity within a workflow run; `codex exec resume` | Partial limitation | Medium | up: `codex-companion.mjs:336-356`; local: `codex-provider.ts:136-159`, `session-adapter.ts` |
| Claude→Codex session transfer | `/codex:transfer` (app-server external-agent import) | Not supported (handoff copies context) | Scope difference | Medium | up: `codex.mjs:1058`; local: `handoff-engine.ts`, README "known limitations" |
| Git / worktree handling | Rich diff selection (staged/unstaged/untracked/branch/base), binary/size caps, submodule diff | Verification confined to workspace root; provider uses cwd; no diff packaging | Partial limitation (scope-rooted) | Low | up: `scripts/lib/git.mjs`; local: `command-safety.ts:41`, `codex-provider.ts` |
| Context construction | Diff packaging, token/byte caps, self-collect fallback | Objective + redacted RawContext to provider | Partial limitation | Low | up: `git.mjs:300-347`; local: `context-builder.ts`, `handoff-engine.ts` |
| Deterministic verification | None (review gate is another LLM opinion) | Exit-code driven, command-safety, workspace containment | **Our tool stronger** | — | local: `verification-engine.ts`, `command-safety.ts`; up: none |
| Persistence | Ephemeral JSON job files, `MAX_JOBS=50`, pruned | Optional durable SQLite, atomic per-run row | **Our tool stronger** | — | local: `persistence/sqlite/*`; up: `state.mjs` |
| Recovery after restart | Stale jobs remain "running" until pruned | Classified `interrupted` (host-restarted/write-unknown) | **Our tool stronger** | — | local: `persistence/recovery.ts`; up: none |
| Retry | Rerun a rescue via `--resume` (new turn) | `workflow retry` (linked run, attempt+1, re-auth) | **Our tool stronger** | — | local: `persistence-commands.ts`; up: none |
| Resume (same run) | None | `workflow resume` from next safe step, lease-guarded | **Our tool stronger** | — | local: `resume-*.ts`; up: none |
| Provider abstraction | Codex-only | codex/claude/glm/fake + capability discovery | **Our tool stronger** (complexity cost) | — | local: `providers/*`; up: Codex-only |
| Authorization / write mode | rescue defaults to `--write` | Read-only default; write needs explicit `--access workspace-write` + capability | **Our tool safer** (see §12.8) | — | up: `agents/codex-rescue.md`; local: `rescue.ts`, `claude-code-host.ts:227` |
| Redaction | stderr PATH-warning cleanup only; relies on Codex sandbox | Outbound context + logs redaction, typed placeholders | **Our tool stronger** | — | local: `context-redactor.ts`; up: `codex.mjs:54` |
| Observability | Live phase/progress events, per-job logs, session runtime status | Structured pino logs, status/result envelopes, evidence | Equivalent (different emphasis) | — | up: `tracked-jobs.mjs`, `render.mjs`; local: `logger.ts`, verification evidence |
| Tests | ~91 cases / 8 files (Node test runner) | ~423 cases / 91 files (vitest) + boundary lint | **Our tool broader** | — | verified counts (§12.10) |
| Claude Code UX (in-editor) | Native slash-command UX | Requires manual `Bash(ai-orch ...)` | Partial limitation | High | up: `commands/*`; local: none |

---

## 12.4 Confirmed limitations in our tool

None meet **category A** (a capability that is in-scope, absent, and creates a real
disadvantage with **no** equivalent path). Every material difference either (a) belongs to a
different product scope, or (b) is a **partial** limitation where the general capability exists
but a specific scenario is weaker. See §12.5 and §12.6.

---

## 12.5 Partial limitations

### F-01 — Detached background job lifecycle is not deliverable via the shipped CLI
- **Materiality:** High
- **User scenario:** "Delegate a long task to Codex in the background, keep working, then run
  `status` and `result` later, and `cancel` if needed."
- **codex-plugin-cc behavior:** `enqueueBackgroundTask` spawns a **detached** worker
  (`spawnDetachedTaskWorker`, `detached: true`, `stdio: "ignore"`, `child.unref()`,
  `codex-companion.mjs:671-710`). The launching command returns immediately; the worker keeps
  running and writes progress/result to file-backed state (`state.mjs`, `tracked-jobs.mjs`).
  Later separate invocations of `status`/`result`/`cancel` read that state; `cancel` calls
  app-server `turn/interrupt` **and** kills the process tree (`codex-companion.mjs:963-1022`).
- **Our current behavior:** `ai-orch <cap> --background` submits to the in-memory `TaskManager`
  and returns a submission envelope immediately (`common-engine.ts:137-139`); `bin.ts:51` then
  runs `host.close()` and `emit()` → `process.exit()`, so the in-memory task never runs to
  completion. A subsequent, separate `ai-orch status <id>` process has a fresh, empty
  `TaskManager`.
- **Why this is a real limitation:** The commands `status`/`result`/`cancel` and the
  `--background` flag are advertised in `ai-orch help`, but the shipped one-shot CLI cannot
  fulfil the documented flow. The README is honest ("Background tasks run in-memory within a
  host session"), so this is a known design boundary, not a hidden bug — but relative to
  upstream it is a real UX gap for the primary background flow.
- **Evidence (runtime-verified, §12.10):** memory store → `status` returns `TASK_NOT_FOUND`;
  SQLite store → the task is found but classified `interrupted` (`interruptionReason:
  host-restarted`) and never produced a result.
- **Equivalent workaround in our tool:** Run foreground (blocking) via `--wait`-style
  synchronous execution; or embed the runtime in a long-lived host process (not shipped) that
  keeps the `TaskManager` alive across `dispatch` calls; or enable SQLite and use
  `workflow resume`/`retry` after the fact (but this re-runs, it does not reattach to a live
  background job).
- **Confidence:** High.

### F-02 — No installable Claude Code plugin surface (commands/subagent/hooks)
- **Materiality:** High
- **User scenario:** A Claude Code user wants to invoke the orchestrator the way they invoke
  `/codex:review` — as a discoverable slash command inside the session.
- **codex-plugin-cc behavior:** Ships `marketplace.json` + `plugin.json` + `commands/*.md` +
  `agents/codex-rescue.md` + `hooks.json`; installed via `/plugin marketplace add
  openai/codex-plugin-cc`. Commands appear in the slash menu; the subagent appears in
  `/agents`.
- **Our current behavior:** No plugin/marketplace manifest, no `commands/`, no `hooks.json`, no
  subagent. `ClaudeCodeHost` is a **programmatic** adapter with a `dispatch(command, args)`
  method (`claude-code-host.ts:206`); the `/ai:` prefixes are labels in `help` output only. In
  Claude Code the user must call `Bash(ai-orch …)` manually.
- **Why this is a real limitation:** The tool self-identifies its host as Claude Code (the
  adapter is literally `ClaudeCodeHost`, `host: 'claude-code'`), so in-editor usage is within
  intended scope — yet nothing registers commands/hooks for that host. Discoverability and
  first-run UX are materially worse than upstream.
- **Evidence:** repo scan (no `plugin.json`/`marketplace.json`/`hooks.json`/`commands/`);
  `claude-code-host.ts:168-180, 206-274`; `bin.ts` (only shipped entry point is the CLI).
- **Equivalent workaround in our tool:** Drive `ai-orch` via `Bash` from Claude Code manually;
  or author a thin plugin wrapper (not present).
- **Confidence:** High. *(Root cause is the runtime-vs-plugin scope choice; see §12.6.)*

### F-03 — No guided setup / onboarding command
- **Materiality:** Medium
- **User scenario:** First run — "is Codex installed and logged in, and if not, help me."
- **codex-plugin-cc behavior:** `/codex:setup` reports node/npm/codex/auth readiness, offers
  `npm install -g @openai/codex`, surfaces `!codex login` guidance, and toggles the review gate
  (`codex-companion.mjs:182-239`).
- **Our current behavior:** `ai-orch capabilities` reports what is available/advertised, but
  there is no install offer, no auth-state check, and no repair guidance;
  unavailable providers are simply not advertised (README).
- **Why partial:** Availability is *discoverable* but not *actionable*; the user must know to
  run `codex login` / set `GLM_API_KEY` themselves.
- **Evidence:** up `commands/setup.md`, `codex-companion.mjs:182`; local
  `cli/capabilities-command.ts`, README "Requirements/Authentication".
- **Confidence:** High.

### F-04 — Review output is advisory free-text, not structured/severity-classified findings
- **Materiality:** Medium
- **codex-plugin-cc behavior:** Native review uses app-server `review/start` and adversarial
  review requests a JSON schema (`schemas/review-output.schema.json`: verdict, per-finding
  file/line_start/line_end/confidence/recommendation), rendered severity-first.
- **Our current behavior:** `codex exec review` output is captured as a trimmed summary string
  (`codex-provider.ts:109, 199-201`); the README explicitly keeps "advisory summary text"
  because Codex structured-output schemas are "not yet verified."
- **Why partial:** Both produce a review; upstream's is machine-structured and consistently
  ordered, ours is human-readable prose without guaranteed structure.
- **Evidence:** up `codex.mjs:1002-1056`, `schemas/`; local README "Known limitations",
  `result-normalizer.ts` (normalizes to advisory summary).
- **Confidence:** High.

### F-05 — Weaker cross-invocation cancellation of a running Codex turn
- **Materiality:** Medium
- **codex-plugin-cc behavior:** `cancel` resolves the stored thread/turn id and calls
  app-server `turn/interrupt` (graceful) plus a process-tree kill (`codex.mjs:960`,
  `codex-companion.mjs:963-1022`).
- **Our current behavior:** Cancellation aborts the subprocess via `AbortSignal`
  (`cli-runner.ts` `cancelSignal`); the Codex CLI exposes no cancel verb, so provider-level
  cancel on a *running* task returns `unsupported` (honest, README). Via the CLI, a
  backgrounded task can't be reached at all (see F-01).
- **Why partial:** Both can stop work; upstream can gracefully interrupt an in-flight Codex
  **turn** through the app-server, ours can only kill the OS subprocess (and only within the
  same process for the CLI).
- **Evidence:** local `task-manager.ts:259-305`, `codex-provider.ts:134`; up `codex.mjs:960`.
- **Confidence:** High.

### F-06 — Thinner repository/diff context packaging
- **Materiality:** Low
- **codex-plugin-cc behavior:** `scripts/lib/git.mjs` builds review context with explicit
  scope resolution (working-tree vs branch vs `--base`), staged/unstaged/untracked handling,
  untracked-file inlining with a 24 KiB cap, binary/text detection, submodule diff, and an
  inline-vs-self-collect switch driven by file-count and byte-size caps.
- **Our current behavior:** Common-capability calls pass the objective + redacted `RawContext`
  and rely on the provider's own `cwd`/sandbox to inspect the repo; there is no first-class
  git-diff packaging or token/byte budgeting in the request path.
- **Why partial:** Both can review a change; upstream sends a curated, size-bounded diff,
  reducing dependence on the model re-collecting context.
- **Evidence:** up `git.mjs:300-347`; local `context/context-builder.ts`, `codex-provider.ts`.
- **Confidence:** Medium (our provider can self-collect via cwd, so impact is bounded).

---

## 12.6 Scope differences (not defects)

- **Stop review gate.** Upstream's opt-in `Stop` hook re-runs a Codex review of Claude's last
  turn and can `block` the stop until issues are addressed (`stop-review-gate-hook.mjs`,
  `hooks.json`). Our tool deliberately does not intercept Claude Code completion — it is a
  provider-agnostic runtime, not a Claude-lifecycle participant. (Upstream itself warns this
  gate "may drain usage limits quickly.") **Scope difference.**
- **Session-lifecycle hooks + shared broker.** `SessionStart`/`SessionEnd` hooks capture the
  transcript path and manage a shared Codex app-server broker so one runtime is reused per
  Claude session (`session-lifecycle-hook.mjs`, `broker-lifecycle.mjs`, `codex.mjs:906`).
  These are Claude-plugin-internal optimizations with no analogue in a standalone CLI. **Scope.**
- **Claude→Codex session transfer.** `/codex:transfer` imports the Claude transcript into a
  resumable Codex thread via the app-server external-agent importer (`codex.mjs:1058`). This
  requires the app-server transport we do not use, and Codex App/TUI continuity we do not
  target. Our README's claim that transfer "does not exist in the Codex CLI (0.145.0)" is
  correct **for `codex exec`** but upstream achieves it through the **app-server**; worth
  noting as informational, not a contradiction. **Scope difference (Medium interest).**
- **Codex app-server transport.** Upstream is built entirely on `codex app-server` (JSON-RPC,
  streaming notifications, `turn/interrupt`, `review/start`, `thread/list`). We use
  `codex exec --json` (JSONL). This transport choice cascades into several of the partial
  limitations above (structured review, turn interrupt, live progress phases). **Scope /
  architectural choice.**

---

## 12.7 Areas where our tool is stronger

Stated with trade-offs; not promotional.

- **Deterministic verification (real gap in upstream).** `verify-execution` runs configured/
  detected commands and sets `verification ∈ {not-verified, partially-verified, verified}`
  purely from exit codes; an LLM opinion (`verify-review`) can never upgrade it
  (`verification-engine.ts`, `rescue.ts:63-88`). Command safety rejects shell metacharacters
  and a destructive-command denylist and confines `cwd` to the workspace
  (`command-safety.ts`). Upstream has **no** deterministic verification; its "review gate" is
  another LLM judgement. *Trade-off:* the denylist is a bounded policy, not a sandbox.
- **Multi-provider + capability discovery.** codex/claude/glm/fake behind a uniform contract
  with portable common vs provider-native capabilities and no provider-name branching in core
  (`providers/*`, `capabilities/*`, boundary-enforced by `dependency-cruiser`). Upstream is
  Codex-only. *Trade-off:* substantially more abstraction/surface area to maintain.
- **Durable persistence + crash recovery.** Optional SQLite with one atomic row per run,
  redaction applied before disk write, and startup recovery that classifies unfinished work as
  `interrupted` (never auto-resumes) (`persistence/*`, `recovery.ts`). Upstream state is
  ephemeral JSON job files capped at 50 and pruned; a crashed job stays "running" until pruned.
  *Trade-off:* a native `better-sqlite3` dependency and more moving parts.
- **Explicit retry / resume / resolve-interruption with a lease guard.** `workflow retry`
  (linked new run), `workflow resume` (same run from next safe step, never re-running a
  non-idempotent write), and `resolve-interruption` for unknown write outcomes
  (`resume-*.ts`, `lease.ts`). Upstream has resume-last (a fresh Codex turn) but no
  run-level resume/retry/interruption semantics.
- **Redaction boundary.** Outbound context and logs pass typed secret redaction (PEM, JWT,
  `sk-` keys, URL creds, `NAME=secret`, secret-named object keys) (`context-redactor.ts`).
  Upstream only strips a PATH warning from Codex stderr and relies on the Codex sandbox.
- **Honesty guarantees.** Advisory framing everywhere; handoff reports the **achieved** mode
  and never labels context-copy as a session transfer (`handoff-engine.ts`); cancellation never
  claims unconfirmed provider termination (`help.safety`). Upstream is generally honest too but
  has fewer explicit guardrails.
- **Test breadth.** ~423 cases / 91 files + boundary lint vs ~91 cases / 8 files. *Trade-off:*
  raw counts differ in scope; upstream's tests cover a smaller surface, so this is broader
  coverage, not proof of higher quality per feature.

---

## 12.8 Security trade-offs

- **Write-by-default rescue (upstream) vs read-only-by-default (ours).** The upstream rescue
  subagent instructs "Default to a **write-capable** Codex run by adding `--write` unless the
  user explicitly asks for read-only" (`agents/codex-rescue.md`, `skills/codex-cli-runtime`).
  Convenience gained: Codex can investigate *and* apply a fix in one shot. Protection lost: a
  delegated task can modify the working tree without a separate authorization step. Our tool
  defaults `read-only`; the `apply` step runs only with explicit `--access workspace-write`
  **and** a provider-supported write capability, else it is skipped transparently
  (`rescue.ts:44-58`, `claude-code-host.ts:227-234`). **Trade-off:** upstream is faster to a
  fix; ours is safer by default and requires an explicit escalation.
- **Review-gate usage/loop risk (upstream).** The Stop gate can create a Claude/Codex loop and
  "drain usage limits quickly" (upstream README warning). Our tool has no such loop because it
  does not intercept completion. **Trade-off:** upstream automates enforcement at the cost of
  runaway usage risk; ours requires the user to invoke review explicitly.
- **Sandbox reliance.** Upstream leans on the Codex app-server sandbox + `approvalPolicy:
  "never"` for command safety (`codex.mjs:63-83`). Ours adds an independent command-safety
  denylist for verification commands on top of the provider sandbox. Neither is a full sandbox;
  both are bounded by the host environment.

Permissiveness is **not** scored as superiority in either direction.

---

## 12.9 UX flow comparison

**Scenario A — Background rescue/delegation**
```
codex-plugin-cc:
1. /codex:rescue --background investigate the flaky test
2. (keep working; worker is detached)
3. /codex:status         → live phase/progress
4. /codex:result         → final Codex output (+ resume session id)
5. /codex:cancel <id>    → turn/interrupt + process-tree kill

Our tool:
1. ai-orch workflow rescue --provider codex --prompt "…"   (foreground/blocking)
   — or —
   ai-orch delegate --provider codex --objective "…" --background  → returns task id, then EXITS
2. ai-orch status <id>   → TASK_NOT_FOUND (memory) / interrupted (sqlite); no live progress
3. ai-orch result <id>   → not produced when backgrounded via the CLI
```
Outcome: Upstream delivers the full detached lifecycle from the CLI/slash surface; our tool
delivers it only in-process (foreground) or when embedded in a long-lived host.
Classification: **Partial limitation, High (F-01)**.

**Scenario B — Review before shipping**
```
codex-plugin-cc:
1. /codex:review [--base main] [--background]
2. Structured, severity-ordered findings returned verbatim

Our tool:
1. ai-orch review --provider codex --objective "review my current change"
2. Advisory prose summary (no guaranteed structure/severity)
```
Outcome: Both review; upstream returns structured findings and richer diff scoping.
Classification: **Partial limitation, Medium (F-04, F-06)**.

**Scenario C — Install & setup**
```
codex-plugin-cc:
1. /plugin marketplace add openai/codex-plugin-cc
2. /plugin install codex@openai-codex ; /reload-plugins
3. /codex:setup  → checks + offers to install/login/toggle gate

Our tool:
1. npm install && npm run build
2. ai-orch capabilities  → shows what is available (no install/login offer)
3. (user manually runs `codex login` / sets GLM_API_KEY)
```
Outcome: Upstream has guided, in-editor onboarding; ours is manual.
Classification: **Partial limitation, Medium (F-02, F-03)**.

**Scenario D — Recover after host restart with unfinished work**
```
codex-plugin-cc:
1. Stale job remains "running" in state.json until pruned (MAX_JOBS)

Our tool (sqlite):
1. ai-orch task list       → task shown as interrupted (host-restarted)
2. ai-orch workflow resume <id>  → continues from next safe step (write must be re-authorized)
```
Outcome: Our tool is stronger on durable recovery.
Classification: **Our tool stronger**.

---

## 12.10 Performance and token observations

- **[measured] Test surface.** Local: 423 test invocations across 91 `*.test.ts` files
  (`grep -c` on `it(`/`test(`). Upstream: 91 invocations across 8 `*.test.mjs` files.
- **[measured] Background lifecycle via CLI.** With the in-memory store,
  `ai-orch review --provider fake --objective x --background` returns `status: running`, then a
  separate `ai-orch status <id>` returns `TASK_NOT_FOUND`. With `AI_ORCH_DB` set, the same
  separate `status` returns `status: interrupted`, `interruptionReason: host-restarted`, and no
  result payload. (Reproduced on this host; fake provider only; no quota consumed.)
- **[measured] Toolchain present.** `codex-cli 0.145.0` and the `claude` CLI are on PATH;
  `ai-orch help` runs and returns the documented envelope.
- **[inferred] Codex process model.** Upstream reuses one app-server via a broker per Claude
  session (`codex.mjs:906-923`); our provider spawns a fresh `codex exec` per common/native
  call (`codex-provider.ts:95-132`). For many sequential calls, upstream likely has lower
  per-call startup overhead. Not measured against live Codex (would consume quota).
- **[inferred] Review token cost.** Upstream caps inline diff by file-count/byte-size and can
  switch to self-collect (`git.mjs:300-347`), giving explicit token control; our request path
  has no equivalent budgeting. Directional only; not measured.

No token counts were fabricated. Live-model round-trips were **not** run (would consume quota
and were unnecessary to establish the findings).

---

## 12.11 Open questions (could materially change the conclusion)

1. **Intended host model.** Is `ai-orch` meant to be driven only as a one-shot CLI, or is a
   long-lived embedding host (daemon/HTTP server) planned? If a long-lived host is the intended
   deployment, F-01 downgrades from "High partial" to "informational/scope," because the
   in-memory background lifecycle would work as designed. Currently no such host is shipped.
2. **Is in-editor Claude Code UX a product goal?** If the tool is intentionally a
   backend/library that other front-ends wrap, F-02/F-03 are pure scope. If Claude Code
   users are a target audience (the adapter name and `/ai:` notation suggest so), they remain
   partial limitations.
3. **Codex app-server adoption.** Would adopting the app-server transport (vs `codex exec`) be
   in scope? Several partial limitations (F-04 structured review, F-05 turn interrupt, live
   progress) are downstream of the transport choice. (Noted as an open question only — no
   recommendation is made here.)

---

## 12.12 Final verdict

```
Confirmed limitations (category A):        0
Partial limitations (category B):          6   (F-01…F-06)
Scope differences (category E):            4   (review gate, lifecycle hooks/broker, session transfer, app-server transport)
Equivalent areas (category C):             ~5  (rescue/delegation, timeout, observability, review as a goal, delegation)
Areas where our tool is stronger (D):      6   (verification, multi-provider, persistence, recovery/resume/retry, redaction, honesty)
Unverified items (category G):             3   (open questions in §12.11) + live-model behavior not exercised
```

Highest materiality discovered: **High** (F-01 detached background lifecycle via the CLI;
F-02 Claude Code plugin packaging) — both **partial**, not confirmed (category A).

**Is any immediate corrective work required?**

```
No.
```

Rationale (per the classification rules): there is **no Critical or High *confirmed*
(category A) limitation**. The two High-materiality items are **partial** limitations rooted in
the deliberate product-scope choice (provider-agnostic runtime vs Claude Code plugin), each with
a documented workaround, and each honestly disclosed in the README. They are worth tracking, but
none forces immediate corrective work under the stated criteria. This report intentionally
proposes no remediation plan.

---

## Appendix — files & runtime paths examined

**Upstream (`db52e28`, v1.0.6):** `README.md`, `.claude-plugin/marketplace.json`,
`plugins/codex/.claude-plugin/plugin.json`, `plugins/codex/hooks/hooks.json`,
`plugins/codex/commands/{review,adversarial-review,rescue,transfer,status,result,cancel,setup}.md`,
`plugins/codex/agents/codex-rescue.md`,
`plugins/codex/skills/{codex-cli-runtime,codex-result-handling,gpt-5-4-prompting}/SKILL.md`,
`plugins/codex/prompts/{adversarial-review,stop-review-gate}.md`,
`plugins/codex/schemas/review-output.schema.json`,
`plugins/codex/scripts/codex-companion.mjs`, `scripts/stop-review-gate-hook.mjs`,
`scripts/session-lifecycle-hook.mjs`,
`scripts/lib/{codex,git,tracked-jobs,state,job-control,process,args,workspace,broker-lifecycle,app-server}.mjs`,
`.github/workflows/pull-request-ci.yml`, `package.json`.

**Local (`8bf689e`):** `README.md`, `package.json`, `src/cli/bin.ts`,
`src/cli/common-commands.ts`, `src/hosts/claude-code/claude-code-host.ts`,
`src/core/capabilities/common-engine.ts`, `src/core/tasks/task-manager.ts`,
`src/core/workflows/definitions/rescue.ts`, `src/core/workflows/handoff-engine.ts`,
`src/core/verification/{verification-engine,command-safety}.ts`,
`src/core/context/context-redactor.ts`, `src/providers/codex/{codex-provider,session-adapter}.ts`,
`src/transports/{cli/cli-runner,http/http-transport}.ts`, `docs/*`, test tree (`tests/**`).

**Runtime checks (bounded, credential-free):** `node dist/cli/bin.js help`; background→status
cross-invocation with memory store (`TASK_NOT_FOUND`) and SQLite store (`interrupted`);
`codex --version`; test-file/case counts on both repos. No live model calls; no writes to any
real user repository; no hooks installed; no global config changed.
