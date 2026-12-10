//! Business value entries and their totals. Only the person at the desktop application
//! works with these (`domain::value::check_access`). The arithmetic is in `domain::value`;
//! projected and verified figures are never added together.

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::projects::load_project;
use super::records::{ValueEntry, ValueEntryInput, ValueEntryPatch, ValueReport};
use super::workspace::{parse_column, Event, WorkspaceService};
use crate::domain::date::Date;
use crate::domain::input;
use crate::domain::value::{
    self as rules, check_access, Cadence, Certainty, EntryFacts, Horizon, ValueCategory,
};
use crate::domain::Actor;

impl WorkspaceService {
    /// A project's entries, oldest first.
    pub fn list_value_entries(&self, actor: &Actor, project_id: &str) -> ServiceResult<Vec<ValueEntry>> {
        check_access(actor)?;
        load_project(self.conn(), project_id)?
            .ok_or_else(|| ServiceError::not_found("Project not found."))?;
        let mut stmt =
            self.conn().prepare("SELECT * FROM value_entry WHERE project_id = ?1 ORDER BY created_at, id")?;
        let entries = stmt.query_map([project_id], entry_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(entries)
    }

    pub fn create_value_entry(&self, actor: &Actor, input: ValueEntryInput) -> ServiceResult<ValueEntry> {
        check_access(actor)?;
        let now = self.now();
        let blank = ValueEntry {
            id: new_id(),
            project_id: input.project_id.clone(),
            category: ValueCategory::Savings,
            certainty: Certainty::Projected,
            label: String::new(),
            amount_minor: None,
            currency: "USD".to_owned(),
            hours_hundredths: None,
            cadence: Cadence::OneTime,
            escalation_bps: 0,
            period_start: None,
            period_end: None,
            assumptions: String::new(),
            source: String::new(),
            evidence: String::new(),
            created_at: now,
            updated_at: now,
        };
        let patch = ValueEntryPatch {
            category: Some(input.category),
            certainty: Some(input.certainty),
            label: Some(input.label),
            amount_minor: Some(input.amount_minor),
            currency: input.currency,
            hours_hundredths: Some(input.hours_hundredths),
            cadence: input.cadence,
            escalation_bps: input.escalation_bps,
            period_start: Some(input.period_start),
            period_end: Some(input.period_end),
            assumptions: input.assumptions,
            source: input.source,
            evidence: input.evidence,
        };
        let entry = apply(blank, patch, now)?;
        self.write(|tx| {
            load_project(tx, &entry.project_id)?
                .ok_or_else(|| ServiceError::not_found("Project not found."))?;
            tx.execute(
                "INSERT INTO value_entry (id, project_id, category, certainty, label, amount_minor, currency,
                                          hours_hundredths, cadence, escalation_bps, period_start, period_end,
                                          assumptions, source, evidence, verified_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17)",
                params![
                    entry.id,
                    entry.project_id,
                    entry.category.as_str(),
                    entry.certainty.as_str(),
                    entry.label,
                    entry.amount_minor,
                    entry.currency,
                    entry.hours_hundredths,
                    entry.cadence.as_str(),
                    entry.escalation_bps,
                    entry.period_start,
                    entry.period_end,
                    entry.assumptions,
                    entry.source,
                    entry.evidence,
                    (entry.certainty == Certainty::Verified).then_some(now),
                    now,
                ],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "value.recorded",
                    project_id: Some(&entry.project_id),
                    entity: Some(("value_entry", &entry.id)),
                    description: format!(
                        "Recorded {} value entry: {}",
                        entry.certainty.as_str(),
                        entry.label
                    ),
                },
            )?;
            load_entry(tx, &entry.id)
        })
    }

    /// Changes an entry. Marking it verified records when; marking it projected again
    /// clears that, and the change of certainty is recorded in the history.
    pub fn update_value_entry(
        &self,
        actor: &Actor,
        id: &str,
        patch: ValueEntryPatch,
    ) -> ServiceResult<ValueEntry> {
        check_access(actor)?;
        self.write(|tx| {
            let existing = load_entry(tx, id)?;
            let now = self.now();
            let entry = apply(existing.clone(), patch, now)?;
            tx.execute(
                "UPDATE value_entry SET category = ?2, certainty = ?3, label = ?4, amount_minor = ?5, currency = ?6,
                        hours_hundredths = ?7, cadence = ?8, escalation_bps = ?9, period_start = ?10,
                        period_end = ?11, assumptions = ?12, source = ?13, evidence = ?14,
                        verified_at = CASE WHEN ?3 = 'verified' THEN coalesce(verified_at, ?15) END,
                        updated_at = ?15
                 WHERE id = ?1",
                params![
                    id,
                    entry.category.as_str(),
                    entry.certainty.as_str(),
                    entry.label,
                    entry.amount_minor,
                    entry.currency,
                    entry.hours_hundredths,
                    entry.cadence.as_str(),
                    entry.escalation_bps,
                    entry.period_start,
                    entry.period_end,
                    entry.assumptions,
                    entry.source,
                    entry.evidence,
                    now,
                ],
            )?;
            if existing.certainty != entry.certainty {
                self.log(
                    tx,
                    actor,
                    Event {
                        event_type: "value.certainty_changed",
                        project_id: Some(&entry.project_id),
                        entity: Some(("value_entry", id)),
                        description: format!("\"{}\" marked {}", entry.label, entry.certainty.as_str()),
                    },
                )?;
            }
            load_entry(tx, id)
        })
    }

    pub fn delete_value_entry(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        check_access(actor)?;
        self.write(|tx| {
            if tx.execute("DELETE FROM value_entry WHERE id = ?1", [id])? == 0 {
                return Err(ServiceError::not_found("Value entry not found."));
            }
            Ok(())
        })
    }

    /// Totals over `start`..=`end`. With a project, that project's entries; without, every
    /// project's except archived ones.
    pub fn get_value_summary(
        &self,
        actor: &Actor,
        project_id: Option<&str>,
        start: &str,
        end: &str,
    ) -> ServiceResult<ValueReport> {
        check_access(actor)?;
        let invalid =
            || ServiceError::InvalidInput { field: "period", reason: "The period needs valid dates.".into() };
        let horizon = Horizon {
            start: Date::parse(start).ok_or_else(invalid)?,
            end: Date::parse(end).ok_or_else(invalid)?,
        };
        let entries = value_entries_for(self.conn(), project_id)?;
        let facts = entries.iter().map(facts_of).collect::<Vec<_>>();
        Ok(ValueReport {
            start: horizon.start.to_string(),
            end: horizon.end.to_string(),
            summary: rules::summarize(&facts, horizon),
            entry_count: entries.len(),
        })
    }
}

