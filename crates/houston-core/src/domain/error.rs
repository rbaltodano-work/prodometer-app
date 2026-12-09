use std::fmt;

/// A request that the domain rules refuse. The message is safe to show to a human and to
/// return to an agent: it never contains secrets or internal identifiers beyond the ones
/// the caller supplied.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RuleViolation {
    /// The actor is not allowed to perform this operation at all.
    Forbidden { reason: String },
    /// The operation is allowed in general but not from the current state.
    InvalidState { reason: String },
    /// A supplied value is malformed or out of range.
    InvalidInput { field: &'static str, reason: String },
}

impl RuleViolation {
    pub fn forbidden(reason: impl Into<String>) -> Self {
        Self::Forbidden { reason: reason.into() }
    }

    pub fn invalid_state(reason: impl Into<String>) -> Self {
        Self::InvalidState { reason: reason.into() }
    }

    pub fn invalid_input(field: &'static str, reason: impl Into<String>) -> Self {
        Self::InvalidInput { field, reason: reason.into() }
    }

    /// Stable machine-readable code, used in MCP error responses.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Forbidden { .. } => "forbidden",
            Self::InvalidState { .. } => "invalid_state",
            Self::InvalidInput { .. } => "invalid_input",
        }
    }
}

impl fmt::Display for RuleViolation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Forbidden { reason } | Self::InvalidState { reason } => f.write_str(reason),
            Self::InvalidInput { field, reason } => write!(f, "{field}: {reason}"),
        }
    }
}

impl std::error::Error for RuleViolation {}
