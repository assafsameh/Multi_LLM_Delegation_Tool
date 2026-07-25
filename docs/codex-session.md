# Codex Session-Coupled Rescue — Verified Runtime Findings

Verified live against the installed Codex runtime (2026-07-25) before implementation, per the
feature's investigation requirement. **Nothing here is inferred from plugin naming.**

## Installed runtime

- `codex-cli` **0.145.0**.
- Requires a **trusted directory / git repository** to run `codex exec` (else: "Not inside a trusted
  directory and --skip-git-repo-check was not specified"). We run inside the workspace (a git repo).
- The child **stdin must be closed** or `codex exec` blocks ("Reading additional input from stdin…").
  Our transport already sets `stdin: 'ignore'`.

## Verified session/thread operations

- **Create session**: `codex exec --json --sandbox <mode> "<prompt>"`. The first JSONL event is
  `{"type":"thread.started","thread_id":"<uuid>"}`. The `thread_id` is the resumable session reference.
- **Resume session**: `codex exec --json --sandbox <mode> resume <thread_id> "<prompt>"` (flags BEFORE
  the `resume` subcommand). Verified continuity: after creating a session that replied "OK", a resume
  asking "what word did you reply with?" returned **"OK"** — real context retention.
- **Message result**: JSONL `{"type":"item.completed","item":{"type":"agent_message","text":"…"}}` — the
  assistant's final text. Also `turn.started` / `turn.completed`.
- **Apply / mutation**: resume the same thread with `--sandbox workspace-write` and instruct Codex to
  edit the files. Codex writes the change **in-session** — no separate `codex apply` (which failed
  earlier because a read-only `exec` left no diff to pick up).
- **Sandbox modes**: `read-only`, `workspace-write` (access escalation on a resumed thread is supported
  by passing a higher `--sandbox` on resume).
- **Cancellation**: no graceful session-cancel command; cancellation = kill the subprocess via
  `AbortSignal`. We never claim the Codex thread was terminated unless the process was killed.
- **Session persistence**: sessions are recorded and resumable by id; the app-server thread protocol
  (`thread/start` / `thread/resume`) exists too but the `codex exec` + `resume` path is sufficient and
  simpler, so we use it.

## Design consequence

Rescue via Codex creates one thread at `diagnose`, resumes it for `propose`, `apply` (workspace-write),
and `verify-review` — carried by an opaque `workflowRunId` that the CodexProvider maps to the thread.
The Workflow Engine stays provider-agnostic (it never sees a `thread_id`).

> A resumable Codex provider session is NOT a native cross-provider session transfer.
