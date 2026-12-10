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
│     git · github · context files · credentials                │
└───────────────────────────────────────────────────────────────┘
```

## Layers

| Layer | Lives in | May depend on |
|---|---|---|
| Presentation | `apps/desktop/src` (React) | `ProdometerClient` interface only |
| Client transport | `apps/desktop/src/services` | Tauri IPC today; HTTP later |
| Adapters | `apps/desktop/src-tauri`, `crates/prodometer-mcp` | Services |
| Application services | `prodometer-core` | Domain, persistence, integrations |
| Domain | `prodometer-core::domain` | Nothing. No I/O, no clock. |
| Persistence | `prodometer-core` + `migrations/` | SQLite |
| Integrations | `prodometer-core` | `git` CLI, GitHub REST, OS credential store |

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

**Open question.** The official Rust SDK (`rmcp`) exposes its HTTP server as a Tower
service, so middleware can verify the bearer token. How a tool handler then reads the
verified identity has not been confirmed against the SDK. This is the first thing to prove
when the MCP adapter is built. The fallback is a small hand-written JSON-RPC dispatcher.

## Integrations

- **Git:** the `git` executable, run with an argument array, read-only subcommands,
  optional locks disabled. Refresh on window focus, on demand, and when `.git/HEAD`, the
  index or refs change. Never fetches unless the user asks.
- **GitHub:** REST with conditional requests. Responses are cached with their fetch time,
  and the UI always shows when data was last refreshed.

## Not built on purpose

No hosted backend, no sync, no telemetry, no embedded model, no agent process management,
no event sourcing. The service interface and the per-workspace files leave room for sync
and remote clients later without committing to them now.
