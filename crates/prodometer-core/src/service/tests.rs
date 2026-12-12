//! Service tests against real SQLite databases. They cover the same cases as the browser
//! stand-in's tests (`apps/desktop/src/services/memory/memoryClient.test.ts`), so the two
//! implementations are held to the same behaviour.

use std::sync::Arc;

use rusqlite::params;

use super::records::*;
use super::*;
use crate::domain::project::ProjectColor;
use crate::domain::task::{ReviewDecision, TaskStatus};
use crate::domain::{Actor, AgentAccess, AgentIdentity, ProjectScope};

const T0: i64 = 1_765_000_000_000;

fn clock() -> Arc<ManualClock> {
    Arc::new(ManualClock::at(T0))
}

fn workspace() -> (WorkspaceService, Arc<ManualClock>) {
    let clock = clock();
    (WorkspaceService::in_memory(clock.clone()).unwrap(), clock)
}

fn project(ws: &WorkspaceService, key: &str) -> ProjectDetail {
    ws.create_project(
        &Actor::Human,
        ProjectInput { name: format!("Project {key}"), key: key.into(), ..Default::default() },
    )
    .unwrap()
}

fn task(ws: &WorkspaceService, project_id: &str, title: &str, status: &str) -> Task {
    ws.create_task(
        &Actor::Human,
        TaskInput {
            project_id: project_id.into(),
            title: title.into(),
            status: Some(status.into()),
            ..Default::default()
        },
    )
    .unwrap()
}

/// Issues a credential and registers a session under it, the way the agent service will.
fn agent(
    ws: &WorkspaceService,
    project_id: &str,
    name: &str,
    scope: ProjectScope,
    access: AgentAccess,
) -> Actor {
    let credential = new_id();
    let session = new_id();
    let conn = ws.conn();
    conn.execute(
        "INSERT INTO agent_credential (id, label, token_hash, token_hint, access, all_projects, created_at)
         VALUES (?1, ?2, ?3, 'hst_', ?4, 1, ?5)",
        params![credential, format!("{name} credential"), new_id(), access.as_str(), T0],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO agent_session (id, credential_id, project_id, agent_name, reported_status, started_at, last_seen_at)
         VALUES (?1, ?2, ?3, ?4, 'working', ?5, ?5)",
        params![session, credential, project_id, name, T0],
    )
    .unwrap();
    Actor::Agent(AgentIdentity {
        credential_id: credential,
        session_id: Some(session),
        access,
        scope,
        label: format!("{name} credential"),
    })
}

fn standard_agent(ws: &WorkspaceService, project_id: &str, name: &str) -> Actor {
    agent(ws, project_id, name, ProjectScope::All, AgentAccess::Standard)
}

fn code<T>(result: ServiceResult<T>) -> &'static str {
    match result {
        Ok(_) => panic!("expected a refusal"),
        Err(e) => e.code(),
    }
}

fn place(status: TaskStatus) -> TaskPlacement {
    TaskPlacement { status, above_task_id: None, below_task_id: None }
}

// ---- Workspaces ------------------------------------------------------------

#[test]
fn a_new_installation_gets_one_workspace() {
    let dir = tempfile::tempdir().unwrap();
    let registry = RegistryService::open(dir.path(), clock()).unwrap();
    let list = registry.list(&Actor::Human).unwrap();
    assert_eq!(list.workspaces.len(), 1);
    assert_eq!(list.workspaces[0].name, "Personal");
    assert_eq!(list.active_id, list.workspaces[0].id);
}

#[test]
fn workspaces_can_be_created_renamed_archived_restored_and_switched() {
    let dir = tempfile::tempdir().unwrap();
    let registry = RegistryService::open(dir.path(), clock()).unwrap();
    let first = registry.list(&Actor::Human).unwrap().workspaces[0].clone();

    let work = registry.create(&Actor::Human, "  Work ").unwrap();
    assert_eq!(work.name, "Work");
    assert_eq!(code(registry.create(&Actor::Human, "work")), "conflict");
    assert_eq!(code(registry.create(&Actor::Human, " ")), "invalid_input");
    assert_eq!(registry.rename(&Actor::Human, &work.id, "Client work").unwrap().name, "Client work");

    registry.switch(&Actor::Human, &work.id).unwrap();
    assert_eq!(registry.list(&Actor::Human).unwrap().active_id, work.id);

    // Archiving the active workspace moves to another; the last one cannot be archived.
    registry.archive(&Actor::Human, &work.id).unwrap();
    assert_eq!(registry.list(&Actor::Human).unwrap().active_id, first.id);
    assert_eq!(code(registry.archive(&Actor::Human, &first.id)), "invalid_state");
    assert_eq!(code(registry.switch(&Actor::Human, &work.id)), "invalid_state");

    // An archived name is free again, so restoring checks for a clash.
    let clash = registry.create(&Actor::Human, "Client work").unwrap();
    assert_eq!(code(registry.restore(&Actor::Human, &work.id)), "conflict");
    registry.rename(&Actor::Human, &clash.id, "Other").unwrap();
    registry.restore(&Actor::Human, &work.id).unwrap();
}

