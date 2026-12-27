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

    // Create a daily repeating task starting Dec 27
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

    // Before ticking: appears in To Do, Done is empty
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

    // Tick it on Dec 27 -> moves cleanly to Dec 27 Done column!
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

    // Tomorrow (Dec 28): fresh in To Do, Done is empty!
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

    // One-off with rollover ON (scheduled Dec 26)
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

    // One-off with rollover OFF (scheduled Dec 26)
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

    // On Dec 27 (today): ONLY the rollover ON task carries over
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

    // Gently skip the rolled-over task -> Today is clean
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
