use crate::AppState;
use crate::auth::{
    SESSION_TTL_SECS, build_clear_session_cookie, build_session_cookie, client_rate_key,
    constant_time_eq, extract_session_cookie, generate_salt, generate_task_id, generate_token,
    generate_user_id, hash_pin, hash_token, validate_name, validate_pin,
};
use crate::db::{
    NewTaskInput, RecurrenceType, TaskKind, UserRecord, UserSettings, create_session, create_task,
    create_user, delete_session, delete_task, find_user_by_id, find_user_by_name, get_settings,
    get_task_for_user, list_user_completions, list_user_skips, list_user_tasks,
    lookup_session_user, mark_task_complete, now_rfc3339, put_settings, reorder_tasks,
    skip_task_occurrence, unmark_task_complete, update_task, update_user_pin,
};
use crate::schedule::{
    build_day_board, build_history_response, build_routine_summaries, build_week_response,
    parse_date,
};
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

type ApiResult<T = Response> = Result<T, (StatusCode, Json<Value>)>;

fn err(status: StatusCode, message: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": message.into() })))
}

async fn require_user(state: &Arc<AppState>, headers: &HeaderMap) -> ApiResult<UserRecord> {
    let Some(token) = extract_session_cookie(headers) else {
        return Err(err(StatusCode::UNAUTHORIZED, "Not signed in"));
    };
    let token_hash = hash_token(&token);
    let db = state.db.clone();
    let user = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        lookup_session_user(&conn, &token_hash)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    user.ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Session expired or invalid"))
}

fn check_auth_rate_limit(state: &AppState, headers: &HeaderMap) -> ApiResult<()> {
    let key = client_rate_key(headers, None);
    if !state.auth_limiter.check(&key) {
        return Err(err(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many attempts; please wait a minute",
        ));
    }
    Ok(())
}

fn with_cookie(status: StatusCode, cookie: String, body: Value) -> Response {
    let mut res = (status, Json(body)).into_response();
    if let Ok(val) = HeaderValue::from_str(&cookie) {
        res.headers_mut().append(header::SET_COOKIE, val);
    }
    res
}

fn validate_task_title(raw: &str) -> Result<String, &'static str> {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .collect();
    let len = cleaned.chars().count();
    if len == 0 {
        return Err("Task title cannot be empty");
    }
    if len > 200 {
        return Err("Task title must be 200 characters or fewer");
    }
    Ok(cleaned)
}

fn validate_notes(raw: &str) -> Result<String, &'static str> {
    let trimmed = raw.trim();
    if trimmed.chars().count() > 2000 {
        return Err("Notes must be 2000 characters or fewer");
    }
    Ok(trimmed.to_string())
}

fn validate_recurrence(
    kind: TaskKind,
    rec_type: Option<RecurrenceType>,
    interval: Option<u32>,
    days: Option<Vec<u8>>,
    month_day: Option<u8>,
) -> Result<(Option<RecurrenceType>, Option<u32>, Option<Vec<u8>>, Option<u8>), &'static str> {
    if kind == TaskKind::OneOff {
        return Ok((None, None, None, None));
    }
    let Some(rt) = rec_type else {
        return Err("Repeating tasks must specify a recurrenceType");
    };
    match rt {
        RecurrenceType::Daily | RecurrenceType::Weekdays => Ok((Some(rt), None, None, None)),
        RecurrenceType::SpecificDays => {
            let mut valid_days: Vec<u8> = days
                .unwrap_or_default()
                .into_iter()
                .filter(|d| (1..=7).contains(d))
                .collect();
            valid_days.sort_unstable();
            valid_days.dedup();
            if valid_days.is_empty() {
                return Err("Pick at least one day of the week");
            }
            Ok((Some(rt), None, Some(valid_days), None))
        }
        RecurrenceType::EveryNDays | RecurrenceType::AfterCompletion => {
            let n = interval.unwrap_or(0);
            if !(1..=365).contains(&n) {
                return Err("Interval must be between 1 and 365 days");
            }
            Ok((Some(rt), Some(n), None, None))
        }
        RecurrenceType::MonthlyDay => {
            let d = month_day.unwrap_or(0);
            if !(1..=31).contains(&d) {
                return Err("Monthly day must be between 1 and 31");
            }
            Ok((Some(rt), None, None, Some(d)))
        }
    }
}