#[test]
fn a_workspace_icon_follows_its_name_until_one_is_chosen() {
    let dir = tempfile::tempdir().unwrap();
    let registry = RegistryService::open(dir.path(), clock()).unwrap();
    let icon_of = |id: &str| {
        registry.list(&Actor::Human).unwrap().workspaces.into_iter().find(|w| w.id == id).unwrap().icon
    };
    let first = registry.list(&Actor::Human).unwrap().workspaces[0].clone();
    // "Personal" is the name of the first workspace, and it suggests a person.
    assert_eq!(first.icon, "user");
    let work = registry.create(&Actor::Human, "Work").unwrap();
    assert_eq!(work.icon, "briefcase");
    assert_eq!(registry.create(&Actor::Human, "Home").unwrap().icon, "home");
    assert_eq!(registry.create(&Actor::Human, "Acme").unwrap().icon, "briefcase");

    // With no icon chosen, renaming changes the icon too.
    assert_eq!(registry.rename(&Actor::Human, &first.id, "School").unwrap().icon, "school");

    // A chosen icon is kept through a rename, and only a listed one is accepted.
    assert_eq!(registry.set_icon(&Actor::Human, &first.id, "rocket").unwrap().icon, "rocket");
    assert_eq!(registry.rename(&Actor::Human, &first.id, "Travel").unwrap().icon, "rocket");
    assert_eq!(code(registry.set_icon(&Actor::Human, &first.id, "<svg>")), "invalid_input");
    assert_eq!(icon_of(&first.id), "rocket");
    assert_eq!(code(registry.set_icon(&Actor::Human, "missing", "star")), "not_found");

    // The icon's colour is none until one is chosen, and then one of the folder colours.
    assert_eq!(work.color, None);
    assert_eq!(registry.set_color(&Actor::Human, &work.id, "teal").unwrap().color, Some(ProjectColor::Teal));
    assert_eq!(registry.rename(&Actor::Human, &work.id, "Work").unwrap().color, Some(ProjectColor::Teal));
    assert_eq!(code(registry.set_color(&Actor::Human, &work.id, "magenta")), "invalid_input");
    assert_eq!(code(registry.set_color(&Actor::Human, "missing", "teal")), "not_found");

    // An archived workspace can be given an icon too, and what was chosen survives a restart.
    registry.archive(&Actor::Human, &work.id).unwrap();
    registry.set_icon(&Actor::Human, &work.id, "laptop").unwrap();
    drop(registry);
    let registry = RegistryService::open(dir.path(), clock()).unwrap();
    let icons: Vec<_> =
        registry.list(&Actor::Human).unwrap().workspaces.into_iter().map(|w| (w.name, w.icon)).collect();
    assert!(icons.contains(&("Work".to_owned(), "laptop".to_owned())));
    let work_after =
        registry.list(&Actor::Human).unwrap().workspaces.into_iter().find(|w| w.id == work.id).unwrap();
    assert_eq!(work_after.color, Some(ProjectColor::Teal));
    assert!(icons.contains(&("Travel".to_owned(), "rocket".to_owned())));
    assert!(icons.contains(&("Home".to_owned(), "home".to_owned())));
}

#[test]
fn a_workspace_can_be_removed_for_good_after_typing_its_name() {
    let dir = tempfile::tempdir().unwrap();
    let registry = RegistryService::open(dir.path(), clock()).unwrap();
    let first = registry.list(&Actor::Human).unwrap().workspaces[0].clone();
    let work = registry.create(&Actor::Human, "Work").unwrap();
    // Open it and put something in it, then let go of it, as the application does.
    drop(project(&registry.open_workspace(&work.id).unwrap(), "OFFICE"));
    let workspace_files = || std::fs::read_dir(dir.path().join("workspaces")).unwrap().count();
    let before = workspace_files();

    // The name must be typed exactly, and nothing is removed on a mismatch.
    let wrong = registry.remove(&Actor::Human, &work.id, "work").unwrap_err();
    assert_eq!(wrong.code(), "invalid_input");
    assert_eq!(registry.list(&Actor::Human).unwrap().workspaces.len(), 2);
    assert_eq!(workspace_files(), before);

    // Removing the open workspace leaves another one open.
    registry.switch(&Actor::Human, &work.id).unwrap();
    registry.remove(&Actor::Human, &work.id, "Work").unwrap();
    let list = registry.list(&Actor::Human).unwrap();
    assert_eq!(list.workspaces.iter().map(|w| w.id.as_str()).collect::<Vec<_>>(), [first.id.as_str()]);
    assert_eq!(list.active_id, first.id);
    assert_eq!(code(registry.open_workspace(&work.id)), "not_found");
    // Its file is gone, and the name can be used again.
    assert!(workspace_files() < before);
    let other = registry.create(&Actor::Human, "Work").unwrap().id;

    // The only open workspace cannot be removed, even by typing its name.
    registry.archive(&Actor::Human, &other).unwrap();
    assert_eq!(code(registry.remove(&Actor::Human, &first.id, "Personal")), "invalid_state");
    // An archived workspace can be removed.
    registry.remove(&Actor::Human, &other, "Work").unwrap();
    assert_eq!(registry.list(&Actor::Human).unwrap().workspaces.len(), 1);
    assert_eq!(code(registry.remove(&Actor::Human, "missing", "x")), "not_found");
}

