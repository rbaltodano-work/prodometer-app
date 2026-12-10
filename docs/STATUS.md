# Implementation status

Last updated 2026-12-09 (Rust persistence and services added).

## Summary

Houston is not yet a desktop application. What runs today is the **user interface in a web
browser, against a stand-in backend written in TypeScript** that keeps its data in that
browser's local storage. Every screen of the foundation, context, agent, communications and
business-value areas exists and works against the stand-in. Nothing in it reads Git, GitHub
or a repository file, and no agent can connect to it.

The real backend has begun. The Rust core now has its persistence layer and the services
for workspaces, projects, repositories, milestones, tasks and the activity history, all
tested against real SQLite files on macOS. Nothing calls them yet: there is no Tauri shell
and no MCP server, so the interface still runs only against the stand-in.

On Windows the Rust code still cannot be linked until the Microsoft C++ Build Tools are
installed, which needs an administrator. `tools/setup/setup-windows.cmd` checks what is
missing and installs it in one double-click. On macOS nothing extra is needed.

The interface depends only on the `HoustonClient` interface
(`apps/desktop/src/services/client.ts`). When the Rust core exists, a second implementation
of that interface replaces the stand-in and the screens do not change.

## What exists

| Piece | State | Verification |
|---|---|---|
| Workspace database schema (`migrations/workspace/0001_initial.sql`) | Written | **Verified.** 28 tests pass under Node's built-in SQLite 3.54. |
| Registry database schema (`migrations/registry/0001_initial.sql`) | Written | **Verified** by the same suite. |
| Atomic task claim (`src/persistence/sql/task_claim.sql`) | Written | **Verified**, including eight processes racing for one task: exactly one wins. |
| Domain rules (`src/domain/`), including input validation, project rules and who may create or edit a task | Written | **Verified on macOS** (2026-12-09). 69 unit tests pass. |
| Persistence (`src/persistence/`): opening a file with foreign keys and WAL, numbered migrations in one transaction each, a copy written beside the file before an existing database is migrated, refusal of a file from a newer Houston | Written | **Verified on macOS.** 4 tests, including a failed migration rolling back cleanly. |
| Services (`src/service/`): workspace registry (one file per workspace), projects, repositories, milestones, tasks (board order, blocked flag, claim, release, take-over, submit for review, review decision, checklist, comments, dependencies with cycle refusal, commit and pull-request links), activity history with paging | Written | **Verified on macOS.** 31 tests against real SQLite, covering the same cases as the stand-in's tests, plus eight threads racing to claim one task through separate connections to one file: exactly one wins. Agent operations check that the session belongs to the credential and has not ended. |
| Design tokens and base styles (`apps/desktop/src/styles/`), static preview (`design/preview.html`) | Written | See the note under Known limitations. |
| Service interface (`apps/desktop/src/services/client.ts`) and shared types (`src/domain/types.ts`) | Written by hand | Type-checked. To be generated from the Rust types later. |
| Stand-in backend (`src/services/memory/`): rules ported from `houston-core`, storage in local storage, one key per workspace, agent actions simulated through `dev` helpers | Written | **Verified.** 72 Vitest tests, including the same cases as the Rust rule tests. It is a stand-in: it proves the rules as designed, not the Rust code. |
| User interface (`src/app`, `src/features`, `src/ui`): Overview, Projects, project workspace with eight tabs, Kanban boards, task detail and review, Activity, Inbox, Settings, context approval with a line diff and conflict handling, agent sessions, requests, business value | Written | **Verified against the stand-in.** 20 interface tests drive the real screens (first project, board move and reorder, blocked flag, Overview "Due soonest" cards, review approve and send back, context approval and conflict, stale agent, workspace isolation, every page of the sample). Checked by hand in a browser on 2026-12-09: light and dark, 1280 and 375 pixels wide, no console errors, pointer drag-and-drop between columns, review approval, proposal diff. The Overview's "Due soonest" widget (three board cards, replacing the Priorities list) is covered by tests only, not yet checked by hand in a browser. |
| Sample workspace (`src/services/memory/sample.ts`) | Written | Invented data only. Loaded into a workspace of its own from the empty state or Settings. |
| Documentation | Written | — |

## What is not started

- Rust services for notifications and the Inbox, the Overview, context and proposals, agent
  credentials and sessions, communications and business value (these exist only in the
  stand-in)
- Types shared with the interface: `services/records.rs` mirrors `domain/types.ts` by hand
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

