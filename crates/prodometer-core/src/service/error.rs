use std::fmt;

use crate::domain::RuleViolation;
use crate::persistence::StorageError;

/// Why a service call did not happen. The codes match `ErrorCode` in the interface's
/// `services/client.ts`, so the desktop adapter and the MCP adapter pass them on unchanged.
#[derive(Debug)]
pub enum ServiceError {
    Forbidden {
        reason: String,
    },
    InvalidState {
        reason: String,
    },
    InvalidInput {
        field: &'static str,
        reason: String,
    },
    /// The thing does not exist, or the caller may not know that it does.
    NotFound {
        reason: String,
    },
    /// Someone else changed it first, or the value clashes with an existing one.
    Conflict {
        reason: String,
        field: Option<&'static str>,
    },
    /// Reading or writing Prodometer's own data failed.
    Storage(StorageError),
}

pub type ServiceResult<T> = Result<T, ServiceError>;

impl ServiceError {
    pub fn not_found(reason: impl Into<String>) -> Self {
        Self::NotFound { reason: reason.into() }
    }

    pub fn conflict(reason: impl Into<String>) -> Self {
        Self::Conflict { reason: reason.into(), field: None }
    }

    pub fn conflict_on(field: &'static str, reason: impl Into<String>) -> Self {
        Self::Conflict { reason: reason.into(), field: Some(field) }
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Forbidden { .. } => "forbidden",
            Self::InvalidState { .. } => "invalid_state",
            Self::InvalidInput { .. } => "invalid_input",
            Self::NotFound { .. } => "not_found",
            Self::Conflict { .. } => "conflict",
            Self::Storage(_) => "unavailable",
        }
    }

    /// The input field the refusal is about, when there is one.
    pub fn field(&self) -> Option<&'static str> {
        match self {
            Self::InvalidInput { field, .. } => Some(field),
            Self::Conflict { field, .. } => *field,
            _ => None,
        }
    }
}

impl fmt::Display for ServiceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Forbidden { reason }
            | Self::InvalidState { reason }
            | Self::InvalidInput { reason, .. }
            | Self::NotFound { reason }
            | Self::Conflict { reason, .. } => f.write_str(reason),
            Self::Storage(e) => write!(f, "Prodometer could not read or write its data: {e}"),
        }
    }
}

impl std::error::Error for ServiceError {}

impl From<RuleViolation> for ServiceError {
    fn from(v: RuleViolation) -> Self {
        match v {
            RuleViolation::Forbidden { reason } => Self::Forbidden { reason },
            RuleViolation::InvalidState { reason } => Self::InvalidState { reason },
            RuleViolation::InvalidInput { field, reason } => Self::InvalidInput { field, reason },
        }
    }
}

impl From<StorageError> for ServiceError {
    fn from(e: StorageError) -> Self {
        Self::Storage(e)
    }
}

impl From<rusqlite::Error> for ServiceError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Storage(StorageError::Sqlite(e))
    }
}

impl From<std::io::Error> for ServiceError {
    fn from(e: std::io::Error) -> Self {
        Self::Storage(StorageError::Io(e))
    }
}