#[test]
fn only_the_human_manages_workspaces() {
    let dir = tempfile::tempdir().unwrap();
    let registry = RegistryService::open(dir.path(), clock()).unwrap();
    let agent = Actor::Agent(AgentIdentity {
        credential_id: "c".into(),
        session_id: Some("s".into()),
        access: AgentAccess::Standard,
        scope: ProjectScope::All,
        label: "Agent".into(),
    });
    assert_eq!(code(registry.list(&agent)), "forbidden");
    assert_eq!(code(registry.create(&agent, "Mine")), "forbidden");
    let id = registry.list(&Actor::Human).unwrap().active_id;
    assert_eq!(code(registry.remove(&agent, &id, "Personal")), "forbidden");
    assert_eq!(code(registry.set_icon(&agent, &id, "star")), "forbidden");
    assert_eq!(code(registry.set_color(&agent, &id, "red")), "forbidden");
}

#[test]
fn workspaces_share_nothing_and_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let (personal_id, work_id);
    {
        let registry = RegistryService::open(dir.path(), clock()).unwrap();
        personal_id = registry.list(&Actor::Human).unwrap().active_id;
        let personal = registry.open_active().unwrap();
        project(&personal, "HOME");

        let work = registry.create(&Actor::Human, "Work").unwrap();
        work_id = work.id.clone();
        registry.switch(&Actor::Human, &work.id).unwrap();
        let work = registry.open_active().unwrap();
        assert!(work.list_projects(&Actor::Human, true).unwrap().is_empty());
        // The same key is free in another workspace.
        project(&work, "HOME");
        project(&work, "OFFICE");
    }
    let registry = RegistryService::open(dir.path(), clock()).unwrap();
    assert_eq!(registry.list(&Actor::Human).unwrap().active_id, work_id);
    assert_eq!(registry.open_active().unwrap().list_projects(&Actor::Human, true).unwrap().len(), 2);
    registry.switch(&Actor::Human, &personal_id).unwrap();
    let personal = registry.open_active().unwrap();
    let names: Vec<_> =
        personal.list_projects(&Actor::Human, true).unwrap().into_iter().map(|p| p.project.key).collect();
    assert_eq!(names, ["HOME"]);
}

#[test]
fn a_workspace_file_cannot_be_opened_as_another_workspace() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("w.sqlite3");
    drop(WorkspaceService::open(&path, "one", clock()).unwrap());
    assert_eq!(code(WorkspaceService::open(&path, "two", clock())), "invalid_state");
}

// ---- Projects --------------------------------------------------------------

#[test]
fn a_project_can_have_no_repository_or_several() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS");
    assert_eq!(p.summary.repository_count, 0);
    let input = |name: &str, path: Option<&str>, remote: Option<&str>| RepositoryInput {
        name: name.into(),
        local_path: path.map(Into::into),
        remote_url: remote.map(Into::into),
        ..Default::default()
    };
    let id = &p.summary.project.id;
    ws.add_repository(&Actor::Human, id, input("web", Some("/src/web"), None)).unwrap();
    ws.add_repository(&Actor::Human, id, input("api", None, Some("git@example.com:team/api.git"))).unwrap();
    assert_eq!(
        code(ws.add_repository(&Actor::Human, id, input("web again", Some("/src/web"), None))),
        "conflict"
    );
    assert_eq!(code(ws.add_repository(&Actor::Human, id, input("none", None, None))), "invalid_input");
    assert_eq!(
        code(ws.add_repository(&Actor::Human, id, input("bad", None, Some("file:///x")))),
        "invalid_input"
    );
    let detail = ws.get_project(&Actor::Human, id).unwrap();
    assert_eq!(detail.repositories.len(), 2);
    assert_eq!(detail.summary.repository_count, 2);
}

#[test]
fn project_keys_are_validated_and_unique() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS");
    let make = |key: &str| {
        ws.create_project(
            &Actor::Human,
            ProjectInput { name: "X".into(), key: key.into(), ..Default::default() },
        )
    };
    assert_eq!(make("atlas").unwrap_err().field(), Some("key"));
    assert_eq!(code(make("atlas")), "conflict");
    assert_eq!(code(make("1BAD")), "invalid_input");
    assert_eq!(make("orbit").unwrap().summary.project.key, "ORBIT");
    let id = &p.summary.project.id;
    let patch = ProjectPatch { key: Some("ORBIT".into()), ..Default::default() };
    assert_eq!(code(ws.update_project(&Actor::Human, id, patch, None)), "conflict");
}

#[test]
fn progress_says_how_it_was_produced_and_is_never_task_counts_by_default() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS");
    let id = p.summary.project.id.clone();
    task(&ws, &id, "One", "todo");
    let summary = &ws.list_projects(&Actor::Human, false).unwrap()[0];
    assert_eq!(summary.progress.percent, None);
    assert_eq!(summary.progress.basis, "No progress entered yet");

    let m = ws
        .add_milestone(
            &Actor::Human,
            &id,
            MilestoneInput { title: "Beta".into(), weight: Some(3), ..Default::default() },
        )
        .unwrap();
    ws.add_milestone(&Actor::Human, &id, MilestoneInput { title: "Launch".into(), ..Default::default() })
        .unwrap();
    ws.set_milestone_completed(&Actor::Human, &m.id, true).unwrap();
    let patch = ProjectPatch { progress_method: Some("milestones".into()), ..Default::default() };
    let detail = ws.update_project(&Actor::Human, &id, patch, None).unwrap();
    assert_eq!(detail.summary.progress.percent, Some(75));
    assert_eq!(detail.summary.progress.basis, "1 of 2 milestones complete, weighted");
    assert_eq!(detail.summary.next_milestone.unwrap().title, "Launch");
}

