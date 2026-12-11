//! Service tests for communications and business value. They mirror the browser
//! stand-in's cases in `apps/desktop/src/services/memory/memoryClient.test.ts`.

use super::*;
use crate::domain::communication::CommunicationStatus;
use crate::domain::value::Certainty;

fn request(ws: &WorkspaceService, project_id: Option<&str>, subject: &str) -> Communication {
    ws.create_communication(
        &Actor::Human,
        CommunicationInput {
            project_id: project_id.map(str::to_owned),
            channel: "email".into(),
            counterpart: Some("  Facilities desk ".into()),
            subject: subject.into(),
            is_request: true,
            ..Default::default()
        },
    )
    .unwrap()
}

fn savings(project_id: &str, label: &str, amount: i64) -> ValueEntryInput {
    ValueEntryInput {
        project_id: project_id.into(),
        category: "savings".into(),
        certainty: "projected".into(),
        label: label.into(),
        amount_minor: Some(amount),
        ..Default::default()
    }
}

#[test]
fn communications_are_recorded_listed_and_archived() {
    let (ws, clock) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let first = request(&ws, Some(&p), "Badge reader at the north door");
    clock.advance(1_000);
    let second = request(&ws, None, "Quarterly report wording");

    assert_eq!(first.counterpart, "Facilities desk", "text is trimmed");
    assert_eq!(first.status, CommunicationStatus::Open);
    let all = ws.list_communications(&Actor::Human, None).unwrap();
    assert_eq!(
        all.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
        [second.id.as_str(), first.id.as_str()]
    );
    let atlas = ws.list_communications(&Actor::Human, Some(&p)).unwrap();
    assert_eq!(atlas.len(), 1);

    ws.archive_communication(&Actor::Human, &first.id).unwrap();
    let archived = ws.list_communications(&Actor::Human, Some(&p)).unwrap();
    assert_eq!(archived[0].status, CommunicationStatus::Archived);
    assert_eq!(code(ws.archive_communication(&Actor::Human, "missing")), "not_found");

    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 10).unwrap().items;
    assert!(events.iter().any(|e| e.description == "Recorded request: Badge reader at the north door"));
}

#[test]
fn a_communication_needs_a_subject_a_known_channel_and_a_real_project() {
    let (ws, _) = workspace();
    let input = |channel: &str, subject: &str, project_id: Option<&str>| CommunicationInput {
        project_id: project_id.map(str::to_owned),
        channel: channel.into(),
        subject: subject.into(),
        ..Default::default()
    };
    let err = ws.create_communication(&Actor::Human, input("email", "  ", None)).unwrap_err();
    assert_eq!(err.field(), Some("subject"));
    let err = ws.create_communication(&Actor::Human, input("pigeon", "Hello", None)).unwrap_err();
    assert_eq!(err.field(), Some("channel"));
    assert_eq!(
        code(ws.create_communication(&Actor::Human, input("chat", "Hello", Some("nope")))),
        "not_found"
    );
}

#[test]
fn converting_a_communication_makes_a_linked_task_and_files_it() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let c = request(&ws, None, "Replace the badge reader");
    let task = ws
        .convert_communication_to_task(
            &Actor::Human,
            &c.id,
            TaskInput { project_id: p.clone(), title: "Replace badge reader".into(), ..Default::default() },
        )
        .unwrap();

    let after = ws.list_communications(&Actor::Human, Some(&p)).unwrap();
    assert_eq!(after.len(), 1, "an unfiled communication takes the task's project");
    assert_eq!(after[0].status, CommunicationStatus::Converted);
    assert_eq!(after[0].task_ids, std::slice::from_ref(&task.id));
    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 10).unwrap().items;
    assert!(events
        .iter()
        .any(|e| e.description == format!("Created {} from \"Replace the badge reader\"", task.display_id)));

    // A refused task leaves the communication as it was.
    let other = request(&ws, None, "Something else");
    let bad = TaskInput { project_id: p.clone(), title: " ".into(), ..Default::default() };
    assert!(ws.convert_communication_to_task(&Actor::Human, &other.id, bad).is_err());
    let unchanged = ws.list_communications(&Actor::Human, None).unwrap();
    let unchanged = unchanged.iter().find(|x| x.id == other.id).unwrap();
    assert_eq!(unchanged.status, CommunicationStatus::Open);
    assert!(unchanged.task_ids.is_empty());
}

