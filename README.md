# Houston

Local-first mission control for an engineer who runs several software projects and several
AI coding agents at once.

Houston keeps the projects, tasks, shared context, agent activity and business value in one
place on your machine. It does not write code and does not replace Claude Code, Cursor, Codex
or any other agent. Those tools connect to Houston over the Model Context Protocol (MCP) to
read context, claim tasks, report progress and ask for review; you stay in charge of what
counts as done and what becomes permanent project context.

Houston needs no hosted service, no account and no AI model to do its core job.

## Status

**Early development. There is no runnable application yet.** See
[docs/STATUS.md](docs/STATUS.md) for exactly what exists, what has been verified and what
has not.

## Principles

- **Local-first.** Data lives in SQLite files on your machine, one file per workspace.
- **Model agnostic.** Any MCP-capable agent can connect. Nothing is sent to a model provider.
- **Human oversight.** Agents can take a task to *In Review*. Only you can mark it *Done*.
  Changes to persistent context are proposals until you approve them.
- **Honest about limits.** Agent status is shown as reported, and as stale when the agent
  goes quiet. Projected savings and verified savings are never added together.

## Repository layout

```
crates/houston-core/     Domain rules, services, persistence. No UI dependency.
  migrations/            SQL schema for the workspace and registry databases
  src/domain/            Pure rules: authorization, task lifecycle, ranking, value arithmetic
  src/persistence/sql/   Named SQL statements shared by the core and the schema tests
apps/desktop/src/styles/ Design tokens and base component styles
design/preview.html      Static mock-up of the Overview page, for reviewing the design
tools/schema-tests/      Schema verification (Node built-ins only)
docs/                    Architecture, security model, MCP reference, decisions, status
```

The desktop shell (`apps/desktop`) and the MCP adapter (`crates/houston-mcp`) are planned
and not yet present.

## Development

Requirements today:

- Node.js 24 or newer (uses the built-in `node:sqlite` and test runner; no packages to install)
- Rust 1.92 or newer, for the core crate

To build and run the desktop application you will additionally need the
[Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/): on Windows the Microsoft
C++ Build Tools and WebView2; on macOS the Xcode command line tools.

```sh
npm run test:schema              # schema, constraints, triggers, concurrent claim race
cargo check --all-targets        # type-check the core crate and its tests
cargo clippy --all-targets -- -D warnings
cargo test                       # needs a linker (the C++ Build Tools on Windows)
node tools/preview-server.mjs    # static design preview at http://127.0.0.1:4173/
```

## Documentation

- [Status and known limitations](docs/STATUS.md)
- [Architecture](docs/architecture.md)
- [Security model](docs/security-model.md)
- [MCP tool reference](docs/mcp-tools.md)
- [Agent onboarding](docs/agent-onboarding.md): instructions to give a coding agent
- [Decision records](docs/adr/)
- [Original proposal](docs/PROPOSAL.md)

## Platforms

Windows and macOS are the target platforms. Development so far has been on Windows only;
nothing has been built or run on macOS.