#[test]
fn a_project_folder_starts_blue_and_takes_only_a_listed_colour() {
    use crate::domain::project::ProjectColor;
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS");
    assert_eq!(p.summary.project.color, ProjectColor::Blue);
    let id = &p.summary.project.id;
    let paint = |color: &str| ProjectPatch { color: Some(color.into()), ..Default::default() };
    let green = ws.update_project(&Actor::Human, id, paint("green"), None).unwrap();
    assert_eq!(green.summary.project.color, ProjectColor::Green);
    assert_eq!(ws.get_project(&Actor::Human, id).unwrap().summary.project.color, ProjectColor::Green);
    let refused = ws.update_project(&Actor::Human, id, paint("#ff0000"), None).unwrap_err();
    assert_eq!(refused.field(), Some("color"));
    let made = ws
        .create_project(
            &Actor::Human,
            ProjectInput {
                name: "X".into(),
                key: "XX".into(),
                color: Some("pink".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(made.summary.project.color, ProjectColor::Pink);
}

#[test]
fn a_stale_project_update_is_refused() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS");
    let id = &p.summary.project.id;
    let rename = |name: &str| ProjectPatch { name: Some(name.into()), ..Default::default() };
    let v2 = ws.update_project(&Actor::Human, id, rename("Atlas 2"), Some(1)).unwrap();
    assert_eq!(v2.summary.project.version, 2);
    assert_eq!(code(ws.update_project(&Actor::Human, id, rename("Atlas 3"), Some(1))), "conflict");
}

#[test]
fn deleting_a_project_needs_its_name_and_removes_everything_inside() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS");
    let id = p.summary.project.id.clone();
    let t = task(&ws, &id, "One", "todo");
    ws.add_comment(&Actor::Human, &t.id, "note").unwrap();
    assert_eq!(code(ws.delete_project(&Actor::Human, &id, "project atlas")), "invalid_input");
    ws.delete_project(&Actor::Human, &id, "Project ATLAS").unwrap();
    assert_eq!(code(ws.get_project(&Actor::Human, &id)), "not_found");
    assert_eq!(code(ws.get_task(&Actor::Human, &t.id)), "not_found");
    let left: i64 = ws.conn().query_row("SELECT count(*) FROM task_comment", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 0);
    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 50).unwrap().items;
    assert_eq!(events.len(), 1, "the project's own history goes with it");
    assert_eq!(events[0].event_type, "project.deleted");
}

#[test]
fn agents_cannot_change_projects_and_cannot_find_projects_outside_their_scope() {
    let (ws, _) = workspace();
    let mine = project(&ws, "MINE").summary.project.id;
    let other = project(&ws, "OTHER").summary.project.id;
    let agent = agent(&ws, &mine, "Scoped", ProjectScope::only([mine.clone()]), AgentAccess::Standard);
    let visible: Vec<_> =
        ws.list_projects(&agent, true).unwrap().into_iter().map(|p| p.project.key).collect();
    assert_eq!(visible, ["MINE"]);
    let out_of_scope = ws.get_project(&agent, &other).unwrap_err();
    let missing = ws.get_project(&agent, "no-such-project").unwrap_err();
    assert_eq!(out_of_scope.to_string(), missing.to_string());
    assert_eq!(
        code(ws.create_project(
            &agent,
            ProjectInput { name: "X".into(), key: "XX".into(), ..Default::default() }
        )),
        "forbidden"
    );
    let patch = ProjectPatch { name: Some("Taken".into()), ..Default::default() };
    assert_eq!(code(ws.update_project(&agent, &mine, patch, None)), "forbidden");
}

// ---- Tasks -----------------------------------------------------------------

#[test]
fn tasks_get_sequential_display_ids_and_keep_their_order() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let a = task(&ws, &id, "A", "todo");
    let b = task(&ws, &id, "B", "todo");
    let c = task(&ws, &id, "C", "todo");
    assert_eq!([&a, &b, &c].map(|t| t.display_id.as_str()), ["ATLAS-1", "ATLAS-2", "ATLAS-3"]);

    // Drag C between A and B.
    let placement = TaskPlacement {
        status: TaskStatus::Todo,
        above_task_id: Some(a.id.clone()),
        below_task_id: Some(b.id.clone()),
    };
    ws.move_task(&Actor::Human, &c.id, &placement).unwrap();
    let filter =
        TaskFilter { project_id: Some(id.clone()), status: Some(TaskStatus::Todo), ..Default::default() };
    let order: Vec<_> = ws.list_tasks(&Actor::Human, &filter).unwrap().into_iter().map(|t| t.title).collect();
    assert_eq!(order, ["A", "C", "B"]);

    // A view that is out of date still lands the task right below the named neighbour.
    let stale = TaskPlacement {
        status: TaskStatus::Todo,
        above_task_id: Some(a.id.clone()),
        below_task_id: Some(b.id.clone()),
    };
    let d = task(&ws, &id, "D", "todo");
    ws.move_task(&Actor::Human, &d.id, &stale).unwrap();
    let order: Vec<_> = ws.list_tasks(&Actor::Human, &filter).unwrap().into_iter().map(|t| t.title).collect();
    assert_eq!(order, ["A", "D", "C", "B"]);

    // Deleting a task does not reuse its number.
    ws.delete_task(&Actor::Human, &d.id).unwrap();
    assert_eq!(task(&ws, &id, "E", "todo").display_id, "ATLAS-5");
}

