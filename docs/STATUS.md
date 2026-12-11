# Implementation status

Last updated 2026-12-11 (a plus in the Backlog, To Do and In Progress column headers starts a new task in that column; earlier on 2026-12-10: the browser preview saves its data as files; sample-data buttons removed; search, keyboard shortcuts and a customisable Overview; layout motion; theme switch in Settings, Settings link at the foot of the sidebar; a project's cost against its alternative on its Overview tab; repository documents shown and edited on disk from the Context tab, and shown as a web of their links; web addresses in a task's text are links; a project's three newest commits on its Overview tab; confetti for a card dragged into Done; Move menu removed from cards, reordering and a clearer Delete in the task popup; a colour for each project's folder, picked by clicking the folder; a progress report as a PDF from a project's Progress section, with a time zone setting for it).

## Summary

Prodometer is not yet a desktop application. What runs today is the **user interface in a web
browser, against a stand-in backend written in TypeScript**. While the dev server runs, its
data is saved as files in `%LOCALAPPDATA%\Prodometer\preview` (one per workspace), so it
survives restarts and cleared browser data; it can be used day to day for projects, tasks and
context. Every screen of the foundation, context, agent, communications and
business-value areas exists and works against the stand-in. While the dev server runs, it
reads linked repositories with Git (read-only, see What exists), and shows and edits the
Markdown files in them (AGENTS.md, CLAUDE.md, README.md, docs/) on the Context tab, writing
the file on disk. Nothing in it reads GitHub, and no agent can connect to it.

The real backend has begun. The Rust core now has its persistence layer and the services
for workspaces, projects, repositories, milestones, tasks and the activity history, all
tested against real SQLite files on macOS. The remaining services (communications,
business value, agent credentials and sessions, context records and proposals, the Inbox,
the Overview and search) were written on 2026-12-10 with their tests, but **have not been
compiled or run anywhere yet**: this Windows machine cannot build Rust without the C++
Build Tools. Nothing calls any of them yet: there is no Tauri shell and no MCP server, so
the interface still runs only against the stand-in.

On Windows the Rust code still cannot be linked until the Microsoft C++ Build Tools are
installed, which needs an administrator. `tools/setup/setup-windows.cmd` checks what is
missing and installs it in one double-click. On macOS nothing extra is needed.

The interface depends only on the `ProdometerClient` interface
(`apps/desktop/src/services/client.ts`). When the Rust core exists, a second implementation
of that interface replaces the stand-in and the screens do not change.

## What exists

| Piece | State | Verification |
|---|---|---|
| Workspace database schema (`migrations/workspace/0001_initial.sql`, `0002_project_color.sql`) | Written | **Verified.** 30 tests pass under Node's built-in SQLite 3.54, including the folder colour's check and a project from before 0002 becoming blue. |
| Registry database schema (`migrations/registry/0001_initial.sql`) | Written | **Verified** by the same suite. |
| Atomic task claim (`src/persistence/sql/task_claim.sql`) | Written | **Verified**, including eight processes racing for one task: exactly one wins. |
| Domain rules (`src/domain/`), including input validation, project rules and who may create or edit a task | Written | **Verified on macOS** (2026-12-09). 69 unit tests pass. |
| Persistence (`src/persistence/`): opening a file with foreign keys and WAL, numbered migrations in one transaction each, a copy written beside the file before an existing database is migrated, refusal of a file from a newer Prodometer | Written | **Verified on macOS.** 4 tests, including a failed migration rolling back cleanly. |
| Services (`src/service/`): workspace registry (one file per workspace), projects, repositories, milestones, tasks (board order, blocked flag, claim, release, take-over, submit for review, review decision, checklist, comments, dependencies with cycle refusal, commit and pull-request links), activity history with paging | Written | **Verified on macOS.** 31 tests against real SQLite, covering the same cases as the stand-in's tests, plus eight threads racing to claim one task through separate connections to one file: exactly one wins. Agent operations check that the session belongs to the credential and has not ended. |
| Services written 2026-12-10 (`src/service/`): communications (record, archive, convert to a task in one transaction); business value (entries checked by new rules in `domain/value.rs`, verified-at kept by the schema, totals over a period); agent credentials (a 256-bit `hst_` token from the OS, returned once and stored only as a SHA-256 hash, `domain/hash.rs`; revoking ends its sessions) and the one function that turns a token into an agent `Actor`; agent sessions (register, report status as a heartbeat, declared work scopes with overlap warnings, end with or without releasing tasks, staleness derived when read); context records (persistent, working, historical; rules in `domain/context.rs`; every text change kept in `context_revision`; removal hides a record and withdraws its pending proposals) and proposals (based on a hash the agent read, refused as a conflict over newer text unless the person approves a merged version; proposals for repository files are refused until that integration exists); the Inbox (notifications derived from the data when it is read, one per thing, a dismissed one not raised again); the Overview in one read; search with the stand-in's matching rules (`domain/search.rs`). Communications, value, the Inbox, the Overview and search are for the person only, as there are no MCP tools for them | Written, **not compiled** | **Not verified.** `cargo fmt` parses every file; nothing else has run. 22 service tests (`service/tests_records.rs`, `service/tests_agents.rs`) and unit tests for the new domain modules (SHA-256 against the published vectors, the search cases from `search.test.ts`, context and value rules) are written and wait for a machine that can build Rust. `getrandom`, already in the tree through `uuid`, is now a direct dependency for tokens; nothing new was downloaded. |
| Design tokens and base styles (`apps/desktop/src/styles/`), static preview (`design/preview.html`) | Written | See the note under Known limitations. |
| Service interface (`apps/desktop/src/services/client.ts`) and shared types (`src/domain/types.ts`) | Written by hand | Type-checked. To be generated from the Rust types later. |
| Stand-in backend (`src/services/memory/`): rules ported from `prodometer-core`, a key-value store with one key per workspace, agent actions simulated through `dev` helpers | Written | **Verified.** 72 Vitest tests, including the same cases as the Rust rule tests. It is a stand-in: it proves the rules as designed, not the Rust code. |
| User interface (`src/app`, `src/features`, `src/ui`): Overview, Projects, project workspace with eight tabs, Kanban boards, task detail and review, Activity, Inbox, Settings, context approval with a line diff and conflict handling, agent sessions, requests, business value | Written | **Verified against the stand-in.** 20 interface tests drive the real screens (first project, board move and reorder, blocked flag, Overview "Due soonest" cards, review approve and send back, context approval and conflict, stale agent, workspace isolation, every page of the sample). Checked by hand in a browser on 2026-12-09: light and dark, 1280 and 375 pixels wide, no console errors, pointer drag-and-drop between columns, review approval, proposal diff. The Overview's "Due soonest" widget (three board cards, replacing the Priorities list) is covered by tests only, not yet checked by hand in a browser. |
| New task from a board column (`Column` in `src/features/tasks/Board.tsx`, `.column-add` in `app.css`, `startStatusOf` in `TaskForm.tsx`), 2026-12-11: a plus at the far end of a column's header fades in while the pointer is anywhere in the column (or the keyboard is on one of its buttons) and opens the New task dialog with that column already chosen, through `?new=task&status=…` (and `project=` on a project's board). Only Backlog, To Do and In Progress have one: the stand-in and `prodometer-core` refuse a task created in In Review or Done, so those columns show none. No rule and no client method added | Written | **Verified against the stand-in.** 1 interface test (no plus on In Review or Done; the plus on In Progress opens the dialog on that column and the created task lands there). In the browser preview (dark theme, 1024 wide) hovering To Do faded its plus in at the right end of the header while the other columns' stayed hidden, and clicking it opened the dialog on To Do; Cancel cleared `status` from the address. Not checked: light theme, narrow windows, the keyboard path by hand, a project's own board. |
| Layout motion (`apps/desktop/src/ui/layoutMotion.ts`): whatever changes the layout (a filter, a dropdown, data arriving, a row added or removed, a note or error appearing), things that moved slide to their new places, containers grow or shrink to their new height, new items fade in and removed ones fade out. It watches the DOM, so no component opts in; the board switches it off while it moves its own cards during a drag | Written | **Partly verified** (2026-12-10). 4 unit tests with a simulated layout. In the browser preview the Tasks filters and search, and dismissing an Inbox item, start the expected animations, with mid-way heights, clipping and slides checked by stepping the animations by hand. Not yet watched running at full speed, because the preview window was hidden; a pointer drag on the board has not been tried with it. |
| Rolling numbers (`src/ui/Ticker.tsx`, styles at the end of the motion section of `base.css`): when a number on screen changes, only the characters that changed scroll, up when the value rose and down when it fell, units first and higher places a beat later; a bar's fill eases to its new length. Nothing rolls when a screen first opens. Used for the sidebar Inbox count, project tab counts, board column counts and "Showing x of y", the Overview and Projects summaries, project table and card counts, the project Summary task and agent counts, Milestones, Repositories and approval counts in section titles, task checklist "x of y", progress percentages, and the value figures (money, hours, improvements, figure count) and the amounts in the value table rows. Not used for dates and relative times ("4 min ago", "Due in 3d"). The real text stays one text node; the moving characters are drawn from `data-char` on an aria-hidden layer, so copying, screen readers and tests read the value as before. Off under reduced motion | Written | **Verified** (2026-12-10). 4 unit tests (`src/ui/Ticker.test.tsx`); one interface test changed to match "Showing 1 of 2" across elements. In the browser preview, filtering the board rolled the To Do count down 1→0 and back up, the layer lined up with the text to the pixel and removed itself when done, no console errors. Watched with the animation slowed to 4s; not yet looked at at full speed, or on the value figures. |
| Customisable Overview (`src/app/overviewLayout.ts`, `src/features/overview/OverviewPage.tsx`): Customise turns on buttons on each section to move it earlier or later, make it full or half width, or hide it; hidden sections wait in a tray above the grid with a Show button each; Reset to default. No dragging, so it all works from the keyboard. The layout is a display preference of this window, kept per workspace in local storage (`prodometer.overview.v1.<workspace id>`), not in the workspace data; it holds only section names and sizes. It could move to the workspace database's `setting` table later. Sections added in a later version appear at the end, shown | Written | **Verified** (2026-12-10). 7 unit tests (repairing a stored layout, moving past hidden sections, one layout per workspace) and 2 interface tests. Checked by hand in the browser preview in the dark theme at 1280 wide: hide, move, half width, tray, reset, and that the layout is saved. On narrow windows (720 wide or less) every page header now puts its buttons under the title when they do not fit; the Overview's already overflowed a 375-wide window by about 30px before Customise was added. That was measured at 375 wide in the light theme with a stand-in button, because the workspace on hand was empty; the Customise buttons themselves were not looked at in the light theme or at 375. |
| Reordering the sidebar (`src/ui/ReorderList.tsx`, `src/app/sidebarOrder.ts`), 2026-12-10: the pages (Overview, Projects, Tasks, Activity, Inbox) and the projects under Projects can be dragged into another order, or moved one place with Alt+↑ / Alt+↓ on the item in focus, which keeps focus and reads out its new place. While dragging, the list shows where the item would land and the others slide aside; a drop never follows the link. Settings stays at the foot. The compact top bar uses the same page order. Like the Overview layout, the order is a display preference of this window, kept per workspace in local storage (`prodometer.sidebar.v1.<workspace id>`), holding page names and project ids only; a project created since, or a page added later, comes after the ones it names. No rule and no client method added. The keys are listed under Keyboard shortcuts | Written | **Verified** (2026-12-10). 8 unit tests (order repair, arranging, moving, per-workspace storage) and 1 interface test (Alt+arrow moves a project and a page, focus kept, order read back by a fresh window). Checked in the browser preview, dark theme, 1024 wide: real mouse drags of a page and a project, scripted drags past the tall Projects group in both directions, a click still opens a project, Alt+↑/↓ with a visible focus ring. Not checked: the light theme, narrow windows, touch. |
| Cost against alternative (`src/features/value/CostComparison.tsx`, `compareCosts.ts`): a section on each project's Overview tab, below About and Progress, that sets the project's cost beside what buying instead would cost, as two bars on one scale. The cost bar has two parts, verified and still projected; the alternative is the project's vendor quotes and recurring vendor fees. Above them: the projected saving (or extra cost), the expected cost and the alternative. Covers this year, 3 years or 5 years from 1 January. It only rearranges the `getValueSummary` totals for the project, so it adds no rule and no client method; amounts in different currencies are shown apart, never combined. The difference is labelled as a projection against a quote, never added to verified benefit. Amounts are rounded to whole units. The sample adds costs and a recurring vendor fee to Parcel Atlas and Outage Desk so both cases show | Written, **stand-in only** | **Verified** (2026-12-10). 5 unit tests of the comparison and 1 interface test (amounts, the verified and projected split, changing the period, a project with no alternative). Checked in the browser preview against the sample in a separate data folder: a saving (Parcel Atlas), an extra cost (Outage Desk) and no figures (Meter Ledger), light theme, no console errors. The dark theme and narrow windows were checked only for an earlier version of this chart on the app's Overview page, not in its place on the project tab. `prodometer-core` now has the value services (`get_value_summary`), written but not yet compiled. |
| Recent commits on a project's Overview (`src/features/projects/RecentCommits.tsx`): a section below About and Progress with the three newest commits of each linked repository, drawn with the same history graph and hover card as the Repositories tab (`CommitHistory` with a `limit`; the graph is still laid out from every commit read, so branch lines run off the last row). Each repository's name (when there are several) and branch head its rows; a repository Git could not read shows the same short status as its badge on the Repositories tab. Links to the Repositories tab. Hidden when no repository is linked or the build cannot run Git. Shares the Repositories tab's read, so it adds no rule and no client method | Written, **stand-in only** | **Verified** (2026-12-10). 2 interface tests (three newest rows with the graph, no "Show earlier", a repository that could not be read, the link; hidden with no repository or no Git). Checked in the browser preview against a real linked repository: graph, branch name and hover card on the last row, dark theme, no console errors. Narrow windows and several repositories on one project not checked in the preview. **`prodometer-core` has no command for this yet**: it uses the same repository status read as the Repositories tab |
| Search (`src/features/search/SearchDialog.tsx`, `ProdometerClient.search`): one panel over the page for projects, tasks, communications and context records. Every word must appear, case ignored; an exact task number or project key comes first, then titles, then matches in the text, with the matching passage shown under the title. Arrow keys choose, Enter opens, Esc closes. A task opens over the current page; context and communications open on their project's tab (a communication with no project, on the Inbox). Opened from the sidebar's Search button, the compact bar, Ctrl+K (⌘K on a Mac) or / | Written, **stand-in only** | **Verified against the stand-in** (2026-12-10). 10 tests of the matching and the stand-in's `search` (`src/services/memory/search.test.ts`) and 3 interface tests. Checked by hand in the browser preview: Ctrl+K, typing, arrow keys and Enter opening the task. `prodometer-core` now has a search written to the same rules (in-memory matching of every row, with the same cases as tests), not yet compiled. |
| Keyboard shortcuts (`src/app/shortcuts.ts`): Ctrl+K or / search; C new task; R capture a request; P new project; G then O, P, T, A, I or S goes to Overview, Projects, Tasks, Activity, Inbox or Settings; ? lists them. Single keys do nothing while typing in a field, in a menu, or with a dialog open; Ctrl+K also works from a field. The list is in Settings → Keyboard shortcuts and in the ? dialog, both drawn from the same table that handles the keys | Written | **Verified** (2026-12-10). 6 unit tests and 2 interface tests. In the browser preview, G then T and Ctrl+K were pressed for real; ? and / were checked with dispatched key events, because the browser automation sends an empty key for them. |
| Saving the preview's data as files (`apps/desktop/preview-store.mjs`, a Vite plugin, and `src/services/memory/fileStore.ts`): while the dev server runs it serves the stand-in's store from `%LOCALAPPDATA%\Prodometer\preview` (macOS `~/Library/Application Support/Prodometer/preview`; `PRODOMETER_DATA_DIR` overrides), one JSON file per key: the registry and one per workspace. Each write goes beside the file and is swapped in, keeping the previous version as `.bak`. The page reads everything once at start and writes each change in the background, retrying until it succeeds; a banner says when saving fails, and leaving the page with unsaved changes asks first. Every write names the version it replaces, so a second window that fell behind is refused (409), stops saving and asks to be reloaded instead of overwriting newer data. The server answers only requests addressed to this computer, from its own page, carrying a custom header. On first use, the registry and workspaces in that browser's local storage are moved into the files once. Without the dev server (a static build) the stand-in falls back to local storage, and Settings → This build says which is in use | Written | **Verified** (2026-12-10, Windows). 7 tests of the server handler against a real temporary folder (files, `.bak`, no stray temporary file, refused keys and non-JSON, refused hosts and origins, a stale write refused) and 7 of the page side with a stand-in server (save, retry and recovery, a stale window stops, a workspace kept across a restart, the one-time import). In the browser preview: a project made in the interface reached the file at once and came back after a full reload; Settings shows the folder; no console errors. This is still the stand-in's JSON, not the desktop app's SQLite: moving this data into the desktop app will need an import when that exists. |
| Reading linked repositories with Git in the browser preview (`apps/desktop/preview-git.mjs`, a Vite plugin; `src/services/memory/gitReader.ts`; `ProdometerClient.repositoryStatus`; `src/features/projects/RepositoriesTab.tsx`): while the dev server runs, each linked folder is read with the `git` program for its branch, upstream with commits not pushed or not pulled (as of the person's last fetch), uncommitted changes (staged, not staged, untracked, conflicted), the 30 latest commits in topological order with their parents, message and changed files and lines (a merge counted against its first parent), the `origin` remote (any user name or password removed) and the default branch. Read when the tab opens, on window focus, every minute and on "Read again"; never stored. Read-only subcommands with an argument array, `GIT_OPTIONAL_LOCKS=0`, `core.fsmonitor` off, Git's safe.directory check left alone. A folder that is missing, not a repository, refused by safe.directory or a link with no folder is shown as such, not refused: linking still accepts any path, as `prodometer-core` does. Same host, origin and header checks as the file store. Without the dev server, the tab says Git cannot be read. The commits are drawn as a history graph (`src/ui/commitGraph.ts` lays out the lanes, `src/features/projects/CommitHistory.tsx` draws them): the newest commit's line in blue with a ring at the top, each merged branch in a colour of its own (`--graph-0` to `--graph-5`, no violet, each 3:1 or better against the card in both themes), commits that arrived through a merge in lighter text, twelve shown and the rest behind a button. Pointing at a commit's part of the graph (not its words), or focusing its row, shows a card with the author's initials, name, time, the whole message and files changed with lines added and removed; the card settles in, slides to the next commit as the pointer moves, and settles out; the area that opens it runs a little past the graph, the card waits 300ms after the pointer leaves before fading, and coming back while it fades reverses the fade and slides the same card instead of starting it again; Escape closes it at once; on a narrow window it spans the list. While it is open, the branches the commit is on or meets stay at full strength and the others fade to half. When the history appears, the graph draws itself from the oldest row up, each row's lower half, then its dot, then its upper half (`--duration-tree-row`, 55ms a row; nothing moves under reduce motion). The list is marked `data-layout="none"` so layout motion leaves it to its own animation. "Link a repository" sits in a column to the right of the list (`--repos-side-width`), below it on windows narrower than 1100px | Written, **stand-in only** | **Verified** (2026-12-10, Windows, Git 2.56.1). 12 tests against real temporary repositories (`preview-git.test.mjs`: changes, an empty repository, a subfolder, a clone with ahead counts and a remote with a password removed, missing and non-repository folders, nothing written to the repository, request refusals), 6 of the page side and `repositoryStatus` (`gitReader.test.ts`), 4 interface tests (`RepositoriesTab.test.tsx`), 5 tests of the lane layout (`commitGraph.test.ts`), and a merge with its parents, body and line counts read from a real repository. In the browser preview (dark theme, 800 wide, a separate data folder) this repository was linked and showed its real branch, upstream, remote and latest commits matching `git log`; a missing folder showed "Folder not found". The history graph was checked with an invented repository of three merged branches, in the dark and light themes at 1024 wide (lanes, curves, colours, the hover card under the row) and at 375 wide (the card spans the list, nothing overflows). Hovering, fading, sliding, settling out and drawing were checked in the browser preview on 2026-12-10 by freezing the drawing part-way and sampling the card's position as it slid; the pane was hidden, so the motion has not been watched at full speed. Moving the real pointer down four rows, quickly and with pauses, at 1360 wide, slid one card the whole way with no restart; the side-by-side layout was seen in a screenshot. The card's link to the commit online, shown in the design it follows, is left out: it would need the remote's web address. **`prodometer-core` has no Git integration yet**: the desktop build needs one that returns the same `RepositoryStatus` |
| Repository documents (`apps/desktop/preview-documents.mjs`, a Vite plugin; `src/services/memory/documentFiles.ts`; `src/features/context/RepositoryDocuments.tsx`), 2026-12-10: the Context tab lists the Markdown files of each linked repository and shows each exactly as it is on disk. Shown automatically: AGENTS.md and CLAUDE.md at the root (marked Instructions), README.md, and everything under docs/; any other `.md` can be added by hand ("Show another file") and removed again. Edit → Save to disk writes the file itself. A save names the hash of the version it started from; if the file changed on disk meanwhile (an agent, an editor, another window), nothing is written, and the person sees what saving their text would change in the file as it is now before choosing to save over it. The file's CRLF or LF line endings and a byte-order mark are kept; writes go to a temporary file renamed into place. The dev server finds a repository's folder in the saved workspace data, never in the request; it opens only folders that hold `.git`, only existing `.md` files up to 4 MB, refuses absolute paths, `..` and links that leave the repository, and skips `.git`, `node_modules`, build output, caches and `.claude` when listing. Nothing is copied into Prodometer's data: it keeps only path, hash, size and modification time (the `context_document` table's fields). A change made outside Prodometer is recorded in the activity history the next time the tab is opened. Persistent and working records can now be removed; historical ones still cannot. Each file is shown as a small page on a shelf for its folder (repository root, docs/, …), with its file name and the first two lines of its opening paragraph (`markdown-outline.mjs`; its title shows when you point at the name and in the open file). The links between files are read from each file each time it is listed and never stored: Markdown links resolved from the file's folder, and file names in the text such as `docs/plan.md`. Each page counts the files it links to and is linked from; pointing at a page (or moving to it with Tab) outlines the related pages and fades the rest; an open file lists both sets, opens them, and can show a linked file that is not shown yet. The files can also be shown as a web of their links (now the default; a Web / Pages switch picks), drawn like the agent-folder picker in inVectus: a dotted canvas with the instruction files at the left and the other files in columns to the right of the files that link to them, every link drawn as a dotted line whose dots flow the way the link goes, out of the file that links and into the file it links to (`src/ui/linkLayout.ts`, a layered drawing: loops broken at the link that closes them, a link into an instruction file counted as a link back, at most a few files to a column (6 for 21 files) and a few columns (5 for 21), columns ordered to keep crossings few). No line passes behind a label: curves run only in the gaps between columns, a link that skips columns gets its own lane between the labels of each column it crosses, a link back runs right to left on lanes of its own, and two files in the same column are joined by a bracket in the gap beside it. Each label shows its folder, its name and how many files it links to. Choosing a file (click, or Tab and Enter) lights it and then the files it links to in the other theme's colours, outlines the files that link to it, speeds up the dots on both sets of lines, fades the rest to a quarter and stops their lines and says the counts below; Open or a double-click opens it, Escape clears. The canvas pans and zooms (`src/ui/camera.ts`): drag to pan, Ctrl+scroll (or a pinch) zooms at the pointer between 30% and 250%, and zoom out, the zoom level (back to 100%), zoom in and Fit sit in its bottom right; from the keyboard, Tab pans each file into view, and on the canvas the arrow keys pan, + and − zoom, 0 returns to 100% and F fits. R puts the view back as it opened (top left, 100%), with focus on the canvas or with the pointer anywhere over the web; over the web it comes before the window's own R (capture a request), which still works everywhere else, and it is ignored while typing or with a dialog open. Plain scrolling is left to the page. The drawing runs to the canvas edges and is cut off there (an edge fade while panning was removed later on 2026-12-10; checked in the preview: no mask on the canvas when zoomed and panned) | Written, **stand-in only** | **Verified** (2026-12-10, Windows). The web: 7 camera tests (`src/ui/camera.test.ts`: zooming at a point, limits, panning limits, fitting clear of the controls, revealing a label, wheel steps), 12 layout tests (`src/ui/linkLayout.test.ts`: columns, lanes, links back, instruction files first, loops, the column and file limits, brackets, crossings, the same result every time, and that no line passes behind a label in a tangled web, with a check that this test can fail) and 4 interface tests (choosing, lit and outlined files, Escape, Tab and Enter, Open, double-click, switching views with the arrow keys, zoom buttons, zoom and pan keys, Ctrl+scroll zooming while plain scrolling is left alone, R resetting the view from the canvas and from the pointer over the web while the window's R stays on the Context tab, and R capturing a request once the pointer has left); checked in the browser preview against Easement Map's files in light and dark, at desktop width and 420 pixels wide; after the layered layout, Easement Map's 21 files and 116 links sit in 5 columns (1,754 by 636 pixels, fitted at 48–62%) and none of the 116 lines, sampled every 3 pixels, passes behind a label. R checked in the preview with real key presses: zoomed to 156% with the pointer over the zoom buttons, and panned by dragging with focus on the canvas; each time R put the view back at 100% from the top left and the page stayed on the Context tab. The hint in the corner wraps between phrases on a narrow canvas (checked at 820 pixels: three lines, clear of the zoom buttons). 13 server tests against real temporary folders (listing and skipped folders, CRLF and BOM kept, stale write refused with the file untouched, refused paths, no file created, a folder without `.git` refused, request checks; the test of a link leaving the repository is skipped on Windows without Developer Mode), 13 stand-in tests, 8 interface tests and 7 outline tests (title, opening paragraph, headings, link resolution, front matter and code skipped). In the browser preview: Easement Map and Billing Solution list their real CLAUDE.md, README.md and docs; in a scratch repository (scratch workspace, since archived) an edit was saved and the bytes on disk checked (CRLF kept, no temporary file left), and a save after an outside change was refused, with the comparison shown. Not yet: revision snapshots (the `context_revision` table), approving an agent's proposed change to a file (still refused in the preview), searching documents, and `prodometer-core`'s version of all of this. Pages checked in the browser preview against both repositories in the dark and light themes (2026-12-10); not checked in a narrow window. |
| Linking a repository from a pasted GitHub link, and a Browse button (2026-12-10; `src/ui/githubLink.ts`, `apps/desktop/preview-folder.mjs`, `src/services/memory/folderPicker.ts`, `ProdometerClient.pickFolder`, `Capabilities.folderPicker`) | Built in the browser preview | The Link a repository form leads with a GitHub link field: https, git@, ssh and scheme-less github.com addresses are read, the name fills in from the repository, and the address is tidied to https://github.com/owner/repo. A typed name is kept; with no name, the link or folder supplies one (the name rule itself stays in prodometer-core). Browse opens the computer's own folder window through the dev server (PowerShell on Windows, run with an argument array; the start folder travels in an environment variable) and fills in the folder, and the name when empty. Run on Windows: typecheck, UI tests, and a parse check of the PowerShell script. The macOS (osascript) and Linux (zenity) branches have not been run. The desktop build has no picker yet. **Fixed later on 2026-12-10:** with the dev server started from a terminal, the window opened behind the browser with no taskbar button, so Browse looked dead and every later click was refused as "already open". Windows (11, build 26300) ignored "always on top" for the dev server's windows. The window now has a taskbar button, "Choose the folder to link", that flashes until the window is in front; its title is set by hand, because .NET Framework's dialog has no `UseDescriptionForTitle`; and while Browse waits, the form says to look on the taskbar. Checked on Windows by clicking Browse in the browser preview against the running dev server: the window and its taskbar owner are visible, the title is right, and Cancel leaves the form unchanged; a script run that pressed OK returned the chosen path. The flashing taskbar button was not seen by me, only set up. The start folder was not selected when the window opened, the same as before this fix; not investigated. **Changed later on 2026-12-10:** Browse now opens Windows' own folder window (the Explorer-style Open window set to choose folders, the common item dialog through its COM interface) instead of .NET's older folder tree, so there is an address bar and a sidebar and a path can be pasted; the folder tree is shown only if the new window cannot be opened. Checked on Windows: the dialog code compiles in Windows PowerShell 5.1 and, set up without being shown, is set to choose folders and opens at the start folder (which also fixes the start folder); the whole script parses; typecheck and UI tests pass. The window itself was not opened by me, as it waits for a person. |
| Changes against the upstream branch (2026-12-10; `apps/desktop/preview-git.mjs` `readDiff`/`createDiffHandler` at `/__prodometer/git-diff`; `src/services/memory/diffReader.ts`; `ProdometerClient.repositoryDiff`; `src/features/projects/RepositoryDiff.tsx`) | Built in the browser preview | On the Repositories tab, a repository with a folder and an upstream branch has Show changes against origin/<branch>: `git diff --cached <upstream>`, the commits not pushed plus what is staged, against the upstream as Git last fetched it, with the time of that fetch (FETCH_HEAD). Unstaged and untracked files are counted as not included. Safeguards, each tested: only a linked repository (the folder comes from the saved workspace data, never the request); `--no-ext-diff` and `--no-textconv`, and the index rather than the working tree, so no program the repository names runs (a control in the test shows plain `git diff` does run it); no fetch and no network; the patch is capped at 4 MB, 300 files, 20,000 lines and 2,000 a file, and binary files are named, not shown. Nothing of the diff is stored. Run: typecheck, UI tests, tests against real repositories in a temporary folder, and the view against a real linked repository with no staged changes (it showed no differences and listed what was left out). The file list and line table were checked in tests, not by eye with real changes. The desktop build has no diff yet. |
| Project folder colours (2026-12-10; `ProjectColor` in `domain/project.rs`, migration `0002_project_color.sql`, `src/ui/FolderColorPicker.tsx`, `src/features/projects/ProjectFolder.tsx`) | Written | Each project has a folder colour: blue (the default, and what existing projects become), teal, green, yellow, orange, red, pink, purple or grey, stored by name and drawn from `--project-color-<name>` tokens, the same in both themes. Clicking the folder on a project card (Projects page and Overview) or at the top of a project's Overview opens a row of coloured folders (pointed at, a folder's front dips open over `--duration-folder`, 400ms, on `--ease`); picking one saves it through `updateProject` and shows at once. Keyboard: Enter, Space or an arrow opens, arrows, Home and End move, Enter picks, Escape closes. On the cards the project's name is now the link and covers the card, so the folder can be its own button. **Verified against the stand-in.** 5 picker tests, 2 stand-in tests (validation, old saved data becoming blue), 2 interface tests (card and Overview), 2 schema tests. Opened in the browser preview on the Projects page and a project's Overview (dark theme, 800 wide), with the mouse and the keyboard, no console errors; no colour was picked there, to leave the saved data alone; light theme and narrow windows not checked. **The Rust side (domain parsing, service create/update, a service test) is written but not compiled**: this machine cannot link Rust. |
| Workspace switching (2026-12-10) | Changed | The sidebar no longer has a workspace switcher under the Prodometer name; workspaces are opened, created, renamed and archived in Settings → Workspaces. The workspace test now switches there. Typecheck and interface tests pass; checked in the browser preview. Saving a value unchanged no longer writes, so a window that has fallen behind is not told to reload just for viewing a page. |
| Project stage sections (2026-12-10; `src/app/stageOrder.ts`, `ProjectStages` in `src/features/projects/ProjectsPage.tsx`, `.stage-*` in `app.css`) | Written | The Projects page is one section per stage that has projects: the stage's name over a line, its cards under it. The usual order is active, on hold, maintenance, planning, archived, completed (`PROJECT_STATUSES`; the stand-in and `ProjectStatus::ALL` in `domain/project.rs` match it). The name is the handle: drag it, or Alt+↑ / Alt+↓ on it, to move the section (`ui/ReorderList.tsx`, which now also says which item moved). The order is a display preference of this window, kept per workspace in local storage like the sidebar's, not workspace data. Stages with no projects have no section and keep their place next to the stage they followed (`placeShown`). The Status drop-down in the project form lists every stage in that order. **Dragging carries the whole section** (`carry="item"` on `ReorderList`): the heading and its cards lift together on the page colour with a raised edge, the section stays behind faded, and the others glide aside for it (`.stage-list` is a layout-motion container, 380ms). They make room by the carried section's leading edge (its bottom edge going down), so a tall section does not have to be dragged half a page first. On a drop the section's own slide is finished first, so the carried copy settles onto its real place instead of where it was still drawn mid-slide. 6 order tests, 3 interface tests (sections, whole-section pick-up, keyboard move, kept across a fresh window, drop-down order), 1 stand-in test. **Verified** in the browser preview (dark theme, 1024 wide) with pointer events: the whole section lifts, the sections slide aside (translate animations of 358px over 380ms), a quick flick and release lands on the section's layout position, the order is kept across a reload and the drop-down order matches; the saved order was cleared afterwards. The preview pane throttles animation frames, so the *look* of the motion between frames was read from the animations, not watched. Light theme, narrow windows, a page long enough to scroll while dragging, and a real mouse were not checked. **The Rust change (the order in `ALL`, plus its test) is written but not compiled**: this machine has no MSVC linker; only `cargo fmt --check` ran. |
| Sample workspace (`src/services/memory/sample.ts`) | Written | Invented data only. No longer offered in the interface (2026-12-10); the tests still build it to render every page. |
| Progress reports (2026-12-10; `domain/report.rs`, `service/report.rs`, `ProdometerClient.progressReport`, `src/features/reports/`, `src/app/timeZone.ts`, `src/ui/download.ts`) | Built in the browser preview; Rust written, **not compiled** | A **Make a report** button on a project's Progress section opens a dialog: a range (This week, Last week, This month, Last month, or two dates; weeks start on Sunday) and whether it covers that project or all projects, archived ones included. **Download PDF** downloads a US Letter PDF: the date range (dates only, never times), what it covers, totals, then each project with its progress now and how it was produced, the milestones completed, the tasks completed grouped by repository (every repository is listed, then "Not tied to a repository"), each task's linked commits and pull requests, and counts of other work (tasks created, context edited, agent proposals decided, requests recorded). Only the person's own actions count, read from the activity history, so a task completed and later reopened still counts and is marked "reopened since"; approving a task from review counts as completing it. Things deleted since do not count. The chosen dates become a span in the time zone from **Settings → Time zone** (a per-window preference like the theme; default America/New_York, which follows EST and EDT): from 12:00 AM on the first day to the end of the last, or to now when the last day is today. The core is given that span and the dates; it has no time zone of its own, as `ActivityFilter` already said. The PDF is drawn with pdf-lib 1.17.1 (MIT, added 2026-12-10 from npm, loaded only when a report is made) in the app's light-theme look: the gauge mark and title, three rounded tiles with the totals, each project's name with its key (and Archived) as pills, a blue progress bar, small capital headings, task ids as pills with titles lined up after them and dates at the right, an amber "Reopened since" pill, links under their task, counts in grey pills, and the mark, range and page number in the footer. A task is kept on the same page as its links, and a heading or name with what follows. The colours are copied from `styles/tokens.css` (`COLOURS` in `reportPdf.ts`); the logo's shapes moved to `src/ui/logoShapes.ts` so `Logo.tsx` and the PDF share them. Helvetica and Courier are used, so nothing is embedded and characters outside Western European text print as "?". **Verified:** 4 stand-in service tests and 3 rule tests (the same cases as the 4 Rust service tests in `service/tests_report.rs` and the 4 in `domain/report.rs`), 6 time zone tests (EST, EDT, the 23- and 25-hour days, 11 PM read as that day), 8 tests of the presets, the wording and the PDF (parsed back with pdf-lib, page breaks); the styled layout was checked by rendering a sample report with every kind of row and reading the pages. Checked in the browser preview against the real preview data: a report for December 1–10 on all projects, with the download caught in the page and the PDF opened and read; nothing was changed. **Not verified:** the Rust code has not compiled (no C++ Build Tools on this machine). The download uses the browser's own; the desktop build will need a save path of its own. |
| Documentation | Written | — |

