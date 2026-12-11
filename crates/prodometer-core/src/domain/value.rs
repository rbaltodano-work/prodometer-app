//! Business value arithmetic.
//!
//! Everything here is integer arithmetic on amounts the user entered. Nothing is estimated
//! or inferred. Projected and verified figures are kept in separate buckets and no function
//! adds one to the other. What a vendor would have charged is reported as a reference
//! figure and is never counted as money saved.

use std::collections::BTreeMap;

use super::actor::Actor;
use super::date::Date;
use super::error::RuleViolation;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ValueCategory {
    /// A quote or list price for buying instead of building. Reference only.
    VendorQuote,
    /// A vendor's recurring fee for the bought alternative. Reference only.
    RecurringVendorCost,
    ImplementationCost,
    InternalMaintenanceCost,
    ActualInternalExpense,
    CostAvoidance,
    Savings,
    Revenue,
    HoursSaved,
    /// A qualitative improvement with no amount attached.
    OperationalImprovement,
}

impl ValueCategory {
    pub const ALL: [ValueCategory; 10] = [
        Self::VendorQuote,
        Self::RecurringVendorCost,
        Self::ImplementationCost,
        Self::InternalMaintenanceCost,
        Self::ActualInternalExpense,
        Self::CostAvoidance,
        Self::Savings,
        Self::Revenue,
        Self::HoursSaved,
        Self::OperationalImprovement,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::VendorQuote => "vendor_quote",
            Self::RecurringVendorCost => "recurring_vendor_cost",
            Self::ImplementationCost => "implementation_cost",
            Self::InternalMaintenanceCost => "internal_maintenance_cost",
            Self::ActualInternalExpense => "actual_internal_expense",
            Self::CostAvoidance => "cost_avoidance",
            Self::Savings => "savings",
            Self::Revenue => "revenue",
            Self::HoursSaved => "hours_saved",
            Self::OperationalImprovement => "operational_improvement",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.as_str() == text)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Certainty {
    Projected,
    Verified,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Cadence {
    OneTime,
    Monthly,
    Annual,
}

impl Certainty {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Projected => "projected",
            Self::Verified => "verified",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Self::Projected, Self::Verified].into_iter().find(|c| c.as_str() == text)
    }
}

impl Cadence {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OneTime => "one_time",
            Self::Monthly => "monthly",
            Self::Annual => "annual",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Self::OneTime, Self::Monthly, Self::Annual].into_iter().find(|c| c.as_str() == text)
    }
}

/// Reading or recording business value. Agents have no tool for it (docs/mcp-tools.md).
pub fn check_access(actor: &Actor) -> Result<(), RuleViolation> {
    actor.require_human("working with business value")
}

/// One value entry as it would be saved, for [`check_entry`].
#[derive(Debug, Clone, Copy)]
pub struct EntryFacts<'a> {
    pub category: ValueCategory,
    pub certainty: Certainty,
    pub label: &'a str,
    pub amount_minor: Option<i64>,
    pub currency: &'a str,
    pub hours_hundredths: Option<i64>,
    pub escalation_bps: i64,
    pub period_start: Option<Date>,
    pub period_end: Option<Date>,
    pub evidence: &'a str,
}

/// Whether an entry may be saved. The schema repeats these checks; this names the field.
pub fn check_entry(entry: &EntryFacts<'_>) -> Result<(), RuleViolation> {
    let invalid = RuleViolation::invalid_input;
    if entry.label.trim().is_empty() {
        return Err(invalid("label", "Label is required."));
    }
    if entry.currency.len() != 3 || !entry.currency.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err(invalid("currency", "Currency is a three-letter code such as USD."));
    }
    if entry.amount_minor.is_some_and(|a| a < 0) {
        return Err(invalid("amountMinor", "Amount must be zero or more."));
    }
    if entry.hours_hundredths.is_some_and(|h| h < 0) {
        return Err(invalid("hoursHundredths", "Hours must be zero or more."));
    }
    match entry.category {
        ValueCategory::HoursSaved => {
            if entry.hours_hundredths.is_none() {
                return Err(invalid("hoursHundredths", "Enter the hours saved."));
            }
        }
        other => {
            if entry.hours_hundredths.is_some() {
                return Err(invalid("hoursHundredths", "Hours apply only to \"hours saved\" entries."));
            }
            if other != ValueCategory::OperationalImprovement && entry.amount_minor.is_none() {
                return Err(invalid("amountMinor", "Enter an amount."));
            }
        }
    }
    if !(-10_000..=100_000).contains(&entry.escalation_bps) {
        return Err(invalid("escalationBps", "Escalation must be between -100% and 1000% a year."));
    }
    if let (Some(start), Some(end)) = (entry.period_start, entry.period_end) {
        if start > end {
            return Err(invalid("periodEnd", "The period ends before it starts."));
        }
    }
    // A verified figure must say what verifies it.
    if entry.certainty == Certainty::Verified && entry.evidence.trim().is_empty() {
        return Err(invalid("evidence", "A verified figure needs evidence: say what confirms it."));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValueEntry {
    pub category: ValueCategory,
    pub certainty: Certainty,
    /// Minor units (cents). `None` for hours and qualitative entries.
    pub amount_minor: Option<i64>,
    pub currency: String,
    /// Hundredths of an hour per period, for [`ValueCategory::HoursSaved`].
    pub hours_hundredths: Option<i64>,
    pub cadence: Cadence,
    /// Yearly escalation in basis points; 300 is 3%. Applies to recurring amounts.
    pub escalation_bps: i32,
    pub period_start: Option<Date>,
    pub period_end: Option<Date>,
}

/// The reporting period, both ends inclusive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Horizon {
    pub start: Date,
    pub end: Date,
}

