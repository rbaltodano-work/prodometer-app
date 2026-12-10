//! Prodometer core: domain rules, application services and persistence.
//!
//! This crate has no UI and no Tauri dependency. The desktop shell and the MCP server are
//! both thin adapters over it, so every caller is subject to the same rules.
//!
//! Layers, innermost first:
//!
//! * [`domain`] — pure rules with no I/O: who may do what, task lifecycle, attention
//!   ranking, progress, business value arithmetic, scope overlap, agent staleness.
//! * [`persistence`] — opening SQLite files and applying the schema in `migrations/`.
//! * [`service`] — the operations adapters call. Each takes an `Actor`, checks the domain
//!   rules and reads or writes the database.
//! * integrations (Git, GitHub, repository files, credential store) — not started.

pub mod domain;
pub mod persistence;
pub mod service;
