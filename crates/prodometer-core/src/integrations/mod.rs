//! What the core reads from outside its database: the `git` program and Markdown files in
//! linked repositories, and, when the person turns it on, pull requests through the `gh`
//! program. Each function takes a path or address the service has already looked up from
//! the workspace data; nothing here decides who may call it.

pub mod files;
pub mod git;
pub mod github;
pub mod outline;
pub mod process;