/// The entries a summary covers: one project's, or every project's but archived ones.
pub(super) fn value_entries_for(
    conn: &Connection,
    project_id: Option<&str>,
) -> ServiceResult<Vec<ValueEntry>> {
    let mut stmt = conn.prepare(
        "SELECT v.* FROM value_entry v JOIN project p ON p.id = v.project_id
         WHERE (?1 IS NOT NULL AND v.project_id = ?1) OR (?1 IS NULL AND p.status <> 'archived')
         ORDER BY v.created_at, v.id",
    )?;
    let entries = stmt.query_map([project_id], entry_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(entries)
}

pub(super) fn facts_of(entry: &ValueEntry) -> rules::ValueEntry {
    rules::ValueEntry {
        category: entry.category,
        certainty: entry.certainty,
        amount_minor: entry.amount_minor,
        currency: entry.currency.clone(),
        hours_hundredths: entry.hours_hundredths,
        cadence: entry.cadence,
        escalation_bps: entry.escalation_bps,
        period_start: entry.period_start.as_deref().and_then(Date::parse),
        period_end: entry.period_end.as_deref().and_then(Date::parse),
    }
}

/// Applies a patch to an entry and checks the result against the domain rule.
fn apply(mut entry: ValueEntry, patch: ValueEntryPatch, now: i64) -> ServiceResult<ValueEntry> {
    if let Some(category) = patch.category {
        entry.category = input::one_of("category", &category, ValueCategory::parse)?;
    }
    if let Some(certainty) = patch.certainty {
        entry.certainty = input::one_of("certainty", &certainty, Certainty::parse)?;
    }
    if let Some(label) = patch.label {
        entry.label = label.trim().to_owned();
    }
    if let Some(amount) = patch.amount_minor {
        entry.amount_minor = amount;
    }
    if let Some(currency) = patch.currency {
        entry.currency = currency.trim().to_ascii_uppercase();
    }
    if let Some(hours) = patch.hours_hundredths {
        entry.hours_hundredths = hours;
    }
    if let Some(cadence) = patch.cadence {
        entry.cadence = input::one_of("cadence", &cadence, Cadence::parse)?;
    }
    let escalation = patch.escalation_bps.unwrap_or(i64::from(entry.escalation_bps));
    if let Some(start) = patch.period_start {
        entry.period_start =
            input::optional_date("periodStart", "Period start", start.as_deref())?.map(|d| d.to_string());
    }
    if let Some(end) = patch.period_end {
        entry.period_end =
            input::optional_date("periodEnd", "Period end", end.as_deref())?.map(|d| d.to_string());
    }
    if let Some(assumptions) = patch.assumptions {
        entry.assumptions = assumptions.trim().to_owned();
    }
    if let Some(source) = patch.source {
        entry.source = source.trim().to_owned();
    }
    if let Some(evidence) = patch.evidence {
        entry.evidence = evidence.trim().to_owned();
    }
    rules::check_entry(&EntryFacts {
        category: entry.category,
        certainty: entry.certainty,
        label: &entry.label,
        amount_minor: entry.amount_minor,
        currency: &entry.currency,
        hours_hundredths: entry.hours_hundredths,
        escalation_bps: escalation,
        period_start: entry.period_start.as_deref().and_then(Date::parse),
        period_end: entry.period_end.as_deref().and_then(Date::parse),
        evidence: &entry.evidence,
    })?;
    // check_entry has confirmed the range, so this cannot fail.
    entry.escalation_bps = i32::try_from(escalation).unwrap_or_default();
    entry.updated_at = now;
    Ok(entry)
}

fn load_entry(conn: &Connection, id: &str) -> ServiceResult<ValueEntry> {
    conn.query_row("SELECT * FROM value_entry WHERE id = ?1", [id], entry_from_row)
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Value entry not found."))
}

fn entry_from_row(row: &Row<'_>) -> rusqlite::Result<ValueEntry> {
    Ok(ValueEntry {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        category: parse_column(row, "category", ValueCategory::parse)?,
        certainty: parse_column(row, "certainty", Certainty::parse)?,
        label: row.get("label")?,
        amount_minor: row.get("amount_minor")?,
        currency: row.get("currency")?,
        hours_hundredths: row.get("hours_hundredths")?,
        cadence: parse_column(row, "cadence", Cadence::parse)?,
        escalation_bps: row.get("escalation_bps")?,
        period_start: row.get("period_start")?,
        period_end: row.get("period_end")?,
        assumptions: row.get("assumptions")?,
        source: row.get("source")?,
        evidence: row.get("evidence")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}
