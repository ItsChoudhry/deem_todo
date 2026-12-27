use crate::db::{CompletionRecord, RecurrenceType, TaskKind, TaskRecord};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use time::{Date, Duration, Month};

/// Parse a strict `YYYY-MM-DD` date string.
pub fn parse_date(raw: &str) -> Option<Date> {
    let parts: Vec<&str> = raw.trim().split('-').collect();
    if parts.len() != 3 || parts[0].len() != 4 || parts[1].len() != 2 || parts[2].len() != 2 {
        return None;
    }
    let year: i32 = parts[0].parse().ok()?;
    let month_num: u8 = parts[1].parse().ok()?;
    let day: u8 = parts[2].parse().ok()?;
    let month = Month::try_from(month_num).ok()?;
    Date::from_calendar_date(year, month, day).ok()
}

pub fn format_date(date: Date) -> String {
    format!(
        "{:04}-{:02}-{:02}",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

pub fn days_in_month(year: i32, month: u8) -> u8 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
            if leap { 29 } else { 28 }
        }
        _ => 30,
    }
}

pub fn is_calendar_scheduled(task: &TaskRecord, start: Date, date: Date) -> bool {
    if date < start {
        return false;
    }
    let Some(rec_type) = task.recurrence_type else {
        return false;
    };
    let wd = date.weekday().number_from_monday(); // 1=Mon..=7=Sun
    match rec_type {
        RecurrenceType::Daily => true,
        RecurrenceType::Weekdays => (1..=5).contains(&wd),
        RecurrenceType::SpecificDays => task
            .recurrence_days
            .as_ref()
            .is_some_and(|days| days.contains(&wd)),
        RecurrenceType::EveryNDays => {
            let interval = task.recurrence_interval.unwrap_or(1).max(1) as i64;
            let diff = (date - start).whole_days();
            diff >= 0 && diff % interval == 0
        }
        RecurrenceType::MonthlyDay => {
            let target = task.recurrence_month_day.unwrap_or(start.day()).clamp(1, 31);
            let clamped = target.min(days_in_month(date.year(), u8::from(date.month())));
            date.day() == clamped
        }
        RecurrenceType::AfterCompletion => false,
    }
}