#[test]
fn a_blocked_task_keeps_its_column() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "in_progress");
    assert_eq!(code(ws.set_task_blocked(&Actor::Human, &t.id, Some("  "))), "invalid_input");
    let blocked = ws.set_task_blocked(&Actor::Human, &t.id, Some("Waiting on access")).unwrap();
    assert!(blocked.is_blocked);
    assert_eq!(blocked.status, TaskStatus::InProgress);
    assert_eq!(blocked.blocked_reason.as_deref(), Some("Waiting on access"));
    let summary = &ws.list_projects(&Actor::Human, false).unwrap()[0];
    assert_eq!(summary.blocked, 1);
    let clear = ws.set_task_blocked(&Actor::Human, &t.id, None).unwrap();
    assert!(!clear.is_blocked && clear.blocked_reason.is_none());
}

#[test]
fn the_summary_counts_open_tasks_due_before_today() {
    // T0 falls on 2025-12-06 (UTC).
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let due = |title: &str, status: &str, date: &str| {
        ws.create_task(
            &Actor::Human,
            TaskInput {
                project_id: id.clone(),
                title: title.into(),
                status: Some(status.into()),
                due_date: Some(date.into()),
                ..Default::default()
            },
        )
        .unwrap()
    };
    due("Yesterday", "todo", "2025-12-05");
    let in_review = due("Last year", "in_progress", "2024-12-31");
    ws.set_task_status(&Actor::Human, &in_review.id, TaskStatus::InReview).unwrap();
    due("Today", "todo", "2025-12-06");
    let done = due("Done late", "in_progress", "2025-01-01");
    ws.set_task_status(&Actor::Human, &done.id, TaskStatus::Done).unwrap();
    task(&ws, &id, "No date", "todo");
    let summary = &ws.list_projects(&Actor::Human, false).unwrap()[0];
    assert_eq!(summary.overdue, 2);
}

#[test]
fn done_records_completion_and_reopening_clears_it() {
    let (ws, clock) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    clock.advance(1000);
    let done = ws.move_task(&Actor::Human, &t.id, &place(TaskStatus::Done)).unwrap();
    assert_eq!(done.completed_at, Some(T0 + 1000));
    let (by,): (String,) = ws
        .conn()
        .query_row("SELECT completed_by_kind FROM task WHERE id = ?1", [&t.id], |r| Ok((r.get(0)?,)))
        .unwrap();
    assert_eq!(by, "human");
    let reopened = ws.move_task(&Actor::Human, &t.id, &place(TaskStatus::Todo)).unwrap();
    assert_eq!(reopened.completed_at, None);
    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 10).unwrap().items;
    assert_eq!(events[0].description, "ATLAS-1 moved from Done to To Do");
    assert_eq!(events[1].event_type, "task.completed");
}

#[test]
fn dependency_cycles_are_refused() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let [a, b, c] = ["A", "B", "C"].map(|t| task(&ws, &id, t, "todo"));
    ws.add_dependency(&Actor::Human, &a.id, &b.id).unwrap();
    ws.add_dependency(&Actor::Human, &b.id, &c.id).unwrap();
    ws.add_dependency(&Actor::Human, &a.id, &b.id).unwrap(); // repeating is harmless
    let err = ws.add_dependency(&Actor::Human, &c.id, &a.id).unwrap_err();
    assert_eq!(err.to_string(), "ATLAS-1 already depends on ATLAS-3.");
    assert_eq!(code(ws.add_dependency(&Actor::Human, &a.id, &a.id)), "invalid_input");
    let detail = ws.get_task(&Actor::Human, &a.id).unwrap();
    assert_eq!(detail.depends_on.iter().map(|d| d.display_id.as_str()).collect::<Vec<_>>(), ["ATLAS-2"]);
    ws.remove_dependency(&Actor::Human, &a.id, &b.id).unwrap();
    assert!(ws.get_task(&Actor::Human, &a.id).unwrap().depends_on.is_empty());
}

#[test]
fn links_are_validated_and_not_repeated() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    assert_eq!(code(ws.link_commit(&Actor::Human, &t.id, "xyz", "")), "invalid_input");
    let link = ws.link_commit(&Actor::Human, &t.id, "ABCDEF1234", "Fix").unwrap();
    assert_eq!(link.commit_sha.as_deref(), Some("abcdef1234"));
    assert_eq!(code(ws.link_commit(&Actor::Human, &t.id, "abcdef1234", "")), "conflict");
    assert_eq!(code(ws.link_pull_request(&Actor::Human, &t.id, "not a url", "")), "invalid_input");
    ws.link_pull_request(&Actor::Human, &t.id, "https://example.com/team/repo/pull/7", "").unwrap();
    assert_eq!(ws.get_task(&Actor::Human, &t.id).unwrap().links.len(), 2);
    ws.remove_link(&Actor::Human, &link.id).unwrap();
    assert_eq!(ws.get_task(&Actor::Human, &t.id).unwrap().links.len(), 1);
}

