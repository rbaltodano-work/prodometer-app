//! The person's calls from the interface, by `ProdometerClient` method name.
//!
//! `apps/desktop/src/services/rpc/rpcClient.ts` sends each method's arguments as a JSON
//! array, in the order the TypeScript interface declares them; this module reads them,
//! calls one service as [`Actor::Human`] and returns the result as JSON. It holds no rules.

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};

use prodometer_core::domain::context::ProposalStatus;
use prodometer_core::domain::task::{Priority, ReviewDecision, TaskStatus};
use prodometer_core::domain::{Actor, ActorKind};
use prodometer_core::integrations::git::{DiffOptions, DiffSource};
use prodometer_core::service::records::*;
use prodometer_core::service::ServiceError;

use crate::{App, McpState};

/// A refusal, in the shape `ProdometerError` takes in the interface.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ApiError {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<&'static str>,
}

impl From<ServiceError> for ApiError {
    fn from(e: ServiceError) -> Self {
        Self { code: e.code(), message: e.to_string(), field: e.field() }
    }
}

impl ApiError {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self { code: "invalid_input", message: message.into(), field: None }
    }
}

pub type ApiResult = Result<Value, ApiError>;

/// The arguments of one call.
pub struct Args(Vec<Value>);

impl Args {
    pub fn new(values: Vec<Value>) -> Self {
        Self(values)
    }

    fn raw(&self, i: usize) -> Option<&Value> {
        self.0.get(i).filter(|v| !v.is_null())
    }

    /// A required argument.
    pub fn get<T: DeserializeOwned>(&self, i: usize, name: &str) -> Result<T, ApiError> {
        let value = self.raw(i).ok_or_else(|| ApiError::invalid(format!("Missing {name}.")))?;
        serde_json::from_value(value.clone())
            .map_err(|e| ApiError::invalid(format!("Unreadable {name}: {e}")))
    }

    /// An argument that may be left out (or null).
    pub fn opt<T: DeserializeOwned>(&self, i: usize, name: &str) -> Result<Option<T>, ApiError> {
        match self.raw(i) {
            None => Ok(None),
            Some(value) => serde_json::from_value(value.clone())
                .map(Some)
                .map_err(|e| ApiError::invalid(format!("Unreadable {name}: {e}"))),
        }
    }

    fn string(&self, i: usize, name: &str) -> Result<String, ApiError> {
        self.get(i, name)
    }

    fn object(&self, i: usize) -> Value {
        self.raw(i).cloned().unwrap_or_else(|| json!({}))
    }
}

fn ok<T: Serialize>(value: T) -> ApiResult {
    serde_json::to_value(value).map_err(|e| ApiError {
        code: "unavailable",
        message: e.to_string(),
        field: None,
    })
}

fn void() -> ApiResult {
    Ok(Value::Null)
}

fn field<'a>(object: &'a Value, key: &str) -> Option<&'a Value> {
    object.get(key).filter(|v| !v.is_null())
}

fn text_field(object: &Value, key: &str) -> Option<String> {
    field(object, key).and_then(Value::as_str).map(str::to_owned)
}

fn parse_enum<T>(
    text: Option<String>,
    parse: impl Fn(&str) -> Option<T>,
    name: &str,
) -> Result<Option<T>, ApiError> {
    text.map(|t| parse(&t).ok_or_else(|| ApiError::invalid(format!("Unknown {name} \"{t}\".")))).transpose()
}

fn task_filter(object: &Value) -> Result<TaskFilter, ApiError> {
    Ok(TaskFilter {
        project_id: text_field(object, "projectId"),
        status: parse_enum(text_field(object, "status"), TaskStatus::parse, "status")?,
        priority: parse_enum(text_field(object, "priority"), Priority::parse, "priority")?,
        repository_id: text_field(object, "repositoryId"),
        assignee: text_field(object, "assignee").map(|a| match a.as_str() {
            "human" => AssigneeFilter::Human,
            "unassigned" => AssigneeFilter::Unassigned,
            _ => AssigneeFilter::Session(a),
        }),
        blocked_only: field(object, "blockedOnly").and_then(Value::as_bool).unwrap_or(false),
        include_archived_projects: field(object, "includeArchivedProjects")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        available_only: field(object, "availableOnly").and_then(Value::as_bool).unwrap_or(false),
    })
}