Nothing on macOS. On Windows, the **Microsoft C++ Build Tools** ("Desktop development
with C++") are still needed to link any Rust test or binary, and therefore to build Tauri;
installing them needs administrator approval. The Tauri CLI is not installed on either
machine yet.

The Windows work laptop also has **no Node.js** (as of 2026-12-10). For it, the
`offline-kit` branch holds Node.js v26.15.0 for Windows, an npm cache with the Windows
native packages, and the vendored Rust crates; `tools/setup/offline-windows.cmd` installs
from it without an administrator. On macOS, `npm ci --offline --os=win32` and `cargo test
--offline` against the kit both succeeded; **the script itself has not been run on
Windows.** Even with the kit, the Rust code cannot be built there until the Build Tools
are installed, because `rusqlite` compiles SQLite with them even for `cargo check`. The
kit must be rebuilt when `package-lock.json` or `Cargo.lock` changes.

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
  Dropdowns (2026-12-09) are `src/ui/Select.tsx`, not the native `<select>`: a field
  showing the chosen option and a chevron, and a menu card with a check on the chosen
  option, following the design-system repository's dropdown pattern in Houston's colours.
  Keyboard: arrows, Home/End, type-ahead, Enter/Space, Esc, Tab. Inside a dialog the menu is
  placed in the dialog so it shows above it. Covered by `src/ui/Select.test.tsx`; checked
  by hand in a browser (dark theme, board toolbar and a dialog). Every option has a Lucide
  icon in the menu blue (`--menu-icon`); the trigger shows the chosen one's. The icons are
  mapped in one place, `src/ui/icons.ts`. Date fields are `src/ui/DatePicker.tsx`, not
  `<input type="date">`: the date in words with a calendar icon, and the design system's
  calendar (month steps, weekdays, six weeks; chosen day filled, today dotted, outside days
  faint, days outside min–max faded; arrows, Page Up/Down, Home/End, Enter, Delete clears,
  Esc). Picking a different day glides the filled square from the old day to the new one
  while the calendar closes, both over 380ms; under reduced motion it closes at once. It adds a
  Clear button, which the design system does not specify. Covered by
  `src/ui/DatePicker.test.tsx`; checked in a browser in light and dark, in a dialog and a
  toolbar.
  Inter is bundled (`@fontsource-variable/inter`, SIL Open Font License, imported in
  `main.tsx`; 2026-12-10). The build includes it; it has not been looked at in a browser
  yet. Dialog and menu motion is written for `dialog` and ARIA roles
  but has nothing to run against in the preview yet.
  The app's sidebar items carry Lucide outline icons (`lucide-react`, ISC), sized and
  stroked from `--icon-size` and `--icon-stroke`; the typecheck and UI tests pass, but the
  icons have not been looked at in a browser yet.
- **The browser preview is not the product.** Its data lives in one browser's local storage
  and is lost if that storage is cleared. Its rules are a TypeScript port, so a rule that
  passes there is not thereby proven in Rust. Agent activity shown in it comes only from the
  sample workspace.
- **Keyboard users move cards with each card's Move menu**, not by dragging. Dragging is
  pointer-only.
- **The app screens were built while the visual style was being revised.** Their component
  styles (`styles/app.css`) use the revised tokens and the inset-shadow edge rule, but the
  entrance animations described above are not applied to them yet.
- **macOS:** the Rust core builds and its tests pass on macOS (Apple silicon). The
  interface tests also pass there. No application has been built on either platform.
- **Windows has not run the new Rust code.** The persistence layer and services were
  written and tested on macOS.
- **`npm run test:schema` now names its files with a glob.** Node 25 does not accept a bare
  directory for `node --test`; the glob works on Node 25 and 26.
- **The schema tests use Node's SQLite; the application uses the SQLite bundled with
  `rusqlite`.** The Rust service tests now exercise the same schema through `rusqlite`,
  including the task claim, the rule that only a human completes a task, and append-only
  history. The rest of the Node schema suite has not been ported.
- **One MCP question is open:** how the Rust SDK hands an authenticated caller to a tool
  handler. See [architecture.md](architecture.md).
- **GitHub is github.com** for the first deployment. GitHub Enterprise Server is untested.
- **GitHub fine-grained tokens** cannot read check runs or notifications. See
  [adr/0005-github-authentication.md](adr/0005-github-authentication.md).

## Planned order

Scaffold → foundation (workspaces, projects, Kanban, Overview, Activity, Inbox) → local Git →
context and agent coordination over MCP → GitHub → communications and business value.