#[test]
fn the_checklist_and_comments_belong_to_the_task() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let one = ws.add_checklist_item(&Actor::Human, &t.id, "First").unwrap();
    ws.add_checklist_item(&Actor::Human, &t.id, "Second").unwrap();
    assert!(ws.set_checklist_item_done(&Actor::Human, &one.id, true).unwrap().is_done);
    ws.add_comment(&Actor::Human, &t.id, "Looks right").unwrap();
    let detail = ws.get_task(&Actor::Human, &t.id).unwrap();
    assert_eq!(detail.checklist.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(), ["First", "Second"]);
    assert_eq!(detail.comments[0].author_label, "You");
    ws.remove_checklist_item(&Actor::Human, &one.id).unwrap();
    assert_eq!(ws.get_task(&Actor::Human, &t.id).unwrap().checklist.len(), 1);
}

#[test]
fn task_references_must_belong_to_the_same_project() {
    let (ws, _) = workspace();
    let a = project(&ws, "AAA").summary.project.id;
    let b = project(&ws, "BBB").summary.project.id;
    let repo = ws
        .add_repository(
            &Actor::Human,
            &b,
            RepositoryInput { name: "r".into(), local_path: Some("/r".into()), ..Default::default() },
        )
        .unwrap();
    let input = TaskInput {
        project_id: a.clone(),
        title: "X".into(),
        repository_id: Some(repo.id),
        ..Default::default()
    };
    assert_eq!(ws.create_task(&Actor::Human, input).unwrap_err().field(), Some("repositoryId"));
}

#[test]
fn archived_projects_take_no_new_tasks_and_drop_out_of_lists() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    task(&ws, &id, "A", "todo");
    ws.update_project(
        &Actor::Human,
        &id,
        ProjectPatch { status: Some("archived".into()), ..Default::default() },
        None,
    )
    .unwrap();
    let input = TaskInput { project_id: id.clone(), title: "X".into(), ..Default::default() };
    assert_eq!(code(ws.create_task(&Actor::Human, input)), "invalid_state");
    assert!(ws.list_projects(&Actor::Human, false).unwrap().is_empty());
    assert!(ws.list_tasks(&Actor::Human, &TaskFilter::default()).unwrap().is_empty());
    let all = TaskFilter { include_archived_projects: true, ..Default::default() };
    assert_eq!(ws.list_tasks(&Actor::Human, &all).unwrap().len(), 1);
}

// ---- Agents and the task lifecycle -----------------------------------------

#[test]
fn exactly_one_session_claims_a_task() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let first = standard_agent(&ws, &id, "First");
    let second = standard_agent(&ws, &id, "Second");
    let claimed = ws.claim_task(&first, &t.id).unwrap();
    assert_eq!(claimed.status, TaskStatus::InProgress);
    assert!(
        matches!(&claimed.assignee, Some(TaskAssignee::Agent { agent_name, .. }) if agent_name == "First")
    );
    let err = ws.claim_task(&second, &t.id).unwrap_err();
    assert_eq!(err.to_string(), "task is already assigned");
    let session_task: Option<String> = ws
        .conn()
        .query_row("SELECT task_id FROM agent_session WHERE id = ?1", [first.session_id().unwrap()], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(session_task.as_deref(), Some(t.id.as_str()));
}

#[test]
fn eight_processes_racing_for_one_task_produce_one_winner() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("w.sqlite3");
    let ws = WorkspaceService::open(&path, "w", clock()).unwrap();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let agents: Vec<Actor> = (0..8).map(|i| standard_agent(&ws, &id, &format!("Agent {i}"))).collect();
    drop(ws);

    let barrier = Arc::new(std::sync::Barrier::new(agents.len()));
    let handles: Vec<_> = agents
        .into_iter()
        .map(|agent| {
            let (path, task_id, barrier) = (path.clone(), t.id.clone(), barrier.clone());
            std::thread::spawn(move || {
                let ws = WorkspaceService::open(&path, "w", clock()).unwrap();
                barrier.wait();
                ws.claim_task(&agent, &task_id).map(|_| ()).map_err(|e| e.code())
            })
        })
        .collect();
    let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1, "{results:?}");
    assert!(results.iter().all(|r| matches!(r, Ok(()) | Err("invalid_state" | "conflict"))), "{results:?}");
}

#[test]
fn blocked_and_dependency_gated_tasks_cannot_be_claimed() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let agent = standard_agent(&ws, &id, "Agent");
    let blocked = task(&ws, &id, "Blocked", "todo");
    ws.set_task_blocked(&Actor::Human, &blocked.id, Some("Waiting")).unwrap();
    assert_eq!(ws.claim_task(&agent, &blocked.id).unwrap_err().to_string(), "task is blocked");

    let first = task(&ws, &id, "First", "todo");
    let gated = task(&ws, &id, "Gated", "todo");
    ws.add_dependency(&Actor::Human, &gated.id, &first.id).unwrap();
    assert_eq!(
        ws.claim_task(&agent, &gated.id).unwrap_err().to_string(),
        "task depends on 1 unfinished task(s)"
    );
    ws.move_task(&Actor::Human, &first.id, &place(TaskStatus::Done)).unwrap();
    ws.claim_task(&agent, &gated.id).unwrap();
}