/// `from` and `to` arrive as unix milliseconds: the interface converts the person's dates
/// with their time zone, as the core has none.
fn activity_filter(object: &Value) -> Result<ActivityFilter, ApiError> {
    Ok(ActivityFilter {
        project_id: text_field(object, "projectId"),
        source: parse_enum(text_field(object, "source"), ActorKind::parse, "source")?,
        event_type_prefix: text_field(object, "eventTypePrefix"),
        from: field(object, "from").and_then(Value::as_i64),
        to: field(object, "to").and_then(Value::as_i64),
    })
}

fn diff_options(object: &Value) -> DiffOptions {
    DiffOptions {
        ignore_whitespace: field(object, "ignoreWhitespace").and_then(Value::as_bool).unwrap_or(false),
    }
}

fn placement(object: &Value) -> Result<TaskPlacement, ApiError> {
    Ok(TaskPlacement {
        status: parse_enum(text_field(object, "status"), TaskStatus::parse, "status")?
            .ok_or_else(|| ApiError::invalid("Missing the column."))?,
        above_task_id: text_field(object, "aboveTaskId"),
        below_task_id: text_field(object, "belowTaskId"),
    })
}

/// What this backend can do, for `capabilities()`.
pub fn capabilities(app: &App) -> Value {
    let (mcp, mcp_endpoint, mcp_problem) = match app.mcp_state() {
        McpState::Listening { url } => (true, Some(url), None),
        McpState::Failed { reason } => (false, None, Some(reason)),
        McpState::NotStarted => (false, None, None),
    };
    json!({
        "backend": "desktop",
        "localGit": prodometer_core::integrations::git::git_version().is_some(),
        // Pull requests are read with the GitHub CLI once the person turns it on in Settings.
        "github": true,
        "mcp": mcp,
        "mcpEndpoint": mcp_endpoint,
        "mcpProblem": mcp_problem,
        "repositoryFiles": true,
        "repositoryDiff": true,
        "folderPicker": app.has_folder_picker(),
        "dataLocation": app.data_dir().to_string_lossy(),
    })
}

/// Runs one interface call as the person.
pub fn call(app: &App, method: &str, args: Args) -> ApiResult {
    let human = &Actor::Human;
    let a = &args;
    match method {
        "capabilities" => Ok(capabilities(app)),
        "changeCount" => Ok(json!(app.change_count())),
        "pickFolder" => Err(ApiError {
            code: "unavailable",
            message: "This build cannot show the folder window. Type the folder's full path instead.".into(),
            field: None,
        }),

        // Workspaces
        "listWorkspaces" => ok(app.with_registry(|r| r.list(human))?),
        "createWorkspace" => {
            ok(app.with_registry(|r| r.create(human, &a.string(0, "name").unwrap_or_default()))?)
        }
        "renameWorkspace" => {
            let (id, name) = (a.string(0, "workspace")?, a.string(1, "name")?);
            ok(app.with_registry(|r| r.rename(human, &id, &name))?)
        }
        "archiveWorkspace" => {
            let id = a.string(0, "workspace")?;
            app.with_registry(|r| r.archive(human, &id))?;
            void()
        }
        "setWorkspaceIcon" => {
            let (id, icon) = (a.string(0, "workspace")?, a.string(1, "icon")?);
            ok(app.with_registry(|r| r.set_icon(human, &id, &icon))?)
        }
        "setWorkspaceColor" => {
            let (id, color) = (a.string(0, "workspace")?, a.string(1, "color")?);
            ok(app.with_registry(|r| r.set_color(human, &id, &color))?)
        }
        "removeWorkspace" => {
            let (id, confirm_name) = (a.string(0, "workspace")?, a.string(1, "confirmName")?);
            // The open handle is dropped first, since a file in use cannot be deleted. The
            // registry decides whether the removal is allowed; a refusal leaves the
            // workspace listed, and it is reopened the next time it is used.
            app.close_workspace(&id);
            app.with_registry(|r| r.remove(human, &id, &confirm_name))?;
            void()
        }
        "restoreWorkspace" => {
            let id = a.string(0, "workspace")?;
            app.with_registry(|r| r.restore(human, &id))?;
            void()
        }
        "switchWorkspace" => {
            let id = a.string(0, "workspace")?;
            app.with_registry(|r| r.switch(human, &id))?;
            void()
        }

        _ => app.with_active(|ws| Ok(workspace_call(ws, method, a))).map_err(ApiError::from)?,
    }
}