## What is not started

- Running the Rust services written on 2026-12-10 (see What exists): they have not been
  compiled, so expect some fixing when they first build
- Types shared with the interface: `services/records.rs` mirrors `domain/types.ts` by hand
- Tauri desktop shell, and the client that connects the interface to the Rust core
- Local Git and GitHub integrations in `prodometer-core` (Git is read only by the browser preview's dev server; see What exists)
- Repository documents in `prodometer-core` (reading, editing and change detection exist only in the browser preview's dev server; see What exists), revision snapshots of documents, and applying an agent's approved change to a file
- MCP server. The core can now issue credentials, turn a token into an agent and run sessions, but nothing serves them to an agent yet (a credential made in the browser preview cannot be used by anything)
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
  option, following the design-system repository's dropdown pattern in Prodometer's colours.
  Keyboard: arrows, Home/End, type-ahead, Enter/Space, Esc, Tab. Inside a dialog the menu is
  placed in the dialog so it shows above it. Covered by `src/ui/Select.test.tsx`; checked
  by hand in a browser (dark theme, board toolbar and a dialog). Every option has a Lucide
  icon in the menu blue (`--menu-icon`); the trigger shows the chosen one's. The icons are
  mapped in one place, `src/ui/icons.ts`. Projects are the exception: inside the pages
  (menus and filters) they use the coloured folder from the Project Kepler design file
  (`src/ui/FolderIcon.tsx`, the solid version, originally node 112:179) with a soft
  glow under it; the sidebar and compact bar keep the Lucide folder. It is an inline SVG
  ready for animation and recolouring, though neither is used yet: three named parts
  (`.folder-back`, `.folder-sheet`, `.folder-front`), each hinged on its bottom edge, and
  colours from `--folder-color`, `--folder-front-color` and `--folder-sheet-color` (the
  `color` prop sets `--folder-color`; the glow follows it). Covered by
  `src/ui/FolderIcon.test.tsx`; recolouring and an opening tilt of the front panel were
  tried by hand in the browser. Checked in a browser in the dark theme on the Tasks
  project filter, the Overview and the Projects page (2026-12-10). The Projects page and
  the Overview's Projects section list projects as cards (`ProjectCards`), each one link
  to its project, with the folder at 64px (`--icon-size-xl`), the status, progress,
  counts, next milestone and last activity; checked in a browser in both themes on the
  Projects page, and in the dark theme on the Overview (2026-12-10). The Overview's
  former project table was removed. On the Overview the Projects section is just the cards
  (`.widget-bare`): no box, and its heading is visually hidden (kept for screen readers);
  while customising, the heading row with the layout buttons, the accent ring and the
  padding come back (checked in a browser, dark theme). On an open project's Overview,
  Priority is its icon and word as a dropdown that saves on pick (`PriorityPicker` in
  `ProjectPage.tsx`, `.inline-select`), and the former Dates row is a single Due Date (the
  target date; the start date is still on the Edit form). Typecheck and the UI tests pass;
  opened in a browser (dark theme), choice not exercised (2026-12-10). What holds a project up is shown as numbered status
  circles (`ui/StatusDots.tsx`) pinned to the top-right of the card's folder and at the
  right of the project's row in the sidebar: orange for overdue open tasks, red for blocked
  ones, in that order, each tucked 8px under the next. This replaced the "N blocked" badge.
  `ProjectSummary` gained `overdue` (open tasks due before today) in both the browser
  stand-in, which uses the local date, and `prodometer-core`, which uses the UTC date, so the
  two can differ near midnight. Covered by `StatusDots.test.tsx`, `memoryClient.test.ts` and
  `App.test.tsx`; the Rust test `the_summary_counts_open_tasks_due_before_today` is written
  but has not run, as the Rust crates cannot be built on this machine without the C++ Build
  Tools. Checked in a browser in both themes (2026-12-10); the orange-and-red stack was
  checked with an orange circle added to the page by hand. A project's page has a round
  back link before its title ("All projects", `BACK_ICON`) to the Projects page; covered by
  `App.test.tsx`; checked in a browser in the dark theme, by click and by Enter
  (2026-12-10). Date fields are `src/ui/DatePicker.tsx`, not
  `<input type="date">`: the date in words with a calendar icon, and the design system's
  calendar (month steps, weekdays, six weeks; chosen day filled, today dotted, outside days
  faint, days outside min–max faded; arrows, Page Up/Down, Home/End, Enter, Delete clears,
  Esc). Picking a different day glides the filled square from the old day to the new one
  while the calendar closes, both over 380ms; under reduced motion it closes at once. It adds a
  Clear button, which the design system does not specify. Covered by
  `src/ui/DatePicker.test.tsx`; checked in a browser in light and dark, in a dialog and a
  toolbar. Pressing the month title (or Ctrl+Up in the grid) swaps the days for a page of
  twelve years (steps move a page; arrows, Page Up/Down, Enter, Esc); picking a year keeps
  the month and day, clamped to min–max. Covered by a test; checked once in a browser in the
  dark theme, in a dialog, with the pointer only (the keyboard path is tested, not seen).
  `DateRangePicker` (same file) picks a range in one calendar: the first click sets the start,
  moving toward the end fills the days between week by week (each week's band grows left to
  right, the next week starting when the last finishes, 24ms a day; upwards and right to left
  when the end comes first), and the second click sets the end (earlier day first; the same
  day twice is a one-day range; Esc lets go of the start before it closes). Used only by the
  progress report dialog ("Days"); the other date pairs (Activity filters, value period,
  project dates) still use two single pickers. Covered by `DatePicker.test.tsx`. In a
  browser (2026-12-11) the fill's timing was read from the page's transitions and stepped
  through by hand, because the pane was hidden and no animation frames ran; it was not
  watched at speed, and reduced motion was not checked.
  Inter is bundled (`@fontsource-variable/inter`, SIL Open Font License, imported in
  `main.tsx`; 2026-12-10). The build includes it; it has not been looked at in a browser
  yet. Dialog and menu motion is written for `dialog` and ARIA roles
  but has nothing to run against in the preview yet.
  The app's sidebar items carry Lucide outline icons (`lucide-react`, ISC), sized and
  stroked from `--icon-size` and `--icon-stroke`; the typecheck and UI tests pass, but the
  icons have not been looked at in a browser yet.
  A project's header holds only a "‹ Projects" link back, its status and the buttons. Its
  Overview opens with a bare About block (no fill or padding, full width,
  `features/projects/ProjectAbout.tsx`): the folder icon at 64px (a button that picks its colour), the name at 48px
  (`--text-project-title`) and the purpose under it. Both are click-to-type fields like the
  greeting name; Enter or leaving saves, Escape puts the text back, an empty name is not
  saved. The key, priority, dates and counts sit under the purpose in the same block. Below
  it, in the first cell beside Progress, is an "Up next" column
  (`features/projects/ProjectUpNext.tsx`), drawn with the Tasks tab's own column styles and
  width (`--board-column-width`), holding three of the project's tasks: overdue first (most
  overdue at the top), then blocked, then the rest of the to-do list by due date, undated
  last; done tasks and the backlog are left out unless overdue. The one-line description is no
  longer shown on the page (still in Edit and on the cards). Typecheck, UI tests and a look
  in the browser were done; Edit-in-place was only exercised in the UI test.
  The theme (System, Light, Dark) is a segmented switch (`src/ui/ThemeSwitch.tsx`) in
  Settings → Appearance; a change cross-fades the colours. The Overview opens with a
  greeting, "Good morning, Ryan" (afternoon from 12:00, evening from 18:00 to 4:59), at
  the top of the page in place of the title and summary (`features/overview/Greeting.tsx`;
  the "Overview" heading is kept for screen readers only; the greeting stays on one line
  and the buttons move below it when they do not fit), at 40px (`--text-display`;
  24px below 720px wide). The name is a field drawn as plain
  text (no fill or edge): clicking puts the cursor where you click and you type; Enter or
  leaving it saves, Escape puts it back. It is also under Settings → Appearance → Your
  name. Like the theme it is a display preference in local storage (`app/displayName.ts`),
  never workspace data; it defaults to "Ryan" when never set, and a name cleared to nothing
  shows the placeholder "your name". Covered by 5 unit and 5 interface tests (2026-12-10);
  checked in the browser preview in the dark theme: a click mid-name puts the cursor there,
  typing inserts, Escape restores, Settings shows the same name. The Settings link sits alone at
  the bottom of the sidebar, apart from the other pages; the compact bar on narrow windows
  still lists it with the rest. The "Browser preview" banner and the sidebar's agent
  connection line are gone: Settings → About still says where data is kept and that the
  agent connection needs the desktop app. `#root` now fills the window, so the sidebar
  stays put and only the main area scrolls. Covered by `src/ui/ThemeSwitch.test.tsx`;
  checked in a browser on 2026-12-10 at 1280×760 and 375 wide, light and dark, no console
  errors.
  The sidebar's projects now sit under the Projects link instead of under a separate
  "Projects" heading, joined to its icon by branch lines: a trunk drops from the icon and
  curves into each project's row (`.nav-sub` in `styles/base.css`, drawn with inset
  shadows). Pressing Projects with the list folded opens it; with the list open it goes to
  the Projects page; on the Projects page it folds the list away. Shift-click always goes to
  the page and leaves the list as it is. The item is selected on the Projects page. The
  folded state is not remembered across reloads. A plus at the row's right end, shown only
  on hover or visible keyboard focus (no longer after a click, and no longer always on touch
  screens), opens New project (`?new=project`).
  Covered by the "sidebar projects" tests in `src/app/App.test.tsx`; checked in a browser on
  2026-12-10.
  Folding is animated (`src/ui/useFold.ts`, which keeps the list in the page until its
  closing animations finish). Opening and closing each take `--duration-fold` (250ms) in
  all, however many projects there are. Opening: the rows slide in from the left 30ms apart
  (`--stagger-fold`), each taking what is left of the 250ms after the stagger, and the branch
  lines draw down out of the Projects icon with one eased front over the whole 250ms,
  reaching each row as it lands. The front is the registered property `--front`, animated on
  the list; each line piece clips itself at it. Closing plays it backwards, the last row
  first. As closing starts the list leaves the flow where it stands (`.nav-sub-leaving`), so
  layout motion slides the items below up while its rows leave, the mirror of opening,
  where they slide down as the rows arrive. Both are 0 with reduced motion. Measured in the
  browser preview on 2026-12-10: 250ms each way with four projects.
  Covered by `src/ui/useFold.test.tsx`; in the browser preview on 2026-12-10 (dark, 1024
  wide) both directions were stepped through frame by frame, and real clicks opened and
  closed the list. Not watched at full speed (the preview pane was hidden), and not checked
  in the light theme.
  A project's page shows the folder icon (32px) before its name in the title. The line
  under the current project tab is now one element (`src/ui/TabIndicator.tsx`) that slides
  to the tab chosen over `--duration-normal`, following width changes too; it moves by
  `transform`, so layout motion leaves it alone. Fixed on the way: the tab row could shrink
  to nothing on a long page (a scrolling child of the `.main` column), so on the Overview
  tab it was invisible; it no longer shrinks, and its sideways scroll bar is hidden.
  Covered by `src/ui/TabIndicator.test.tsx`; checked in the browser preview on 2026-12-10
  in the dark theme at 1024 wide (slide from Overview to Tasks sampled frame by frame, no
  console errors). Not checked in the light theme or a narrow window.
  On the Projects page the project cards rise in one at a time, `--stagger-cards` (90ms)
  apart, each with the shared `rise` entrance; from the eighth card on they arrive together,
  and with reduced motion none move. On the Overview they still rise with their section.
  Checked in the browser preview on 2026-12-10 by reading each card's animation (rise,
  480ms, delays 0 and 90ms with two projects); not watched at full speed (the pane was hidden).