#[test]
fn an_agent_stops_at_in_review_and_only_the_human_completes_the_task() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let agent = standard_agent(&ws, &id, "Agent");
    ws.claim_task(&agent, &t.id).unwrap();
    ws.add_comment(&agent, &t.id, "Half way").unwrap();
    assert_eq!(code(ws.set_task_status(&agent, &t.id, TaskStatus::Done)), "forbidden");
    assert_eq!(code(ws.move_task(&agent, &t.id, &place(TaskStatus::Done))), "forbidden");
    assert_eq!(code(ws.submit_for_review(&agent, &t.id, " ")), "invalid_input");
    let submitted = ws.submit_for_review(&agent, &t.id, "Added the endpoint and tests").unwrap();
    assert_eq!(submitted.status, TaskStatus::InReview);
    assert_eq!(submitted.review_state, Some(ReviewState::Pending));
    assert_eq!(submitted.review_summary.as_deref(), Some("Added the endpoint and tests"));
    assert_eq!(code(ws.decide_review(&agent, &t.id, ReviewDecision::Approve, None)), "forbidden");

    // The schema refuses an agent completion even if the rules were bypassed.
    let bypass = ws.conn().execute(
        "UPDATE task SET status = 'done', completed_at = 1, completed_by_kind = 'agent', review_state = NULL WHERE id = ?1",
        [&t.id],
    );
    assert!(bypass.is_err());

    let done = ws.decide_review(&Actor::Human, &t.id, ReviewDecision::Approve, Some("Thanks")).unwrap();
    assert_eq!(done.status, TaskStatus::Done);
    assert_eq!(done.review_state, Some(ReviewState::Approved));
    assert_eq!(done.review_note.as_deref(), Some("Thanks"));
    let detail = ws.get_task(&Actor::Human, &t.id).unwrap();
    let kinds: Vec<_> = detail.comments.iter().map(|c| (c.kind, c.author_label.as_str())).collect();
    assert_eq!(kinds, [(CommentKind::Progress, "Agent"), (CommentKind::Review, "You")]);
    assert_eq!(code(ws.add_comment(&agent, &t.id, "More")), "invalid_state");
}

#[test]
fn requesting_changes_needs_a_note_and_returns_the_task_to_its_agent() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let agent = standard_agent(&ws, &id, "Agent");
    ws.claim_task(&agent, &t.id).unwrap();
    ws.submit_for_review(&agent, &t.id, "Done").unwrap();
    assert_eq!(
        code(ws.decide_review(&Actor::Human, &t.id, ReviewDecision::RequestChanges, Some(" "))),
        "invalid_input"
    );
    let back =
        ws.decide_review(&Actor::Human, &t.id, ReviewDecision::RequestChanges, Some("Add a test")).unwrap();
    assert_eq!(back.status, TaskStatus::InProgress);
    assert_eq!(back.review_state, Some(ReviewState::ChangesRequested));
    assert!(matches!(back.assignee, Some(TaskAssignee::Agent { .. })));
    // The agent can submit again; the old note is cleared on resubmission.
    let again = ws.submit_for_review(&agent, &t.id, "Added the test").unwrap();
    assert_eq!(again.review_note, None);
}

#[test]
fn only_the_holding_session_reports_on_a_task() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let holder = standard_agent(&ws, &id, "Holder");
    let other = standard_agent(&ws, &id, "Other");
    ws.claim_task(&holder, &t.id).unwrap();
    assert_eq!(code(ws.submit_for_review(&other, &t.id, "Mine now")), "forbidden");
    assert_eq!(code(ws.set_task_blocked(&other, &t.id, Some("x"))), "forbidden");
    assert_eq!(code(ws.link_commit(&other, &t.id, "abcdef1", "")), "forbidden");
    assert_eq!(code(ws.release_task(&other, &t.id)), "forbidden");
    // The holder reports a blocker, which is also kept as a note on the task.
    ws.set_task_blocked(&holder, &t.id, Some("Need credentials")).unwrap();
    let detail = ws.get_task(&Actor::Human, &t.id).unwrap();
    assert_eq!(detail.comments[0].kind, CommentKind::Blocker);
    assert_eq!(
        ws.link_commit(&holder, &t.id, "abcdef1", "").unwrap().added_by,
        crate::domain::ActorKind::Agent
    );
    // Agents do not edit, reorder or delete.
    assert_eq!(
        code(ws.update_task(
            &holder,
            &t.id,
            TaskPatch { title: Some("x".into()), ..Default::default() },
            None
        )),
        "forbidden"
    );
    assert_eq!(code(ws.delete_task(&holder, &t.id)), "forbidden");
}

#[test]
fn read_only_and_unregistered_agents_cannot_act() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let reader = agent(&ws, &id, "Reader", ProjectScope::All, AgentAccess::ReadOnly);
    assert_eq!(code(ws.claim_task(&reader, &t.id)), "forbidden");
    assert!(ws.get_task(&reader, &t.id).is_ok());
    let unregistered = Actor::Agent(AgentIdentity {
        credential_id: "c".into(),
        session_id: None,
        access: AgentAccess::Standard,
        scope: ProjectScope::All,
        label: "New".into(),
    });
    assert_eq!(code(ws.claim_task(&unregistered, &t.id)), "invalid_state");
}

