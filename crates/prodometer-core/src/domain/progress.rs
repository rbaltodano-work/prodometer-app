//! Project progress.
//!
//! A progress figure is always returned together with how it was produced. The share of
//! tasks done is never offered as an estimate of how complete the project is unless the
//! user chose that method, and even then the basis text says what it measures.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ProgressMethod {
    /// A percentage the user typed in.
    Manual,
    /// Weighted share of completed milestones.
    Milestones,
    /// Share of the project's current tasks that are done.
    Tasks,
}

impl ProgressMethod {
    pub const ALL: [ProgressMethod; 3] = [Self::Manual, Self::Milestones, Self::Tasks];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Milestones => "milestones",
            Self::Tasks => "tasks",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|m| m.as_str() == text)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MilestoneFact {
    pub weight: u32,
    pub completed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ProgressInputs {
    pub manual_percent: Option<u8>,
    pub milestones: Vec<MilestoneFact>,
    pub tasks_total: u32,
    pub tasks_done: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// `None` when the chosen method has nothing to measure yet.
    pub percent: Option<u8>,
    pub method: ProgressMethod,
    /// Plain-language statement of what the figure measures, shown next to it.
    pub basis: String,
}

pub fn compute(method: ProgressMethod, inputs: &ProgressInputs) -> Progress {
    match method {
        ProgressMethod::Manual => match inputs.manual_percent {
            Some(percent) => {
                Progress { percent: Some(percent.min(100)), method, basis: "Entered manually".to_owned() }
            }
            None => Progress { percent: None, method, basis: "No progress entered yet".to_owned() },
        },
        ProgressMethod::Milestones => {
            let total: u64 = inputs.milestones.iter().map(|m| u64::from(m.weight)).sum();
            if total == 0 {
                return Progress { percent: None, method, basis: "No milestones defined yet".to_owned() };
            }
            let done: u64 =
                inputs.milestones.iter().filter(|m| m.completed).map(|m| u64::from(m.weight)).sum();
            let completed = inputs.milestones.iter().filter(|m| m.completed).count();
            let weighted = inputs.milestones.iter().any(|m| m.weight != 1);
            Progress {
                percent: Some(ratio_percent(done, total)),
                method,
                basis: format!(
                    "{completed} of {} milestones complete{}",
                    inputs.milestones.len(),
                    if weighted { ", weighted" } else { "" }
                ),
            }
        }
        ProgressMethod::Tasks => {
            if inputs.tasks_total == 0 {
                return Progress { percent: None, method, basis: "No tasks yet".to_owned() };
            }
            let done = inputs.tasks_done.min(inputs.tasks_total);
            Progress {
                percent: Some(ratio_percent(u64::from(done), u64::from(inputs.tasks_total))),
                method,
                basis: format!(
                    "{done} of {} current tasks done; not an estimate of total project completion",
                    inputs.tasks_total
                ),
            }
        }
    }
}

/// Rounds down, so a project reads 100% only when everything counted is complete.
fn ratio_percent(done: u64, total: u64) -> u8 {
    debug_assert!(total > 0);
    let percent = done.min(total) * 100 / total;
    u8::try_from(percent).unwrap_or(100)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn milestones(facts: &[(u32, bool)]) -> ProgressInputs {
        ProgressInputs {
            milestones: facts
                .iter()
                .map(|&(weight, completed)| MilestoneFact { weight, completed })
                .collect(),
            ..ProgressInputs::default()
        }
    }

    #[test]
    fn manual_progress_is_reported_as_entered() {
        let inputs =
            ProgressInputs { manual_percent: Some(40), tasks_total: 10, tasks_done: 9, ..Default::default() };
        let p = compute(ProgressMethod::Manual, &inputs);
        assert_eq!((p.percent, p.basis.as_str()), (Some(40), "Entered manually"));
        assert_eq!(compute(ProgressMethod::Manual, &ProgressInputs::default()).percent, None);
    }

    #[test]
    fn milestone_progress_respects_weights() {
        let p = compute(ProgressMethod::Milestones, &milestones(&[(1, true), (3, false)]));
        assert_eq!(p.percent, Some(25));
        assert_eq!(p.basis, "1 of 2 milestones complete, weighted");
        let even = compute(ProgressMethod::Milestones, &milestones(&[(1, true), (1, true), (1, false)]));
        assert_eq!(even.percent, Some(66));
        assert_eq!(even.basis, "2 of 3 milestones complete");
        assert_eq!(compute(ProgressMethod::Milestones, &milestones(&[])).percent, None);
    }

    #[test]
    fn task_progress_says_what_it_is_not() {
        let inputs = ProgressInputs { tasks_total: 8, tasks_done: 2, ..Default::default() };
        let p = compute(ProgressMethod::Tasks, &inputs);
        assert_eq!(p.percent, Some(25));
        assert!(p.basis.contains("not an estimate of total project completion"));
        assert_eq!(compute(ProgressMethod::Tasks, &ProgressInputs::default()).percent, None);
    }

    #[test]
    fn nearly_done_never_rounds_up_to_complete() {
        let inputs = ProgressInputs { tasks_total: 200, tasks_done: 199, ..Default::default() };
        assert_eq!(compute(ProgressMethod::Tasks, &inputs).percent, Some(99));
        let all = ProgressInputs { tasks_total: 200, tasks_done: 200, ..Default::default() };
        assert_eq!(compute(ProgressMethod::Tasks, &all).percent, Some(100));
    }

    #[test]
    fn method_names_round_trip() {
        for method in ProgressMethod::ALL {
            assert_eq!(ProgressMethod::parse(method.as_str()), Some(method));
        }
    }
}
