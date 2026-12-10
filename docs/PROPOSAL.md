# Project Prodometer — Pre-Implementation Proposal

Status: **awaiting review** · Prepared 2026-12-09 · No implementation code has been written.

This covers the ten pre-implementation steps in the spec (§32): environment, stack evaluation,
risks, repository structure, schema, MCP architecture, security boundaries, and the build plan.
Section 9 lists the five decisions I need from you; everything else is an assumption I will
proceed on unless you object.

---

## 1. Environment findings

Greenfield: the project folder was empty and is not a Git repository.

| Item | Found | Needed |
|---|---|---|
| OS | Windows 11 Pro x64, 250 GB free | — |
| Node / npm | 26.14.0 / 11.21.3 | OK |
| Git | 2.56.1 | OK |
| GitHub CLI | 2.106.0, signed in to github.com | Optional |
| WebView2 runtime | 158.0 | OK |
| **Rust (rustup, cargo)** | **Not installed** | **Required by Tauri** (MSRV 1.92) |
| **Microsoft C++ Build Tools** | **Not installed** | **Required by Tauri on Windows** |
| Admin rights | Session is not elevated | Build Tools install needs elevation |
| crates.io, npm, rust-lang.org | Reachable | OK |
| macOS machine | None available | Cannot test macOS here |

Two blockers before any Rust code compiles: Rust and the C++ Build Tools. See decision 1.

## 2. Stack evaluation

The proposed stack holds up. I recommend it with the specific choices below.

| Layer | Choice | Note |
|---|---|---|
| Shell | Tauri 2.13 | Current stable. MSVC toolchain is the only documented Windows path. |
| Core | Rust library crate, no Tauri dependency | Domain, services, persistence, integrations. |
| Database | SQLite via `rusqlite` (bundled) | WAL mode, foreign keys on. Blocking calls run off the UI thread. |
| Migrations | Embedded SQL files, versioned by `PRAGMA user_version` | Database file is copied before each migration. |
| Frontend | React 19, TypeScript strict, Vite | |
| Server state | TanStack Query | Caching, loading and error states. |
| Drag and drop | dnd-kit | Has keyboard support; a status menu is the non-drag path. |
| UI primitives | Radix primitives + CSS variables as design tokens | No heavyweight component kit. |
| Type sharing | `ts-rs` generating TypeScript from Rust types | `tauri-specta` is still a release candidate, so I am avoiding it. |
| Credentials | `keyring` crate | Windows Credential Manager, macOS Keychain. |
| Git | `git` CLI via argument arrays, never a shell string | Read-only commands only. |
| GitHub | REST over `reqwest` + rustls, ETag conditional requests | |
| MCP | `rmcp` 3.12 (official Rust SDK) | Supports spec 2026-07-28 and 2025-11-25 clients. |
| Tests | `cargo test`, Vitest, WebdriverIO + `@wdio/tauri-service` | The WebdriverIO route supports macOS; raw `tauri-driver` does not. |

Rejected on purpose:

- **`tauri-plugin-sql`** — it lets the webview run SQL directly, which breaks the layer separation
  and the "one set of business rules" requirement.
- **A Node sidecar for MCP** — a second runtime and a second copy of the business rules.
- **An ORM** — the schema is small and the hand-written SQL is easier to audit.

## 3. Architecture

```
┌────────────────────────┐        ┌──────────────────────────────┐
│ React UI (webview)     │        │ External agents              │
│  components            │        │  Claude Code, Cursor, Codex… │
│  └ ProdometerClient (TS   │        └──────────────┬───────────────┘
│    interface)          │                       │ MCP, Streamable HTTP
└──────────┬─────────────┘                       │ 127.0.0.1 + bearer token
           │ Tauri IPC (thin adapter)            │
┌──────────▼───────────────────────────────────  ▼──────────────┐
│ prodometer-app (Tauri process — the only writer of app state)    │
│   commands adapter            MCP adapter (rmcp)              │
│          └──────────┬─────────────────┘                       │
│   prodometer-core:  services(Actor, input) → domain rules        │
│                  persistence (SQLite)  ·  git  ·  github      │
│                  context files  ·  credentials                │
└───────────────────────────────────────────────────────────────┘
```