/// Months beyond this are not accrued, which bounds the work for an absurd horizon.
const MAX_MONTHS: u32 = 12 * 200;

fn round_half_up_div(numerator: i128, denominator: i128) -> i128 {
    debug_assert!(denominator > 0);
    (2 * numerator + denominator).div_euclid(2 * denominator)
}

fn clamp_i64(value: i128) -> i64 {
    i64::try_from(value).unwrap_or(if value < 0 { i64::MIN } else { i64::MAX })
}

/// Total of one amount over the horizon.
///
/// * One-time amounts count in full when their date (`period_start`) falls inside the
///   horizon, or when they have no date.
/// * Recurring amounts accrue per whole month, counted from the entry's start date (or the
///   horizon start when it has none), for each month that lies entirely inside both the
///   entry's period and the horizon. Partial months are not counted.
/// * Escalation compounds once per year from the entry's start, and each year's amount is
///   rounded to the minor unit, as a contract would state it.
pub fn total_over(
    amount: i64,
    cadence: Cadence,
    escalation_bps: i32,
    period_start: Option<Date>,
    period_end: Option<Date>,
    horizon: Horizon,
) -> i64 {
    if horizon.end < horizon.start {
        return 0;
    }
    if cadence == Cadence::OneTime {
        return match period_start {
            Some(date) if date < horizon.start || date > horizon.end => 0,
            _ => amount,
        };
    }

    let anchor = period_start.unwrap_or(horizon.start);
    let window_start = anchor.max(horizon.start);
    let last_day = period_end.map_or(horizon.end, |end| end.min(horizon.end));
    let Some(window_end_exclusive) = last_day.next_day() else {
        return 0;
    };
    if window_end_exclusive <= window_start {
        return 0;
    }

    let factor = 10_000 + i128::from(escalation_bps.max(-10_000));
    let mut yearly_amount = i128::from(amount);
    let mut total: i128 = 0;
    let mut months_this_year: i128 = 0;

    for month_index in 0..MAX_MONTHS {
        if month_index > 0 && month_index % 12 == 0 {
            total += year_total(yearly_amount, months_this_year, cadence);
            months_this_year = 0;
            // Kept within i64 so the next multiplication cannot overflow i128.
            yearly_amount = i128::from(clamp_i64(round_half_up_div(yearly_amount * factor, 10_000)));
        }
        let (Some(month_start), Some(month_end_exclusive)) =
            (anchor.plus_months(month_index), anchor.plus_months(month_index + 1))
        else {
            break;
        };
        if month_start >= window_end_exclusive {
            break;
        }
        if month_start >= window_start && month_end_exclusive <= window_end_exclusive {
            months_this_year += 1;
        }
    }
    total += year_total(yearly_amount, months_this_year, cadence);
    clamp_i64(total)
}

