//! Houston core: domain rules, application services and persistence.
//!
//! This crate has no UI and no Tauri dependency. The desktop shell and the MCP server are
//! both thin adapters over it, so every caller is subject to the same rules.
//!
//! Layers, innermost first:
//!
//! * [`domain`] — pure rules with no I/O: who may do what, task lifecycle, attention
//!   ranking, progress, business value arithmetic, scope overlap, agent staleness.
//! * persistence, services and integrations — added once the native toolchain is available.
//!   The SQL they will run already lives in `migrations/` and `src/persistence/sql/`.

pub mod domain;