**One rule set.** Every operation is a service function that takes an `Actor`
(`Human`, `Agent { credential, session }`, `Integration`, `System`). Authorization, validation,
state-machine rules and activity logging live in the service. The Tauri commands and the MCP
tools are both thin adapters over the same functions, so an agent cannot reach a code path the
UI rules do not also govern.

**Frontend independence.** Components depend on a `ProdometerClient` TypeScript interface.
`TauriClient` implements it today; an `HttpClient` can implement it later for a hosted or
browser build without touching components.

### Repository layout

```
crates/
  prodometer-core/        domain, services, persistence, migrations, git, github, context
  prodometer-mcp/         MCP tool definitions and schemas over prodometer-core
apps/
  desktop/
    src-tauri/         Tauri shell: commands adapter, MCP HTTP host, tray, capabilities
    src/               React app
      app/             shell, routing, sidebar
      features/        overview, projects, tasks, activity, inbox, settings, context, agents
      ui/              design-system components
      services/        ProdometerClient interface + TauriClient
      styles/          tokens (light and dark)
docs/                  architecture, security model, MCP guide, agent onboarding, ADRs
```

## 4. MCP architecture

**Recommendation: the running desktop app hosts one Streamable HTTP MCP endpoint on
`127.0.0.1`.** All agents talk to that single process, so there is exactly one authority over
state, live UI updates come for free, and authorization is enforced in one place.

What the current spec (2026-07-28) changes, and how the design absorbs it:

- Protocol-level sessions and the `initialize` handshake are gone; each request stands alone.
  So Prodometer cannot tie an agent to a connection. Instead `register_agent_session` returns a
  session handle that the agent passes back on later calls. Prodometer checks on every call that
  the handle belongs to the credential presenting it.
- Servers must validate the `Origin` header and should bind to localhost and authenticate.
  Prodometer does all three.
- OAuth is optional. Prodometer uses a static bearer token per agent credential. The spec does not
  address static tokens either way; this is a common pattern for local servers.

**Agent credentials.** You create a credential in Settings, give it a label, and pick the
projects it may access and whether it is read-only. Prodometer shows the token once and stores
only a hash in that workspace's database. The token encodes which workspace it belongs to, so
one endpoint serves every workspace without cross-access. A tool argument claiming an identity
or role is never trusted.

**Connecting Claude Code.** The project's `.mcp.json` references an environment variable, so
the token never lands in a repository:

```json
{ "mcpServers": { "prodometer": { "type": "http", "url": "http://127.0.0.1:<port>/mcp",
    "headers": { "Authorization": "Bearer ${PRODOMETER_TOKEN}" } } } }
```

**Consequences to accept:**

- Agents can reach Prodometer only while the app is running. Closing the window will keep it
  running in the system tray (a setting), so this rarely bites.
- A stdio bridge for clients without HTTP support is not in the first cut. It would be a small
  proxy to the same endpoint and can be added when a client needs it.

**One unverified point.** I confirmed `rmcp` exposes its HTTP server as a Tower service, so a
middleware layer can validate the bearer token. I have not yet confirmed how a tool handler
reads the caller identity that middleware establishes. That is the first thing I will prove in
Phase 3; the fallback is a hand-written JSON-RPC dispatcher, which is small for a tools-only
server.

### Rules agents cannot bypass through MCP

- Agents can move a task as far as **In Review**. Only a human can set **Done**.
- Claiming is a single conditional `UPDATE` inside a transaction; the second claimant gets a
  clear "already claimed" error.
- Changes to persistent context and to associated files (AGENTS.md) are proposals, not writes.
- Working-context updates are allowed directly and are logged.
- No tool exposes SQL, shell, arbitrary file paths, or credentials.

## 5. Data model

One SQLite file per workspace under the local (non-roaming) app data folder, plus a small
registry listing workspaces. Separate files give real isolation, and the local folder avoids
Windows roaming profiles copying company data to other machines.