pub async fn health() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "todo-server",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

// --- Auth ---

#[derive(Debug, Deserialize)]
pub struct CredentialsRequest {
    pub name: String,
    pub pin: String,
}

pub async fn auth_register(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CredentialsRequest>,
) -> ApiResult {
    check_auth_rate_limit(&state, &headers)?;
    let (display_name, username_lower) =
        validate_name(&payload.name).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let pin = validate_pin(&payload.pin).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;

    let user_id = generate_user_id();
    let salt = generate_salt();
    let session_token = generate_token();
    let session_hash = hash_token(&session_token);
    let secure = state.config.cookie_secure.should_set_secure(&headers);
    let db = state.db.clone();
    let display_for_err = display_name.clone();

    let created = tokio::task::spawn_blocking(move || -> Result<UserRecord, &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        if find_user_by_name(&conn, &username_lower)
            .map_err(|_| "db")?
            .is_some()
        {
            return Err("taken");
        }
        let pin_hash = hash_pin(&pin, &salt);
        let user = create_user(
            &conn,
            &user_id,
            &username_lower,
            &display_name,
            &salt,
            &pin_hash,
        )
        .map_err(|_| "db")?;
        create_session(&conn, &session_hash, &user.id, SESSION_TTL_SECS).map_err(|_| "db")?;
        Ok(user)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    let user = match created {
        Ok(u) => u,
        Err("taken") => {
            return Err(err(
                StatusCode::CONFLICT,
                format!("'{display_for_err}' is already taken — tap Sign In instead"),
            ));
        }
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    };

    let cookie = build_session_cookie(&session_token, SESSION_TTL_SECS, secure);
    Ok(with_cookie(
        StatusCode::CREATED,
        cookie,
        json!({
            "authenticated": true,
            "userId": user.id,
            "displayName": user.display_name,
        }),
    ))
}

pub async fn auth_login(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CredentialsRequest>,
) -> ApiResult {
    check_auth_rate_limit(&state, &headers)?;
    let (display_name, username_lower) =
        validate_name(&payload.name).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let pin = validate_pin(&payload.pin).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;

    let session_token = generate_token();
    let session_hash = hash_token(&session_token);
    let secure = state.config.cookie_secure.should_set_secure(&headers);
    let db = state.db.clone();
    let display_for_err = display_name.clone();

    let result = tokio::task::spawn_blocking(move || -> Result<UserRecord, &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        let Some(record) = find_user_by_name(&conn, &username_lower).map_err(|_| "db")? else {
            return Err("not_found");
        };
        let candidate = hash_pin(&pin, &record.pin_salt);
        if !constant_time_eq(&candidate, &record.pin_hash) {
            return Err("bad_pin");
        }
        create_session(&conn, &session_hash, &record.id, SESSION_TTL_SECS).map_err(|_| "db")?;
        Ok(UserRecord {
            id: record.id,
            display_name: record.display_name,
        })
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    let user = match result {
        Ok(u) => u,
        Err("not_found") => {
            return Err(err(
                StatusCode::UNAUTHORIZED,
                format!("No account named '{display_for_err}' — tap Create Account instead"),
            ));
        }
        Err("bad_pin") => {
            return Err(err(StatusCode::UNAUTHORIZED, "Wrong PIN — try again"));
        }
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    };

    let cookie = build_session_cookie(&session_token, SESSION_TTL_SECS, secure);
    Ok(with_cookie(
        StatusCode::OK,
        cookie,
        json!({
            "authenticated": true,
            "userId": user.id,
            "displayName": user.display_name,
        }),
    ))
}

pub async fn auth_me(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let db = state.db.clone();
    let uid = user.id.clone();
    let settings = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        get_settings(&conn, &uid)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(json!({
        "authenticated": true,
        "userId": user.id,
        "displayName": user.display_name,
        "settings": settings,
    })))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePinRequest {
    pub current_pin: String,
    pub new_pin: String,
}

pub async fn auth_change_pin(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<ChangePinRequest>,
) -> ApiResult<Json<Value>> {
    check_auth_rate_limit(&state, &headers)?;
    let user = require_user(&state, &headers).await?;
    let current_pin = payload.current_pin.trim().to_string();
    if current_pin.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Enter your current PIN"));
    }
    let new_pin = validate_pin(&payload.new_pin).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let new_salt = generate_salt();
    let db = state.db.clone();
    let user_id = user.id.clone();

    let result = tokio::task::spawn_blocking(move || -> Result<(), &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        let Some(record) = find_user_by_id(&conn, &user_id).map_err(|_| "db")? else {
            return Err("missing");
        };
        let candidate = hash_pin(&current_pin, &record.pin_salt);
        if !constant_time_eq(&candidate, &record.pin_hash) {
            return Err("bad_pin");
        }
        let new_hash = hash_pin(&new_pin, &new_salt);
        update_user_pin(&conn, &user_id, &new_salt, &new_hash).map_err(|_| "db")?;
        Ok(())
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    match result {
        Ok(()) => Ok(Json(json!({ "ok": true }))),
        Err("bad_pin") => Err(err(StatusCode::UNAUTHORIZED, "Current PIN is wrong")),
        Err("missing") => Err(err(StatusCode::NOT_FOUND, "Account not found")),
        Err(_) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    }
}

pub async fn auth_logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    if let Some(token) = extract_session_cookie(&headers) {
        let token_hash = hash_token(&token);
        let db = state.db.clone();
        let _ = tokio::task::spawn_blocking(move || {
            if let Ok(conn) = db.lock() {
                let _ = delete_session(&conn, &token_hash);
            }
        })
        .await;
    }
    let secure = state.config.cookie_secure.should_set_secure(&headers);
    Ok(with_cookie(
        StatusCode::OK,
        build_clear_session_cookie(secure),
        json!({ "ok": true }),
    ))
}

// --- Settings ---

pub async fn settings_get(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> ApiResult<Json<UserSettings>> {
    let user = require_user(&state, &headers).await?;
    let db = state.db.clone();
    let settings = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        get_settings(&conn, &user.id)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;
    Ok(Json(settings))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettingsRequest {
    pub day_reset_hour: Option<i64>,
    pub theme: Option<String>,
    pub default_one_off_rollover: Option<bool>,
}

pub async fn settings_put(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<UpdateSettingsRequest>,
) -> ApiResult<Json<UserSettings>> {
    let user = require_user(&state, &headers).await?;
    if let Some(h) = payload.day_reset_hour
        && !(0..=6).contains(&h)
    {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "Day reset hour must be between 0 (midnight) and 6 (6:00 AM)",
        ));
    }
    if let Some(ref t) = payload.theme
        && !matches!(t.as_str(), "light" | "dark" | "system")
    {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "Theme must be 'light', 'dark', or 'system'",
        ));
    }

    let db = state.db.clone();
    let saved = tokio::task::spawn_blocking(move || -> rusqlite::Result<UserSettings> {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        let mut current = get_settings(&conn, &user.id)?;
        if let Some(h) = payload.day_reset_hour {
            current.day_reset_hour = h;
        }
        if let Some(t) = payload.theme {
            current.theme = t;
        }
        if let Some(r) = payload.default_one_off_rollover {
            current.default_one_off_rollover = r;
        }
        put_settings(&conn, &user.id, &current)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(saved))
}

