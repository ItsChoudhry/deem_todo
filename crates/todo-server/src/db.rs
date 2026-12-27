use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

#[derive(Debug, Clone)]
pub struct UserRecord {
    pub id: String,
    pub display_name: String,
}

#[derive(Debug, Clone)]
pub struct UserAuthRecord {
    pub id: String,
    pub display_name: String,
    pub pin_salt: String,
    pub pin_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserSettings {
    pub day_reset_hour: i64,
    pub theme: String,
    pub default_one_off_rollover: bool,
}

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            day_reset_hour: 4,
            theme: "system".to_string(),
            default_one_off_rollover: true,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    OneOff,
    Repeating,
}

impl TaskKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OneOff => "one_off",
            Self::Repeating => "repeating",
        }
    }

    pub fn from_str(raw: &str) -> Option<Self> {
        match raw {
            "one_off" => Some(Self::OneOff),
            "repeating" => Some(Self::Repeating),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RecurrenceType {
    Daily,
    Weekdays,
    SpecificDays,
    EveryNDays,
    MonthlyDay,
    AfterCompletion,
}

impl RecurrenceType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Daily => "daily",
            Self::Weekdays => "weekdays",
            Self::SpecificDays => "specific_days",
            Self::EveryNDays => "every_n_days",
            Self::MonthlyDay => "monthly_day",
            Self::AfterCompletion => "after_completion",
        }
    }

    pub fn from_str(raw: &str) -> Option<Self> {
        match raw {
            "daily" => Some(Self::Daily),
            "weekdays" => Some(Self::Weekdays),
            "specific_days" => Some(Self::SpecificDays),
            "every_n_days" => Some(Self::EveryNDays),
            "monthly_day" => Some(Self::MonthlyDay),
            "after_completion" => Some(Self::AfterCompletion),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRecord {
    pub id: String,
    pub user_id: String,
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
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone)]
pub struct NewTaskInput {
    pub id: String,
    pub user_id: String,
    pub title: String,
    pub notes: String,
    pub kind: TaskKind,
    pub scheduled_date: String,
    pub recurrence_type: Option<RecurrenceType>,
    pub recurrence_interval: Option<u32>,
    pub recurrence_days: Option<Vec<u8>>,
    pub recurrence_month_day: Option<u8>,
    pub rollover_if_missed: bool,
}

#[derive(Debug, Clone)]
pub struct CompletionRecord {
    pub task_id: String,
    pub completed_date: String,
    pub completed_at: String,
}

pub fn now_rfc3339() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_else(|_| "2026-01-01T00:00:00Z".to_string())
}

pub fn future_rfc3339(offset_secs: i64) -> String {
    (OffsetDateTime::now_utc() + time::Duration::seconds(offset_secs))
        .format(&Rfc3339)
        .unwrap_or_else(|_| "2027-01-01T00:00:00Z".to_string())
}

pub fn open_db(path: &Path) -> rusqlite::Result<Connection> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        let _ = std::fs::create_dir_all(parent);
    }
    let conn = Connection::open(path)?;
    init_schema(&conn)?;
    Ok(conn)
}

pub fn open_in_memory_db() -> rusqlite::Result<Connection> {
    let conn = Connection::open_in_memory()?;
    init_schema(&conn)?;
    Ok(conn)
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username_lower TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            pin_salt TEXT NOT NULL,
            pin_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

        CREATE TABLE IF NOT EXISTS user_settings (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            day_reset_hour INTEGER NOT NULL DEFAULT 4,
            theme TEXT NOT NULL DEFAULT 'system',
            default_one_off_rollover INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL,
            scheduled_date TEXT NOT NULL,
            recurrence_type TEXT,
            recurrence_interval INTEGER,
            recurrence_days_json TEXT,
            recurrence_month_day INTEGER,
            rollover_if_missed INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0,
            archived_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tasks_user_active ON tasks(user_id, archived_at);

        CREATE TABLE IF NOT EXISTS task_completions (
            task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            completed_date TEXT NOT NULL,
            completed_at TEXT NOT NULL,
            PRIMARY KEY (task_id, completed_date)
        );
        CREATE INDEX IF NOT EXISTS idx_completions_user_date
            ON task_completions(user_id, completed_date DESC);

        CREATE TABLE IF NOT EXISTS task_skips (
            task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            skipped_occurrence_date TEXT NOT NULL,
            skipped_at TEXT NOT NULL,
            PRIMARY KEY (task_id, skipped_occurrence_date)
        );
        CREATE INDEX IF NOT EXISTS idx_skips_user_task
            ON task_skips(user_id, task_id);
        ",
    )?;
    Ok(())
}