#[test]
fn agents_cannot_work_with_communications_or_value() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let agent = standard_agent(&ws, &p, "Helper");
    assert_eq!(code(ws.list_communications(&agent, None)), "forbidden");
    assert_eq!(code(ws.list_value_entries(&agent, &p)), "forbidden");
    assert_eq!(code(ws.create_value_entry(&agent, savings(&p, "Fewer licences", 1_000))), "forbidden");
    assert_eq!(code(ws.get_value_summary(&agent, None, "2026-01-01", "2026-12-31")), "forbidden");
}

#[test]
fn value_entries_are_checked_before_they_are_stored() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let field = |input: ValueEntryInput| ws.create_value_entry(&Actor::Human, input).unwrap_err().field();

    assert_eq!(
        field(ValueEntryInput { amount_minor: None, ..savings(&p, "No amount", 0) }),
        Some("amountMinor")
    );
    assert_eq!(
        field(ValueEntryInput { currency: Some("US".into()), ..savings(&p, "Bad", 1) }),
        Some("currency")
    );
    assert_eq!(
        field(ValueEntryInput { certainty: "verified".into(), ..savings(&p, "No evidence", 1) }),
        Some("evidence")
    );
    assert_eq!(
        field(ValueEntryInput {
            period_start: Some("2026-06-01".into()),
            period_end: Some("2026-01-01".into()),
            ..savings(&p, "Backwards", 1)
        }),
        Some("periodEnd")
    );
    assert_eq!(
        field(ValueEntryInput {
            category: "hours_saved".into(),
            amount_minor: None,
            ..savings(&p, "Hours", 0)
        }),
        Some("hoursHundredths")
    );
    assert_eq!(code(ws.create_value_entry(&Actor::Human, savings("nope", "Lost", 1))), "not_found");
    assert!(ws.list_value_entries(&Actor::Human, &p).unwrap().is_empty());
}

#[test]
fn verifying_an_entry_records_when_and_says_so_in_the_history() {
    let (ws, clock) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let entry = ws.create_value_entry(&Actor::Human, savings(&p, "Fewer licences", 120_000)).unwrap();
    let verified_at = |id: &str| -> Option<i64> {
        ws.conn().query_row("SELECT verified_at FROM value_entry WHERE id = ?1", [id], |r| r.get(0)).unwrap()
    };
    assert_eq!(verified_at(&entry.id), None);

    clock.advance(5_000);
    let refused = ws.update_value_entry(
        &Actor::Human,
        &entry.id,
        ValueEntryPatch { certainty: Some("verified".into()), ..Default::default() },
    );
    assert_eq!(refused.unwrap_err().field(), Some("evidence"));

    let verified = ws
        .update_value_entry(
            &Actor::Human,
            &entry.id,
            ValueEntryPatch {
                certainty: Some("verified".into()),
                evidence: Some("Invoice 2026-114".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(verified.certainty, Certainty::Verified);
    assert_eq!(verified_at(&entry.id), Some(T0 + 5_000));

    let projected = ws
        .update_value_entry(
            &Actor::Human,
            &entry.id,
            ValueEntryPatch { certainty: Some("projected".into()), ..Default::default() },
        )
        .unwrap();
    assert_eq!(projected.certainty, Certainty::Projected);
    assert_eq!(verified_at(&entry.id), None);

    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 10).unwrap().items;
    let changes = events.iter().filter(|e| e.event_type == "value.certainty_changed").count();
    assert_eq!(changes, 2);

    ws.delete_value_entry(&Actor::Human, &entry.id).unwrap();
    assert_eq!(code(ws.delete_value_entry(&Actor::Human, &entry.id)), "not_found");
}

#[test]
fn the_value_summary_keeps_projected_and_verified_apart() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    ws.create_value_entry(&Actor::Human, savings(&p, "Projected", 10_000)).unwrap();
    ws.create_value_entry(
        &Actor::Human,
        ValueEntryInput {
            certainty: "verified".into(),
            evidence: Some("Signed-off budget line".into()),
            ..savings(&p, "Verified", 2_500)
        },
    )
    .unwrap();
    ws.create_value_entry(
        &Actor::Human,
        ValueEntryInput {
            cadence: Some("monthly".into()),
            period_start: Some("2026-01-01".into()),
            ..savings(&p, "Monthly", 100)
        },
    )
    .unwrap();

    let report = ws.get_value_summary(&Actor::Human, Some(&p), "2026-01-01", "2026-12-31").unwrap();
    assert_eq!(report.entry_count, 3);
    let usd = &report.summary.by_currency["USD"];
    assert_eq!(usd.savings.projected, 10_000 + 12 * 100);
    assert_eq!(usd.savings.verified, 2_500);

    let err = ws.get_value_summary(&Actor::Human, None, "2026-13-01", "2026-12-31").unwrap_err();
    assert_eq!(err.field(), Some("period"));
}