// --- Day / Week / Routines / History ---

#[derive(Debug, Deserialize)]
pub struct DayQuery {
    pub date: String,
    pub today: String,
}

pub async fn day_get(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<DayQuery>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let view_date =
        parse_date(&query.date).ok_or_else(|| err(StatusCode::BAD_REQUEST, "Invalid date"))?;
    let logical_today =
        parse_date(&query.today).ok_or_else(|| err(StatusCode::BAD_REQUEST, "Invalid today"))?;

    let db = state.db.clone();
    let board = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tasks = list_user_tasks(&conn, &user.id)?;
        let completions = list_user_completions(&conn, &user.id)?;
        let skips = list_user_skips(&conn, &user.id)?;
        Ok::<_, rusqlite::Error>(build_day_board(
            &tasks,
            &completions,
            &skips,
            view_date,
            logical_today,
        ))
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(json!(board)))
}

#[derive(Debug, Deserialize)]
pub struct WeekQuery {
    pub start: String,
    pub today: String,
}

pub async fn week_get(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<WeekQuery>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let start_date =
        parse_date(&query.start).ok_or_else(|| err(StatusCode::BAD_REQUEST, "Invalid start"))?;
    let logical_today =
        parse_date(&query.today).ok_or_else(|| err(StatusCode::BAD_REQUEST, "Invalid today"))?;

    let db = state.db.clone();
    let week = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tasks = list_user_tasks(&conn, &user.id)?;
        let completions = list_user_completions(&conn, &user.id)?;
        let skips = list_user_skips(&conn, &user.id)?;
        Ok::<_, rusqlite::Error>(build_week_response(
            &tasks,
            &completions,
            &skips,
            start_date,
            logical_today,
        ))
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(json!(week)))
}

