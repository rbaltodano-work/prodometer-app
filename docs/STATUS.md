# Implementation status

Last updated 2026-12-09.

## Summary

Houston is not yet a desktop application. What runs today is the **user interface in a web
browser, against a stand-in backend written in TypeScript** that keeps its data in that
browser's local storage. Every screen of the foundation, context, agent, communications and
business-value areas exists and works against the stand-in. Nothing in it reads Git, GitHub
or a repository file, and no agent can connect to it.

The real backend (Rust core, SQLite, Tauri shell, MCP server) is designed and partly written
but cannot be compiled on the development machine until the Microsoft C++ Build Tools are
installed, which needs an administrator. `tools/setup/setup-windows.cmd` checks what is
missing and installs it in one double-click: the administrator types a password once, and
everything after that runs without them.

The interface depends only on the `HoustonClient` interface
(`apps/desktop/src/services/client.ts`). When the Rust core exists, a second implementation
of that interface replaces the stand-in and the screens do not change.

## What exists

| Piece | State | Verification |
|---|---|---|
| Workspace database schema (`migrations/workspace/0001_initial.sql`) | Written | **Verified.** 28 tests pass under Node's built-in SQLite 3.54. |
| Registry database schema (`migrations/registry/0001_initial.sql`) | Written | **Verified** by the same suite. |
| Atomic task claim (`src/persistence/sql/task_claim.sql`) | Written | **Verified**, including eight processes racing for one task: exactly one wins. |
| Domain rules (`src/domain/`) | Written | **Type-checked and linted only.** 60 unit tests are written and compile; none has been run, because linking a test binary needs the C++ Build Tools. |
| Design tokens and base styles (`apps/desktop/src/styles/`), static preview (`design/preview.html`) | Written | See the note under Known limitations. |
| Service interface (`apps/desktop/src/services/client.ts`) and shared types (`src/domain/types.ts`) | Written by hand | Type-checked. To be generated from the Rust types later. |
| Stand-in backend (`src/services/memory/`): rules ported from `houston-core`, storage in local storage, one key per workspace, agent actions simulated through `dev` helpers | Written | **Verified.** 72 Vitest tests, including the same cases as the Rust rule tests. It is a stand-in: it proves the rules as designed, not the Rust code. |
| User interface (`src/app`, `src/features`, `src/ui`): Overview, Projects, project workspace with eight tabs, Kanban boards, task detail and review, Activity, Inbox, Settings, context approval with a line diff and conflict handling, agent sessions, requests, business value | Written | **Verified against the stand-in.** 19 interface tests drive the real screens (first project, board move and reorder, blocked flag, review approve and send back, context approval and conflict, stale agent, workspace isolation, every page of the sample). Checked by hand in a browser on 2026-12-09: light and dark, 1280 and 375 pixels wide, no console errors, pointer drag-and-drop between columns, review approval, proposal diff. |
| Sample workspace (`src/services/memory/sample.ts`) | Written | Invented data only. Loaded into a workspace of its own from the empty state or Settings. |
| Documentation | Written | — |

## What is not started

- Persistence layer and application services in Rust
- Tauri desktop shell, and the client that connects the interface to the Rust core
- Local Git and GitHub integrations
- Reading repository instruction files (AGENTS.md and similar) and writing an approved change to one
- MCP server; real agent credentials and sessions (the Settings screen for credentials exists, but a credential made in the browser preview cannot be used by anything)
- Customisable Overview layout, global search, keyboard shortcuts
- End-to-end tests of the desktop application

## Acceptance criteria

None of the 21 acceptance criteria in the product specification is met by the real
application yet, because there is no real application. The interface side of most of them
(workspaces kept apart, projects with no or several repositories, Kanban with a separate
blocked flag, review that only the human can complete, context changes applied only on
approval with conflict detection, stale agents shown as stale, projected and verified value
kept apart) is built and tested against the stand-in. Criteria about Git, GitHub, MCP,
repository files, the OS credential store and macOS are untouched.

## Blocked on

1. **Microsoft C++ Build Tools** ("Desktop development with C++"). Required to link any
   Rust test or binary on Windows, and therefore to build Tauri. Needs administrator
   approval to install.
2. Nothing else. The npm packages the interface needs are installed in the project folder.
   The Tauri CLI is not installed yet; it is not useful until item 1 is done.

## Known limitations

- **The design preview is a static mock-up**, not the application. `design/preview.html`
  shows the Overview page with invented data to review the visual language. The style was
  revised on 2026-12-09 toward softer, rounder and roomier: a pure grey-and-black dark
  theme with no tint, white cards on a grey page, pill controls, neutral selection, thin
  outline icons. Edges are inset shadows, never borders. Type sizes and the motion system
  (one easing curve, staggered rise-in of cards and rows, page entrance, pop-ups that
  settle, press feedback, a theme cross-fade) follow the owner's own design-system
  repository; its colours were not taken. Every text and background pair was checked at
  4.5:1 or better. The page was checked in a browser in both themes at 1360 and 900 pixels
  wide, and the entrance animations were checked by freezing them part-way. The project
  table fits at 1360 but scrolls sideways inside its card at 900; a phone layout is not
  designed yet. Badges use CSS `color-mix()` and the motion uses the `scale` and
  `translate` properties, which need a Chromium 111 or later WebView.
  The font stack names Inter first, but Inter is not installed, so the system font
  (Segoe UI on Windows) is what shows. Bundling it needs `@fontsource-variable/inter` and
  permission to install it. Dialog and menu motion is written for `dialog` and ARIA roles
  but has nothing to run against in the preview yet.
- **The browser preview is not the product.** Its data lives in one browser's local storage
  and is lost if that storage is cleared. Its rules are a TypeScript port, so a rule that
  passes there is not thereby proven in Rust. Agent activity shown in it comes only from the
  sample workspace.
- **Keyboard users move cards with each card's Move menu**, not by dragging. Dragging is
  pointer-only.
- **The app screens were built while the visual style was being revised.** Their component
  styles (`styles/app.css`) use the revised tokens and the inset-shadow edge rule, but the
  entrance animations described above are not applied to them yet.
- **macOS is untested.** Nothing has been built or run on macOS.
- **The schema tests use Node's SQLite, the application will use the SQLite bundled with
  `rusqlite`.** Both are recent SQLite 3 releases and the schema uses no version-specific
  feature beyond STRICT tables (3.37) and RETURNING (3.35), but the suite should be repeated
  through the Rust persistence layer once it exists.
- **Rust unit tests are unrun.** Treat the domain rules as reviewed code, not tested code.
- **One MCP question is open:** how the Rust SDK hands an authenticated caller to a tool
  handler. See [architecture.md](architecture.md).
- **GitHub is github.com** for the first deployment. GitHub Enterprise Server is untested.
- **GitHub fine-grained tokens** cannot read check runs or notifications. See
  [adr/0005-github-authentication.md](adr/0005-github-authentication.md).

## Planned order

Scaffold → foundation (workspaces, projects, Kanban, Overview, Activity, Inbox) → local Git →
context and agent coordination over MCP → GitHub → communications and business value.
