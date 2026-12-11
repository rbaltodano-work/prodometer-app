# Architecture

This is the living description of how Prodometer is put together. For what is actually built,
see [STATUS.md](STATUS.md). For why each choice was made, see the [decision records](adr/).

## Shape

```
┌────────────────────────┐        ┌──────────────────────────────┐
│ React UI (webview)     │        │ External agents              │
│  components            │        │  any MCP-capable client      │
│  └ ProdometerClient       │        └──────────────┬───────────────┘
│    (TypeScript iface)  │                       │ MCP over Streamable HTTP
└──────────┬─────────────┘                       │ 127.0.0.1, bearer token
           │ Tauri IPC                           │
┌──────────▼─────────────────────────────────────▼──────────────┐
│ Desktop process: the only writer of application state         │
│   command adapter               MCP adapter                   │
│          └────────────┬──────────────┘                        │
│   prodometer-core                                                │
│     services(Actor, input)  → domain rules → persistence      │
│     git · gh · context files · credentials                    │
└───────────────────────────────────────────────────────────────┘
```

## Layers

| Layer | Lives in | May depend on |
|---|---|---|
| Presentation | `apps/desktop/src` (React) | `ProdometerClient` interface only |
| Client transport | `apps/desktop/src/services/rpc` | Tauri IPC; a local development bridge |
| Adapters | `crates/prodometer-app` (`rpc.rs`, `mcp.rs`), hosted by `apps/desktop/src-tauri` | Services |
| Application services | `prodometer-core` | Domain, persistence, integrations |
| Domain | `prodometer-core::domain` | Nothing. No I/O, no clock. |
| Persistence | `prodometer-core` + `migrations/` | SQLite |
| Integrations | `prodometer-core` | `git` CLI, GitHub CLI (`gh`), OS credential store |

Two rules hold the design together:

1. **Adapters contain no rules.** A Tauri command or an MCP tool builds an `Actor`, calls
   one service function and maps the result. The same refusal reaches the UI and an agent.
2. **Components do not know about Tauri.** They call `ProdometerClient`. A browser or hosted
   build later supplies a different implementation of the same interface.

## The Actor

Every service call takes an `Actor`:

- `Human`: constructed only by the desktop command adapter.
- `Agent { credential, session, access, scope }`: constructed only by the MCP adapter,
  from a bearer token it has verified against the stored hash.
- `Integration`, `System`: constructed inside the core.

An agent's self-reported name is stored for display and never used for authorization.

## Data

- One SQLite file per workspace in the local (non-roaming) application data folder, plus a
  registry file listing workspaces. Workspaces share no tables and no credentials.
- WAL mode, foreign keys on, STRICT tables.
- Migrations are numbered SQL files applied in order inside a transaction, tracked with
  `PRAGMA user_version`. The database file is copied aside before a migration runs.
- Rules that must never be bypassed are enforced twice: in the domain rules and as schema
  constraints. Examples: a task is Done only when completed by a human; historical context,
  revisions and activity events cannot be rewritten.

The schema is documented in the migration files themselves.

## Task lifecycle

```
Backlog ─► To Do ─► In Progress ─► In Review ─► Done
                        ▲              │
                        └── changes ───┘
```

- "Blocked" is a flag, not a column, so a blocked task keeps its place.
- Claiming is one conditional `UPDATE … RETURNING`. Whoever gets a row back holds the task.
- An agent can submit for review. Only the human approves (Done) or requests changes.
- The human can release any assignment, which is how abandoned agent work is recovered.

## Context

| Kind | Where it lives | Who can change it |
|---|---|---|
| Persistent | Database records | Human directly; agents by approved proposal |
| Working | Database records | Human and authorized agents; every change is logged |
| Historical | Database records, append-only | New records only; corrections supersede |
| Repository documents (AGENTS.md) | The file on disk | Human through Prodometer; agents by approved proposal |

A proposal records the hash of what it intends to change. Approval re-reads the target; if
the hash differs the proposal becomes a conflict to resolve instead of an overwrite. File
writes go to a temporary file and are renamed into place.

## MCP

The desktop process hosts one Streamable HTTP endpoint on `127.0.0.1`. See
[adr/0003-mcp-hosting.md](adr/0003-mcp-hosting.md) and [mcp-tools.md](mcp-tools.md).

The current MCP revision (2026-07-28) has no protocol-level sessions, so Prodometer cannot tie
an agent to a connection. `register_agent_session` returns a session id that the agent sends
back as an argument; the core checks on every call that the session belongs to the
credential presenting it.

**Decided (2026-12-10).** The endpoint is a small hand-written JSON-RPC dispatcher
(`crates/prodometer-app/src/mcp.rs`) on a synchronous local HTTP server (`http.rs`), not the
`rmcp` SDK: the bearer token is verified before any tool runs and the resulting `Actor` is
passed straight to the service, so there was no question of how a handler learns its caller.
It answers JSON (no stream) and accepts `initialize` from clients that send it. The cost is
keeping up with protocol changes by hand.

The interface reaches the same core through `rpc.rs`: the desktop window by Tauri IPC, and,
while developing, the browser preview through `prodometer-dev-server`'s bridge, which acts as
the person and is guarded like the preview's own file server (loopback only, same-origin
pages, a custom header).

## Integrations

- **Git:** the `git` executable, run with an argument array, read-only subcommands,
  optional locks disabled. Refresh on window focus, on demand, and when `.git/HEAD`, the
  index or refs change. Never fetches unless the user asks. A diff compares one of four
  things (`DiffSource`): the branch and staged changes against the upstream, uncommitted
  work against HEAD, the branch since it left the default branch, or one commit against
  its first parent. Only Git's built-in diff runs (`--no-ext-diff --no-textconv`), and
  whatever reads the working tree (`status`, the uncommitted diff) switches off every
  filter driver the repository's config names, so no clean filter runs. New, untracked
  files are read by Prodometer itself, as text. `log.showSignature` is off, so reading
  history never starts gpg.
- **Reviewing a task:** the diff of each commit linked to a task (`task_changes`), found
  in the project's linked folders. Line comments are ordinary task comments with an
  anchor (`task_comment_anchor`), so agents read them with `get_task`. Files the person
  marked as looked at are kept per commit (`task_file_viewed`); the agent's "look closely"
  list is replaced at each submission (`task_review_focus`). Changed files are compared
  with the scopes the task's sessions declared; the warning is advisory.
- **GitHub:** pull-request state, review and checks, read with the GitHub CLI (`gh pr view
  --json`) only after the person turns it on in Settings. `gh` signs in as the person and
  keeps its own credential in the OS credential store, so Prodometer holds no GitHub
  token. The address is taken from the stored link and rebuilt from its checked parts.
  Read on demand and not cached; the interface shows when it was read. No REST client is
  built.

## Not built on purpose

No hosted backend, no sync, no telemetry, no embedded model, no agent process management,
no event sourcing. The service interface and the per-workspace files leave room for sync
and remote clients later without committing to them now.
