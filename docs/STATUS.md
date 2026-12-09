# Implementation status

Last updated 2026-12-09.

## Summary

Houston is not yet a runnable application. The data model and the core rules exist and are
partly verified. The desktop shell, the user interface, the persistence services, the
integrations and the MCP server have not been started.

Work is currently limited to what needs no new software on the development machine. The
desktop application cannot be built until the Microsoft C++ Build Tools are installed, and
the frontend cannot be built until its npm packages are installed.

## What exists

| Piece | State | Verification |
|---|---|---|
| Workspace database schema (`migrations/workspace/0001_initial.sql`) | Written | **Verified.** 28 tests pass under Node's built-in SQLite 3.54. |
| Registry database schema (`migrations/registry/0001_initial.sql`) | Written | **Verified** by the same suite. |
| Atomic task claim (`src/persistence/sql/task_claim.sql`) | Written | **Verified**, including eight processes racing for one task: exactly one wins. |
| Domain rules (`src/domain/`) | Written | **Type-checked and linted only.** 60 unit tests are written and compile; none has been run, because linking a test binary needs the C++ Build Tools. |
| Design tokens and base styles (`apps/desktop/src/styles/`), static preview (`design/preview.html`) | Written | See the note under Known limitations. |
| Documentation | Written | — |

## What is not started

- Persistence layer and application services in Rust
- Tauri desktop shell and the React user interface
- Local Git and GitHub integrations
- Context documents, proposals and the approval workflow
- MCP server, agent credentials and sessions
- Communications and business value screens
- End-to-end tests

## Acceptance criteria

None of the 21 acceptance criteria in the product specification is met yet. Each depends
on a running application.

## Blocked on

1. **Microsoft C++ Build Tools** ("Desktop development with C++"). Required to link any
   Rust test or binary on Windows, and therefore to build Tauri. Needs administrator
   approval to install.
2. **npm packages** for the frontend (React, Vite, Tauri CLI and others). Not installed.

## Known limitations

- **The design preview is a static mock-up**, not the application. `design/preview.html`
  shows the Overview page with invented data to review the visual language. It was checked
  in a browser in light and dark themes at 1360 and 900 pixels wide. At phone width the
  project table scrolls sideways inside its card; a phone layout is not designed yet.
- **macOS is untested.** Nothing has been built or run on macOS.
- **The schema tests use Node's SQLite, the application will use the SQLite bundled with
  `rusqlite`.** Both are recent SQLite 3 releases and the schema uses no version-specific
  feature beyond STRICT tables (3.37) and RETURNING (3.35), but the suite should be repeated
  through the Rust persistence layer once it exists.
- **Rust unit tests are unrun.** Treat the domain rules as reviewed code, not tested code.
- **One MCP question is open:** how the Rust SDK hands an authenticated caller to a tool
  handler. See [architecture.md](architecture.md).
- **GitHub fine-grained tokens** cannot read check runs or notifications. See
  [adr/0005-github-authentication.md](adr/0005-github-authentication.md).

## Planned order

Scaffold → foundation (workspaces, projects, Kanban, Overview, Activity, Inbox) → local Git →
context and agent coordination over MCP → GitHub → communications and business value.