/// Find the latest calendar-scheduled date strictly before `before_date` and >= `start`.
fn latest_calendar_due_before(task: &TaskRecord, start: Date, before_date: Date) -> Option<Date> {
    if before_date <= start {
        return None;
    }
    let max_lookback = 370i64;
    let earliest = (before_date - Duration::days(max_lookback)).max(start);
    let mut cursor = before_date - Duration::days(1);
    while cursor >= earliest {
        if is_calendar_scheduled(task, start, cursor) {
            return Some(cursor);
        }
        cursor -= Duration::days(1);
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DayPlacement {
    Done {
        completed_at: String,
    },
    Todo {
        rolled_over_from: Option<Date>,
        occurrence_date: Date,
    },
    Hidden,
}

pub fn evaluate_task_for_day(
    task: &TaskRecord,
    view_date: Date,
    logical_today: Date,
    completions: &HashMap<Date, String>,
    skips: &HashSet<Date>,
) -> DayPlacement {
    // 1. Anything ticked on view_date ALWAYS lives in view_date's Done column.
    if let Some(completed_at) = completions.get(&view_date) {
        return DayPlacement::Done {
            completed_at: completed_at.clone(),
        };
    }

    // 2. Archived tasks never show in To Do (past completions still show in Done/Logbook).
    if task.archived_at.is_some() {
        return DayPlacement::Hidden;
    }

    let Some(start) = parse_date(&task.scheduled_date) else {
        return DayPlacement::Hidden;
    };

    // 3. One-off task logic
    if task.kind == TaskKind::OneOff {
        // Already completed on some other day -> finished permanently.
        if !completions.is_empty() {
            return DayPlacement::Hidden;
        }
        if view_date == start {
            return DayPlacement::Todo {
                rolled_over_from: None,
                occurrence_date: start,
            };
        }
        if view_date == logical_today
            && start < logical_today
            && task.rollover_if_missed
            && !skips.contains(&start)
        {
            return DayPlacement::Todo {
                rolled_over_from: Some(start),
                occurrence_date: start,
            };
        }
        return DayPlacement::Hidden;
    }

    // 4. Repeating task logic
    if view_date < start {
        return DayPlacement::Hidden;
    }

    if task.recurrence_type == Some(RecurrenceType::AfterCompletion) {
        let interval = task.recurrence_interval.unwrap_or(1).max(1) as i64;
        let last_done = completions.keys().filter(|&&d| d < view_date).max().copied();
        let last_skip = skips.iter().filter(|&&d| d < view_date).max().copied();
        let anchor = match (last_done, last_skip) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        };
        let next_due = match anchor {
            Some(prev) => prev + Duration::days(interval),
            None => start,
        };
        if next_due == view_date {
            if skips.contains(&next_due) {
                return DayPlacement::Hidden;
            }
            return DayPlacement::Todo {
                rolled_over_from: None,
                occurrence_date: next_due,
            };
        }
        if view_date == logical_today
            && next_due < logical_today
            && task.rollover_if_missed
            && !skips.contains(&next_due)
        {
            return DayPlacement::Todo {
                rolled_over_from: Some(next_due),
                occurrence_date: next_due,
            };
        }
        return DayPlacement::Hidden;
    }

    // Calendar-anchored repeating tasks
    if is_calendar_scheduled(task, start, view_date) {
        if skips.contains(&view_date) {
            return DayPlacement::Hidden;
        }
        return DayPlacement::Todo {
            rolled_over_from: None,
            occurrence_date: view_date,
        };
    }

    // Optional rollover for non-daily repeating tasks when missed
    if view_date == logical_today
        && task.rollover_if_missed
        && task.recurrence_type != Some(RecurrenceType::Daily)
        && let Some(prev_due) = latest_calendar_due_before(task, start, logical_today)
    {
        let already_completed_this_cycle = completions
            .keys()
            .any(|&d| d >= prev_due && d < logical_today);
        if !already_completed_this_cycle && !skips.contains(&prev_due) {
            return DayPlacement::Todo {
                rolled_over_from: Some(prev_due),
                occurrence_date: prev_due,
            };
        }
    }

    DayPlacement::Hidden
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayTaskItem {
    pub id: String,
    pub title: String,
    pub notes: String,
    pub kind: TaskKind,
    pub scheduled_date: String,
    pub recurrence_type: Option<RecurrenceType>,
    pub recurrence_interval: Option<u32>,
    pub recurrence_days: Option<Vec<u8>>,
    pub recurrence_month_day: Option<u8>,
    pub rollover_if_missed: bool,
    pub sort_order: i64,
    pub archived_at: Option<String>,
    pub is_done: bool,
    pub completed_at: Option<String>,
    pub rolled_over_from: Option<String>,
    pub occurrence_date: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayBoardResponse {
    pub date: String,
    pub today: String,
    pub todo: Vec<DayTaskItem>,
    pub done: Vec<DayTaskItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekDaySummary {
    pub date: String,
    pub todo: Vec<DayTaskItem>,
    pub done: Vec<DayTaskItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekResponse {
    pub start: String,
    pub today: String,
    pub days: Vec<WeekDaySummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsistencyDot {
    pub date: String,
    /// "completed" | "missed" | "today_pending" | "not_scheduled"
    pub status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineSummary {
    pub task: TaskRecord,
    pub dots: Vec<ConsistencyDot>,
    pub completed_count: usize,
    pub scheduled_count: usize,
    pub last_completed_date: Option<String>,
    pub next_due_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogbookEntry {
    pub task_id: String,
    pub title: String,
    pub kind: TaskKind,
    pub recurrence_type: Option<RecurrenceType>,
    pub completed_date: String,
    pub completed_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogbookDayGroup {
    pub date: String,
    pub entries: Vec<LogbookEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryResponse {
    pub today: String,
    pub days: usize,
    pub routines: Vec<RoutineSummary>,
    pub logbook: Vec<LogbookDayGroup>,
}

fn index_completions(
    records: &[CompletionRecord],
) -> HashMap<String, HashMap<Date, String>> {
    let mut map: HashMap<String, HashMap<Date, String>> = HashMap::new();
    for rec in records {
        if let Some(d) = parse_date(&rec.completed_date) {
            map.entry(rec.task_id.clone())
                .or_default()
                .insert(d, rec.completed_at.clone());
        }
    }
    map
}

fn index_skips(raw: &HashMap<String, HashSet<String>>) -> HashMap<String, HashSet<Date>> {
    let mut out: HashMap<String, HashSet<Date>> = HashMap::new();
    for (task_id, dates) in raw {
        let parsed: HashSet<Date> = dates.iter().filter_map(|s| parse_date(s)).collect();
        out.insert(task_id.clone(), parsed);
    }
    out
}

fn to_day_item(
    task: &TaskRecord,
    is_done: bool,
    completed_at: Option<String>,
    rolled_over_from: Option<Date>,
    occurrence_date: Date,
) -> DayTaskItem {
    DayTaskItem {
        id: task.id.clone(),
        title: task.title.clone(),
        notes: task.notes.clone(),
        kind: task.kind,
        scheduled_date: task.scheduled_date.clone(),
        recurrence_type: task.recurrence_type,
        recurrence_interval: task.recurrence_interval,
        recurrence_days: task.recurrence_days.clone(),
        recurrence_month_day: task.recurrence_month_day,
        rollover_if_missed: task.rollover_if_missed,
        sort_order: task.sort_order,
        archived_at: task.archived_at.clone(),
        is_done,
        completed_at,
        rolled_over_from: rolled_over_from.map(format_date),
        occurrence_date: format_date(occurrence_date),
    }
}

pub fn build_day_board(
    tasks: &[TaskRecord],
    completions_list: &[CompletionRecord],
    skips_raw: &HashMap<String, HashSet<String>>,
    view_date: Date,
    logical_today: Date,
) -> DayBoardResponse {
    let comp_map = index_completions(completions_list);
    let skip_map = index_skips(skips_raw);
    let empty_comp = HashMap::new();
    let empty_skip = HashSet::new();

    let mut todo = Vec::new();
    let mut done = Vec::new();

    for task in tasks {
        let comps = comp_map.get(&task.id).unwrap_or(&empty_comp);
        let skips = skip_map.get(&task.id).unwrap_or(&empty_skip);
        match evaluate_task_for_day(task, view_date, logical_today, comps, skips) {
            DayPlacement::Done { completed_at } => {
                done.push(to_day_item(task, true, Some(completed_at), None, view_date));
            }
            DayPlacement::Todo {
                rolled_over_from,
                occurrence_date,
            } => {
                todo.push(to_day_item(
                    task,
                    false,
                    None,
                    rolled_over_from,
                    occurrence_date,
                ));
            }
            DayPlacement::Hidden => {}
        }
    }

    // Keep To Do in user sort order; show Done most-recently-completed first.
    todo.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then_with(|| a.id.cmp(&b.id)));
    done.sort_by(|a, b| {
        b.completed_at
            .cmp(&a.completed_at)
            .then_with(|| a.sort_order.cmp(&b.sort_order))
    });

    DayBoardResponse {
        date: format_date(view_date),
        today: format_date(logical_today),
        todo,
        done,
    }
}

pub fn build_week_response(
    tasks: &[TaskRecord],
    completions_list: &[CompletionRecord],
    skips_raw: &HashMap<String, HashSet<String>>,
    start_date: Date,
    logical_today: Date,
) -> WeekResponse {
    let mut days = Vec::with_capacity(7);
    for offset in 0..7 {
        let d = start_date + Duration::days(offset);
        let board = build_day_board(tasks, completions_list, skips_raw, d, logical_today);
        days.push(WeekDaySummary {
            date: board.date,
            todo: board.todo,
            done: board.done,
        });
    }
    WeekResponse {
        start: format_date(start_date),
        today: format_date(logical_today),
        days,
    }
}

fn next_due_date_for_routine(
    task: &TaskRecord,
    logical_today: Date,
    comps: &HashMap<Date, String>,
    skips: &HashSet<Date>,
) -> Option<String> {
    if task.archived_at.is_some() {
        return None;
    }
    let start = parse_date(&task.scheduled_date)?;
    if task.recurrence_type == Some(RecurrenceType::AfterCompletion) {
        let interval = task.recurrence_interval.unwrap_or(1).max(1) as i64;
        let last_done = comps.keys().max().copied();
        let last_skip = skips.iter().max().copied();
        let anchor = match (last_done, last_skip) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        };
        let next = match anchor {
            Some(prev) => prev + Duration::days(interval),
            None => start,
        };
        return Some(format_date(next));
    }

    // Look ahead from logical_today (or tomorrow if already completed today) up to 370 days
    let begin = if comps.contains_key(&logical_today) {
        logical_today + Duration::days(1)
    } else {
        logical_today
    };
    let mut cursor = begin.max(start);
    for _ in 0..370 {
        if is_calendar_scheduled(task, start, cursor) && !skips.contains(&cursor) {
            return Some(format_date(cursor));
        }
        cursor += Duration::days(1);
    }
    None
}

pub fn build_routine_summaries(
    tasks: &[TaskRecord],
    completions_list: &[CompletionRecord],
    skips_raw: &HashMap<String, HashSet<String>>,
    logical_today: Date,
    window_days: usize,
    include_archived: bool,
) -> Vec<RoutineSummary> {
    let window = window_days.clamp(7, 60);
    let comp_map = index_completions(completions_list);
    let skip_map = index_skips(skips_raw);
    let empty_comp = HashMap::new();
    let empty_skip = HashSet::new();

    let mut out = Vec::new();
    for task in tasks {
        if task.kind != TaskKind::Repeating {
            continue;
        }
        if !include_archived && task.archived_at.is_some() {
            continue;
        }
        let comps = comp_map.get(&task.id).unwrap_or(&empty_comp);
        let skips = skip_map.get(&task.id).unwrap_or(&empty_skip);
        let start = parse_date(&task.scheduled_date).unwrap_or(logical_today);

        let mut dots = Vec::with_capacity(window);
        let mut completed_count = 0usize;
        let mut scheduled_count = 0usize;

        for back in (0..window).rev() {
            let d = logical_today - Duration::days(back as i64);
            let status = if comps.contains_key(&d) {
                completed_count += 1;
                scheduled_count += 1;
                "completed"
            } else if task.recurrence_type == Some(RecurrenceType::AfterCompletion) {
                // For interval-after-completion chores, only completed days light up;
                // if due today, show today_pending.
                if d == logical_today {
                    match evaluate_task_for_day(task, d, logical_today, comps, skips) {
                        DayPlacement::Todo { .. } => "today_pending",
                        _ => "not_scheduled",
                    }
                } else {
                    "not_scheduled"
                }
            } else if is_calendar_scheduled(task, start, d) {
                scheduled_count += 1;
                if d == logical_today {
                    "today_pending"
                } else {
                    "missed"
                }
            } else {
                "not_scheduled"
            };
            dots.push(ConsistencyDot {
                date: format_date(d),
                status,
            });
        }

        let last_completed_date = comps.keys().max().copied().map(format_date);
        let next_due_date = next_due_date_for_routine(task, logical_today, comps, skips);

        out.push(RoutineSummary {
            task: task.clone(),
            dots,
            completed_count,
            scheduled_count,
            last_completed_date,
            next_due_date,
        });
    }
    out
}

pub fn build_history_response(
    tasks: &[TaskRecord],
    completions_list: &[CompletionRecord],
    skips_raw: &HashMap<String, HashSet<String>>,
    logical_today: Date,
    window_days: usize,
) -> HistoryResponse {
    let days = window_days.clamp(7, 60);
    let routines =
        build_routine_summaries(tasks, completions_list, skips_raw, logical_today, days, false);

    let task_by_id: HashMap<&str, &TaskRecord> =
        tasks.iter().map(|t| (t.id.as_str(), t)).collect();

    let mut grouped: BTreeMap<String, Vec<LogbookEntry>> = BTreeMap::new();
    for comp in completions_list {
        let Some(task) = task_by_id.get(comp.task_id.as_str()) else {
            continue;
        };
        grouped
            .entry(comp.completed_date.clone())
            .or_default()
            .push(LogbookEntry {
                task_id: task.id.clone(),
                title: task.title.clone(),
                kind: task.kind,
                recurrence_type: task.recurrence_type,
                completed_date: comp.completed_date.clone(),
                completed_at: comp.completed_at.clone(),
            });
    }

    let logbook: Vec<LogbookDayGroup> = grouped
        .into_iter()
        .rev()
        .take(60)
        .map(|(date, mut entries)| {
            entries.sort_by(|a, b| b.completed_at.cmp(&a.completed_at));
            LogbookDayGroup { date, entries }
        })
        .collect();

    HistoryResponse {
        today: format_date(logical_today),
        days,
        routines,
        logbook,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_task(kind: TaskKind, scheduled_date: &str, rollover: bool) -> TaskRecord {
        TaskRecord {
            id: "tsk_test".to_string(),
            user_id: "usr_1".to_string(),
            title: "Test".to_string(),
            notes: String::new(),
            kind,
            scheduled_date: scheduled_date.to_string(),
            recurrence_type: None,
            recurrence_interval: None,
            recurrence_days: None,
            recurrence_month_day: None,
            rollover_if_missed: rollover,
            sort_order: 0,
            archived_at: None,
            created_at: "2026-12-01T00:00:00Z".to_string(),
            updated_at: "2026-12-01T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn daily_task_goes_to_done_today_and_resets_tomorrow() {
        let mut t = sample_task(TaskKind::Repeating, "2026-12-27", false);
        t.recurrence_type = Some(RecurrenceType::Daily);

        let d1 = parse_date("2026-12-27").unwrap();
        let d2 = parse_date("2026-12-28").unwrap();
        let mut comps = HashMap::new();
        comps.insert(d1, "2026-12-27T09:00:00Z".to_string());
        let skips = HashSet::new();

        // On Day 1: lives in Done (NOT hidden, NOT todo!)
        assert_eq!(
            evaluate_task_for_day(&t, d1, d1, &comps, &skips),
            DayPlacement::Done {
                completed_at: "2026-12-27T09:00:00Z".to_string()
            }
        );
        // On Day 2: fresh in To Do!
        assert_eq!(
            evaluate_task_for_day(&t, d2, d2, &comps, &skips),
            DayPlacement::Todo {
                rolled_over_from: None,
                occurrence_date: d2
            }
        );
    }

    #[test]
    fn one_off_respects_rollover_flag() {
        let d_sched = parse_date("2026-12-26").unwrap();
        let d_today = parse_date("2026-12-27").unwrap();
        let comps = HashMap::new();
        let skips = HashSet::new();

        let t_roll = sample_task(TaskKind::OneOff, "2026-12-26", true);
        assert_eq!(
            evaluate_task_for_day(&t_roll, d_today, d_today, &comps, &skips),
            DayPlacement::Todo {
                rolled_over_from: Some(d_sched),
                occurrence_date: d_sched
            }
        );

        let t_no_roll = sample_task(TaskKind::OneOff, "2026-12-26", false);
        assert_eq!(
            evaluate_task_for_day(&t_no_roll, d_today, d_today, &comps, &skips),
            DayPlacement::Hidden
        );
    }

    #[test]
    fn after_completion_chore_reschedules_from_completion_date() {
        let mut t = sample_task(TaskKind::Repeating, "2026-12-20", true);
        t.recurrence_type = Some(RecurrenceType::AfterCompletion);
        t.recurrence_interval = Some(4);

        let d20 = parse_date("2026-12-20").unwrap();
        let d22 = parse_date("2026-12-22").unwrap();
        let d25 = parse_date("2026-12-25").unwrap();
        let d26 = parse_date("2026-12-26").unwrap();
        let d27 = parse_date("2026-12-27").unwrap();

        let mut comps = HashMap::new();
        let skips = HashSet::new();
        // Missed on 20th, rolls over to 22nd
        assert_eq!(
            evaluate_task_for_day(&t, d22, d22, &comps, &skips),
            DayPlacement::Todo {
                rolled_over_from: Some(d20),
                occurrence_date: d20
            }
        );
        // Completed on 22nd -> Done on 22nd, hidden on 25th, due fresh on 26th, rolls over on 27th
        comps.insert(d22, "2026-12-22T15:00:00Z".to_string());
        assert_eq!(
            evaluate_task_for_day(&t, d22, d22, &comps, &skips),
            DayPlacement::Done {
                completed_at: "2026-12-22T15:00:00Z".to_string()
            }
        );
        assert_eq!(
            evaluate_task_for_day(&t, d25, d25, &comps, &skips),
            DayPlacement::Hidden
        );
        assert_eq!(
            evaluate_task_for_day(&t, d26, d26, &comps, &skips),
            DayPlacement::Todo {
                rolled_over_from: None,
                occurrence_date: d26
            }
        );
        assert_eq!(
            evaluate_task_for_day(&t, d27, d27, &comps, &skips),
            DayPlacement::Todo {
                rolled_over_from: Some(d26),
                occurrence_date: d26
            }
        );
    }

    #[test]
    fn monthly_day_31_clamps_to_february_end() {
        let mut t = sample_task(TaskKind::Repeating, "2026-01-31", false);
        t.recurrence_type = Some(RecurrenceType::MonthlyDay);
        t.recurrence_month_day = Some(31);

        let feb28 = parse_date("2026-02-28").unwrap();
        let mar31 = parse_date("2026-03-31").unwrap();
        let start = parse_date("2026-01-31").unwrap();
        assert!(is_calendar_scheduled(&t, start, feb28));
        assert!(is_calendar_scheduled(&t, start, mar31));
    }

    #[test]
    fn weekly_rollover_clears_after_midweek_completion() {
        let mut t = sample_task(TaskKind::Repeating, "2026-12-21", true); // Mon Dec 21
        t.recurrence_type = Some(RecurrenceType::SpecificDays);
        t.recurrence_days = Some(vec![1]); // Mondays

        let mon = parse_date("2026-12-21").unwrap();
        let tue = parse_date("2026-12-22").unwrap();
        let wed = parse_date("2026-12-23").unwrap();
        let next_mon = parse_date("2026-12-28").unwrap();
        let mut comps = HashMap::new();
        let skips = HashSet::new();

        // Missed Monday -> shows rolled over on Tuesday
        assert_eq!(
            evaluate_task_for_day(&t, tue, tue, &comps, &skips),
            DayPlacement::Todo {
                rolled_over_from: Some(mon),
                occurrence_date: mon
            }
        );

        // Completed on Tuesday -> Done on Tuesday, Hidden on Wednesday, fresh next Monday
        comps.insert(tue, "2026-12-22T12:00:00Z".to_string());
        assert!(matches!(
            evaluate_task_for_day(&t, tue, tue, &comps, &skips),
            DayPlacement::Done { .. }
        ));
        assert_eq!(
            evaluate_task_for_day(&t, wed, wed, &comps, &skips),
            DayPlacement::Hidden
        );
        assert_eq!(
            evaluate_task_for_day(&t, next_mon, next_mon, &comps, &skips),
            DayPlacement::Todo {
                rolled_over_from: None,
                occurrence_date: next_mon
            }
        );
    }
}