#[derive(Debug, Deserialize)]
pub struct RoutinesQuery {
    pub today: String,
    pub days: Option<usize>,
}

pub async fn routines_get(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<RoutinesQuery>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let logical_today =
        parse_date(&query.today).ok_or_else(|| err(StatusCode::BAD_REQUEST, "Invalid today"))?;
    let window = query.days.unwrap_or(14);

    let db = state.db.clone();
    let routines = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tasks = list_user_tasks(&conn, &user.id)?;
        let completions = list_user_completions(&conn, &user.id)?;
        let skips = list_user_skips(&conn, &user.id)?;
        Ok::<_, rusqlite::Error>(build_routine_summaries(
            &tasks,
            &completions,
            &skips,
            logical_today,
            window,
            true,
        ))
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(json!({ "routines": routines })))
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    pub today: String,
    pub days: Option<usize>,
}

pub async fn history_get(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<HistoryQuery>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let logical_today =
        parse_date(&query.today).ok_or_else(|| err(StatusCode::BAD_REQUEST, "Invalid today"))?;
    let window = query.days.unwrap_or(30);

    let db = state.db.clone();
    let history = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tasks = list_user_tasks(&conn, &user.id)?;
        let completions = list_user_completions(&conn, &user.id)?;
        let skips = list_user_skips(&conn, &user.id)?;
        Ok::<_, rusqlite::Error>(build_history_response(
            &tasks,
            &completions,
            &skips,
            logical_today,
            window,
        ))
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(json!(history)))
}

// --- Task CRUD & Completion ---

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskRequest {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub kind: TaskKind,
    pub scheduled_date: String,
    pub recurrence_type: Option<RecurrenceType>,
    pub recurrence_interval: Option<u32>,
    pub recurrence_days: Option<Vec<u8>>,
    pub recurrence_month_day: Option<u8>,
    pub rollover_if_missed: Option<bool>,
}

