//! Application services: the operations the desktop commands and the MCP tools call.
//!
//! Each operation takes the [`Actor`](crate::domain::Actor) making it, checks the domain
//! rules, and reads or writes the database. Adapters translate requests into these calls
//! and results back; they hold no rules of their own.
//!
//! Every area of the interface has a service here: workspaces, projects, repositories,
//! milestones, tasks, the activity history, communications, business value, agent
//! credentials and sessions, context records and proposals, the Inbox, the Overview,
//! search and progress reports. Repository documents, Git and GitHub belong to
//! integrations not built yet.

mod agents;
mod clock;
mod communications;
mod context;
mod error;
mod inbox;
mod projects;
pub mod records;
mod registry;
mod report;
mod search;
mod tasks;
mod value;
mod workspace;

pub use clock::{new_id, Clock, ManualClock, SystemClock};
pub use error::{ServiceError, ServiceResult};
pub use registry::RegistryService;
pub use workspace::WorkspaceService;

#[cfg(test)]
mod tests;