// --- Users & Sessions ---

pub fn create_user(
    conn: &Connection,
    id: &str,
    username_lower: &str,
    display_name: &str,
    pin_salt: &str,
    pin_hash: &str,
) -> rusqlite::Result<UserRecord> {
    let now = now_rfc3339();
    conn.execute(
        "INSERT INTO users (id, username_lower, display_name, pin_salt, pin_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, username_lower, display_name, pin_salt, pin_hash, now],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO user_settings (user_id, day_reset_hour, theme, default_one_off_rollover, updated_at) VALUES (?1, 4, 'system', 1, ?2)",
        params![id, now],
    )?;
    Ok(UserRecord {
        id: id.to_string(),
        display_name: display_name.to_string(),
    })
}

pub fn find_user_by_name(
    conn: &Connection,
    username_lower: &str,
) -> rusqlite::Result<Option<UserAuthRecord>> {
    conn.query_row(
        "SELECT id, display_name, pin_salt, pin_hash FROM users WHERE username_lower = ?1",
        params![username_lower],
        |row| {
            Ok(UserAuthRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
                pin_salt: row.get(2)?,
                pin_hash: row.get(3)?,
            })
        },
    )
    .optional()
}

pub fn find_user_by_id(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Option<UserAuthRecord>> {
    conn.query_row(
        "SELECT id, display_name, pin_salt, pin_hash FROM users WHERE id = ?1",
        params![user_id],
        |row| {
            Ok(UserAuthRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
                pin_salt: row.get(2)?,
                pin_hash: row.get(3)?,
            })
        },
    )
    .optional()
}

pub fn update_user_pin(
    conn: &Connection,
    user_id: &str,
    pin_salt: &str,
    pin_hash: &str,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE users SET pin_salt = ?1, pin_hash = ?2 WHERE id = ?3",
        params![pin_salt, pin_hash, user_id],
    )?;
    Ok(changed > 0)
}

pub fn create_session(
    conn: &Connection,
    token_hash: &str,
    user_id: &str,
    ttl_secs: i64,
) -> rusqlite::Result<String> {
    let now = now_rfc3339();
    let expires_at = future_rfc3339(ttl_secs);
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
        params![token_hash, user_id, now, expires_at],
    )?;
    Ok(expires_at)
}

pub fn lookup_session_user(
    conn: &Connection,
    token_hash: &str,
) -> rusqlite::Result<Option<UserRecord>> {
    let now = now_rfc3339();
    conn.query_row(
        "
        SELECT u.id, u.display_name
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?1 AND s.expires_at > ?2
        ",
        params![token_hash, now],
        |row| {
            Ok(UserRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
            })
        },
    )
    .optional()
}

pub fn delete_session(conn: &Connection, token_hash: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM sessions WHERE token_hash = ?1", params![token_hash])?;
    Ok(())
}

// --- Settings ---

pub fn get_settings(conn: &Connection, user_id: &str) -> rusqlite::Result<UserSettings> {
    let existing = conn
        .query_row(
            "SELECT day_reset_hour, theme, default_one_off_rollover FROM user_settings WHERE user_id = ?1",
            params![user_id],
            |row| {
                Ok(UserSettings {
                    day_reset_hour: row.get(0)?,
                    theme: row.get(1)?,
                    default_one_off_rollover: row.get::<_, i64>(2)? != 0,
                })
            },
        )
        .optional()?;
    Ok(existing.unwrap_or_default())
}

pub fn put_settings(
    conn: &Connection,
    user_id: &str,
    settings: &UserSettings,
) -> rusqlite::Result<UserSettings> {
    let now = now_rfc3339();
    conn.execute(
        "
        INSERT INTO user_settings (user_id, day_reset_hour, theme, default_one_off_rollover, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5)
        ON CONFLICT(user_id) DO UPDATE SET
            day_reset_hour = excluded.day_reset_hour,
            theme = excluded.theme,
            default_one_off_rollover = excluded.default_one_off_rollover,
            updated_at = excluded.updated_at
        ",
        params![
            user_id,
            settings.day_reset_hour,
            settings.theme,
            if settings.default_one_off_rollover { 1i64 } else { 0i64 },
            now
        ],
    )?;
    Ok(settings.clone())
}

// --- Tasks ---

