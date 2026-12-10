<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-light.svg">
  <img src="docs/brand/logo-dark.svg" alt="" width="64">
</picture>

# Prodometer

Local-first mission control for an engineer who runs several software projects and several
AI coding agents at once.

Prodometer keeps the projects, tasks, shared context, agent activity and business value in one
place on your machine. It does not write code and does not replace Claude Code, Cursor, Codex
or any other agent. Those tools connect to Prodometer over the Model Context Protocol (MCP) to
read context, claim tasks, report progress and ask for review; you stay in charge of what
counts as done and what becomes permanent project context.

Prodometer needs no hosted service, no account and no AI model to do its core job.

## Status

**Early development.** The user interface runs in a web browser against a stand-in backend
that keeps its data in that browser. The desktop application, Git and GitHub integration
and the agent connection are not built yet. See [docs/STATUS.md](docs/STATUS.md) for exactly
what exists, what has been verified and what has not.

## Principles

- **Local-first.** Data lives in SQLite files on your machine, one file per workspace.
- **Model agnostic.** Any MCP-capable agent can connect. Nothing is sent to a model provider.
- **Human oversight.** Agents can take a task to *In Review*. Only you can mark it *Done*.
  Changes to persistent context are proposals until you approve them.
- **Honest about limits.** Agent status is shown as reported, and as stale when the agent
  goes quiet. Projected savings and verified savings are never added together.

## Repository layout

```
crates/prodometer-core/  Domain rules, services, persistence. No UI dependency.
  migrations/            SQL schema for the workspace and registry databases
  src/domain/            Pure rules: authorization, task lifecycle, ranking, value arithmetic
  src/persistence/sql/   Named SQL statements shared by the core and the schema tests
apps/desktop/            The user interface (React, TypeScript, Vite)
  src/services/client.ts The one interface the screens depend on
  src/services/memory/   In-browser stand-in for the backend, and the sample workspace
  src/app, features, ui  Shell and routing, the screens, shared components
  src/styles/            Design tokens and component styles
design/preview.html      Static mock-up of the Overview page, for reviewing the design
tools/setup/             setup-windows.cmd: installs everything missing for building on Windows
                         offline-windows.cmd: the same from the offline-kit branch, no admin
tools/schema-tests/      Schema verification (Node built-ins only)
docs/                    Architecture, security model, MCP reference, decisions, status
```

The Tauri shell (`apps/desktop/src-tauri`) and the MCP adapter (`crates/prodometer-mcp`) are
planned and not yet present.

## Development

Requirements today:

- Node.js 24 or newer. `npm install` fetches the interface's packages into the project folder.
- Rust 1.92 or newer, for the core crate

On Windows, double-click `tools/setup/setup-windows.cmd` to install everything that is
missing; it asks for an administrator password only for the parts that need one. Run it
with `/check` to see what is missing without installing anything.

Without an administrator or a download from nodejs.org, npm or crates.io, double-click
`tools/setup/offline-windows.cmd` instead. It fetches the `offline-kit` branch (Node.js for
Windows, the npm packages and the Rust crates) through Git, installs Node.js for the
current user and runs the interface checks. It cannot supply the C++ Build Tools.

To build and run the desktop application you will additionally need the
[Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/): on Windows the Microsoft
C++ Build Tools and WebView2; on macOS the Xcode command line tools.

```sh
npm install                      # once
npm run dev                      # the interface in a browser, http://127.0.0.1:5174/
npm run test:ui                  # stand-in backend rules and interface tests
npm run typecheck
npm run build                    # production build of the interface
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
