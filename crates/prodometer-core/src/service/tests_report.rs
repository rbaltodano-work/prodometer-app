//! Service tests for progress reports. They mirror the browser stand-in's cases in
//! `apps/desktop/src/services/memory/memoryClient.test.ts` ("progress report").

use super::*;
use crate::domain::report::OtherWork;

const HOUR: i64 = 3_600_000;

fn request(from: i64, to: i64, project_id: Option<&str>) -> ReportRequest {
    ReportRequest {
        start: "2025-12-01".into(),
        end: "2025-12-07".into(),
        from,
        to,
        project_id: project_id.map(str::to_owned),
    }
}

#[test]
fn a_report_lists_what_the_person_completed_by_repository() {
    let (ws, clock) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let repo = ws
        .add_repository(
            &Actor::Human,
            &p,
            RepositoryInput {
                name: "atlas-web".into(),
                remote_url: Some("https://example.com/atlas/atlas-web.git".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let in_repo = ws
        .create_task(
            &Actor::Human,
            TaskInput {
                project_id: p.clone(),
                title: "Badge reader screen".into(),
                repository_id: Some(repo.id.clone()),
                ..Default::default()
            },
        )
        .unwrap();
    let loose = task(&ws, &p, "Write the hand-over note", "todo");
    let reopened = task(&ws, &p, "Fix the export", "todo");
    let deleted = task(&ws, &p, "Throwaway", "todo");
    let before = task(&ws, &p, "Done before the range", "todo");
    ws.set_task_status(&Actor::Human, &before.id, TaskStatus::Done).unwrap();

    clock.advance(HOUR);
    let from = T0 + HOUR;
    ws.link_commit(&Actor::Human, &in_repo.id, "abc1234", "Add the screen").unwrap();
    for t in [&in_repo, &loose, &reopened, &deleted] {
        ws.set_task_status(&Actor::Human, &t.id, TaskStatus::Done).unwrap();
        clock.advance(1_000);
    }
    ws.set_task_status(&Actor::Human, &reopened.id, TaskStatus::Todo).unwrap();
    ws.delete_task(&Actor::Human, &deleted.id).unwrap();

    let report = ws.progress_report(&Actor::Human, &request(from, from + 30 * 24 * HOUR, Some(&p))).unwrap();
    assert_eq!(report.to, clock.now_millis(), "a range running into the future stops at now");
    assert_eq!(report.start, "2025-12-01");
    assert_eq!(report.tasks_completed, 3);
    assert_eq!(report.repositories_with_work, 1);
    let project = &report.projects[0];
    assert_eq!(project.repositories.len(), 2);
    let web = &project.repositories[0];
    assert_eq!(web.name.as_deref(), Some("atlas-web"));
    assert_eq!(web.tasks.len(), 1);
    assert_eq!(web.tasks[0].links.len(), 1);
    let none = &project.repositories[1];
    assert_eq!(none.id, None);
    let titles: Vec<&str> = none.tasks.iter().map(|t| t.title.as_str()).collect();
    assert_eq!(titles, ["Write the hand-over note", "Fix the export"]);
    assert!(none.tasks[1].reopened);
    assert!(!none.tasks[0].reopened);
    let created = project.other_work.iter().find(|c| c.kind == OtherWork::TasksCreated);
    assert_eq!(created, None, "the tasks were created before the range");
}

#[test]
fn milestones_and_other_work_are_counted_and_agents_are_left_out() {
    let (ws, clock) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let from = T0;
    let milestone = ws
        .add_milestone(&Actor::Human, &p, MilestoneInput { title: "Pilot".into(), ..Default::default() })
        .unwrap();
    ws.set_milestone_completed(&Actor::Human, &milestone.id, true).unwrap();
    let kept = task(&ws, &p, "Kept", "todo");
    let removed = task(&ws, &p, "Removed", "todo");
    ws.delete_task(&Actor::Human, &removed.id).unwrap();
    let agent = standard_agent(&ws, &p, "builder");
    ws.claim_task(&agent, &kept.id).unwrap();
    clock.advance(1_000);

    let report = ws.progress_report(&Actor::Human, &request(from, clock.now_millis(), Some(&p))).unwrap();
    let project = &report.projects[0];
    assert_eq!(project.milestones.len(), 1);
    assert_eq!(project.milestones[0].title, "Pilot");
    assert_eq!(report.milestones_completed, 1);
    let created: Vec<(OtherWork, u32)> = project.other_work.iter().map(|c| (c.kind, c.count)).collect();
    assert_eq!(created, [(OtherWork::TasksCreated, 1)], "the deleted task does not count");

    assert_eq!(code(ws.progress_report(&agent, &request(from, clock.now_millis(), Some(&p)))), "forbidden");
}

#[test]
fn a_report_on_every_project_skips_empty_ones_and_keeps_archived_ones() {
    let (ws, clock) = workspace();
    let busy = project(&ws, "ATLAS").summary.project.id;
    let archived = project(&ws, "BORA").summary.project.id;
    let quiet = project(&ws, "CIRRUS").summary.project.id;
    clock.advance(HOUR);
    let from = clock.now_millis();
    for p in [&busy, &archived] {
        let t = task(&ws, p, "Something", "todo");
        ws.set_task_status(&Actor::Human, &t.id, TaskStatus::Done).unwrap();
    }
    ws.update_project(
        &Actor::Human,
        &archived,
        ProjectPatch { status: Some("archived".into()), ..Default::default() },
        None,
    )
    .unwrap();

    let report = ws.progress_report(&Actor::Human, &request(from, clock.now_millis(), None)).unwrap();
    let ids: Vec<&str> = report.projects.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, [busy.as_str(), archived.as_str()]);
    assert!(!ids.contains(&quiet.as_str()));
    assert_eq!(report.tasks_completed, 2);
}

#[test]
fn bad_ranges_and_unknown_projects_are_refused() {
    let (ws, _) = workspace();
    let mut backwards = request(T0, T0, None);
    backwards.end = "2025-11-30".into();
    assert_eq!(code(ws.progress_report(&Actor::Human, &backwards)), "invalid_input");
    assert_eq!(code(ws.progress_report(&Actor::Human, &request(T0 + 1, T0 + 2, None))), "invalid_input");
    assert_eq!(code(ws.progress_report(&Actor::Human, &request(T0, T0, Some("nope")))), "not_found");
}