fn map_task_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TaskRecord> {
    let kind_str: String = row.get(4)?;
    let rec_str: Option<String> = row.get(6)?;
    let rec_interval: Option<i64> = row.get(7)?;
    let rec_days_json: Option<String> = row.get(8)?;
    let rec_month_day: Option<i64> = row.get(9)?;
    let rollover_int: i64 = row.get(10)?;

    let recurrence_days = rec_days_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<u8>>(s).ok());

    Ok(TaskRecord {
        id: row.get(0)?,
        user_id: row.get(1)?,
        title: row.get(2)?,
        notes: row.get(3)?,
        kind: TaskKind::from_str(&kind_str).unwrap_or(TaskKind::OneOff),
        scheduled_date: row.get(5)?,
        recurrence_type: rec_str.as_deref().and_then(RecurrenceType::from_str),
        recurrence_interval: rec_interval.and_then(|v| u32::try_from(v).ok()),
        recurrence_days,
        recurrence_month_day: rec_month_day.and_then(|v| u8::try_from(v).ok()),
        rollover_if_missed: rollover_int != 0,
        sort_order: row.get(11)?,
        archived_at: row.get(12)?,
        created_at: row.get(13)?,
        updated_at: row.get(14)?,
    })
}

const TASK_SELECT_COLS: &str = "
    id, user_id, title, notes, kind, scheduled_date,
    recurrence_type, recurrence_interval, recurrence_days_json,
    recurrence_month_day, rollover_if_missed, sort_order,
    archived_at, created_at, updated_at
";

pub fn list_user_tasks(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<TaskRecord>> {
    let sql = format!(
        "SELECT {TASK_SELECT_COLS} FROM tasks WHERE user_id = ?1 ORDER BY sort_order ASC, created_at ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![user_id], map_task_row)?;
    let mut tasks = Vec::new();
    for row in rows {
        tasks.push(row?);
    }
    Ok(tasks)
}

pub fn get_task_for_user(
    conn: &Connection,
    user_id: &str,
    task_id: &str,
) -> rusqlite::Result<Option<TaskRecord>> {
    let sql = format!("SELECT {TASK_SELECT_COLS} FROM tasks WHERE id = ?1 AND user_id = ?2");
    conn.query_row(&sql, params![task_id, user_id], map_task_row)
        .optional()
}

pub fn create_task(conn: &Connection, input: &NewTaskInput) -> rusqlite::Result<TaskRecord> {
    let now = now_rfc3339();
    let max_sort: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(sort_order), -1) FROM tasks WHERE user_id = ?1",
            params![input.user_id],
            |row| row.get(0),
        )
        .unwrap_or(-1);
    let sort_order = max_sort + 1;
    let rec_days_json = input
        .recurrence_days
        .as_ref()
        .and_then(|d| serde_json::to_string(d).ok());

    conn.execute(
        "
        INSERT INTO tasks (
            id, user_id, title, notes, kind, scheduled_date,
            recurrence_type, recurrence_interval, recurrence_days_json,
            recurrence_month_day, rollover_if_missed, sort_order,
            archived_at, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, NULL, ?13, ?14)
        ",
        params![
            input.id,
            input.user_id,
            input.title,
            input.notes,
            input.kind.as_str(),
            input.scheduled_date,
            input.recurrence_type.map(RecurrenceType::as_str),
            input.recurrence_interval.map(i64::from),
            rec_days_json,
            input.recurrence_month_day.map(i64::from),
            if input.rollover_if_missed { 1i64 } else { 0i64 },
            sort_order,
            now,
            now
        ],
    )?;

    Ok(TaskRecord {
        id: input.id.clone(),
        user_id: input.user_id.clone(),
        title: input.title.clone(),
        notes: input.notes.clone(),
        kind: input.kind,
        scheduled_date: input.scheduled_date.clone(),
        recurrence_type: input.recurrence_type,
        recurrence_interval: input.recurrence_interval,
        recurrence_days: input.recurrence_days.clone(),
        recurrence_month_day: input.recurrence_month_day,
        rollover_if_missed: input.rollover_if_missed,
        sort_order,
        archived_at: None,
        created_at: now.clone(),
        updated_at: now,
    })
}

