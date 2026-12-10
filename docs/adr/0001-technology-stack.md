# 1. Technology stack

Date: 2026-12-09 · Status: accepted

## Context

Prodometer must run locally on Windows and macOS with no server, stay small, and keep its
rules in one place that both a desktop UI and an MCP server use.

## Decision

- **Tauri 2** for the desktop shell, with the system webview.
- **Rust** for the core: domain rules, services, persistence, integrations.
- **SQLite** through `rusqlite` with the bundled library, so the SQLite version is the same
  on every machine.
- **React and TypeScript (strict) with Vite** for the interface.
- **`ts-rs`** to generate TypeScript types from the Rust types.
- **The official Rust MCP SDK (`rmcp`)** for the agent interface.

## Rejected

- **`tauri-plugin-sql`.** It lets the webview issue SQL, which would put data access in the
  presentation layer and outside the shared rules.
- **A Node sidecar for MCP.** A second runtime and a second implementation of the rules.
- **An ORM.** The schema is small and hand-written SQL is easier to audit.
- **`tauri-specta`** for type generation. Still a release candidate at the time of writing.
- **Electron.** Larger, and the core would have to be TypeScript or a native add-on.

## Consequences

- Building needs the Rust toolchain and, on Windows, the Microsoft C++ Build Tools.
- Domain rules are written once and cannot be bypassed by either adapter.
- Contributors need some Rust.
