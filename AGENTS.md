# AGENTS.md

Instructions for coding agents working on the Prodometer repository itself. For instructions
to give an agent that *uses* Prodometer on another project, see
[docs/agent-onboarding.md](docs/agent-onboarding.md).

## Read first

1. [docs/STATUS.md](docs/STATUS.md): what exists and what is verified. Do not assume more.
2. [docs/architecture.md](docs/architecture.md): the layers and the rules about them.
3. [docs/security-model.md](docs/security-model.md): what Prodometer enforces and what it cannot.

## Rules that must not be broken

- **One rule set.** Authorization, validation and state rules live in `prodometer-core`. The
  desktop commands and the MCP tools are adapters: they translate, call a service and
  return. Never add a rule to an adapter, and never let an adapter touch the database.
- **Only a human completes a task or approves persistent context.** These checks exist in
  the domain rules and again in the schema. Do not weaken either.
- **An `Actor` comes from something verified.** Never build an `Actor` from a value in a
  request body. An agent's claimed name or role is display text, nothing more.
- **Files in repositories are authoritative.** Prodometer stores a path, a hash and revision
  snapshots for AGENTS.md and similar files. It never keeps a separately editable copy.
- **Git and GitHub are read-only.** No staging, committing, fetching, pushing or merging.
- **No shell strings.** Run external programs with an argument array.
- **No secrets in the database or the repository.** Tokens go to the OS credential store;
  agent tokens are stored only as hashes.
- **No company or personal data** in source, tests, fixtures or docs. Sample data is fictional.
- **No telemetry and no network calls** other than a user-configured integration.

## Conventions

- Rust: `cargo fmt`, `cargo clippy --all-targets -- -D warnings`, no `unsafe`.
- The `domain` module is pure: no I/O, no clock, no database. Pass the time in.
- Timestamps are unix milliseconds (UTC). Dates are `YYYY-MM-DD`. Money is integer minor
  units with a currency code. No floating point for money.
- Schema changes are new numbered files in `crates/prodometer-core/migrations/`. Never edit a
  migration that has been committed. Add a test in `tools/schema-tests/` for every new
  constraint or trigger.
- SQL that encodes a rule (such as task claiming) lives in `src/persistence/sql/` so the
  schema tests exercise the same text the core runs.
- User-facing wording: plain and specific. Say "last reported 20 minutes ago", not "active".
- Interface: a component talks to the backend only through `ProdometerClient`
  (`apps/desktop/src/services/client.ts`), using `useLoad` and `useAct`. It never imports
  Tauri, a storage API or `services/memory`. The stand-in in `services/memory` exists so the
  screens can run in a browser; a rule added there must already exist in `prodometer-core`.
- Styles: use the tokens in `styles/tokens.css`; no raw colours or sizes in components.
  Edges are inset shadows, not borders. Every action reachable by dragging must also be
  reachable from the keyboard.

## Before you say something works

Run what you changed and report what you ran. If a platform or a test could not be run in
your environment, say so. Windows is the only platform exercised so far.

```sh
npm run typecheck
npm run test:ui
npm run test:schema
cargo check --all-targets
cargo clippy --all-targets -- -D warnings
cargo test
```

Update [docs/STATUS.md](docs/STATUS.md) when you finish a piece of work.