- **The browser preview is not the product.** Its data is JSON files written through the dev
  server (or one browser's local storage without it), not the desktop app's SQLite files.
  Its rules are a TypeScript port, so a rule that passes there is not thereby proven in
  Rust. No agent can connect to it, so it shows no agent sessions.
- **One window at a time is safest.** Two windows on the preview do not overwrite each
  other, but the one that falls behind stops saving until it is reloaded, and changes made
  there since are lost on reload.
- **Keyboard users move cards from the task popup**, not by dragging. Dragging is
  pointer-only. Cards no longer carry a Move menu (removed 2026-12-10, on the board, the
  Overview's Due soonest and a project's Up next): the popup's Column field changes the
  column, and "Move up" / "Move down" beside "Place in column: n of m" reorder it within its
  project's column (order is kept per project and column, so on the workspace board a move
  of one place may not pass a card from another project). Confetti from the Done column
  still fires only for a drag onto the board, not for a change made in the popup.
- **The app screens were built while the visual style was being revised.** Their component
  styles (`styles/app.css`) use the revised tokens and the inset-shadow edge rule, but the
  entrance animations described above are not applied to them yet.
- **macOS:** the Rust core builds and its tests pass on macOS (Apple silicon). The
  interface tests also pass there. No application has been built on either platform.
