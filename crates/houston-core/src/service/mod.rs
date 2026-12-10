//! Application services: the operations the desktop commands and the MCP tools call.
//!
//! Each operation takes the [`Actor`](crate::domain::Actor) making it, checks the domain
//! rules, and reads or writes the database. Adapters translate requests into these calls
//! and results back; they hold no rules of their own.
//!
//! Built so far: workspaces, projects, repositories, milestones, tasks and the activity
//! history. Notifications, the Overview, context, agent sessions and credentials,
//! communications and business value are still only in the browser stand-in.

mod clock;
mod error;
mod projects;
pub mod records;
mod registry;
mod tasks;
mod workspace;

pub use clock::{new_id, Clock, ManualClock, SystemClock};
pub use error::{ServiceError, ServiceResult};
pub use registry::RegistryService;
pub use workspace::WorkspaceService;

#[cfg(test)]
mod tests;
