//! Service tests for reviewing a task's changes, against a real Git repository in a
//! temporary folder. They mirror the browser stand-in's cases in
//! `apps/desktop/src/services/memory/review.test.ts`.

use std::path::Path;
use std::process::Command;

use super::*;
use crate::domain::task::ReviewDecision;
use crate::integrations::git::{git_version, DiffOptions};

fn git(cwd: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("GIT_AUTHOR_NAME", "Test Author")
        .env("GIT_AUTHOR_EMAIL", "author@example.com")
        .env("GIT_COMMITTER_NAME", "Test Author")
        .env("GIT_COMMITTER_EMAIL", "author@example.com")
        .output()
        .unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

/// A project with a linked repository holding two commits, and a task an agent holds.
struct Setup {
    ws: WorkspaceService,
    task: Task,
    agent: Actor,
    repo: Repository,
    second: String,
    _dir: tempfile::TempDir,
}

fn setup() -> Option<Setup> {
    git_version()?;
    let (ws, _) = workspace();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    git(root, &["init", "-q", "-b", "main"]);
    std::fs::create_dir_all(root.join("src/map")).unwrap();
    std::fs::write(root.join("src/map/parcel.rs"), "fn parcel() {}\n").unwrap();
    git(root, &["add", "."]);
    git(root, &["commit", "-q", "-m", "First"]);
    std::fs::write(root.join("src/map/parcel.rs"), "fn parcel() {}\nfn area() {}\n").unwrap();
    std::fs::write(root.join("README.md"), "# Atlas\n").unwrap();
    git(root, &["add", "."]);
    git(root, &["commit", "-q", "-m", "Add area"]);
    let second = git(root, &["rev-parse", "HEAD"]);

    let p = project(&ws, "ATLAS").summary.project.id;
    let repo = ws
        .add_repository(
            &Actor::Human,
            &p,
            RepositoryInput {
                name: "atlas".into(),
                local_path: Some(root.to_str().unwrap().into()),
                ..Default::default()
            },
        )
        .unwrap();
    let t = task(&ws, &p, "Areas", "todo");
    let agent = standard_agent(&ws, &p, "Agent");
    ws.claim_task(&agent, &t.id).unwrap();
    Some(Setup { ws, task: t, agent, repo, second, _dir: dir })
}

#[test]
fn a_task_shows_the_diff_of_its_linked_commits_with_scope_and_focus() {
    let Some(Setup { ws, task: t, agent, repo, second, _dir }) = setup() else { return };
    ws.declare_work_scope(
        &agent,
        WorkScopeInput { repository_id: Some(repo.id.clone()), paths: vec!["src/map".into()] },
    )
    .unwrap();
    ws.link_commit(&agent, &t.id, &second[..10], "Add area").unwrap();
    ws.link_commit(&agent, &t.id, "abcdef1234", "Elsewhere").unwrap();
    let focus = [
        ReviewFocus { path: "src/map".into(), note: "The area formula".into() },
        ReviewFocus { path: "./src/map/".into(), note: "duplicate".into() },
    ];
    assert_eq!(
        code(ws.submit_for_review_with_focus(
            &agent,
            &t.id,
            "Done",
            &[ReviewFocus { path: "../x".into(), note: String::new() }]
        )),
        "invalid_input"
    );
    ws.submit_for_review_with_focus(&agent, &t.id, "Done", &focus).unwrap();

    let changes = ws.task_changes(&Actor::Human, &t.id, DiffOptions::default()).unwrap();
    assert_eq!(changes.focus.len(), 1, "the same path is named once");
    assert_eq!(changes.declared_scope, ["src/map"]);
    assert_eq!(changes.outside_scope, ["README.md"]);
    assert_eq!(changes.commits.len(), 2);
    let found = &changes.commits[0];
    assert_eq!(found.state, "ok", "{:?}", found.message);
    assert_eq!(found.repository_id.as_deref(), Some(repo.id.as_str()));
    assert_eq!(found.commit.as_ref().map(|c| c.subject.as_str()), Some("Add area"));
    let parcel = found.files.iter().find(|f| f.file.path == "src/map/parcel.rs").unwrap();
    assert_eq!(parcel.focus_note.as_deref(), Some("The area formula"));
    assert!(!parcel.outside_scope && !parcel.viewed);
    assert!(found.files.iter().find(|f| f.file.path == "README.md").unwrap().outside_scope);
    assert_eq!(changes.commits[1].state, "not_found");
}

#[test]
fn line_comments_and_viewed_files_belong_to_the_review() {
    let Some(Setup { ws, task: t, agent, repo, second, _dir }) = setup() else { return };
    let sha = second[..10].to_owned();
    ws.link_commit(&agent, &t.id, &sha, "").unwrap();
    ws.submit_for_review(&agent, &t.id, "Done").unwrap();
    let anchor = CommentAnchor {
        repository_id: Some(repo.id.clone()),
        commit_sha: sha.clone(),
        path: "src/map/parcel.rs".into(),
        side: LineSide::New,
        line_start: 2,
        line_end: 2,
    };

    // Only a linked commit, real lines and some words.
    let unlinked = CommentAnchor { commit_sha: "1234567".into(), ..anchor.clone() };
    assert_eq!(code(ws.add_line_comment(&Actor::Human, &t.id, unlinked, "x")), "invalid_input");
    let backwards = CommentAnchor { line_start: 3, line_end: 2, ..anchor.clone() };
    assert_eq!(code(ws.add_line_comment(&Actor::Human, &t.id, backwards, "x")), "invalid_input");
    assert_eq!(code(ws.add_line_comment(&Actor::Human, &t.id, anchor.clone(), " ")), "invalid_input");

    let comment = ws.add_line_comment(&Actor::Human, &t.id, anchor.clone(), "Round the area").unwrap();
    assert_eq!(comment.anchor.as_ref(), Some(&anchor));
    let detail = ws.get_task(&agent, &t.id).unwrap();
    assert_eq!(
        detail.comments.last().unwrap().anchor.as_ref().map(|a| a.line_start),
        Some(2),
        "the agent reads it"
    );

    // Changes can be requested with the line comments alone.
    let back = ws.decide_review(&Actor::Human, &t.id, ReviewDecision::RequestChanges, None).unwrap();
    assert_eq!(back.status, crate::domain::task::TaskStatus::InProgress);

    // Marking files looked at is the person's alone, and only for linked commits.
    assert_eq!(code(ws.set_file_viewed(&agent, &t.id, &sha, "README.md", true)), "forbidden");
    assert_eq!(code(ws.set_file_viewed(&Actor::Human, &t.id, "1234567", "README.md", true)), "invalid_input");
    ws.set_file_viewed(&Actor::Human, &t.id, &sha, "README.md", true).unwrap();
    ws.set_file_viewed(&Actor::Human, &t.id, &sha, "README.md", true).unwrap();
    let changes = ws.task_changes(&Actor::Human, &t.id, DiffOptions::default()).unwrap();
    let viewed: Vec<_> =
        changes.commits[0].files.iter().filter(|f| f.viewed).map(|f| f.file.path.as_str()).collect();
    assert_eq!(viewed, ["README.md"]);
    assert!(changes.declared_scope.is_empty() && changes.outside_scope.is_empty(), "no scope, no warning");
    ws.set_file_viewed(&Actor::Human, &t.id, &sha, "README.md", false).unwrap();
    let changes = ws.task_changes(&Actor::Human, &t.id, DiffOptions::default()).unwrap();
    assert!(changes.commits[0].files.iter().all(|f| !f.viewed));
}

#[test]
fn pull_requests_are_not_read_until_the_person_turns_it_on() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &p, "A", "todo");
    ws.link_pull_request(&Actor::Human, &t.id, "https://github.com/acme/atlas/pull/12", "").unwrap();
    let link = ws.get_task(&Actor::Human, &t.id).unwrap().links[0].id.clone();
    assert_eq!(ws.pull_request_status(&Actor::Human, &link).unwrap().state, "off");
    assert!(!ws.github_settings(&Actor::Human).unwrap().enabled);

    let agent = standard_agent(&ws, &p, "Agent");
    assert_eq!(code(ws.set_github_enabled(&agent, true)), "forbidden");
    assert!(ws.set_github_enabled(&Actor::Human, true).unwrap().enabled);
    assert!(ws.github_settings(&Actor::Human).unwrap().enabled);
    assert!(!ws.set_github_enabled(&Actor::Human, false).unwrap().enabled);
    assert_eq!(code(ws.pull_request_status(&Actor::Human, "missing")), "not_found");
}