#[test]
fn a_session_must_belong_to_the_credential_and_be_open() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let real = standard_agent(&ws, &id, "Real");
    let Actor::Agent(mut stolen) = real.clone() else { unreachable!() };
    stolen.credential_id = "another-credential".into();
    assert_eq!(code(ws.claim_task(&Actor::Agent(stolen), &t.id)), "forbidden");

    ws.conn()
        .execute(
            "UPDATE agent_session SET ended_at = 1, end_reason = 'agent' WHERE id = ?1",
            [real.session_id().unwrap()],
        )
        .unwrap();
    assert_eq!(code(ws.claim_task(&real, &t.id)), "invalid_state");
}

#[test]
fn the_human_can_release_or_take_over_an_agent_assignment() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &id, "A", "todo");
    let agent = standard_agent(&ws, &id, "Agent");
    ws.claim_task(&agent, &t.id).unwrap();
    let released = ws.release_task(&Actor::Human, &t.id).unwrap();
    assert_eq!(released.assignee, None);
    assert_eq!(code(ws.release_task(&Actor::Human, &t.id)), "invalid_state");

    ws.claim_task(&agent, &t.id).unwrap();
    let mine = ws.assign_task_to_me(&Actor::Human, &t.id).unwrap();
    assert_eq!(mine.assignee, Some(TaskAssignee::Human));
    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 1).unwrap().items;
    assert_eq!(events[0].description, "ATLAS-1 assigned to you (taken over from Agent)");
    assert_eq!(code(ws.submit_for_review(&agent, &t.id, "x")), "forbidden");
}

#[test]
fn agents_add_tasks_only_to_backlog_or_to_do() {
    let (ws, _) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let agent = standard_agent(&ws, &id, "Agent");
    let input = |status: &str| TaskInput {
        project_id: id.clone(),
        title: "Found a bug".into(),
        status: Some(status.into()),
        ..Default::default()
    };
    let created = ws.create_task(&agent, input("todo")).unwrap();
    assert_eq!(created.created_by, crate::domain::ActorKind::Agent);
    assert_eq!(code(ws.create_task(&agent, input("in_progress"))), "invalid_input");
    assert_eq!(code(ws.create_task(&Actor::Human, input("done"))), "invalid_input");
}

// ---- Activity --------------------------------------------------------------

#[test]
fn activity_records_who_did_what_and_pages_through_it() {
    let (ws, clock) = workspace();
    let id = project(&ws, "ATLAS").summary.project.id;
    let other = project(&ws, "OTHER").summary.project.id;
    let agent = agent(&ws, &id, "Builder", ProjectScope::only([id.clone()]), AgentAccess::Standard);
    for i in 0..5 {
        clock.advance(1);
        task(&ws, &id, &format!("T{i}"), "todo");
    }
    clock.advance(1);
    let t = task(&ws, &other, "Elsewhere", "todo");
    clock.advance(1);
    let mine = task(&ws, &id, "Agent's", "todo");
    ws.claim_task(&agent, &mine.id).unwrap();

    let all = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 200).unwrap();
    assert_eq!(all.items.len(), 2 + 7 + 1);
    assert_eq!(all.items[0].actor_label, "Builder");
    assert_eq!(all.items[0].source, crate::domain::ActorKind::Agent);
    assert!(all.next_cursor.is_none());

    // Paging returns every event exactly once, newest first.
    let mut seen = Vec::new();
    let mut cursor = None;
    loop {
        let page = ws.list_activity(&Actor::Human, &ActivityFilter::default(), cursor.as_deref(), 3).unwrap();
        seen.extend(page.items.into_iter().map(|e| e.id));
        match page.next_cursor {
            Some(c) => cursor = Some(c),
            None => break,
        }
    }
    assert_eq!(seen, all.items.iter().map(|e| e.id.clone()).collect::<Vec<_>>());

    // The agent sees only its project's events.
    let agents_view = ws.list_activity(&agent, &ActivityFilter::default(), None, 200).unwrap().items;
    assert!(agents_view.iter().all(|e| e.project_id.as_deref() == Some(id.as_str())));
    assert!(!agents_view.iter().any(|e| e.entity_id.as_deref() == Some(t.id.as_str())));
    let filter = ActivityFilter { project_id: Some(other), ..Default::default() };
    assert_eq!(code(ws.list_activity(&agent, &filter, None, 10)), "forbidden");
    let by_prefix = ActivityFilter { event_type_prefix: Some("project.".into()), ..Default::default() };
    assert_eq!(ws.list_activity(&Actor::Human, &by_prefix, None, 50).unwrap().items.len(), 2);
    assert_eq!(
        code(ws.list_activity(&Actor::Human, &ActivityFilter::default(), Some("nonsense"), 10)),
        "invalid_input"
    );
}

#[test]
fn history_cannot_be_rewritten() {
    let (ws, _) = workspace();
    project(&ws, "ATLAS");
    let rewrite = ws.conn().execute("UPDATE activity_event SET description = 'something else'", []);
    assert!(rewrite.is_err());
}

#[path = "tests_records.rs"]
mod records_tests;

#[path = "tests_agents.rs"]
mod agents_tests;

#[path = "tests_report.rs"]
mod report_tests;

#[path = "tests_documents.rs"]
mod documents_tests;

#[path = "tests_review.rs"]
mod review_tests;