fn workspace_call(ws: &prodometer_core::service::WorkspaceService, method: &str, a: &Args) -> ApiResult {
    let human = &Actor::Human;
    match method {
        "getOverview" => ok(ws.get_overview(human)?),
        "search" => {
            let limit = a.opt::<usize>(1, "limit")?.unwrap_or(20);
            ok(ws.search(human, &a.string(0, "text")?, limit)?)
        }

        // Projects
        "listProjects" => {
            let include = field(&a.object(0), "includeArchived").and_then(Value::as_bool).unwrap_or(false);
            ok(ws.list_projects(human, include)?)
        }
        "getProject" => ok(ws.get_project(human, &a.string(0, "project")?)?),
        "createProject" => ok(ws.create_project(human, a.get(0, "project")?)?),
        "updateProject" => ok(ws.update_project(
            human,
            &a.string(0, "project")?,
            a.get(1, "changes")?,
            a.opt(2, "version")?,
        )?),
        "deleteProject" => {
            ws.delete_project(human, &a.string(0, "project")?, &a.string(1, "name")?)?;
            void()
        }
        "addRepository" => ok(ws.add_repository(human, &a.string(0, "project")?, a.get(1, "repository")?)?),
        "removeRepository" => {
            ws.remove_repository(human, &a.string(0, "repository")?)?;
            void()
        }
        "repositoryStatus" => ok(ws.repository_status(human, &a.string(0, "repository")?)?),
        "repositoryDiff" => {
            let request = a.object(1);
            let source = text_field(&request, "source").unwrap_or_else(|| "upstream".to_owned());
            let commit = text_field(&request, "commit");
            let source = DiffSource::parse(&source, commit.as_deref()).ok_or_else(|| {
                ApiError::invalid(format!("Unknown comparison \"{source}\", or a commit hash is missing."))
            })?;
            ok(ws.repository_diff(human, &a.string(0, "repository")?, &source, diff_options(&request))?)
        }
        "addMilestone" => ok(ws.add_milestone(human, &a.string(0, "project")?, a.get(1, "milestone")?)?),
        "updateMilestone" => {
            ok(ws.update_milestone(human, &a.string(0, "milestone")?, a.get(1, "changes")?)?)
        }
        "setMilestoneCompleted" => {
            ok(ws.set_milestone_completed(human, &a.string(0, "milestone")?, a.get(1, "completed")?)?)
        }
        "removeMilestone" => {
            ws.remove_milestone(human, &a.string(0, "milestone")?)?;
            void()
        }

        // Tasks
        "listTasks" => ok(ws.list_tasks(human, &task_filter(&a.object(0))?)?),
        "getTask" => ok(ws.get_task(human, &a.string(0, "task")?)?),
        "createTask" => ok(ws.create_task(human, a.get(0, "task")?)?),
        "updateTask" => {
            ok(ws.update_task(human, &a.string(0, "task")?, a.get(1, "changes")?, a.opt(2, "version")?)?)
        }
        "moveTask" => ok(ws.move_task(human, &a.string(0, "task")?, &placement(&a.object(1))?)?),
        "setTaskBlocked" => {
            let reason: Option<String> = a.opt(1, "reason")?;
            ok(ws.set_task_blocked(human, &a.string(0, "task")?, reason.as_deref())?)
        }
        "assignTaskToMe" => ok(ws.assign_task_to_me(human, &a.string(0, "task")?)?),
        "releaseTask" => ok(ws.release_task(human, &a.string(0, "task")?)?),
        "decideReview" => {
            let decision = match a.string(1, "decision")?.as_str() {
                "approve" => ReviewDecision::Approve,
                "request_changes" => ReviewDecision::RequestChanges,
                other => return Err(ApiError::invalid(format!("Unknown decision \"{other}\"."))),
            };
            let note: Option<String> = a.opt(2, "note")?;
            ok(ws.decide_review(human, &a.string(0, "task")?, decision, note.as_deref())?)
        }
        "deleteTask" => {
            ws.delete_task(human, &a.string(0, "task")?)?;
            void()
        }
        "addChecklistItem" => {
            ok(ws.add_checklist_item(human, &a.string(0, "task")?, &a.string(1, "text")?)?)
        }
        "setChecklistItemDone" => {
            ok(ws.set_checklist_item_done(human, &a.string(0, "item")?, a.get(1, "done")?)?)
        }
        "removeChecklistItem" => {
            ws.remove_checklist_item(human, &a.string(0, "item")?)?;
            void()
        }
        "addComment" => {
            ws.add_comment(human, &a.string(0, "task")?, &a.string(1, "comment")?)?;
            void()
        }
        "addDependency" => {
            ws.add_dependency(human, &a.string(0, "task")?, &a.string(1, "dependency")?)?;
            void()
        }
        "removeDependency" => {
            ws.remove_dependency(human, &a.string(0, "task")?, &a.string(1, "dependency")?)?;
            void()
        }
        "taskChanges" => ok(ws.task_changes(human, &a.string(0, "task")?, diff_options(&a.object(1)))?),
        "addLineComment" => {
            ws.add_line_comment(human, &a.string(0, "task")?, a.get(1, "anchor")?, &a.string(2, "body")?)?;
            void()
        }
        "setFileViewed" => {
            ws.set_file_viewed(
                human,
                &a.string(0, "task")?,
                &a.string(1, "commit")?,
                &a.string(2, "path")?,
                a.get(3, "viewed")?,
            )?;
            void()
        }
        "pullRequestStatus" => ok(ws.pull_request_status(human, &a.string(0, "link")?)?),
        "githubSettings" => ok(ws.github_settings(human)?),
        "setGithubEnabled" => ok(ws.set_github_enabled(human, a.get(0, "enabled")?)?),
        "linkCommit" => {
            let title: Option<String> = a.opt(2, "title")?;
            ws.link_commit(
                human,
                &a.string(0, "task")?,
                &a.string(1, "commit")?,
                title.as_deref().unwrap_or(""),
            )?;
            void()
        }
        "linkPullRequest" => {
            let title: Option<String> = a.opt(2, "title")?;
            ws.link_pull_request(
                human,
                &a.string(0, "task")?,
                &a.string(1, "address")?,
                title.as_deref().unwrap_or(""),
            )?;
            void()
        }
        "removeLink" => {
            ws.remove_link(human, &a.string(0, "link")?)?;
            void()
        }

        // Activity and Inbox
        "listActivity" => {
            let cursor: Option<String> = a.opt(1, "cursor")?;
            let limit = a.opt::<u32>(2, "limit")?.unwrap_or(50);
            ok(ws.list_activity(human, &activity_filter(&a.object(0))?, cursor.as_deref(), limit)?)
        }
        "listNotifications" => {
            let include = field(&a.object(0), "includeClosed").and_then(Value::as_bool).unwrap_or(false);
            ok(ws.list_notifications(human, include)?)
        }
        "markNotificationRead" => {
            ws.mark_notification_read(human, &a.string(0, "notification")?, a.get(1, "read")?)?;
            void()
        }
        "closeNotification" => {
            ws.close_notification(human, &a.string(0, "notification")?, &a.string(1, "state")?)?;
            void()
        }

        // Communications
        "listCommunications" => {
            let project: Option<String> = a.opt(0, "project")?;
            ok(ws.list_communications(human, project.as_deref())?)
        }
        "createCommunication" => ok(ws.create_communication(human, a.get(0, "communication")?)?),
        "archiveCommunication" => {
            ws.archive_communication(human, &a.string(0, "communication")?)?;
            void()
        }
        "convertCommunicationToTask" => {
            ok(ws.convert_communication_to_task(human, &a.string(0, "communication")?, a.get(1, "task")?)?)
        }

        // Business value
        "listValueEntries" => ok(ws.list_value_entries(human, &a.string(0, "project")?)?),
        "createValueEntry" => ok(ws.create_value_entry(human, a.get(0, "entry")?)?),
        "updateValueEntry" => {
            ok(ws.update_value_entry(human, &a.string(0, "entry")?, a.get(1, "changes")?)?)
        }
        "deleteValueEntry" => {
            ws.delete_value_entry(human, &a.string(0, "entry")?)?;
            void()
        }
        "getValueSummary" => {
            let options = a.object(0);
            let start = text_field(&options, "start").unwrap_or_default();
            let end = text_field(&options, "end").unwrap_or_default();
            ok(ws.get_value_summary(human, text_field(&options, "projectId").as_deref(), &start, &end)?)
        }
        "progressReport" => ok(ws.progress_report(human, &a.get(0, "report")?)?),

        // Context
        "listContextRecords" => ok(ws.list_context_records(human, &a.string(0, "project")?)?),
        "createContextRecord" => ok(ws.create_context_record(human, a.get(0, "record")?)?),
        "updateContextRecord" => ok(ws.update_context_record(
            human,
            &a.string(0, "record")?,
            a.get(1, "changes")?,
            a.get(2, "version")?,
        )?),
        "deleteContextRecord" => {
            ws.delete_context_record(human, &a.string(0, "record")?)?;
            void()
        }
        "listContextDocuments" => ok(ws.list_context_documents(human, &a.string(0, "project")?)?),
        "listDocumentCandidates" => ok(ws.list_document_candidates(human, &a.string(0, "project")?)?),
        "addContextDocument" => {
            ok(ws.add_context_document(human, &a.string(0, "repository")?, &a.string(1, "path")?)?)
        }
        "removeContextDocument" => {
            ws.remove_context_document(human, &a.string(0, "document")?)?;
            void()
        }
        "readContextDocument" => ok(ws.read_context_document(human, &a.string(0, "document")?)?),
        "saveContextDocument" => ok(ws.save_context_document(
            human,
            &a.string(0, "document")?,
            &a.string(1, "content")?,
            &a.string(2, "hash")?,
        )?),
        "listProposals" => {
            let options = a.object(0);
            let status = parse_enum(text_field(&options, "status"), ProposalStatus::parse, "status")?;
            ok(ws.list_proposals(human, text_field(&options, "projectId").as_deref(), status)?)
        }
        "decideProposal" => {
            let decision = match a.string(1, "decision")?.as_str() {
                "approve" => ProposalDecision::Approve,
                "reject" => ProposalDecision::Reject,
                other => return Err(ApiError::invalid(format!("Unknown decision \"{other}\"."))),
            };
            let options: DecisionOptions = a.opt(2, "options")?.unwrap_or_default();
            ok(ws.decide_proposal(human, &a.string(0, "proposal")?, decision, options)?)
        }

        // Agents
        "listAgentSessions" => {
            let project: Option<String> = a.opt(0, "project")?;
            ok(ws.list_agent_sessions(human, project.as_deref())?)
        }
        "listScopeOverlaps" => ok(ws.list_scope_overlaps(human, &a.string(0, "project")?)?),
        "endAgentSession" => {
            ws.end_agent_session(human, &a.string(0, "session")?, a.get(1, "release")?)?;
            void()
        }
        "listCredentials" => ok(ws.list_credentials(human)?),
        "createCredential" => ok(ws.create_credential(human, a.get(0, "credential")?)?),
        "revokeCredential" => {
            ws.revoke_credential(human, &a.string(0, "credential")?)?;
            void()
        }

        other => Err(ApiError {
            code: "invalid_input",
            message: format!("Unknown call \"{other}\"."),
            field: None,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app() -> (std::sync::Arc<App>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        (App::open(dir.path(), false).unwrap(), dir)
    }

    fn run(app: &App, method: &str, args: Value) -> ApiResult {
        let Value::Array(values) = args else { panic!("arguments are an array") };
        call(app, method, Args::new(values))
    }

    #[test]
    fn a_workspace_icon_is_set_by_name_and_listed() {
        let (app, _dir) = app();
        let list = run(&app, "listWorkspaces", json!([])).unwrap();
        let id = list["activeId"].as_str().unwrap().to_owned();
        // "Personal" suggests a person, until an icon is chosen.
        assert_eq!(list["workspaces"][0]["icon"], "user");
        let changed = run(&app, "setWorkspaceIcon", json!([id, "leaf"])).unwrap();
        assert_eq!(changed["icon"], "leaf");
        assert_eq!(run(&app, "listWorkspaces", json!([])).unwrap()["workspaces"][0]["icon"], "leaf");
        let refused = run(&app, "setWorkspaceIcon", json!([id, "nope"])).unwrap_err();
        assert_eq!((refused.code, refused.field), ("invalid_input", Some("icon")));

        // No colour until one is chosen, then one of the folder colours.
        assert_eq!(changed["color"], Value::Null);
        assert_eq!(run(&app, "setWorkspaceColor", json!([id, "teal"])).unwrap()["color"], "teal");
        assert_eq!(run(&app, "listWorkspaces", json!([])).unwrap()["workspaces"][0]["color"], "teal");
        let refused = run(&app, "setWorkspaceColor", json!([id, "#84aefa"])).unwrap_err();
        assert_eq!((refused.code, refused.field), ("invalid_input", Some("color")));
    }

    #[test]
    fn removing_the_workspace_that_is_open_releases_its_file_and_opens_another() {
        let (app, dir) = app();
        let first = run(&app, "listWorkspaces", json!([])).unwrap()["activeId"].as_str().unwrap().to_owned();
        let work = run(&app, "createWorkspace", json!(["Work"])).unwrap()["id"].as_str().unwrap().to_owned();
        run(&app, "switchWorkspace", json!([work])).unwrap();
        // Using the workspace opens (and keeps open) its file.
        run(&app, "createProject", json!([{ "name": "Office", "key": "OFFICE" }])).unwrap();

        let wrong = run(&app, "removeWorkspace", json!([work, "nope"])).unwrap_err();
        assert_eq!(wrong.code, "invalid_input");
        assert_eq!(wrong.field.as_deref(), Some("confirmName"));
        // The refusal left the workspace in place and usable.
        assert_eq!(run(&app, "listProjects", json!([{}])).unwrap().as_array().unwrap().len(), 1);

        run(&app, "removeWorkspace", json!([work, "Work"])).unwrap();
        let list = run(&app, "listWorkspaces", json!([])).unwrap();
        assert_eq!(list["workspaces"].as_array().unwrap().len(), 1);
        assert_eq!(list["activeId"], first.as_str());
        assert!(run(&app, "listProjects", json!([{}])).unwrap().as_array().unwrap().is_empty());
        let files = std::fs::read_dir(dir.path().join("workspaces")).unwrap().count();
        assert_eq!(files, 1);
        assert_eq!(
            run(&app, "removeWorkspace", json!([first, "Personal"])).unwrap_err().code,
            "invalid_state"
        );
    }

    #[test]
    fn results_have_the_shapes_the_interface_expects() {
        let (app, _dir) = app();
        let list = run(&app, "listWorkspaces", json!([])).unwrap();
        assert_eq!(list["workspaces"].as_array().unwrap().len(), 1);
        assert!(list["activeId"].is_string());

        let detail = run(&app, "createProject", json!([{ "name": "Parcel Atlas", "key": "ATLAS" }])).unwrap();
        // ProjectDetail extends ProjectSummary: the summary's fields sit at the top level.
        assert_eq!(detail["project"]["key"], "ATLAS");
        assert_eq!(detail["project"]["businessPurpose"], "");
        assert!(detail["progress"]["method"].is_string());
        assert!(detail["progress"].get("basis").is_some());
        assert!(detail["repositories"].is_array());
        let project_id = detail["project"]["id"].as_str().unwrap().to_owned();

        let task = run(
            &app,
            "createTask",
            json!([{ "projectId": project_id, "title": "Map the parcels", "dueDate": null }]),
        )
        .unwrap();
        assert_eq!(task["displayId"], "ATLAS-1");
        assert_eq!(task["assignee"], Value::Null);
        assert_eq!(task["createdBy"], "human");
        let task_id = task["id"].as_str().unwrap().to_owned();

        let mine = run(&app, "assignTaskToMe", json!([task_id])).unwrap();
        assert_eq!(mine["assignee"], json!({ "kind": "human" }));
        let patched = run(&app, "updateTask", json!([task_id, { "dueDate": "2026-12-31" }])).unwrap();
        assert_eq!(patched["dueDate"], "2026-12-31");
        let cleared = run(&app, "updateTask", json!([task_id, { "dueDate": null }])).unwrap();
        assert_eq!(cleared["dueDate"], Value::Null);

        let detail = run(&app, "getTask", json!([task_id])).unwrap();
        assert_eq!(detail["title"], "Map the parcels");
        assert!(detail["checklist"].is_array() && detail["dependsOn"].is_array());

        let overview = run(&app, "getOverview", json!([])).unwrap();
        assert!(overview["value"]["horizon"]["start"].is_string());
        assert!(overview["value"]["byCurrency"].is_object());

        let moved = run(&app, "moveTask", json!([task_id, { "status": "in_progress" }])).unwrap();
        assert_eq!(moved["status"], "in_progress");
        let page = run(&app, "listActivity", json!([{ "projectId": project_id }, null, 10])).unwrap();
        assert!(page["items"].as_array().unwrap().len() >= 2);
        assert!(page.get("nextCursor").is_some());
    }

    #[test]
    fn refusals_carry_a_code_and_a_field() {
        let (app, _dir) = app();
        let refused = run(&app, "createProject", json!([{ "name": "x", "key": "bad key" }])).unwrap_err();
        assert_eq!(refused.code, "invalid_input");
        assert_eq!(refused.field, Some("key"));
        assert_eq!(run(&app, "getProject", json!(["missing"])).unwrap_err().code, "not_found");
        assert_eq!(run(&app, "noSuchCall", json!([])).unwrap_err().code, "invalid_input");
        let refused =
            run(&app, "repositoryDiff", json!(["r", { "source": "commit", "commit": "--output=x" }]))
                .unwrap_err();
        assert_eq!(refused.code, "invalid_input", "a commit is a hash, never an option");
        let github = run(&app, "githubSettings", json!([])).unwrap();
        assert_eq!(github["enabled"], false);
    }

    #[test]
    fn a_credential_token_is_returned_once() {
        let (app, _dir) = app();
        let issued = run(
            &app,
            "createCredential",
            json!([{ "label": "Laptop", "access": "standard", "projectIds": null }]),
        )
        .unwrap();
        assert!(issued["token"].as_str().unwrap().starts_with("hst_"));
        assert_eq!(issued["credential"]["access"], "standard");
        assert_eq!(issued["credential"]["projectIds"], Value::Null);
        let listed = run(&app, "listCredentials", json!([])).unwrap();
        assert!(listed[0].get("token").is_none());
    }
}
