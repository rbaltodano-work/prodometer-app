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

**Early development.** The desktop application runs on macOS: a Tauri window around the
interface, the Rust core with one SQLite file per workspace, local Git status and repository
documents, and the MCP endpoint agents connect to. GitHub is not built yet, and Windows has
not built the Rust side. The interface also runs in a plain browser against a TypeScript
stand-in, which needs no Rust: that is the quick way to work on the UI. See
[docs/STATUS.md](docs/STATUS.md) for exactly what exists, what has been verified and what has
not.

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
  src/integrations/      The git program and Markdown files in linked repositories
  src/persistence/sql/   Named SQL statements shared by the core and the schema tests
crates/prodometer-app/   The running app around the core: the interface's calls (rpc.rs),
                         the MCP endpoint (mcp.rs, http.rs), and prodometer-dev-server
apps/desktop/            The user interface (React, TypeScript, Vite)
  src-tauri/             The desktop shell (Tauri 2)
  src/services/client.ts The one interface the screens depend on
  src/services/rpc/      The client that forwards to the Rust core (Tauri IPC or dev bridge)
  src/services/memory/   In-browser stand-in for the backend, and the sample workspace
  src/app, features, ui  Shell and routing, the screens, shared components
  src/styles/            Design tokens and component styles
design/preview.html      Static mock-up of the Overview page, for reviewing the design
tools/setup/             setup-windows.cmd: installs everything missing for building on Windows
                         offline-windows.cmd: the same from the offline-kit branch, no admin
tools/schema-tests/      Schema verification (Node built-ins only)
docs/                    Architecture, security model, MCP reference, decisions, status
```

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

### UI work, no Rust needed (the work laptop)

```sh
npm install                      # once
npm run dev                      # the interface in a browser, http://127.0.0.1:5174/
```

The screens run against the in-browser stand-in, which saves its data as files while the dev
server runs. Edits to `apps/desktop/src` reload at once. Nothing here needs Rust, Cargo or
the C++ Build Tools.

### The real app (macOS)

```sh
npm run desktop                  # the desktop window, with hot reload of the interface
npm run desktop:build            # target/release/bundle/macos/Prodometer.app
npm run dev:rust                 # the browser preview against the real Rust core
```

`npm run desktop` and `desktop:build` need the Tauri CLI once: `cargo install tauri-cli
--version "^2" --locked`. The desktop app keeps its data in
`~/Library/Application Support/Prodometer/app` and listens for agents at
`http://127.0.0.1:7319/mcp`; Settings → Agent access shows the configuration to paste.

### Checks

```sh
npm run test:ui                  # stand-in backend rules and interface tests
npm run typecheck
npm run build                    # production build of the interface
npm run test:schema              # schema, constraints, triggers, concurrent claim race
cargo check --all-targets        # type-check the crates and their tests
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

Windows and macOS are the target platforms. The desktop application has been built and run
on macOS (Apple silicon) only. On Windows, the interface runs in the browser preview; the
Rust side needs the C++ Build Tools there and has not been built.
