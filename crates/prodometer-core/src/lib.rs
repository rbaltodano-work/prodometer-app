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
//! * [`integrations`] — the `git` program and Markdown files in linked repositories.
//!   GitHub and the OS credential store are not built yet.

pub mod domain;
pub mod integrations;
pub mod persistence;
pub mod service;
