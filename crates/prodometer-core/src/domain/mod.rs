//! Pure domain rules. Nothing in this module performs I/O, reads a clock or touches a
//! database: callers pass in the facts and the current time, and get a decision back.

pub mod actor;
pub mod agent;
pub mod attention;
pub mod date;
pub mod error;
pub mod input;
pub mod progress;
pub mod project;
pub mod rank;
pub mod scope;
pub mod task;
pub mod value;

pub use actor::{Actor, ActorKind, AgentAccess, AgentIdentity, ProjectScope};
pub use date::Date;
pub use error::RuleViolation;