Conventions: UUIDv7 text primary keys, `created_at` / `updated_at` on every table, foreign keys
enforced, a `version` column for optimistic concurrency where two writers can collide.

| Table | Purpose and notable constraints |
|---|---|
| `project` | name, key (e.g. `EASE`), description, purpose, status, priority, target dates, progress method (`manual`, `milestones`, `tasks`) and manual percent |
| `repository` | project → local path, optional remote URL; a project has zero or more |
| `milestone` | project, title, target date, completed_at, weight |
| `task` | project, optional repository, per-project number, title, description, acceptance criteria, status, priority, due date, rank, assignee (human or agent session), `blocked` flag + reason, review fields, version |
| `task_checklist_item`, `task_comment`, `task_dependency` | dependency has a no-self-reference check and a unique pair |
| `task_link` | commit SHA or pull-request URL linked to a task |
| `agent_credential` | label, token hash, read-only flag, revoked_at |
| `agent_credential_project` | which projects a credential may access |
| `agent_session` | credential, client name, project, repository, working directory, task, reported status, last_seen_at, ended_at |
| `work_scope` | session, path pattern; used for advisory overlap warnings |
| `context_record` | project, category (`persistent`, `working`, `historical`), title, body, version; historical rows are append-only |
| `context_document` | repository, relative path, last seen content hash; the file on disk stays authoritative |
| `context_revision` | snapshot + hash + source (Prodometer edit, external change, approved proposal) for records and documents |
| `context_proposal` | target, proposed content, base hash, status, decided_by, decided_at |
| `activity_event` | timestamp, type, source, actor kind and id, project, entity, description, metadata JSON, unique dedupe key for integration events |
| `notification` | kind, entity reference, read / resolved / dismissed state |
| `communication` | project, source, summary, body, received_at, converted task |
| `business_metric` | project, kind (projected saving, verified saving, cost avoidance, revenue, cost), amount, period, escalation rate, assumptions, source, evidence |
| `integration_config`, `github_cache` | settings; cached responses with ETag and fetched_at |
| `setting` | per-workspace preferences |

Agent state shown in the UI is derived, not trusted: a session with no report for a
configurable period is displayed as **stale**, with "last reported N minutes ago". Stale
sessions holding a claim raise an Inbox item with a one-click release. Prodometer does not
release claims silently.

## 6. Security boundaries

What Prodometer enforces:

- Workspace and project scoping for every agent call, server-side.
- Human-only approval for Done and for persistent-context changes made through Prodometer.
- File access confined to associated repository roots, with canonicalized paths and symlink
  escape checks; writes are atomic and guarded by a content-hash comparison.
- Tokens and GitHub credentials in the OS credential store; agent tokens stored as hashes.
- MCP bound to 127.0.0.1 with Origin validation and bearer authentication.
- The webview gets no filesystem or shell plugin, only Prodometer's own commands, under a strict
  content security policy. No telemetry. No network calls except GitHub when configured.
- Git runs read-only commands with optional locks disabled and never fetches on its own.

What Prodometer cannot enforce, and the docs will say so plainly:

- A coding agent running as you can read the database file, edit AGENTS.md directly, or read
  the OS credential store. Prodometer detects and reports outside edits to associated files; it
  cannot prevent them.
- A bearer token in an environment variable is readable by other processes running as you.
- The database is not encrypted at rest; it relies on disk encryption (BitLocker, FileVault).

## 7. Risks and limitations

1. **Toolchain missing.** Nothing builds until Rust and the C++ Build Tools are installed.
2. **macOS is untested.** I will write platform-neutral code and document macOS as unverified
   until it is built and run on a Mac.
3. **GitHub fine-grained tokens cannot call the Checks or Notifications APIs.** CI status will
   come from commit statuses and Actions workflow runs, so third-party check runs may be
   missing. "Notifications" will be derived from pull-request data rather than GitHub's inbox.
4. **Organization policy.** Your company's GitHub organization may require approval for
   personal access tokens. That is outside Prodometer's control.