pub async fn tasks_create(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CreateTaskRequest>,
) -> ApiResult {
    let user = require_user(&state, &headers).await?;
    let title = validate_task_title(&payload.title).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let notes = validate_notes(&payload.notes).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    if parse_date(&payload.scheduled_date).is_none() {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "scheduledDate must be YYYY-MM-DD",
        ));
    }
    let (rec_type, rec_interval, rec_days, rec_month_day) = validate_recurrence(
        payload.kind,
        payload.recurrence_type,
        payload.recurrence_interval,
        payload.recurrence_days,
        payload.recurrence_month_day,
    )
    .map_err(|m| err(StatusCode::BAD_REQUEST, m))?;

    let default_rollover = match (payload.kind, rec_type) {
        (TaskKind::OneOff, _) => true,
        (TaskKind::Repeating, Some(RecurrenceType::AfterCompletion)) => true,
        (TaskKind::Repeating, _) => false,
    };
    let rollover = if rec_type == Some(RecurrenceType::Daily) {
        false
    } else {
        payload.rollover_if_missed.unwrap_or(default_rollover)
    };

    let input = NewTaskInput {
        id: generate_task_id(),
        user_id: user.id,
        title,
        notes,
        kind: payload.kind,
        scheduled_date: payload.scheduled_date,
        recurrence_type: rec_type,
        recurrence_interval: rec_interval,
        recurrence_days: rec_days,
        recurrence_month_day: rec_month_day,
        rollover_if_missed: rollover,
    };

    let db = state.db.clone();
    let created = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        create_task(&conn, &input)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok((StatusCode::CREATED, Json(json!(created))).into_response())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskRequest {
    pub title: Option<String>,
    pub notes: Option<String>,
    pub kind: Option<TaskKind>,
    pub scheduled_date: Option<String>,
    pub recurrence_type: Option<RecurrenceType>,
    pub recurrence_interval: Option<u32>,
    pub recurrence_days: Option<Vec<u8>>,
    pub recurrence_month_day: Option<u8>,
    pub rollover_if_missed: Option<bool>,
    pub archived: Option<bool>,
}

pub async fn tasks_update(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    Json(payload): Json<UpdateTaskRequest>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let db = state.db.clone();
    let uid = user.id.clone();
    let tid = task_id.clone();

    let existing = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        get_task_for_user(&conn, &uid, &tid)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?
    .ok_or_else(|| err(StatusCode::NOT_FOUND, "Task not found"))?;

    let mut next = existing;
    if let Some(ref title) = payload.title {
        next.title = validate_task_title(title).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    }
    if let Some(ref notes) = payload.notes {
        next.notes = validate_notes(notes).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    }
    if let Some(ref sched) = payload.scheduled_date {
        if parse_date(sched).is_none() {
            return Err(err(
                StatusCode::BAD_REQUEST,
                "scheduledDate must be YYYY-MM-DD",
            ));
        }
        next.scheduled_date = sched.clone();
    }
    if let Some(kind) = payload.kind {
        next.kind = kind;
    }
    if payload.recurrence_type.is_some() {
        next.recurrence_type = payload.recurrence_type;
    }
    if payload.recurrence_interval.is_some() {
        next.recurrence_interval = payload.recurrence_interval;
    }
    if payload.recurrence_days.is_some() {
        next.recurrence_days = payload.recurrence_days;
    }
    if payload.recurrence_month_day.is_some() {
        next.recurrence_month_day = payload.recurrence_month_day;
    }

    let (rt, ri, rd, rmd) = validate_recurrence(
        next.kind,
        next.recurrence_type,
        next.recurrence_interval,
        next.recurrence_days.clone(),
        next.recurrence_month_day,
    )
    .map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    next.recurrence_type = rt;
    next.recurrence_interval = ri;
    next.recurrence_days = rd;
    next.recurrence_month_day = rmd;

    if let Some(roll) = payload.rollover_if_missed {
        next.rollover_if_missed = roll;
    }
    if next.recurrence_type == Some(RecurrenceType::Daily) {
        next.rollover_if_missed = false;
    }
    if let Some(archived) = payload.archived {
        next.archived_at = if archived { Some(now_rfc3339()) } else { None };
    }

    let db = state.db.clone();
    let saved = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        update_task(&conn, &next)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(json!(saved)))
}