fn year_total(amount: i128, months: i128, cadence: Cadence) -> i128 {
    match cadence {
        Cadence::Monthly => amount * months,
        Cadence::Annual => round_half_up_div(amount * months, 12),
        Cadence::OneTime => 0,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ByCertainty {
    pub projected: i64,
    pub verified: i64,
}

impl ByCertainty {
    fn add(&mut self, certainty: Certainty, amount: i64) {
        let bucket = match certainty {
            Certainty::Projected => &mut self.projected,
            Certainty::Verified => &mut self.verified,
        };
        *bucket = bucket.saturating_add(amount);
    }
}

/// Totals for one currency over the horizon. Amounts in different currencies are never
/// combined.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct CurrencySummary {
    pub savings: ByCertainty,
    pub cost_avoidance: ByCertainty,
    pub revenue: ByCertainty,
    /// Implementation, maintenance and actual internal expenses.
    pub costs: ByCertainty,
    /// What the bought alternative would cost. Shown for comparison; not a saving.
    pub vendor_reference: i64,
}

impl CurrencySummary {
    pub fn projected_benefit(&self) -> i64 {
        self.savings
            .projected
            .saturating_add(self.cost_avoidance.projected)
            .saturating_add(self.revenue.projected)
    }

    pub fn verified_benefit(&self) -> i64 {
        self.savings
            .verified
            .saturating_add(self.cost_avoidance.verified)
            .saturating_add(self.revenue.verified)
    }

    /// Projected benefit less projected cost. Contains no verified figure.
    pub fn projected_net(&self) -> i64 {
        self.projected_benefit().saturating_sub(self.costs.projected)
    }

    /// Verified benefit less verified cost. Contains no projected figure.
    pub fn verified_net(&self) -> i64 {
        self.verified_benefit().saturating_sub(self.costs.verified)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ValueSummary {
    pub by_currency: BTreeMap<String, CurrencySummary>,
    /// Hundredths of an hour.
    pub hours_saved: ByCertainty,
    pub operational_improvements: usize,
}

pub fn summarize(entries: &[ValueEntry], horizon: Horizon) -> ValueSummary {
    let mut summary = ValueSummary::default();
    for entry in entries {
        let total = |amount: i64| {
            total_over(
                amount,
                entry.cadence,
                entry.escalation_bps,
                entry.period_start,
                entry.period_end,
                horizon,
            )
        };
        match entry.category {
            ValueCategory::OperationalImprovement => {
                summary.operational_improvements += 1;
                continue;
            }
            ValueCategory::HoursSaved => {
                if let Some(hours) = entry.hours_hundredths {
                    summary.hours_saved.add(entry.certainty, total(hours));
                }
                continue;
            }
            _ => {}
        }
        let Some(amount) = entry.amount_minor else { continue };
        let amount = total(amount);
        let bucket = summary.by_currency.entry(entry.currency.clone()).or_default();
        match entry.category {
            ValueCategory::VendorQuote | ValueCategory::RecurringVendorCost => {
                bucket.vendor_reference = bucket.vendor_reference.saturating_add(amount);
            }
            ValueCategory::ImplementationCost
            | ValueCategory::InternalMaintenanceCost
            | ValueCategory::ActualInternalExpense => bucket.costs.add(entry.certainty, amount),
            ValueCategory::CostAvoidance => bucket.cost_avoidance.add(entry.certainty, amount),
            ValueCategory::Savings => bucket.savings.add(entry.certainty, amount),
            ValueCategory::Revenue => bucket.revenue.add(entry.certainty, amount),
            ValueCategory::HoursSaved | ValueCategory::OperationalImprovement => {}
        }
    }
    summary
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Date {
        Date::parse(text).unwrap()
    }

    fn horizon(start: &str, end: &str) -> Horizon {
        Horizon { start: d(start), end: d(end) }
    }

    fn year_2027() -> Horizon {
        horizon("2027-01-01", "2027-12-31")
    }

    fn entry(category: ValueCategory, certainty: Certainty, amount: i64, cadence: Cadence) -> ValueEntry {
        ValueEntry {
            category,
            certainty,
            amount_minor: Some(amount),
            currency: "USD".into(),
            hours_hundredths: None,
            cadence,
            escalation_bps: 0,
            period_start: None,
            period_end: None,
        }
    }

    #[test]
    fn one_time_amounts_count_once_when_dated_inside_the_horizon() {
        let total =
            |start: Option<&str>| total_over(50_000, Cadence::OneTime, 0, start.map(d), None, year_2027());
        assert_eq!(total(None), 50_000);
        assert_eq!(total(Some("2027-06-30")), 50_000);
        assert_eq!(total(Some("2026-12-31")), 0);
        assert_eq!(total(Some("2028-01-01")), 0);
    }

    #[test]
    fn monthly_amounts_accrue_per_whole_month() {
        assert_eq!(total_over(1_000, Cadence::Monthly, 0, None, None, year_2027()), 12_000);
        // Starts mid-year on the first: July to December is six months.
        assert_eq!(total_over(1_000, Cadence::Monthly, 0, Some(d("2027-07-01")), None, year_2027()), 6_000);
        // Starts on the 15th: 15 Dec to 15 Jan falls outside the year, leaving five whole months.
        assert_eq!(total_over(1_000, Cadence::Monthly, 0, Some(d("2027-07-15")), None, year_2027()), 5_000);
        // Ends early.
        assert_eq!(total_over(1_000, Cadence::Monthly, 0, None, Some(d("2027-03-31")), year_2027()), 3_000);
        // Entirely outside.
        assert_eq!(total_over(1_000, Cadence::Monthly, 0, Some(d("2028-01-01")), None, year_2027()), 0);
        assert_eq!(total_over(1_000, Cadence::Monthly, 0, None, Some(d("2026-06-30")), year_2027()), 0);
    }

    #[test]
    fn annual_amounts_are_prorated_by_whole_months() {
        assert_eq!(total_over(120_000, Cadence::Annual, 0, None, None, year_2027()), 120_000);
        assert_eq!(total_over(120_000, Cadence::Annual, 0, Some(d("2027-10-01")), None, year_2027()), 30_000);
        // 100.00 a year over five months is 41.67, rounded half up.
        assert_eq!(total_over(10_000, Cadence::Annual, 0, None, Some(d("2027-05-31")), year_2027()), 4_167);
    }

    #[test]
    fn escalation_compounds_yearly_from_the_entry_start() {
        let three_years = horizon("2027-01-01", "2029-12-31");
        // 100,000.00 a year at 3%: 100,000 + 103,000 + 106,090.
        assert_eq!(total_over(10_000_000, Cadence::Annual, 300, None, None, three_years), 30_909_000);
        // The second year alone, for an entry that began a year before the horizon.
        assert_eq!(
            total_over(10_000_000, Cadence::Annual, 300, Some(d("2026-01-01")), None, year_2027()),
            10_300_000
        );
        // Monthly 1,000.00 at 10%: twelve months at 1,000 then twelve at 1,100.
        let two_years = horizon("2027-01-01", "2028-12-31");
        assert_eq!(total_over(100_000, Cadence::Monthly, 1_000, None, None, two_years), 2_520_000);
    }

    #[test]
    fn a_reversed_horizon_yields_nothing() {
        assert_eq!(
            total_over(1_000, Cadence::Monthly, 0, None, None, horizon("2027-12-31", "2027-01-01")),
            0
        );
    }

    #[test]
    fn projected_and_verified_figures_stay_apart() {
        let entries = vec![
            entry(ValueCategory::CostAvoidance, Certainty::Projected, 9_000_000, Cadence::OneTime),
            entry(ValueCategory::Savings, Certainty::Verified, 1_200_000, Cadence::OneTime),
            entry(ValueCategory::ImplementationCost, Certainty::Projected, 2_000_000, Cadence::OneTime),
            entry(ValueCategory::ActualInternalExpense, Certainty::Verified, 500_000, Cadence::OneTime),
        ];
        let summary = summarize(&entries, year_2027());
        let usd = summary.by_currency["USD"];
        assert_eq!(usd.projected_benefit(), 9_000_000);
        assert_eq!(usd.verified_benefit(), 1_200_000);
        assert_eq!(usd.projected_net(), 7_000_000);
        assert_eq!(usd.verified_net(), 700_000);
    }

    #[test]
    fn a_vendor_quote_is_a_reference_not_a_saving() {
        let entries = vec![
            entry(ValueCategory::VendorQuote, Certainty::Projected, 25_000_000, Cadence::OneTime),
            entry(ValueCategory::RecurringVendorCost, Certainty::Projected, 100_000, Cadence::Monthly),
        ];
        let usd = summarize(&entries, year_2027()).by_currency["USD"];
        assert_eq!(usd.vendor_reference, 25_000_000 + 1_200_000);
        assert_eq!(usd.projected_benefit(), 0);
        assert_eq!(usd.verified_benefit(), 0);
        assert_eq!(usd.projected_net(), 0);
    }

    #[test]
    fn currencies_are_never_combined() {
        let mut cad = entry(ValueCategory::Savings, Certainty::Verified, 300, Cadence::OneTime);
        cad.currency = "CAD".into();
        let entries = vec![entry(ValueCategory::Savings, Certainty::Verified, 100, Cadence::OneTime), cad];
        let summary = summarize(&entries, year_2027());
        assert_eq!(summary.by_currency["USD"].savings.verified, 100);
        assert_eq!(summary.by_currency["CAD"].savings.verified, 300);
    }

    #[test]
    fn hours_and_qualitative_entries_are_counted_separately_from_money() {
        let mut hours = entry(ValueCategory::HoursSaved, Certainty::Projected, 0, Cadence::Monthly);
        hours.amount_minor = None;
        hours.hours_hundredths = Some(1_250);
        let mut improvement =
            entry(ValueCategory::OperationalImprovement, Certainty::Projected, 0, Cadence::OneTime);
        improvement.amount_minor = None;
        let summary = summarize(&[hours, improvement], year_2027());
        assert_eq!(summary.hours_saved, ByCertainty { projected: 15_000, verified: 0 });
        assert_eq!(summary.operational_improvements, 1);
        assert!(summary.by_currency.is_empty());
    }

    #[test]
    fn category_names_round_trip() {
        for category in ValueCategory::ALL {
            assert_eq!(ValueCategory::parse(category.as_str()), Some(category));
        }
    }

    #[test]
    fn extreme_amounts_saturate_instead_of_overflowing() {
        let long = horizon("2000-01-01", "2199-12-31");
        assert_eq!(total_over(i64::MAX, Cadence::Monthly, 100_000, None, None, long), i64::MAX);
    }
}

#[cfg(test)]
mod entry_tests {
    use super::*;
    use crate::domain::actor::test_support::standard_agent;

    fn savings() -> EntryFacts<'static> {
        EntryFacts {
            category: ValueCategory::Savings,
            certainty: Certainty::Projected,
            label: "Retire the old print server",
            amount_minor: Some(120_000),
            currency: "USD",
            hours_hundredths: None,
            escalation_bps: 0,
            period_start: None,
            period_end: None,
            evidence: "",
        }
    }

    fn field(entry: &EntryFacts<'_>) -> Option<&'static str> {
        match check_entry(entry) {
            Err(RuleViolation::InvalidInput { field, .. }) => Some(field),
            _ => None,
        }
    }

    #[test]
    fn a_complete_entry_passes() {
        assert!(check_entry(&savings()).is_ok());
        let hours = EntryFacts {
            category: ValueCategory::HoursSaved,
            amount_minor: None,
            hours_hundredths: Some(150),
            ..savings()
        };
        assert!(check_entry(&hours).is_ok());
        let qualitative =
            EntryFacts { category: ValueCategory::OperationalImprovement, amount_minor: None, ..savings() };
        assert!(check_entry(&qualitative).is_ok());
    }

    #[test]
    fn each_mistake_names_its_field() {
        assert_eq!(field(&EntryFacts { label: "  ", ..savings() }), Some("label"));
        assert_eq!(field(&EntryFacts { currency: "usd", ..savings() }), Some("currency"));
        assert_eq!(field(&EntryFacts { amount_minor: Some(-1), ..savings() }), Some("amountMinor"));
        assert_eq!(field(&EntryFacts { amount_minor: None, ..savings() }), Some("amountMinor"));
        assert_eq!(field(&EntryFacts { hours_hundredths: Some(10), ..savings() }), Some("hoursHundredths"));
        assert_eq!(
            field(&EntryFacts { category: ValueCategory::HoursSaved, amount_minor: None, ..savings() }),
            Some("hoursHundredths")
        );
        assert_eq!(field(&EntryFacts { escalation_bps: 100_001, ..savings() }), Some("escalationBps"));
        let backwards = EntryFacts {
            period_start: Date::parse("2027-02-01"),
            period_end: Date::parse("2027-01-01"),
            ..savings()
        };
        assert_eq!(field(&backwards), Some("periodEnd"));
    }

    #[test]
    fn a_verified_figure_needs_evidence() {
        let verified = EntryFacts { certainty: Certainty::Verified, ..savings() };
        assert_eq!(field(&verified), Some("evidence"));
        assert!(check_entry(&EntryFacts { evidence: "Invoice 2027-014", ..verified }).is_ok());
    }

    #[test]
    fn names_round_trip_and_only_the_human_has_access() {
        for c in [Certainty::Projected, Certainty::Verified] {
            assert_eq!(Certainty::parse(c.as_str()), Some(c));
        }
        for c in [Cadence::OneTime, Cadence::Monthly, Cadence::Annual] {
            assert_eq!(Cadence::parse(c.as_str()), Some(c));
        }
        assert!(check_access(&Actor::Human).is_ok());
        assert!(check_access(&standard_agent("s1")).is_err());
    }
}
