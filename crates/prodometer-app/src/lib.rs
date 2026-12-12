//! The running application around `prodometer-core`: the data folder, the open workspaces,
//! and the two adapters that reach the services.
//!
//! * [`rpc`] — the person's calls from the interface. Every call is made as
//!   [`Actor::Human`]; the transport that reaches it (Tauri IPC, or the development bridge)
//!   is what vouches for that.
//! * [`mcp`] — agents' calls over MCP. The actor comes only from a bearer token verified
//!   against the stored hash.
//!
//! Both are adapters: they translate, call one service and map the result. Rules live in
//! the core.

pub mod http;
pub mod mcp;
pub mod rpc;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use prodometer_core::domain::Actor;
use prodometer_core::service::{RegistryService, ServiceError, ServiceResult, SystemClock, WorkspaceService};

/// Where the desktop application keeps its data when nothing else is said: the local
/// (non-roaming) application data folder.
pub fn default_data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("PRODOMETER_APP_DATA_DIR") {
        return PathBuf::from(dir);
    }
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library").join("Application Support"));
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")));
    base.unwrap_or_else(std::env::temp_dir).join("Prodometer").join("app")
}

/// The MCP endpoint's port when nothing else is said.
pub const DEFAULT_MCP_PORT: u16 = 7319;

/// What the person is told about the MCP endpoint in Settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum McpState {
    NotStarted,
    Listening { url: String },
    Failed { reason: String },
}

type Shared = Arc<Mutex<WorkspaceService>>;

pub struct App {
    data_dir: PathBuf,
    registry: Mutex<RegistryService>,
    workspaces: Mutex<HashMap<String, Shared>>,
    mcp: Mutex<McpState>,
    on_change: Mutex<Option<Box<dyn Fn() + Send + Sync>>>,
    /// How many times an agent has changed something since the app started.
    changes: AtomicU64,
    /// Whether this build can show the computer's folder window (the desktop shell can).
    folder_picker: bool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    // A panic in one call must not make every later call fail; the data is in SQLite.
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl App {
    pub fn open(data_dir: &Path, folder_picker: bool) -> ServiceResult<Arc<Self>> {
        std::fs::create_dir_all(data_dir)?;
        let registry = RegistryService::open(data_dir, Arc::new(SystemClock))?;
        Ok(Arc::new(Self {
            data_dir: data_dir.to_path_buf(),
            registry: Mutex::new(registry),
            workspaces: Mutex::new(HashMap::new()),
            mcp: Mutex::new(McpState::NotStarted),
            on_change: Mutex::new(None),
            changes: AtomicU64::new(0),
            folder_picker,
        }))
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn mcp_state(&self) -> McpState {
        lock(&self.mcp).clone()
    }

    pub fn set_mcp_state(&self, state: McpState) {
        *lock(&self.mcp) = state;
    }

    /// Called after an agent changes something, so the interface can read again at once.
    pub fn set_on_change(&self, f: impl Fn() + Send + Sync + 'static) {
        *lock(&self.on_change) = Some(Box::new(f));
    }

    pub(crate) fn changed(&self) {
        self.changes.fetch_add(1, Ordering::SeqCst);
        if let Some(f) = lock(&self.on_change).as_ref() {
            f();
        }
    }

    fn workspace(&self, id: &str) -> ServiceResult<Shared> {
        let mut open = lock(&self.workspaces);
        if let Some(found) = open.get(id) {
            return Ok(found.clone());
        }
        let service = lock(&self.registry).open_workspace(id)?;
        let shared = Arc::new(Mutex::new(service));
        open.insert(id.to_owned(), shared.clone());
        Ok(shared)
    }

    /// Runs `f` against the registry.
    pub(crate) fn with_registry<T>(
        &self,
        f: impl FnOnce(&RegistryService) -> ServiceResult<T>,
    ) -> ServiceResult<T> {
        f(&lock(&self.registry))
    }

    /// Closes this application's handle on a workspace, so its file can be deleted. A call
    /// still running against the workspace keeps it open until that call ends.
    pub(crate) fn close_workspace(&self, id: &str) {
        lock(&self.workspaces).remove(id);
    }

    /// Runs `f` against the active workspace.
    pub(crate) fn with_active<T>(
        &self,
        f: impl FnOnce(&WorkspaceService) -> ServiceResult<T>,
    ) -> ServiceResult<T> {
        let id = lock(&self.registry).list(&Actor::Human)?.active_id;
        let shared = self.workspace(&id)?;
        let service = lock(&shared);
        f(&service)
    }

    /// The workspace an agent token belongs to. Tokens are random and stored as hashes,
    /// so each open workspace is asked; archived workspaces are not reachable.
    pub(crate) fn agent_workspace(&self, token: &str) -> ServiceResult<Shared> {
        let ids: Vec<String> = lock(&self.registry)
            .list(&Actor::Human)?
            .workspaces
            .into_iter()
            .filter(|w| w.archived_at.is_none())
            .map(|w| w.id)
            .collect();
        for id in ids {
            let shared = self.workspace(&id)?;
            if lock(&shared).authenticate_agent(token, None).is_ok() {
                return Ok(shared);
            }
        }
        Err(ServiceError::Forbidden { reason: "This token is not recognised or has been revoked.".into() })
    }

    /// A number that grows each time an agent changes something; the interface polls it.
    pub fn change_count(&self) -> u64 {
        self.changes.load(Ordering::SeqCst)
    }

    pub fn has_folder_picker(&self) -> bool {
        self.folder_picker
    }
}