pub fn update_task(conn: &Connection, task: &TaskRecord) -> rusqlite::Result<TaskRecord> {
    let now = now_rfc3339();
    let rec_days_json = task
        .recurrence_days
        .as_ref()
        .and_then(|d| serde_json::to_string(d).ok());
    conn.execute(
        "
        UPDATE tasks SET
            title = ?1,
            notes = ?2,
            kind = ?3,
            scheduled_date = ?4,
            recurrence_type = ?5,
            recurrence_interval = ?6,
            recurrence_days_json = ?7,
            recurrence_month_day = ?8,
            rollover_if_missed = ?9,
            archived_at = ?10,
            updated_at = ?11
        WHERE id = ?12 AND user_id = ?13
        ",
        params![
            task.title,
            task.notes,
            task.kind.as_str(),
            task.scheduled_date,
            task.recurrence_type.map(RecurrenceType::as_str),
            task.recurrence_interval.map(i64::from),
            rec_days_json,
            task.recurrence_month_day.map(i64::from),
            if task.rollover_if_missed { 1i64 } else { 0i64 },
            task.archived_at,
            now,
            task.id,
            task.user_id
        ],
    )?;
    let mut updated = task.clone();
    updated.updated_at = now;
    Ok(updated)
}

pub fn delete_task(conn: &Connection, user_id: &str, task_id: &str) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "DELETE FROM tasks WHERE id = ?1 AND user_id = ?2",
        params![task_id, user_id],
    )?;
    Ok(changed > 0)
}

pub fn reorder_tasks(
    conn: &Connection,
    user_id: &str,
    ordered_ids: &[String],
) -> rusqlite::Result<()> {
    let now = now_rfc3339();
    let tx = conn.unchecked_transaction()?;
    for (idx, task_id) in ordered_ids.iter().enumerate() {
        tx.execute(
            "UPDATE tasks SET sort_order = ?1, updated_at = ?2 WHERE id = ?3 AND user_id = ?4",
            params![idx as i64, now, task_id, user_id],
        )?;
    }
    tx.commit()?;
    Ok(())
}

// --- Completions & Skips ---

pub fn list_user_completions(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Vec<CompletionRecord>> {
    let mut stmt = conn.prepare(
        "SELECT task_id, completed_date, completed_at FROM task_completions WHERE user_id = ?1 ORDER BY completed_date DESC, completed_at DESC",
    )?;
    let rows = stmt.query_map(params![user_id], |row| {
        Ok(CompletionRecord {
            task_id: row.get(0)?,
            completed_date: row.get(1)?,
            completed_at: row.get(2)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn mark_task_complete(
    conn: &Connection,
    user_id: &str,
    task_id: &str,
    completed_date: &str,
) -> rusqlite::Result<String> {
    let now = now_rfc3339();
    conn.execute(
        "
        INSERT INTO task_completions (task_id, user_id, completed_date, completed_at)
        VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(task_id, completed_date) DO UPDATE SET
            completed_at = excluded.completed_at
        ",
        params![task_id, user_id, completed_date, now],
    )?;
    // If this date had been skipped previously, remove the skip.
    conn.execute(
        "DELETE FROM task_skips WHERE task_id = ?1 AND user_id = ?2 AND skipped_occurrence_date = ?3",
        params![task_id, user_id, completed_date],
    )?;
    Ok(now)
}

pub fn unmark_task_complete(
    conn: &Connection,
    user_id: &str,
    task_id: &str,
    completed_date: &str,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "DELETE FROM task_completions WHERE task_id = ?1 AND user_id = ?2 AND completed_date = ?3",
        params![task_id, user_id, completed_date],
    )?;
    Ok(changed > 0)
}

pub fn list_user_skips(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<HashMap<String, HashSet<String>>> {
    let mut stmt = conn.prepare(
        "SELECT task_id, skipped_occurrence_date FROM task_skips WHERE user_id = ?1",
    )?;
    let rows = stmt.query_map(params![user_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut map: HashMap<String, HashSet<String>> = HashMap::new();
    for r in rows {
        let (task_id, date) = r?;
        map.entry(task_id).or_default().insert(date);
    }
    Ok(map)
}

pub fn skip_task_occurrence(
    conn: &Connection,
    user_id: &str,
    task_id: &str,
    occurrence_date: &str,
) -> rusqlite::Result<()> {
    let now = now_rfc3339();
    conn.execute(
        "
        INSERT INTO task_skips (task_id, user_id, skipped_occurrence_date, skipped_at)
        VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(task_id, skipped_occurrence_date) DO UPDATE SET
            skipped_at = excluded.skipped_at
        ",
        params![task_id, user_id, occurrence_date, now],
    )?;
    Ok(())
}