- **Windows has not run the new Rust code.** The persistence layer and the first services
  were written and tested on macOS. The services added on 2026-12-10 have not been compiled
  on any machine.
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
- **The app was called Houston until 2026-12-10.** The committed migration
  `0001_initial.sql` still says Houston in its comments and keeps `'houston_edit'` as a
  revision source value, because committed migrations are never edited. That value is
  stored data, not a display name. The browser preview moves storage keys saved under
  `houston.` to `prodometer.` the first time it opens (`src/app/legacyKeys.ts`).
- **Web addresses in a task's text are links** (2026-12-10, `src/ui/LinkedText.tsx`). In
  the task opened from the board, the description, acceptance criteria, blocked reason,
  review summary and note, and notes and reports show each `http` or `https` address as a
  link that opens in a new window (`rel="noreferrer noopener"`); no other scheme becomes a
  link, and trailing punctuation or an unmatched closing bracket is left out of the
  address. The cards on the board show no written text, so they have no links. Each link
  is drawn as a capsule with an icon, named from the address alone with nothing fetched
  (`src/ui/linkKind.ts`, icons in `LINK_KIND_ICON`): Teams, Zoom and Google Meet meetings;
  GitHub pull requests, issues and commits ("billing #42") and repositories; Google Docs,
  Sheets and Slides; SharePoint and OneDrive files (Word, Excel, PowerPoint by their `:w:`,
  `:x:`, `:p:` segment); Figma files; anything else by its site ("example.org"). Hosts must
  match exactly or as a subdomain, so a look-alike host gets only its site name. The whole
  address shows on hover (`title`). Covered by `src/ui/LinkedText.test.tsx` and
  `src/ui/linkKind.test.ts`; checked in the browser preview in the dark and light themes on
  a task whose description holds a Teams launcher address: it shows as "Teams meeting" with
  a video icon, and a click is not stopped by the dialog. The link was not followed. **In
  the Tauri build, a
  `target="_blank"` link will not open the system browser by itself**: the shell will need
  an opener that accepts only `http` and `https`.