5. **Unsigned builds.** Windows SmartScreen and macOS Gatekeeper will warn on unsigned
   installers. Code signing is out of scope for the MVP.
6. **MCP is moving.** The spec changed materially in July 2026. Relying on the official SDK
   keeps Prodometer compatible with both old and new clients.
7. **Size.** This is a large build. Each phase ends in a working, tested application rather
   than everything landing at once.

## 8. Implementation plan

Each phase ends with tests run, docs updated, and a local commit (if you approve decision 2).

| Phase | Delivers | Acceptance criteria covered |
|---|---|---|
| **0. Scaffold** | Cargo workspace, Tauri shell, React app, tokens, CI-style scripts, README, AGENTS.md | 1 |
| **1. Foundation** | Workspaces, projects, repositories, milestones, Kanban (global and per project), Overview widgets, Activity, Inbox, design system | 2, 3, 6, 7, 19, 21 |
| **2a. Local Git** | Repository association, branch, status, commits, branches, worktrees, ahead/behind, commit linking | 4, 5 |
| **3. Context and agents** | Context records, AGENTS.md view and edit, change detection, revisions, proposals and diff approval, conflict handling, MCP server, credentials, sessions, claiming, review flow, scope warnings, agent guide | 10–18 |
| **2b. GitHub** | Token setup, repository metadata, pull requests, CI status, caching, last-synced display | 8, 9 |
| **4. Value and communications** | Communication capture, convert to task, business value with projected vs verified split | 20 |

I am proposing to build Phase 3 before the GitHub half of Phase 2. Agent coordination is the
differentiator and has the one unverified technical point, so it should be proven early. See
decision 5.

## 9. Decisions needed from you

1. **Install the toolchain?** Rust via rustup (per-user, no admin) and the Microsoft C++ Build
   Tools with the "Desktop development with C++" workload (several GB, needs an elevation
   prompt you would approve). Without both, I cannot build or run the app.
2. **Initialize Git and commit locally at each milestone?** Nothing would be pushed.
3. **MCP hosted by the running app over loopback HTTP**, as in section 4? The alternative is a
   standalone stdio server sharing the database, which works with the app closed but gives up
   single-process authority and live UI updates.
4. **GitHub authentication.** Recommended: a fine-grained, read-only personal access token
   stored in the OS credential store, with the limits in risk 3. Alternative: reuse the GitHub
   CLI login already on this machine, which sees check runs but carries broader `repo` scope.
   Also: is your work GitHub on github.com or a GitHub Enterprise Server?
   *(Answered 2026-12-09: github.com.)*
5. **Phase order** 0 → 1 → 2a → 3 → 2b → 4, or the spec's original 1 → 2 → 3 → 4?

## 10. Assumptions I will proceed on

- App data lives in the local app data folder (`%LOCALAPPDATA%` on Windows,
  `~/Library/Application Support` on macOS), one database file per workspace.
- Task identifiers look like `KEY-12`, numbered per project.
- Project progress defaults to manual; the UI always labels which method produced the number.
- Stale-agent threshold defaults to 15 minutes and is configurable.
- Closing the window minimizes to the tray by default so MCP stays reachable.
- No license file until you choose one for the open-source release.
- No company names, repository names, or data appear anywhere in source, tests, or docs;
  sample data is fictional.

## Sources

- Tauri prerequisites: https://v2.tauri.app/start/prerequisites/
- Tauri releases: https://github.com/tauri-apps/tauri/releases
- Tauri capabilities: https://v2.tauri.app/security/capabilities/
- Tauri WebDriver testing: https://v2.tauri.app/develop/tests/webdriver/
- MCP Streamable HTTP (2026-07-28): https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
- MCP changelog: https://modelcontextprotocol.io/specification/2026-07-28/changelog
- MCP authorization: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
- MCP Rust SDK: https://github.com/modelcontextprotocol/rust-sdk
- Claude Code MCP configuration: https://code.claude.com/docs/en/mcp
- GitHub personal access tokens: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
- GitHub notifications API: https://docs.github.com/en/rest/activity/notifications
