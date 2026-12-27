use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use todo_server::{AppState, Config, build_router, db};
use tower::ServiceExt;

fn test_app() -> Router {
    let conn = db::open_in_memory_db().expect("in-memory db");
    let state = AppState::new(conn, Config::default());
    build_router(state)
}

async fn send_json(
    app: &Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        builder = builder.header(header::COOKIE, c);
    }
    let req = if let Some(b) = body {
        builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };

    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let set_cookie = res
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).to_string());
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let json_body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, set_cookie, json_body)
}

async fn register_user(app: &Router, name: &str, pin: &str) -> String {
    let (status, cookie, _) = send_json(
        app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "name": name, "pin": pin })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    cookie.expect("session cookie")
}

#[tokio::test]
async fn health_and_auth_lifecycle() {
    let app = test_app();

    let (status, _, body) = send_json(&app, Method::GET, "/api/v1/health", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "ok");

    let cookie = register_user(&app, "Deem", "1234").await;

    let (status, _, me) = send_json(&app, Method::GET, "/api/v1/auth/me", Some(&cookie), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["displayName"], "Deem");
    assert_eq!(me["settings"]["dayResetHour"], 4);

    // Change PIN
    let (status, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/pin",
        Some(&cookie),
        Some(json!({ "currentPin": "1234", "newPin": "5678" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Old PIN fails, new PIN succeeds
    let (status, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({ "name": "deem", "pin": "1234" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, new_cookie, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({ "name": "Deem", "pin": "5678" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(new_cookie.is_some());

    // Logout invalidates session
    let (status, _, _) =
        send_json(&app, Method::POST, "/api/v1/auth/logout", Some(&cookie), None).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = send_json(&app, Method::GET, "/api/v1/auth/me", Some(&cookie), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn repeating_daily_task_moves_to_done_today_and_resets_tomorrow() {
    let app = test_app();
    let cookie = register_user(&app, "Deem", "2468").await;

    let (status, _, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Take vitamins",
            "kind": "repeating",
            "scheduledDate": "2026-12-27",
            "recurrenceType": "daily"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let task_id = created["id"].as_str().unwrap().to_string();

    let (status, _, board) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(board["todo"].as_array().unwrap().len(), 1);
    assert_eq!(board["done"].as_array().unwrap().len(), 0);

    // Tick on Dec 27 -> moves cleanly to Dec 27 Done column
    let (status, _, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/tasks/{task_id}/complete"),
        Some(&cookie),
        Some(json!({ "date": "2026-12-27" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, _, board_done) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(board_done["todo"].as_array().unwrap().len(), 0);
    assert_eq!(board_done["done"].as_array().unwrap().len(), 1);
    assert_eq!(board_done["done"][0]["title"], "Take vitamins");

    // Tomorrow (Dec 28): fresh in To Do, Done empty
    let (_, _, tomorrow) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-28&today=2026-12-28",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(tomorrow["todo"].as_array().unwrap().len(), 1);
    assert_eq!(tomorrow["done"].as_array().unwrap().len(), 0);

    // Untick on Dec 27 -> returns to Dec 27 To Do
    let (status, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/tasks/{task_id}/complete?date=2026-12-27"),
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, _, board_unticked) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(board_unticked["todo"].as_array().unwrap().len(), 1);
    assert_eq!(board_unticked["done"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn per_task_rollover_on_vs_off_and_skip() {
    let app = test_app();
    let cookie = register_user(&app, "Deem", "1111").await;

    let (_, _, roll_task) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Pay electric bill",
            "kind": "one_off",
            "scheduledDate": "2026-12-26",
            "rolloverIfMissed": true
        })),
    )
    .await;
    let roll_id = roll_task["id"].as_str().unwrap().to_string();

    let (_, _, no_roll_task) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Watch live stream",
            "kind": "one_off",
            "scheduledDate": "2026-12-26",
            "rolloverIfMissed": false
        })),
    )
    .await;
    assert_eq!(no_roll_task["rolloverIfMissed"], false);

    // On Dec 27: ONLY rollover ON task carries over
    let (_, _, board) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    let todo = board["todo"].as_array().unwrap();
    assert_eq!(todo.len(), 1);
    assert_eq!(todo[0]["title"], "Pay electric bill");
    assert_eq!(todo[0]["rolledOverFrom"], "2026-12-26");

    // Gently skip -> Today is clean
    let (status, _, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/tasks/{roll_id}/skip"),
        Some(&cookie),
        Some(json!({ "occurrenceDate": "2026-12-26" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, _, board_after_skip) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(board_after_skip["todo"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn week_endpoint_projects_7_days_and_supports_midweek_ticking_and_one_offs() {
    let app = test_app();
    let cookie = register_user(&app, "Deem", "2222").await;

    // 2026-12-27 is Sunday; Dec 28 = Mon, Dec 29 = Tue, Dec 30 = Wed, Dec 31 = Thu, Jan 1 = Fri, Jan 2 = Sat
    let (_, _, daily) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Stretch",
            "kind": "repeating",
            "scheduledDate": "2026-12-27",
            "recurrenceType": "daily"
        })),
    )
    .await;
    let daily_id = daily["id"].as_str().unwrap().to_string();

    // Mon & Wed only
    let _ = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Pilates",
            "kind": "repeating",
            "scheduledDate": "2026-12-27",
            "recurrenceType": "specific_days",
            "recurrenceDays": [1, 3]
        })),
    )
    .await;

    // One-off scheduled for Wednesday Dec 30
    let _ = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Dentist appointment",
            "kind": "one_off",
            "scheduledDate": "2026-12-30",
            "rolloverIfMissed": true
        })),
    )
    .await;

    // Complete daily task on Sunday Dec 27
    let _ = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/tasks/{daily_id}/complete"),
        Some(&cookie),
        Some(json!({ "date": "2026-12-27" })),
    )
    .await;

    let (status, _, week) = send_json(
        &app,
        Method::GET,
        "/api/v1/week?start=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let days = week["days"].as_array().unwrap();
    assert_eq!(days.len(), 7);
    assert_eq!(days[0]["date"], "2026-12-27");
    assert_eq!(days[6]["date"], "2027-01-02");

    // Day 0 (Sun Dec 27): Stretch is in Done, To Do empty
    assert_eq!(days[0]["done"].as_array().unwrap().len(), 1);
    assert_eq!(days[0]["done"][0]["title"], "Stretch");
    assert_eq!(days[0]["todo"].as_array().unwrap().len(), 0);

    // Day 1 (Mon Dec 28): Stretch + Pilates in To Do
    let mon_titles: Vec<&str> = days[1]["todo"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap())
        .collect();
    assert_eq!(mon_titles, vec!["Stretch", "Pilates"]);

    // Day 2 (Tue Dec 29): only Stretch
    assert_eq!(days[2]["todo"].as_array().unwrap().len(), 1);
    assert_eq!(days[2]["todo"][0]["title"], "Stretch");

    // Day 3 (Wed Dec 30): Stretch + Pilates + Dentist appointment
    let wed_titles: Vec<&str> = days[3]["todo"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap())
        .collect();
    assert_eq!(wed_titles, vec!["Stretch", "Pilates", "Dentist appointment"]);

    // Day 4 (Thu Dec 31): only Stretch
    assert_eq!(days[4]["todo"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn routines_pause_resume_preserves_history() {
    let app = test_app();
    let cookie = register_user(&app, "Deem", "3333").await;

    let (_, _, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Evening walk",
            "kind": "repeating",
            "scheduledDate": "2026-12-25",
            "recurrenceType": "daily"
        })),
    )
    .await;
    let id = created["id"].as_str().unwrap().to_string();

    // Complete on Dec 26
    let _ = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/tasks/{id}/complete"),
        Some(&cookie),
        Some(json!({ "date": "2026-12-26" })),
    )
    .await;

    // Pause routine
    let (status, _, patched) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/tasks/{id}"),
        Some(&cookie),
        Some(json!({ "archived": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(patched["archivedAt"].is_string());

    // Hidden from Dec 27 To Do
    let (_, _, today_board) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(today_board["todo"].as_array().unwrap().len(), 0);

    // Still preserved in Dec 26 Done & History Logbook!
    let (_, _, yest_board) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-26&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(yest_board["done"].as_array().unwrap().len(), 1);

    let (_, _, routines_res) = send_json(
        &app,
        Method::GET,
        "/api/v1/routines?today=2026-12-27&days=14",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(routines_res["routines"].as_array().unwrap().len(), 1);
    assert!(routines_res["routines"][0]["task"]["archivedAt"].is_string());

    // Resume routine -> reappears on Dec 27
    let (status, _, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/tasks/{id}"),
        Some(&cookie),
        Some(json!({ "archived": false })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, _, resumed_board) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(resumed_board["todo"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn edit_reorder_delete_and_settings() {
    let app = test_app();
    let cookie = register_user(&app, "Deem", "4444").await;

    let (_, _, t1) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "First",
            "kind": "one_off",
            "scheduledDate": "2026-12-27",
            "rolloverIfMissed": true
        })),
    )
    .await;
    let (_, _, t2) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie),
        Some(json!({
            "title": "Second",
            "kind": "one_off",
            "scheduledDate": "2026-12-27",
            "rolloverIfMissed": true
        })),
    )
    .await;
    let id1 = t1["id"].as_str().unwrap().to_string();
    let id2 = t2["id"].as_str().unwrap().to_string();

    // Reorder: Second before First
    let (status, _, _) = send_json(
        &app,
        Method::PUT,
        "/api/v1/tasks/reorder",
        Some(&cookie),
        Some(json!({ "taskIds": [id2, id1] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, _, board) = send_json(
        &app,
        Method::GET,
        "/api/v1/day?date=2026-12-27&today=2026-12-27",
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(board["todo"][0]["title"], "Second");
    assert_eq!(board["todo"][1]["title"], "First");

    // Edit title, notes, and reschedule First to Tomorrow
    let (status, _, updated) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/tasks/{id1}"),
        Some(&cookie),
        Some(json!({
            "title": "First (updated)",
            "notes": "Bring receipt",
            "scheduledDate": "2026-12-28",
            "rolloverIfMissed": false
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["title"], "First (updated)");
    assert_eq!(updated["notes"], "Bring receipt");
    assert_eq!(updated["rolloverIfMissed"], false);

    // Delete Second
    let (status, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/tasks/{id2}"),
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Update settings (night-owl reset hour, theme, default rollover)
    let (status, _, s) = send_json(
        &app,
        Method::PUT,
        "/api/v1/settings",
        Some(&cookie),
        Some(json!({
            "dayResetHour": 3,
            "theme": "dark",
            "defaultOneOffRollover": false
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(s["dayResetHour"], 3);
    assert_eq!(s["theme"], "dark");
    assert_eq!(s["defaultOneOffRollover"], false);

    // Reject invalid dayResetHour
    let (status, _, _) = send_json(
        &app,
        Method::PUT,
        "/api/v1/settings",
        Some(&cookie),
        Some(json!({ "dayResetHour": 9 })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn user_isolation_and_history_endpoints() {
    let app = test_app();
    let cookie_a = register_user(&app, "Alice", "1234").await;
    let cookie_b = register_user(&app, "Bob", "5678").await;

    let (_, _, task_a) = send_json(
        &app,
        Method::POST,
        "/api/v1/tasks",
        Some(&cookie_a),
        Some(json!({
            "title": "Water plants",
            "kind": "repeating",
            "scheduledDate": "2026-12-27",
            "recurrenceType": "after_completion",
            "recurrenceInterval": 4
        })),
    )
    .await;
    let id_a = task_a["id"].as_str().unwrap().to_string();

    // User B cannot see or mutate User A's task
    let (status, _, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/tasks/{id_a}"),
        Some(&cookie_b),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // User A completes task -> appears in History logbook & routines
    let (status, _, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/tasks/{id_a}/complete"),
        Some(&cookie_a),
        Some(json!({ "date": "2026-12-27" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, hist) = send_json(
        &app,
        Method::GET,
        "/api/v1/history?today=2026-12-27&days=14",
        Some(&cookie_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(hist["routines"].as_array().unwrap().len(), 1);
    assert_eq!(hist["routines"][0]["nextDueDate"], "2026-12-31");
    assert_eq!(hist["logbook"].as_array().unwrap().len(), 1);
    assert_eq!(hist["logbook"][0]["entries"][0]["title"], "Water plants");
}