- **Confetti when a card is dragged into Done** (2026-12-10, `src/ui/confetti.ts`). Once the
  move saves, about 90 pieces burst from the card: a per-frame simulation with air drag,
  gravity, sway and flipping, coloured from the status tokens. The layer covers the window
  and is clipped around every visible card, so it passes behind the cards and in front of
  the columns. Nothing happens with reduced motion. Checked in the browser preview by firing
  it from a card; not covered by a test.
- **Dialogs play their entrance backwards when they close** (2026-12-10,
  `src/ui/dialogExit.ts`, used by `Dialog` in `src/ui/components.tsx`). Parents remove a
  dialog from every close path (Save, Cancel, Escape, the backdrop), so as it unmounts an
  inert copy of it, typed text included, is shown on top as `.leaving` and removes itself on
  `animationend`, or after 600 ms if none arrives. Nothing is shown under reduced motion, or
  where `showModal` is missing. Covered in `src/ui/Dialog.test.tsx`. In the browser preview the
  exit animation's frames (opacity 1 to 0, scale to 1.04, backdrop fading) and the copy's
  removal were checked; the pane was hidden, so it was not watched playing in real time.
- **Delete is at the top of the task popup's side column** (2026-12-10): a red "Delete task"
  button with a trash icon, with the same confirm step as before ("This cannot be undone").
  Covered in `src/app/App.test.tsx`.
- **A task card shows its priority as an icon at its top right** (2026-12-10,
  `src/features/tasks/TaskCard.tsx`), the same icons as the priority fields: low (double
  chevron down) and medium (equals) in the tertiary text colour, high (double chevron up) in
  full text colour, urgent (alert circle) in the attention colour. The card no longer shows
  a High or Urgent badge; the task popup still does. On the Tasks board and a project's Tasks
  tab the icon is an icon-only dropdown (`Select` gained `iconOnly` and `align="end"`): a
  click or Enter opens Low, Medium, High and Urgent, and a pick saves through `updateTask`.
  On the Overview's Due soonest and a project's Up next the icon only shows the priority
  (named "Urgent priority" and so on, with the same hover text). Covered by
  `src/features/tasks/TaskCard.test.tsx`; checked in the browser preview by opening and
  closing the menu on a board card. No priority was changed there.

## Planned order

Scaffold → foundation (workspaces, projects, Kanban, Overview, Activity, Inbox) → local Git →
context and agent coordination over MCP → GitHub → communications and business value.