pub async fn tasks_delete(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    let db = state.db.clone();
    let deleted = tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        delete_task(&conn, &user.id, &task_id)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    if !deleted {
        return Err(err(StatusCode::NOT_FOUND, "Task not found"));
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReorderRequest {
    pub task_ids: Vec<String>,
}

pub async fn tasks_reorder(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<ReorderRequest>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    if payload.task_ids.len() > 500 {
        return Err(err(StatusCode::BAD_REQUEST, "Too many task IDs"));
    }
    let db = state.db.clone();
    let ids = payload.task_ids;
    tokio::task::spawn_blocking(move || {
        let conn = db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        reorder_tasks(&conn, &user.id, &ids)
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Database error"))?;

    Ok(Json(json!({ "ok": true })))
}

#[derive(Debug, Deserialize)]
pub struct CompleteTaskRequest {
    pub date: String,
}

pub async fn tasks_complete(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    Json(payload): Json<CompleteTaskRequest>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    if parse_date(&payload.date).is_none() {
        return Err(err(StatusCode::BAD_REQUEST, "date must be YYYY-MM-DD"));
    }

    let db = state.db.clone();
    let date = payload.date.clone();
    let tid = task_id.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<String, &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        if get_task_for_user(&conn, &user.id, &tid)
            .map_err(|_| "db")?
            .is_none()
        {
            return Err("not_found");
        }
        mark_task_complete(&conn, &user.id, &tid, &date).map_err(|_| "db")
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    match result {
        Ok(completed_at) => Ok(Json(json!({
            "ok": true,
            "taskId": task_id,
            "date": payload.date,
            "completedAt": completed_at,
        }))),
        Err("not_found") => Err(err(StatusCode::NOT_FOUND, "Task not found")),
        Err(_) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    }
}

#[derive(Debug, Deserialize)]
pub struct UncompleteQuery {
    pub date: String,
}

pub async fn tasks_uncomplete(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    Query(query): Query<UncompleteQuery>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    if parse_date(&query.date).is_none() {
        return Err(err(StatusCode::BAD_REQUEST, "date must be YYYY-MM-DD"));
    }

    let db = state.db.clone();
    let date = query.date.clone();
    let tid = task_id.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<(), &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        if get_task_for_user(&conn, &user.id, &tid)
            .map_err(|_| "db")?
            .is_none()
        {
            return Err("not_found");
        }
        unmark_task_complete(&conn, &user.id, &tid, &date).map_err(|_| "db")?;
        Ok(())
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    match result {
        Ok(()) => Ok(Json(json!({ "ok": true }))),
        Err("not_found") => Err(err(StatusCode::NOT_FOUND, "Task not found")),
        Err(_) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkipRequest {
    pub occurrence_date: String,
}

pub async fn tasks_skip(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    Json(payload): Json<SkipRequest>,
) -> ApiResult<Json<Value>> {
    let user = require_user(&state, &headers).await?;
    if parse_date(&payload.occurrence_date).is_none() {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "occurrenceDate must be YYYY-MM-DD",
        ));
    }

    let db = state.db.clone();
    let occ = payload.occurrence_date.clone();
    let tid = task_id.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<(), &'static str> {
        let conn = db.lock().map_err(|_| "db")?;
        if get_task_for_user(&conn, &user.id, &tid)
            .map_err(|_| "db")?
            .is_none()
        {
            return Err("not_found");
        }
        skip_task_occurrence(&conn, &user.id, &tid, &occ).map_err(|_| "db")?;
        Ok(())
    })
    .await
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Worker join error"))?;

    match result {
        Ok(()) => Ok(Json(json!({ "ok": true }))),
        Err("not_found") => Err(err(StatusCode::NOT_FOUND, "Task not found")),
        Err(_) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, "Database error")),
    }
}
