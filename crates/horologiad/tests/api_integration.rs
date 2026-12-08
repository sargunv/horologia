use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, COOKIE, SET_COOKIE};
use axum::http::{Method, Request, StatusCode};
use chrono::{Duration, Timelike, Utc};
use horologia_core::{
    Area, AreaSummary, AwayPeriod, CalendarDuration, CalendarPattern, DurationUnit,
    HouseholdSettings, MissPolicy, Ownership, PreferredDays, RuleExecutionRecord, RuleMode,
    RuleRevision, RuleScript, RuleSimulateResponse, Schedule, SchedulePreviewResponse, SnapMode,
    TaskEvent, TaskModifiers, TaskStatusBucket, TaskWithProjection, User, Weekday, WidgetSummary,
};
use horologia_store::Store;
use horologiad::error::ApiErrorBody;
use horologiad::routes::auth::{AuthSessionResponse, AuthStatusResponse};
use horologiad::routes::health::HealthResponse;
use horologiad::routes::tasks::TaskActionResponse;
use horologiad::routes::tokens::CreatedApiTokenResponse;
use horologiad::rules::{run_day_tick, run_overdue_check};
use horologiad::{AppState, build_router};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tower::ServiceExt;

struct TestApp {
    state: AppState,
    router: axum::Router,
}

impl TestApp {
    async fn new() -> Self {
        let store = Store::connect_in_memory().await.expect("in-memory store");
        let state = AppState::new(store);
        let router = build_router(state.clone());
        Self { state, router }
    }

    async fn send(&self, req: Request<Body>) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
        let resp = self
            .router
            .clone()
            .oneshot(req)
            .await
            .expect("router oneshot");
        let status = resp.status();
        let headers = resp.headers().clone();
        let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .expect("body bytes");
        (status, headers, bytes.to_vec())
    }

    async fn json_request(
        &self,
        method: Method,
        uri: &str,
        cookie: Option<&str>,
        bearer: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
        let mut builder = Request::builder().method(method.clone()).uri(uri);
        if let Some(c) = cookie {
            builder = builder.header(COOKIE, c);
            if bearer.is_none() && !matches!(method, Method::GET | Method::HEAD | Method::OPTIONS) {
                builder = builder
                    .header("host", "localhost")
                    .header("origin", "http://localhost");
            }
        }
        if let Some(b) = bearer {
            builder = builder.header(AUTHORIZATION, format!("Bearer {b}"));
        }
        let body = match body {
            Some(v) => {
                builder = builder.header(CONTENT_TYPE, "application/json");
                Body::from(serde_json::to_vec(&v).unwrap())
            }
            None => Body::empty(),
        };
        let req = builder.body(body).unwrap();
        self.send(req).await
    }

    async fn setup_admin(&self) -> (User, String) {
        let (status, headers, body) = self
            .json_request(
                Method::POST,
                "/api/v1/auth/setup",
                None,
                None,
                Some(json!({
                    "username": "alice",
                    "displayName": "Alice",
                    "password": "super-secret-password",
                    "householdName": "Maple House",
                    "timezone": "America/Los_Angeles"
                })),
            )
            .await;
        assert_eq!(
            status,
            StatusCode::OK,
            "setup failed: {}",
            String::from_utf8_lossy(&body)
        );
        let cookie = extract_cookie_pair(&headers).expect("session cookie");
        let parsed: AuthSessionResponse = parse_json(&body);
        (parsed.user, cookie)
    }
}

fn parse_json<T: DeserializeOwned>(bytes: &[u8]) -> T {
    serde_json::from_slice(bytes).unwrap_or_else(|e| {
        panic!(
            "failed to decode JSON ({e}): {}",
            String::from_utf8_lossy(bytes)
        )
    })
}

fn extract_cookie_pair(headers: &axum::http::HeaderMap) -> Option<String> {
    let val = headers.get(SET_COOKIE)?.to_str().ok()?;
    let pair = val.split(';').next()?.trim();
    Some(pair.to_string())
}

#[tokio::test]
async fn health_auth_users_and_tokens_lifecycle() {
    let app = TestApp::new().await;

    // 1. Public health & initial auth status
    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/health", None, None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let health: HealthResponse = parse_json(&body);
    assert_eq!(health.status, "ok");
    assert_eq!(health.api_version, 1);
    assert!(health.min_client_version.is_none());
    assert!(health.capabilities.contains(&"away_periods".to_string()));
    assert!(health.capabilities.contains(&"rules".to_string()));
    assert!(health.capabilities.contains(&"widget".to_string()));
    assert!(!health.capabilities.contains(&"oidc_mobile".to_string()));
    assert!(!health.capabilities.contains(&"steward".to_string()));
    assert_eq!(health.timezone, "UTC");

    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/auth/status", None, None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let auth_status: AuthStatusResponse = parse_json(&body);
    assert!(!auth_status.authenticated);
    assert!(auth_status.setup_required);
    assert!(!auth_status.oidc_enabled);
    assert!(auth_status.user.is_none());

    // 2. Unauthenticated protected route -> 401 ApiError
    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/tasks", None, None, None)
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let err: ApiErrorBody = parse_json(&body);
    assert_eq!(err.code, "unauthorized");

    // 3. OIDC not configured -> 501
    let (status, _, _) = app
        .json_request(Method::GET, "/api/v1/auth/oidc/login", None, None, None)
        .await;
    assert_eq!(status, StatusCode::NOT_IMPLEMENTED);

    // 4. First-time setup
    let (admin, cookie) = app.setup_admin().await;
    assert_eq!(admin.username, "alice");
    assert!(admin.is_admin);

    // Setup cannot be run twice
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/setup",
            None,
            None,
            Some(json!({
                "username": "mallory",
                "displayName": "Mallory",
                "password": "password"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Auth status with cookie
    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/auth/status",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let auth_status: AuthStatusResponse = parse_json(&body);
    assert!(auth_status.authenticated);
    assert!(!auth_status.setup_required);
    assert_eq!(auth_status.user.unwrap().id, admin.id);

    // 5. Household settings get + patch + invalid timezone check
    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/household", Some(&cookie), None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let household: HouseholdSettings = parse_json(&body);
    assert_eq!(household.name, "Maple House");
    assert_eq!(household.timezone, "America/Los_Angeles");

    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            "/api/v1/household",
            Some(&cookie),
            None,
            Some(json!({ "timezone": "Not/A_Real_Zone" })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, body) = app
        .json_request(
            Method::PATCH,
            "/api/v1/household",
            Some(&cookie),
            None,
            Some(json!({ "name": "Oak House", "timezone": "America/New_York" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let household: HouseholdSettings = parse_json(&body);
    assert_eq!(household.name, "Oak House");
    assert_eq!(household.timezone, "America/New_York");

    // 6. Logout invalidates session cookie
    let (status, headers, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/logout",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(headers.get(SET_COOKIE).is_some());

    let (status, _, _) = app
        .json_request(Method::GET, "/api/v1/household", Some(&cookie), None, None)
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 7. Login with wrong vs right password
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/login",
            None,
            None,
            Some(json!({ "username": "alice", "password": "wrong" })),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, headers, body) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/login",
            None,
            None,
            Some(json!({ "username": "alice", "password": "super-secret-password" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let cookie = extract_cookie_pair(&headers).expect("new session cookie");
    let session: AuthSessionResponse = parse_json(&body);
    assert_eq!(session.user.id, admin.id);

    // 8. API tokens create, authenticate, list (check lastUsedAt), delete
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tokens",
            Some(&cookie),
            None,
            Some(json!({ "name": "iOS Widget" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let created_token: CreatedApiTokenResponse = parse_json(&body);
    assert!(created_token.plaintext.starts_with("horo_"));
    assert_eq!(created_token.plaintext.len(), "horo_".len() + 32);
    assert_eq!(created_token.token.prefix, created_token.plaintext[..13]);

    // Use Bearer token
    let (status, _, _) = app
        .json_request(
            Method::GET,
            "/api/v1/household",
            None,
            Some(&created_token.plaintext),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/tokens",
            None,
            Some(&created_token.plaintext),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let tokens: Vec<horologia_core::ApiToken> = parse_json(&body);
    assert_eq!(tokens.len(), 1);
    assert!(tokens[0].last_used_at.is_some());

    let (status, _, _) = app
        .json_request(
            Method::DELETE,
            &format!("/api/v1/tokens/{}", created_token.token.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Deleted bearer token rejected
    let (status, _, _) = app
        .json_request(
            Method::GET,
            "/api/v1/household",
            None,
            Some(&created_token.plaintext),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 9. Users CRUD + prevent deleting last remaining user
    let (status, _, _) = app
        .json_request(
            Method::DELETE,
            &format!("/api/v1/users/{}", admin.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&cookie),
            None,
            Some(json!({
                "username": "bob",
                "displayName": "Bob",
                "password": "bob-password"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/users/{}", bob.id),
            Some(&cookie),
            None,
            Some(json!({ "displayName": "Robert", "accentColor": "#112233" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let bob_updated: User = parse_json(&body);
    assert_eq!(bob_updated.display_name, "Robert");
    assert_eq!(bob_updated.accent_color, "#112233");

    let (status, _, _) = app
        .json_request(
            Method::DELETE,
            &format!("/api/v1/users/{}", bob.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn areas_crud_and_summary_metrics() {
    let app = TestApp::new().await;
    let (_, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/areas",
            Some(&cookie),
            None,
            Some(json!({ "name": "Kitchen", "icon": "utensils", "color": "#C47D3B", "sortOrder": 1 })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let kitchen: Area = parse_json(&body);
    assert_eq!(kitchen.slug, "kitchen");

    let (status, _, body) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/areas/{}", kitchen.id),
            Some(&cookie),
            None,
            Some(json!({ "name": "Main Kitchen" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let updated_kitchen: Area = parse_json(&body);
    assert_eq!(updated_kitchen.name, "Main Kitchen");

    let (_, tz) = app.state.household_with_tz().await.unwrap();
    let today = horologia_core::local_date_in_tz(Utc::now(), tz);
    let yesterday = today - Duration::days(2);

    // Overdue task
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Clean oven",
                "areaId": kitchen.id,
                "schedule": { "kind": "once", "due": yesterday }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    // Due today task
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Wipe counters",
                "areaId": kitchen.id,
                "schedule": { "kind": "once", "due": today }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    // Fresh task
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Descale kettle",
                "areaId": kitchen.id,
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 30, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/areas", Some(&cookie), None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let summaries: Vec<AreaSummary> = parse_json(&body);
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].task_count, 3);
    assert_eq!(summaries[0].due_count, 2);
    assert_eq!(summaries[0].overdue_count, 1);
    assert_eq!(summaries[0].anytime_count, 0);
    assert_eq!(summaries[0].scheduled_count, 3);
    assert!(summaries[0].max_dueness.unwrap() > 1.0);

    let (status, _, _) = app
        .json_request(
            Method::DELETE,
            &format!("/api/v1/areas/{}", kitchen.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn tasks_actions_preview_undo_rotation_and_away_periods() {
    let app = TestApp::new().await;
    let (alice, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&cookie),
            None,
            Some(json!({ "username": "bob", "displayName": "Bob" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);

    // Schedule preview
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/schedules/preview",
            Some(&cookie),
            None,
            Some(json!({
                "schedule": Schedule::AfterCompletion {
                    interval: CalendarDuration {
                        count: 2,
                        unit: DurationUnit::Weeks,
                    }
                },
                "modifiers": TaskModifiers {
                    preferred_days: Some(PreferredDays {
                        weekdays: vec![Weekday::Sat],
                        mode: SnapMode::Next,
                    }),
                    ..Default::default()
                },
                "count": 4
            })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let preview: SchedulePreviewResponse = parse_json(&body);
    assert_eq!(preview.upcoming.len(), 4);
    assert_eq!(preview.if_completed_late.len(), 4);

    // Create rotating chore
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Vacuum living room",
                "ownership": Ownership::Rotating {
                    user_ids: vec![alice.id.clone(), bob.id.clone()],
                    next_index: 0,
                },
                "schedule": Schedule::AfterCompletion {
                    interval: CalendarDuration { count: 7, unit: DurationUnit::Days }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let vacuum: TaskWithProjection = parse_json(&body);
    assert_eq!(
        vacuum.projection.effective_assignee_id.as_deref(),
        Some(alice.id.as_str())
    );

    // Bob pitches in on Alice's turn -> next turn goes to Alice (index 0)
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", vacuum.task.id),
            Some(&cookie),
            None,
            Some(json!({ "actorUserId": bob.id, "note": "Pitched in!" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let action_resp: TaskActionResponse = parse_json(&body);
    assert_eq!(
        action_resp.task.projection.effective_assignee_id.as_deref(),
        Some(alice.id.as_str())
    );
    assert_eq!(
        action_resp.task.projection.last_completed_by.as_deref(),
        Some(bob.id.as_str())
    );

    // Alice completes -> rotates to Bob
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", vacuum.task.id),
            Some(&cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let action_resp2: TaskActionResponse = parse_json(&body);
    assert_eq!(
        action_resp2
            .task
            .projection
            .effective_assignee_id
            .as_deref(),
        Some(bob.id.as_str())
    );

    // Undo Alice's completion -> lastCompletedBy reverts to Bob
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", vacuum.task.id),
            Some(&cookie),
            None,
            Some(json!({ "eventId": action_resp2.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let undone: TaskWithProjection = parse_json(&body);
    assert_eq!(
        undone.projection.last_completed_by.as_deref(),
        Some(bob.id.as_str())
    );

    // Snooze & unsnooze
    let snooze_until = Utc::now() + Duration::days(2);
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/snooze", vacuum.task.id),
            Some(&cookie),
            None,
            Some(json!({ "until": snooze_until, "note": "Busy today" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let snoozed: TaskActionResponse = parse_json(&body);
    assert_eq!(snoozed.task.projection.bucket, TaskStatusBucket::Snoozed);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/unsnooze", vacuum.task.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let unsnoozed: TaskWithProjection = parse_json(&body);
    assert_ne!(unsnoozed.projection.bucket, TaskStatusBucket::Snoozed);

    // Skip
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/skip", vacuum.task.id),
            Some(&cookie),
            None,
            Some(json!({ "note": "Out for dinner" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let skipped: TaskActionResponse = parse_json(&body);
    assert_eq!(skipped.event.kind, horologia_core::TaskEventKind::Skipped);

    // Away period validation & freeze behavior
    let (_, tz) = app.state.household_with_tz().await.unwrap();
    let today = horologia_core::local_date_in_tz(Utc::now(), tz);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/away-periods",
            Some(&cookie),
            None,
            Some(json!({
                "label": "Backwards",
                "startDate": today + Duration::days(3),
                "endDate": today
            })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/away-periods",
            Some(&cookie),
            None,
            Some(json!({
                "label": "Japan trip",
                "startDate": today - Duration::days(1),
                "endDate": today + Duration::days(5)
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let away: AwayPeriod = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/tasks/{}", vacuum.task.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let frozen: TaskWithProjection = parse_json(&body);
    assert_eq!(frozen.projection.bucket, TaskStatusBucket::PausedAway);

    // Delete away period -> unfreezes
    let (status, _, _) = app
        .json_request(
            Method::DELETE,
            &format!("/api/v1/away-periods/{}", away.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Calendar Accumulate task: complete clears oldest open occurrence
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Pay rent",
                "schedule": Schedule::Calendar {
                    pattern: CalendarPattern::Daily {
                        every_n_days: 1,
                        anchor_date: Some(today - Duration::days(2)),
                    },
                    miss_policy: MissPolicy::Accumulate,
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let rent: TaskWithProjection = parse_json(&body);
    assert_eq!(rent.projection.open_occurrence_count, 3);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", rent.task.id),
            Some(&cookie),
            None,
            None, // Empty body should also work!
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let rent_after: TaskActionResponse = parse_json(&body);
    assert_eq!(
        rent_after.event.for_occurrence_date,
        Some(today - Duration::days(2))
    );
    assert_eq!(rent_after.task.projection.open_occurrence_count, 2);

    // Events history endpoint
    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/events?taskId={}", vacuum.task.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let events: Vec<TaskEvent> = parse_json(&body);
    assert!(!events.is_empty());

    // Pause filtering (`includePaused=false`) and archiving
    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", vacuum.task.id),
            Some(&cookie),
            None,
            Some(json!({ "paused": true })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/tasks?includePaused=false",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let unpaused: Vec<TaskWithProjection> = parse_json(&body);
    assert!(unpaused.iter().all(|t| t.task.id != vacuum.task.id));
}

#[tokio::test]
async fn starlark_rules_simulate_live_execute_shadow_rollback_day_tick_and_widget() {
    let app = TestApp::new().await;
    let (alice, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&cookie),
            None,
            Some(json!({ "username": "bob", "displayName": "Bob" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/areas",
            Some(&cookie),
            None,
            Some(json!({ "name": "Bedroom" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bedroom: Area = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Wash bedsheets",
                "slug": "wash-bedsheets",
                "areaId": bedroom.id,
                "ownership": Ownership::Fixed { user_id: alice.id.clone() },
                "schedule": Schedule::AfterCompletion {
                    interval: CalendarDuration { count: 14, unit: DurationUnit::Days }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let wash: TaskWithProjection = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Put fresh sheets on bed",
                "slug": "put-fresh-sheets-on-bed",
                "areaId": bedroom.id,
                "ownership": Ownership::Fixed { user_id: bob.id.clone() },
                "schedule": Schedule::Once { due: None }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let fresh_sheets: TaskWithProjection = parse_json(&body);
    assert!(fresh_sheets.task.due_override_at.is_none());

    // Invalid Starlark syntax -> 400
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&cookie),
            None,
            Some(json!({
                "name": "Broken",
                "source": "def broken("
            })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let rule_v1 = r#"
def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []
    local = event.occurred_at_local
    if local.hour >= 21:
        due = ctx.next_morning(local.date, hour=9, minute=0)
    else:
        due = local.add_hours(2)
    return [
        schedule_task(
            task="put-fresh-sheets-on-bed",
            due_at=due,
            reason="bedsheets washed",
        ),
    ]
"#;

    // Create enabled rule
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&cookie),
            None,
            Some(json!({
                "name": "Bedsheets handoff",
                "mode": RuleMode::Enabled,
                "source": rule_v1,
                "summary": "Initial handoff rule"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let rule: RuleScript = parse_json(&body);

    // Simulate rule via HTTP
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/rules/simulate",
            Some(&cookie),
            None,
            Some(json!({
                "source": rule_v1,
                "days": 7,
                "triggerTaskSlug": "wash-bedsheets",
                "triggerKind": "completed"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let sim: RuleSimulateResponse = parse_json(&body);
    assert!(sim.valid);
    assert_eq!(sim.timeline.len(), 1);
    assert_eq!(sim.timeline[0].action_kind, "schedule_task");
    assert_eq!(sim.timeline[0].target_task, "put-fresh-sheets-on-bed");

    // Also create a shadow rule that would snooze wash-bedsheets — must NOT mutate in shadow mode
    let shadow_src = r#"
def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []
    return [snooze_task(task="wash-bedsheets", until=ctx.add_days(ctx.today(), 3), reason="shadow test")]
"#;
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&cookie),
            None,
            Some(json!({
                "name": "Shadow snoozer",
                "mode": RuleMode::Shadow,
                "source": shadow_src
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let shadow_rule: RuleScript = parse_json(&body);

    // Complete wash-bedsheets -> triggers both enabled & shadow rules
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", wash.task.id),
            Some(&cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let complete_resp: TaskActionResponse = parse_json(&body);
    assert_eq!(complete_resp.triggered_rules.len(), 2);
    assert!(
        complete_resp
            .triggered_rules
            .iter()
            .any(|r| r.rule_id == rule.id && !r.shadow && r.error.is_none())
    );
    assert!(
        complete_resp
            .triggered_rules
            .iter()
            .any(|r| r.rule_id == shadow_rule.id && r.shadow && r.error.is_none())
    );
    // Shadow rule must NOT have snoozed wash-bedsheets
    assert!(complete_resp.task.task.snoozed_until.is_none());

    // Target task `put-fresh-sheets-on-bed` now has `dueOverrideAt` set!
    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/tasks/{}", fresh_sheets.task.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let fresh_after: TaskWithProjection = parse_json(&body);
    assert!(fresh_after.task.due_override_at.is_some());

    // Check rule execution runs endpoint
    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/rules/{}/runs", rule.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let runs: Vec<RuleExecutionRecord> = parse_json(&body);
    assert_eq!(runs.len(), 1);

    // Edit rule source & rollback to rev 1
    let rule_v2 = "def on_complete(ctx, event):\n    return []\n";
    let (status, _, body) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/rules/{}", rule.id),
            Some(&cookie),
            None,
            Some(json!({ "source": rule_v2, "summary": "Temporarily disable actions" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let updated_rule: RuleScript = parse_json(&body);
    assert_eq!(updated_rule.source, rule_v2);

    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/rules/{}/revisions", rule.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let revs: Vec<RuleRevision> = parse_json(&body);
    assert_eq!(revs.len(), 2);
    let rev1 = revs.iter().find(|r| r.revision_number == 1).unwrap();

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/rules/{}/rollback", rule.id),
            Some(&cookie),
            None,
            Some(json!({ "revisionId": rev1.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let rolled_back: RuleScript = parse_json(&body);
    assert_eq!(rolled_back.source, rule_v1);

    // on_day_tick idempotency test
    let day_tick_src = r#"
def on_day_tick(ctx, date):
    return [spawn_task(title="Daily check " + date, due_at=date, notes="from tick")]
"#;
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&cookie),
            None,
            Some(json!({
                "name": "Daily spawner",
                "mode": RuleMode::Enabled,
                "source": day_tick_src
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let now = Utc::now();
    let first_tick = run_day_tick(&app.state, now).await.unwrap();
    assert_eq!(first_tick.len(), 1);
    let second_tick = run_day_tick(&app.state, now).await.unwrap();
    assert_eq!(
        second_tick.len(),
        0,
        "second tick on same date must be idempotent"
    );

    // Widget summary (household vs mine)
    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/widget?scope=household&limit=10",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let widget_all: WidgetSummary = parse_json(&body);
    // Should contain wash, fresh_sheets (assigned to Bob), and the spawned daily check (unassigned)
    assert!(
        widget_all
            .items
            .iter()
            .any(|i| i.id == fresh_sheets.task.id)
    );
    assert!(
        widget_all
            .items
            .iter()
            .any(|i| i.title.starts_with("Daily check"))
    );

    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/widget?scope=mine&limit=10",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let widget_mine: WidgetSummary = parse_json(&body);
    // Alice's `scope=mine` matches the app's Mine filter: only tasks assigned to Alice, so
    // neither Bob's fixed task nor the unassigned daily check.
    assert!(
        !widget_mine
            .items
            .iter()
            .any(|i| i.id == fresh_sheets.task.id)
    );
    assert!(
        !widget_mine
            .items
            .iter()
            .any(|i| i.title.starts_with("Daily check"))
    );
}

#[tokio::test]
async fn static_web_dir_spa_fallback_does_not_swallow_api_404() {
    let dir = std::env::temp_dir().join(format!("horologiad-web-test-{}", uuid::Uuid::now_v7()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("index.html"),
        "<html><body>Horologia SPA</body></html>",
    )
    .unwrap();
    std::fs::write(dir.join("app.js"), "console.log('hi');").unwrap();

    let store = Store::connect_in_memory().await.unwrap();
    let state = AppState::new(store).with_web_dir(Some(dir.clone()));
    let router = build_router(state);

    // Existing static asset
    let resp = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/app.js")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024).await.unwrap();
    assert_eq!(bytes, "console.log('hi');");

    // Client-side SPA route falls back to index.html
    let resp = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/areas/kitchen")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024).await.unwrap();
    assert!(String::from_utf8_lossy(&bytes).contains("Horologia SPA"));

    // Unknown /api/v1 route returns JSON 404, NOT index.html
    let resp = router
        .oneshot(
            Request::builder()
                .uri("/api/v1/does-not-exist")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024).await.unwrap();
    let err: ApiErrorBody = parse_json(&bytes);
    assert_eq!(err.code, "not_found");

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn starlark_complete_cascade_is_cycle_safe_and_reassign_works() {
    let app = TestApp::new().await;
    let (_alice, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&cookie),
            None,
            Some(json!({ "username": "bob", "displayName": "Bob" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Task A",
                "slug": "task-a",
                "schedule": Schedule::Once { due: None }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let task_a: TaskWithProjection = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Task B",
                "slug": "task-b",
                "schedule": Schedule::Once { due: None }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let task_b: TaskWithProjection = parse_json(&body);

    // Cyclic completion rule (A -> complete B, B -> complete A) plus reassigning B to bob
    let cyclic_src = r#"
def on_complete(ctx, event):
    if event.task.slug == "task-a":
        return [
            reassign_task(task="task-b", user="bob", reason="handoff"),
            complete_task(task="task-b", reason="auto-complete B"),
        ]
    if event.task.slug == "task-b":
        return [complete_task(task="task-a", reason="cycle attempt")]
    return []
"#;

    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&cookie),
            None,
            Some(json!({
                "name": "Cyclic cascade",
                "mode": RuleMode::Enabled,
                "source": cyclic_src
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    // Completing A should complete B and reassign B to bob, then stop cleanly without looping
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", task_a.task.id),
            Some(&cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let resp: TaskActionResponse = parse_json(&body);
    assert!(!resp.triggered_rules.is_empty());

    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/tasks/{}", task_b.task.id),
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let b_after: TaskWithProjection = parse_json(&body);
    assert_eq!(b_after.projection.bucket, TaskStatusBucket::Completed);
    assert_eq!(
        b_after.projection.effective_assignee_id.as_deref(),
        Some(bob.id.as_str())
    );
}

#[tokio::test]
async fn anytime_scheduled_completed_once_filtering_area_counts_and_widget_filtering() {
    let app = TestApp::new().await;
    let (_, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/areas",
            Some(&cookie),
            None,
            Some(json!({ "name": "Garage" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let garage: Area = parse_json(&body);

    // 1. Undated Once task -> Anytime, dueness = null, reason = ""
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Organize screws",
                "areaId": garage.id,
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let anytime_task: TaskWithProjection = parse_json(&body);
    assert_eq!(anytime_task.projection.bucket, TaskStatusBucket::Anytime);
    assert_eq!(anytime_task.projection.dueness, None);
    assert_eq!(anytime_task.projection.reason, "");

    // Area with only an Anytime task -> maxDueness is null, anytimeCount = 1, scheduledCount = 0
    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/areas", Some(&cookie), None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let summaries: Vec<AreaSummary> = parse_json(&body);
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].task_count, 1);
    assert_eq!(summaries[0].anytime_count, 1);
    assert_eq!(summaries[0].scheduled_count, 0);
    assert_eq!(summaries[0].max_dueness, None);

    // 2. Dated Once task 14 days out -> Scheduled
    let (_, tz) = app.state.household_with_tz().await.unwrap();
    let today = horologia_core::local_date_in_tz(Utc::now(), tz);
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Service lawnmower",
                "areaId": garage.id,
                "schedule": { "kind": "once", "due": today + Duration::days(14) }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let scheduled_task: TaskWithProjection = parse_json(&body);
    assert_eq!(
        scheduled_task.projection.bucket,
        TaskStatusBucket::Scheduled
    );
    assert!(scheduled_task.projection.dueness.is_some());

    // 3. Fresh AfterCompletion task
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Sweep floor",
                "areaId": garage.id,
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 30, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let fresh_task: TaskWithProjection = parse_json(&body);
    assert_eq!(fresh_task.projection.bucket, TaskStatusBucket::Fresh);

    // 4. Widget excludes Anytime, Scheduled, and Fresh (only Overdue, DueToday, Upcoming)
    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/widget?scope=household&limit=10",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let widget: WidgetSummary = parse_json(&body);
    assert!(
        widget.items.is_empty(),
        "widget should exclude Anytime/Scheduled/Fresh, got: {:?}",
        widget.items
    );

    // 5. Completing a Once task excludes it from GET /api/v1/tasks unless includeArchived=true
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", anytime_task.task.id),
            Some(&cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/tasks", Some(&cookie), None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let active_tasks: Vec<TaskWithProjection> = parse_json(&body);
    assert!(
        active_tasks
            .iter()
            .all(|t| t.task.id != anytime_task.task.id)
    );

    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/tasks?includeArchived=true",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let all_tasks: Vec<TaskWithProjection> = parse_json(&body);
    assert!(all_tasks.iter().any(|t| t.task.id == anytime_task.task.id));

    // Area counts exclude the completed Once task
    let (status, _, body) = app
        .json_request(Method::GET, "/api/v1/areas", Some(&cookie), None, None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let summaries: Vec<AreaSummary> = parse_json(&body);
    assert_eq!(summaries[0].task_count, 2);
    assert_eq!(summaries[0].anytime_count, 0);
    assert_eq!(summaries[0].scheduled_count, 2);
    assert!(summaries[0].max_dueness.is_some());
}

#[tokio::test]
async fn user_email_username_disabled_and_oidc_profile_resolution() {
    use horologia_store::NewUser;
    use horologiad::oidc::OidcIdentity;
    use horologiad::routes::auth::resolve_oidc_user;

    // 1. Test first-user OIDC bootstrap as admin
    let store = Store::connect_in_memory().await.unwrap();
    let state = AppState::new(store).with_oidc_auto_register(false);

    let first = resolve_oidc_user(
        &state,
        OidcIdentity {
            subject: "sub-first".into(),
            preferred_username: None,
            display_name: None,
            email: None,
            email_verified: false,
        },
    )
    .await
    .unwrap();
    assert!(first.is_admin);
    assert!(first.username.starts_with("oidc-"));
    assert_eq!(first.display_name, first.username);
    assert_eq!(first.email, None);

    // 2. Subsequent OIDC login with real claims heals placeholder username, display_name, and backfills email
    let healed = resolve_oidc_user(
        &state,
        OidcIdentity {
            subject: "sub-first".into(),
            preferred_username: Some("alex".into()),
            display_name: Some("Alex Rivera".into()),
            email: Some("Alex@Home.Local".into()),
            email_verified: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(healed.id, first.id);
    assert_eq!(healed.username, "alex");
    assert_eq!(healed.display_name, "Alex Rivera");
    assert_eq!(healed.email.as_deref(), Some("alex@home.local"));

    // 3. Unknown OIDC user rejected with 403 when oidc_auto_register = false
    let err = resolve_oidc_user(
        &state,
        OidcIdentity {
            subject: "sub-stranger".into(),
            preferred_username: Some("stranger".into()),
            display_name: Some("Stranger".into()),
            email: Some("stranger@example.com".into()),
            email_verified: true,
        },
    )
    .await
    .unwrap_err();
    assert_eq!(err.status, StatusCode::FORBIDDEN);
    assert!(err.message.contains("Account not enabled in Horologia"));

    // 4. Admin pre-creates user by email -> OIDC binds oidc_sub on login (case-insensitive verified email match)
    let pre = state
        .store
        .create_user(NewUser {
            username: "sam".into(),
            display_name: "sam".into(),
            email: Some("sam@home.local".into()),
            password_hash: None,
            oidc_sub: None,
            accent_color: "#3B6B8C".into(),
            is_admin: false,
        })
        .await
        .unwrap();

    let bound = resolve_oidc_user(
        &state,
        OidcIdentity {
            subject: "sub-sam".into(),
            preferred_username: Some("sammy".into()),
            display_name: Some("Sam Chen".into()),
            email: Some("SAM@HOME.LOCAL".into()),
            email_verified: true,
        },
    )
    .await
    .unwrap();
    assert_eq!(bound.id, pre.id);
    assert_eq!(bound.display_name, "Sam Chen");
    assert_eq!(
        state
            .store
            .get_user_by_oidc_sub("sub-sam")
            .await
            .unwrap()
            .unwrap()
            .user
            .id,
        pre.id
    );

    // 5. Users API create/patch with username, email, disabled + disabled blocks login & API
    let app = TestApp::new().await;
    let (_alice, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&cookie),
            None,
            Some(json!({
                "username": "bob",
                "displayName": "Bob",
                "email": "Bob@Example.com",
                "password": "bob-password"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);
    assert_eq!(bob.email.as_deref(), Some("bob@example.com"));
    assert!(!bob.disabled);

    // Bob logs in and gets a session cookie
    let (status, headers, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/login",
            None,
            None,
            Some(json!({ "username": "bob", "password": "bob-password" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let bob_cookie = extract_cookie_pair(&headers).unwrap();

    // Admin renames Bob's username, updates email, and disables him
    let (status, _, body) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/users/{}", bob.id),
            Some(&cookie),
            None,
            Some(json!({
                "username": "bobby",
                "email": "bobby@example.com",
                "disabled": true
            })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let bob_updated: User = parse_json(&body);
    assert_eq!(bob_updated.username, "bobby");
    assert_eq!(bob_updated.email.as_deref(), Some("bobby@example.com"));
    assert!(bob_updated.disabled);

    // Bob's existing session cookie is immediately rejected
    let (status, _, _) = app
        .json_request(
            Method::GET,
            "/api/v1/household",
            Some(&bob_cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Bob's password login is rejected with 403
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/login",
            None,
            None,
            Some(json!({ "username": "bobby", "password": "bob-password" })),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn starlark_lsp_websocket_end_to_end() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let app = TestApp::new().await;
    let (_alice, cookie) = app.setup_admin().await;

    // Seed an area and task in SQLite for live completions & hover
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/areas",
            Some(&cookie),
            None,
            Some(json!({ "name": "Kitchen" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let kitchen: Area = parse_json(&body);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "Descale espresso machine",
                "slug": "descale-espresso-machine",
                "areaId": kitchen.id,
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 30, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    // Unauthenticated WebSocket upgrade is rejected with 401
    let (status, _, _) = app
        .json_request(Method::GET, "/api/v1/rules/lsp", None, None, None)
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Spin up ephemeral TCP listener for real WebSocket handshake + JSON-RPC frames
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router = app.router.clone();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });

    // Untrusted cross-site Origin must be rejected on cookie-authenticated WebSocket upgrade
    let mut bad_stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let bad_handshake = format!(
        "GET /api/v1/rules/lsp HTTP/1.1\r\n\
         Host: {addr}\r\n\
         Origin: https://evil.example\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Sec-WebSocket-Version: 13\r\n\
         Cookie: {cookie}\r\n\r\n"
    );
    bad_stream
        .write_all(bad_handshake.as_bytes())
        .await
        .unwrap();
    let mut bad_buf = Vec::new();
    let mut byte = [0u8; 1];
    while !bad_buf.ends_with(b"\r\n\r\n") {
        bad_stream.read_exact(&mut byte).await.unwrap();
        bad_buf.push(byte[0]);
    }
    let bad_hdr = String::from_utf8_lossy(&bad_buf);
    assert!(
        bad_hdr.starts_with("HTTP/1.1 403"),
        "expected 403 Forbidden for untrusted WS Origin, got: {bad_hdr}"
    );
    drop(bad_stream);

    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let handshake = format!(
        "GET /api/v1/rules/lsp HTTP/1.1\r\n\
         Host: {addr}\r\n\
         Origin: http://{addr}\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Sec-WebSocket-Version: 13\r\n\
         Cookie: {cookie}\r\n\r\n"
    );
    stream.write_all(handshake.as_bytes()).await.unwrap();

    // Read HTTP 101 response headers
    let mut header_buf = Vec::new();
    let mut byte = [0u8; 1];
    while !header_buf.ends_with(b"\r\n\r\n") {
        stream.read_exact(&mut byte).await.unwrap();
        header_buf.push(byte[0]);
    }
    let header_str = String::from_utf8_lossy(&header_buf);
    assert!(
        header_str.starts_with("HTTP/1.1 101"),
        "expected 101 Switching Protocols, got: {header_str}"
    );
    assert!(header_str.contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));

    async fn send_ws_text(stream: &mut tokio::net::TcpStream, text: &str) {
        let payload = text.as_bytes();
        let mask = [0x12u8, 0x34, 0x56, 0x78];
        let mut frame = Vec::new();
        frame.push(0x81); // FIN + Text
        if payload.len() < 126 {
            frame.push(0x80 | (payload.len() as u8));
        } else {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        }
        frame.extend_from_slice(&mask);
        for (i, &b) in payload.iter().enumerate() {
            frame.push(b ^ mask[i % 4]);
        }
        stream.write_all(&frame).await.unwrap();
    }

    async fn recv_ws_text(stream: &mut tokio::net::TcpStream) -> String {
        let mut hdr = [0u8; 2];
        stream.read_exact(&mut hdr).await.unwrap();
        let mut len = (hdr[1] & 0x7f) as usize;
        if len == 126 {
            let mut ext = [0u8; 2];
            stream.read_exact(&mut ext).await.unwrap();
            len = u16::from_be_bytes(ext) as usize;
        } else if len == 127 {
            let mut ext = [0u8; 8];
            stream.read_exact(&mut ext).await.unwrap();
            len = u64::from_be_bytes(ext) as usize;
        }
        let mut buf = vec![0u8; len];
        stream.read_exact(&mut buf).await.unwrap();
        String::from_utf8(buf).unwrap()
    }

    // 1. initialize
    send_ws_text(
        &mut stream,
        &json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}).to_string(),
    )
    .await;
    let init_frame = recv_ws_text(&mut stream).await;
    let init_json: Value = serde_json::from_str(&init_frame).unwrap();
    assert_eq!(init_json["id"], 1);
    assert_eq!(init_json["result"]["capabilities"]["hoverProvider"], true);

    // 2. didOpen with an unknown slug -> publishDiagnostics warning
    send_ws_text(
        &mut stream,
        &json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": "file:///test.star",
                    "text": "def on_complete(ctx, event):\n    return [schedule_task(task=\"descale-espresso-machine\", due_at=ctx.today())]\n"
                }
            }
        })
        .to_string(),
    )
    .await;
    let diag_frame = recv_ws_text(&mut stream).await;
    let diag_json: Value = serde_json::from_str(&diag_frame).unwrap();
    assert_eq!(diag_json["method"], "textDocument/publishDiagnostics");
    assert_eq!(diag_json["params"]["diagnostics"], json!([]));

    // 3. hover over live task slug -> returns real title, area, schedule from SQLite
    send_ws_text(
        &mut stream,
        &json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "textDocument/hover",
            "params": {
                "textDocument": { "uri": "file:///test.star" },
                "position": { "line": 1, "character": 35 }
            }
        })
        .to_string(),
    )
    .await;
    let hover_frame = recv_ws_text(&mut stream).await;
    let hover_json: Value = serde_json::from_str(&hover_frame).unwrap();
    let hover_md = hover_json["result"]["contents"]["value"].as_str().unwrap();
    assert!(hover_md.contains("Descale espresso machine"));
    assert!(hover_md.contains("Kitchen"));
    assert!(hover_md.contains("30 days"));

    // 4. shutdown + exit
    send_ws_text(
        &mut stream,
        &json!({"jsonrpc": "2.0", "id": 3, "method": "shutdown", "params": null}).to_string(),
    )
    .await;
    let _ = recv_ws_text(&mut stream).await;
    send_ws_text(
        &mut stream,
        &json!({"jsonrpc": "2.0", "method": "exit"}).to_string(),
    )
    .await;

    server.abort();
}

#[tokio::test]
async fn once_task_cannot_be_double_completed_and_undo_reopens() {
    let app = TestApp::new().await;
    let (_admin, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "glasses",
                "schedule": { "kind": "once", "due": null }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let created: TaskWithProjection = parse_json(&body);
    assert_eq!(created.projection.bucket, TaskStatusBucket::Anytime);

    // First completion succeeds
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", created.task.id),
            Some(&cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let completed: TaskActionResponse = parse_json(&body);
    assert_eq!(
        completed.task.projection.bucket,
        TaskStatusBucket::Completed
    );

    // Second completion on an already-completed one-off task is rejected
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", created.task.id),
            Some(&cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let err: Value = parse_json(&body);
    assert_eq!(err["code"], "already_completed");

    // Undoing the completion reopens the task back to Anytime
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", created.task.id),
            Some(&cookie),
            None,
            Some(json!({ "eventId": completed.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let reopened: TaskWithProjection = parse_json(&body);
    assert_eq!(reopened.projection.bucket, TaskStatusBucket::Anytime);
}

#[tokio::test]
async fn complete_accepts_backdated_and_rejects_future_completed_at() {
    let app = TestApp::new().await;
    let (_admin, cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie),
            None,
            Some(json!({
                "title": "dishwasher",
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 3, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let created: TaskWithProjection = parse_json(&body);

    let future = Utc::now() + chrono::Duration::days(1);
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", created.task.id),
            Some(&cookie),
            None,
            Some(json!({ "completedAt": future.to_rfc3339() })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let err: Value = parse_json(&body);
    assert_eq!(err["code"], "completed_at_in_future");

    let yesterday = (Utc::now() - chrono::Duration::days(1))
        .with_nanosecond(0)
        .unwrap();
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", created.task.id),
            Some(&cookie),
            None,
            Some(json!({ "completedAt": yesterday.to_rfc3339() })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let done: TaskActionResponse = parse_json(&body);
    assert_eq!(done.event.occurred_at, yesterday);
    assert_eq!(done.task.projection.last_completed_at, Some(yesterday));
}

#[tokio::test]
async fn sol_security_and_consistency_invariants() {
    let app = TestApp::new().await;
    let (admin, admin_cookie) = app.setup_admin().await;

    // S1: Create a non-admin member and verify RBAC on user management
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&admin_cookie),
            None,
            Some(json!({
                "username": "bob",
                "displayName": "Bob",
                "password": "bobpassword123",
                "isAdmin": false
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);

    let (status, headers, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/login",
            None,
            None,
            Some(json!({ "username": "bob", "password": "bobpassword123" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let bob_cookie = headers
        .get(SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();

    // Non-admin cannot create users, edit admin, or delete admin
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&bob_cookie),
            None,
            Some(json!({ "username": "eve", "displayName": "Eve", "isAdmin": true })),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/users/{}", admin.id),
            Some(&bob_cookie),
            None,
            Some(json!({ "password": "hackedpassword" })),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _, _) = app
        .json_request(
            Method::DELETE,
            &format!("/api/v1/users/{}", admin.id),
            Some(&bob_cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Non-admin CAN update own display name
    let (status, _, body) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/users/{}", bob.id),
            Some(&bob_cookie),
            None,
            Some(json!({ "displayName": "Robert" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let bob_updated: User = parse_json(&body);
    assert_eq!(bob_updated.display_name, "Robert");

    // S3: Cookie-authenticated write with untrusted Origin is rejected
    let bad_origin_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/areas")
        .header(COOKIE, &admin_cookie)
        .header("host", "horologia.home.sargunv.dev")
        .header("origin", "https://evil.example")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"name":"Evil"}"#))
        .unwrap();
    let resp = app.router.clone().oneshot(bad_origin_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // S6: Extreme interval is rejected with 400 Bad Request
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Overflow",
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 999999999, "unit": "years" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // S8: Undo restores rotating ownership turn and does not clobber a newer snooze
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Dishes",
                "ownership": {
                    "kind": "rotating",
                    "userIds": [admin.id, bob.id],
                    "nextIndex": 0
                },
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 1, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let dishes: TaskWithProjection = parse_json(&body);
    assert_eq!(
        dishes.projection.effective_assignee_id.as_deref(),
        Some(admin.id.as_str())
    );

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", dishes.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let done_dishes: TaskActionResponse = parse_json(&body);
    assert_eq!(
        done_dishes.task.projection.effective_assignee_id.as_deref(),
        Some(bob.id.as_str())
    );

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", dishes.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": done_dishes.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let undone_dishes: TaskWithProjection = parse_json(&body);
    assert_eq!(
        undone_dishes.projection.effective_assignee_id.as_deref(),
        Some(admin.id.as_str())
    );

    // Two snoozes: undoing the OLDER snooze must preserve the NEWER snooze
    let s1_until = Utc::now() + Duration::days(2);
    let s2_until = Utc::now() + Duration::days(5);
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/snooze", dishes.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "until": s1_until })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let snooze1: TaskActionResponse = parse_json(&body);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/snooze", dishes.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "until": s2_until })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", dishes.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": snooze1.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let after_old_undo: TaskWithProjection = parse_json(&body);
    assert_eq!(after_old_undo.projection.bucket, TaskStatusBucket::Snoozed);
    assert!(after_old_undo.task.snoozed_until.is_some());

    // S10: Live on_overdue dispatch fires once per overdue occurrence
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Pay rent",
                "schedule": { "kind": "once", "due": "2026-01-01" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let overdue_task: TaskWithProjection = parse_json(&body);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&admin_cookie),
            None,
            Some(json!({
                "name": "Overdue escalation",
                "mode": RuleMode::Enabled,
                "source": format!(
                    "def on_overdue(ctx, event):\n    if event.task.slug != \"{}\":\n        return []\n    return [reassign_task(task=\"{}\", user=\"bob\", reason=\"overdue\")]\n",
                    overdue_task.task.slug, overdue_task.task.slug
                )
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let first_overdue = run_overdue_check(&app.state, Utc::now()).await.unwrap();
    assert_eq!(first_overdue.len(), 1);
    let second_overdue = run_overdue_check(&app.state, Utc::now()).await.unwrap();
    assert_eq!(
        second_overdue.len(),
        0,
        "same overdue occurrence must not re-fire"
    );

    let refreshed = app
        .state
        .store
        .get_task(&overdue_task.task.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(refreshed.ownership, Ownership::Fixed { user_id: bob.id });
}

#[tokio::test]
async fn sol_loop_r2_security_undo_and_rule_invariants() {
    let app = TestApp::new().await;
    let (admin, admin_cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&admin_cookie),
            None,
            Some(json!({
                "username": "bob",
                "displayName": "Bob",
                "password": "bob-password-123"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);

    // S3: Cookie-authenticated write with NO Origin/Referer/Sec-Fetch-Site is rejected with 403
    let missing_origin_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/areas")
        .header(COOKIE, &admin_cookie)
        .header("host", "horologia.example.com")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"name":"NoOrigin"}"#))
        .unwrap();
    let resp = app
        .router
        .clone()
        .oneshot(missing_origin_req)
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // S3: Explicit default port in public_url matches browser Origin omitting default port
    assert_eq!(
        horologiad::state::extract_origin("https://horologia.example.com:443/app"),
        Some("https://horologia.example.com".to_string())
    );
    assert_eq!(
        horologiad::state::extract_origin("http://localhost:80/"),
        Some("http://localhost".to_string())
    );

    // S4: __Host- OIDC state cookie on HTTPS & duplicate cookie rejection
    let mut headers = axum::http::HeaderMap::new();
    headers.append(
        COOKIE,
        "horologia_oidc_state=spoofed; __Host-horologia_oidc_state=real"
            .parse()
            .unwrap(),
    );
    assert_eq!(
        horologiad::auth::extract_oidc_state_cookie(&headers, true).as_deref(),
        Some("real")
    );
    let mut dup_headers = axum::http::HeaderMap::new();
    dup_headers.append(
        COOKIE,
        "__Host-horologia_oidc_state=a; __Host-horologia_oidc_state=b"
            .parse()
            .unwrap(),
    );
    assert_eq!(
        horologiad::auth::extract_oidc_state_cookie(&dup_headers, true),
        None
    );

    // S7: Paused completed one-off task still rejects a second completion with 409
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "One-off paused",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let one_off: TaskWithProjection = parse_json(&body);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", one_off.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", one_off.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "paused": true })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", one_off.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // S8: Undo must not clobber a manual rotation nextIndex edit with the same member list
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Trash",
                "ownership": {
                    "kind": "rotating",
                    "userIds": [admin.id, bob.id],
                    "nextIndex": 0
                },
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 1, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let trash: TaskWithProjection = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", trash.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let trash_done: TaskActionResponse = parse_json(&body);
    // Rotation advanced to nextIndex 1 (bob). Now manually change nextIndex back to 0 (admin).
    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", trash.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({
                "ownership": {
                    "kind": "rotating",
                    "userIds": [admin.id, bob.id],
                    "nextIndex": 0
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    // Complete again with an older backdated occurredAt -> advances to nextIndex 1 (bob)
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", trash.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "occurredAt": Utc::now() - Duration::hours(6) })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    // Undoing the FIRST completion must NOT clobber the newer backdated completion's rotation state (bob)
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", trash.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": trash_done.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let after_undo: TaskWithProjection = parse_json(&body);
    assert_eq!(
        after_undo.projection.effective_assignee_id.as_deref(),
        Some(bob.id.as_str())
    );

    // S17 + S18: schedule_task preserves snoozed_until, and spawn_task records rule name in history note
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Trigger task",
                "slug": "trigger-task",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let trigger_task: TaskWithProjection = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Snoozed target",
                "slug": "snoozed-target",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let snoozed_target: TaskWithProjection = parse_json(&body);
    let snooze_until = Utc::now() + Duration::days(3);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/snooze", snoozed_target.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "until": snooze_until })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&admin_cookie),
            None,
            Some(json!({
                "name": "Laundry follow-up",
                "mode": RuleMode::Enabled,
                "source": r#"
def on_complete(ctx, event):
    if event.task.slug != "trigger-task":
        return []
    return [
        schedule_task(task="snoozed-target", due_at=ctx.today(), reason="keep snooze"),
        spawn_task(title="Fold towels", due_at=ctx.today()),
    ]
"#
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", trigger_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    // S17: snoozed_until preserved
    let target_after = app
        .state
        .store
        .get_task(&snoozed_target.task.id)
        .await
        .unwrap()
        .unwrap();
    assert!(
        target_after.snoozed_until.is_some(),
        "schedule_task must preserve existing snoozed_until"
    );
    assert!(target_after.due_override.is_some());

    // S18: spawned task event note includes rule name
    let all_tasks = app.state.store.list_tasks(true).await.unwrap();
    let spawned = all_tasks
        .iter()
        .find(|t| t.title == "Fold towels")
        .expect("spawned task");
    let spawned_events = app
        .state
        .store
        .list_events_for_task(&spawned.id)
        .await
        .unwrap();
    assert!(
        spawned_events.iter().any(|e| e
            .note
            .as_deref()
            .unwrap_or("")
            .contains("Laundry follow-up")),
        "spawned task event note must preserve rule name: {spawned_events:?}"
    );
}

#[tokio::test]
async fn sol_loop_r3_edge_cases() {
    use chrono::NaiveDate;
    use horologia_core::{
        AwayBehavior, MonthDay, SchedulePreviewRequest, SeasonWindow, preview_schedule,
        project_task,
    };
    use horologia_starlark::{CascadeGuard, RuleAction, RuleHook};
    use horologia_store::PendingRuleRun;
    use horologiad::rules::resume_pending_rule_runs;

    let app = TestApp::new().await;
    let (admin, admin_cookie) = app.setup_admin().await;

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&admin_cookie),
            None,
            Some(json!({ "username": "bob", "displayName": "Bob" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bob: User = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/users",
            Some(&admin_cookie),
            None,
            Some(json!({ "username": "carol", "displayName": "Carol" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let carol: User = parse_json(&body);

    // S6: Preview rejects out-of-range anchorFallbackDate and engine never panics on NaiveDate::MIN
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/schedules/preview",
            Some(&admin_cookie),
            None,
            Some(json!({
                "schedule": {
                    "kind": "calendar",
                    "pattern": { "kind": "weekly", "everyNWeeks": 2, "weekdays": ["mon"] },
                    "missPolicy": { "kind": "sticky" }
                },
                "anchorFallbackDate": "0001-01-01"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let min_preview = preview_schedule(
        &SchedulePreviewRequest {
            schedule: Schedule::Calendar {
                pattern: CalendarPattern::Weekly {
                    every_n_weeks: 2,
                    weekdays: vec![Weekday::Mon],
                    anchor_date: None,
                },
                miss_policy: MissPolicy::Sticky,
            },
            modifiers: TaskModifiers::default(),
            count: Some(3),
            start_date: Some(NaiveDate::MIN),
            anchor_fallback_date: Some(NaiveDate::MIN),
            simulate_late_days: Some(3),
            simulate_miss_count: None,
            include_active_away_periods: Some(false),
        },
        &[],
        Utc::now(),
        chrono_tz::UTC,
    );
    assert!(!min_preview.upcoming.is_empty());

    // S8: Undoing two completions oldest-first restores initial rotating turn (admin -> bob -> carol -> undo E1 -> undo E2 -> admin)
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Sweep porch",
                "ownership": {
                    "kind": "rotating",
                    "userIds": [admin.id, bob.id, carol.id],
                    "nextIndex": 0
                },
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 1, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let porch: TaskWithProjection = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", porch.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": admin.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let e1: TaskActionResponse = parse_json(&body);
    assert_eq!(
        e1.task.projection.effective_assignee_id.as_deref(),
        Some(bob.id.as_str())
    );

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", porch.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": bob.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let e2: TaskActionResponse = parse_json(&body);
    assert_eq!(
        e2.task.projection.effective_assignee_id.as_deref(),
        Some(carol.id.as_str())
    );

    // Undo E1 (older) first -> ownership remains carol because E2 is still active
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", porch.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": e1.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let after_e1_undo: TaskWithProjection = parse_json(&body);
    assert_eq!(
        after_e1_undo.projection.effective_assignee_id.as_deref(),
        Some(carol.id.as_str())
    );

    // Now undo E2 (newer) -> must walk past already-undone E1 and restore admin (index 0)
    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", porch.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": e2.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let after_e2_undo: TaskWithProjection = parse_json(&body);
    assert_eq!(
        after_e2_undo.projection.effective_assignee_id.as_deref(),
        Some(admin.id.as_str())
    );

    // S9: Crash-recovery outbox resumes frozen action list without reevaluating or shifting slots
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&admin_cookie),
            None,
            Some(json!({
                "name": "Crash resume rule",
                "mode": RuleMode::Enabled,
                "source": "def on_day_tick(ctx, date):\n    return []\n"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let rule: RuleScript = parse_json(&body);

    let frozen_actions = vec![
        RuleAction::SpawnTask {
            title: "Task Alpha".to_string(),
            area: None,
            due_at: None,
            assignee: None,
            notes: String::new(),
        },
        RuleAction::SpawnTask {
            title: "Task Beta".to_string(),
            area: None,
            due_at: None,
            assignee: None,
            notes: String::new(),
        },
    ];
    let trigger_ref = "2026-12-04";
    let idem_key = format!("horo:{}:on_day_tick:{trigger_ref}", rule.id);
    let guard_json = serde_json::to_string(
        &CascadeGuard::new()
            .enter_child(&rule.id, trigger_ref, RuleHook::OnDayTick)
            .unwrap(),
    )
    .unwrap();
    app.state
        .store
        .upsert_pending_rule_run(&PendingRuleRun {
            idempotency_key: idem_key.clone(),
            rule_id: rule.id.clone(),
            rule_name: rule.name.clone(),
            hook: "on_day_tick".to_string(),
            trigger_ref: trigger_ref.to_string(),
            actions_json: serde_json::to_string(&frozen_actions).unwrap(),
            cascade_guard_json: guard_json,
            occurred_at: Utc::now(),
        })
        .await
        .unwrap();
    // Simulate crash right after slot 0 ("Task Alpha") was applied
    let slot0_key =
        CascadeGuard::action_slot_key(&rule.id, RuleHook::OnDayTick, trigger_ref, 0, "spawn_task");
    app.state
        .store
        .spawn_task_with_idempotency(
            &slot0_key,
            horologia_store::NewTask {
                slug: None,
                title: "Task Alpha".to_string(),
                notes: String::new(),
                area_id: None,
                ownership: Ownership::Unassigned,
                schedule: Schedule::Once { due: None },
                modifiers: TaskModifiers::default(),
                paused: false,
                due_override_at: None,
            },
            Some("Spawned by rule `Crash resume rule`".to_string()),
            Utc::now(),
        )
        .await
        .unwrap();

    let resumed = resume_pending_rule_runs(&app.state).await.unwrap();
    assert_eq!(resumed.len(), 1);
    assert!(
        app.state
            .store
            .list_pending_rule_runs()
            .await
            .unwrap()
            .is_empty()
    );
    let tasks_after_resume = app.state.store.list_tasks(true).await.unwrap();
    assert_eq!(
        tasks_after_resume
            .iter()
            .filter(|t| t.title == "Task Alpha")
            .count(),
        1,
        "slot 0 must not duplicate on resume"
    );
    assert_eq!(
        tasks_after_resume
            .iter()
            .filter(|t| t.title == "Task Beta")
            .count(),
        1,
        "slot 1 must still execute on resume"
    );

    // S4: Explicit HTTPS OIDC redirect URL enables secure/__Host- cookies even when PUBLIC_URL is unset
    let cfg_https_oidc = horologiad::Config {
        addr: "127.0.0.1:0".to_string(),
        db: ":memory:".to_string(),
        web_dir: None,
        public_url: None,
        oidc_issuer: Some("https://auth.example.com".to_string()),
        oidc_client_id: Some("horologia".to_string()),
        oidc_client_secret: None,
        oidc_redirect_url: Some("https://horologia.example.com/app/auth/oidc/callback".to_string()),
        oidc_label: "SSO".to_string(),
        oidc_auto_redirect: false,
        oidc_auto_register: true,
        password_auth_enabled: true,
        agent_base_url: None,
        agent_api_key: None,
        agent_model: None,
        agent_title_model: None,
        agent_autonomy: "propose".to_string(),
    };
    assert!(cfg_https_oidc.secure_cookies());

    // S12: Dormant-season task returns next_due_date = None when all candidate slots are covered by away
    let mut seasonal_task = porch.task.clone();
    seasonal_task.schedule = Schedule::Calendar {
        pattern: CalendarPattern::Yearly {
            dates: vec![MonthDay { month: 6, day: 15 }],
        },
        miss_policy: MissPolicy::Sticky,
    };
    seasonal_task.modifiers = TaskModifiers {
        season: Some(SeasonWindow {
            start: MonthDay { month: 6, day: 1 },
            end: MonthDay { month: 6, day: 30 },
        }),
        away_behavior: Some(AwayBehavior::PauseWhileAway),
        ..TaskModifiers::default()
    };
    let long_away = vec![AwayPeriod {
        id: "away-long".to_string(),
        label: "Long trip".to_string(),
        start_date: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        end_date: NaiveDate::from_ymd_opt(2199, 12, 31).unwrap(),
        created_at: Utc::now(),
    }];
    let winter_now = NaiveDate::from_ymd_opt(2026, 1, 10)
        .unwrap()
        .and_hms_opt(12, 0, 0)
        .unwrap()
        .and_utc();
    let dormant_proj = project_task(&seasonal_task, &[], &long_away, winter_now, chrono_tz::UTC);
    assert_eq!(dormant_proj.bucket, TaskStatusBucket::DormantSeason);
    assert_eq!(dormant_proj.next_due_date, None);

    // S19: Archived one-off with no prior completion rejects complete/skip with 409
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Archived one-off",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let archived_one_off: TaskWithProjection = parse_json(&body);
    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", archived_one_off.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "archived": true })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", archived_one_off.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // S20: Date-only schedule_task override for today projects next_due_at = None and reason = "Today"
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Date-only trigger",
                "slug": "date-only-trigger",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let dt_trigger: TaskWithProjection = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Date-only target",
                "slug": "date-only-target",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let dt_target: TaskWithProjection = parse_json(&body);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&admin_cookie),
            None,
            Some(json!({
                "name": "Date-only schedule rule",
                "mode": RuleMode::Enabled,
                "source": r#"
def on_complete(ctx, event):
    if event.task.slug != "date-only-trigger":
        return []
    return [schedule_task(task="date-only-target", due_at=ctx.today(), reason="date-only")]
"#
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", dt_trigger.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/tasks/{}", dt_target.task.id),
            Some(&admin_cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let dt_target_after: TaskWithProjection = parse_json(&body);
    assert_eq!(
        dt_target_after.projection.bucket,
        TaskStatusBucket::DueToday
    );
    assert_eq!(dt_target_after.projection.next_due_at, None);
    assert_eq!(dt_target_after.projection.reason, "Today");

    // S21: Explicit RFC3339 midnight timestamp via schedule_task preserves next_due_at
    let (_, tz) = app.state.household_with_tz().await.unwrap();
    let local_today = horologia_core::local_date_in_tz(Utc::now(), tz);
    let local_midnight_utc = horologia_core::start_of_local_day_utc(local_today, tz);
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Explicit midnight trigger",
                "slug": "explicit-midnight-trigger",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let midnight_trigger: TaskWithProjection = parse_json(&body);
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Explicit midnight target",
                "slug": "explicit-midnight-target",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let midnight_task: TaskWithProjection = parse_json(&body);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&admin_cookie),
            None,
            Some(json!({
                "name": "Explicit midnight schedule rule",
                "mode": RuleMode::Enabled,
                "source": format!(
                    "def on_complete(ctx, event):\n    if event.task.slug != \"explicit-midnight-trigger\":\n        return []\n    return [schedule_task(task=\"explicit-midnight-target\", due_at=\"{}\", reason=\"exact midnight\")]\n",
                    local_midnight_utc.to_rfc3339()
                )
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", midnight_trigger.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/tasks/{}", midnight_task.task.id),
            Some(&admin_cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let midnight_after: TaskWithProjection = parse_json(&body);
    assert_eq!(midnight_after.projection.bucket, TaskStatusBucket::DueToday);
    assert_eq!(
        midnight_after.projection.next_due_at,
        Some(local_midnight_utc)
    );
    assert_eq!(midnight_after.projection.reason, "Today at 12 AM");

    // S22: Leftover HTTPS OIDC redirect URL does NOT force Secure cookies when OIDC is disabled
    let cfg_oidc_disabled = horologiad::Config {
        addr: "127.0.0.1:0".to_string(),
        db: ":memory:".to_string(),
        web_dir: None,
        public_url: None,
        oidc_issuer: None,
        oidc_client_id: None,
        oidc_client_secret: None,
        oidc_redirect_url: Some("https://horologia.example.com/app/auth/oidc/callback".to_string()),
        oidc_label: "SSO".to_string(),
        oidc_auto_redirect: false,
        oidc_auto_register: true,
        password_auth_enabled: true,
        agent_base_url: None,
        agent_api_key: None,
        agent_model: None,
        agent_title_model: None,
        agent_autonomy: "propose".to_string(),
    };
    assert!(!cfg_oidc_disabled.secure_cookies());

    // S8 (interleaved undo repro): Alice completes, Bob completes, undo Bob, Bob completes again,
    // undo Alice, undo Bob's latest -> all 3 undone, assignee must return to Alice.
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Water plants",
                "ownership": {
                    "kind": "rotating",
                    "userIds": [admin.id, bob.id],
                    "nextIndex": 0
                },
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 1, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let plants: TaskWithProjection = parse_json(&body);

    let (_, _, b1) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", plants.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": admin.id })),
        )
        .await;
    let p_e1: TaskActionResponse = parse_json(&b1);

    let (_, _, b2) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", plants.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": bob.id })),
        )
        .await;
    let p_e2: TaskActionResponse = parse_json(&b2);

    // Undo Bob's first completion (E2)
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", plants.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": p_e2.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    // Complete as Bob again (E3)
    let (_, _, b3) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", plants.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": bob.id })),
        )
        .await;
    let p_e3: TaskActionResponse = parse_json(&b3);

    // Undo Alice's completion (E1), then undo Bob's latest (E3)
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", plants.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": p_e1.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", plants.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": p_e3.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let plants_after_all_undone: TaskWithProjection = parse_json(&body);
    assert_eq!(
        plants_after_all_undone
            .projection
            .effective_assignee_id
            .as_deref(),
        Some(admin.id.as_str()),
        "all three completions undone must restore Alice as assignee"
    );

    // S9 (cascade guard persistence): Interrupted self-completion rule replayed on startup
    // must preserve original task slug ancestry so cycle detection prevents an extra completion.
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Self loop task",
                "slug": "self-loop-task",
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 1, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let self_loop_task: TaskWithProjection = parse_json(&body);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&admin_cookie),
            None,
            Some(json!({
                "name": "Self complete rule",
                "mode": RuleMode::Enabled,
                "source": r#"
def on_complete(ctx, event):
    if event.task.slug != "self-loop-task":
        return []
    return [complete_task(task="self-loop-task", reason="self-cascade")]
"#
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let self_rule: RuleScript = parse_json(&body);

    // Seed initial completion event E0 and a persisted pending run capturing the original cascade guard
    let (_, e0) = app
        .state
        .store
        .complete_or_skip_task_atomic(
            &self_loop_task.task.id,
            horologia_core::TaskEventKind::Completed,
            Some(admin.id.clone()),
            Utc::now(),
            None,
            tz,
            None,
        )
        .await
        .unwrap()
        .unwrap();
    let orig_guard = CascadeGuard::new()
        .enter_child(&self_rule.id, "self-loop-task", RuleHook::OnComplete)
        .unwrap();
    app.state
        .store
        .upsert_pending_rule_run(&PendingRuleRun {
            idempotency_key: format!("horo:{}:on_complete:{}", self_rule.id, e0.id),
            rule_id: self_rule.id.clone(),
            rule_name: self_rule.name.clone(),
            hook: "on_complete".to_string(),
            trigger_ref: e0.id.clone(),
            actions_json: serde_json::to_string(&vec![RuleAction::CompleteTask {
                task: "self-loop-task".to_string(),
                reason: "self-cascade".to_string(),
            }])
            .unwrap(),
            cascade_guard_json: serde_json::to_string(&orig_guard).unwrap(),
            occurred_at: Utc::now(),
        })
        .await
        .unwrap();

    let _ = resume_pending_rule_runs(&app.state).await.unwrap();
    let self_completions = app
        .state
        .store
        .list_events_for_task(&self_loop_task.task.id)
        .await
        .unwrap()
        .into_iter()
        .filter(|e| e.kind == horologia_core::TaskEventKind::Completed)
        .count();
    assert_eq!(
        self_completions, 2,
        "startup replay must stop at 2 completions (initial + 1 cascaded) via persisted cascade guard"
    );

    // S8 (root fix): Manual reassignment boundary is never crossed by earlier undone completions.
    // Reproduces Sol R5: Alice completes rotating, reassign to Fixed(Alice), Alice completes,
    // undo both, restore rotation with Bob next, complete as Bob, undo Bob -> must stay Bob.
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "Boundary test",
                "ownership": {
                    "kind": "rotating",
                    "userIds": [admin.id, bob.id],
                    "nextIndex": 0
                },
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 1, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let boundary_task: TaskWithProjection = parse_json(&body);

    let (_, _, b1) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": admin.id })),
        )
        .await;
    let be1: TaskActionResponse = parse_json(&b1);

    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "ownership": { "kind": "fixed", "userId": admin.id } })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (_, _, b2) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": admin.id })),
        )
        .await;
    let be2: TaskActionResponse = parse_json(&b2);

    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": be1.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": be2.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({
                "ownership": {
                    "kind": "rotating",
                    "userIds": [admin.id, bob.id],
                    "nextIndex": 1
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (_, _, b3) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "actorUserId": bob.id })),
        )
        .await;
    let be3: TaskActionResponse = parse_json(&b3);

    let (status, _, body) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/undo", boundary_task.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({ "eventId": be3.event.id })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let boundary_after: TaskWithProjection = parse_json(&body);
    assert_eq!(
        boundary_after.projection.effective_assignee_id.as_deref(),
        Some(bob.id.as_str()),
        "manual reassignment boundary must remain Bob after undoing Bob's completion"
    );

    // S21 (root fix): Date-only override scheduled in Etc/GMT+12 remains a pure civil date
    // (nextDueAt: None, no "Today at 12 PM") even after switching household timezone to UTC.
    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            "/api/v1/household",
            Some(&admin_cookie),
            None,
            Some(json!({ "timezone": "Etc/GMT+12" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let tz_utc_today = Utc::now().date_naive();
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "TZ switch trigger",
                "slug": "tz-switch-trigger",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let tz_trigger: TaskWithProjection = parse_json(&body);
    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&admin_cookie),
            None,
            Some(json!({
                "title": "TZ switch target",
                "slug": "tz-switch-target",
                "schedule": { "kind": "once" }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let tz_target: TaskWithProjection = parse_json(&body);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/rules",
            Some(&admin_cookie),
            None,
            Some(json!({
                "name": "TZ switch date rule",
                "mode": RuleMode::Enabled,
                "source": format!(
                    "def on_complete(ctx, event):\n    if event.task.slug != \"tz-switch-trigger\":\n        return []\n    return [schedule_task(task=\"tz-switch-target\", due_at=\"{}\", reason=\"tz-safe\")]\n",
                    tz_utc_today.format("%Y-%m-%d")
                )
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            &format!("/api/v1/tasks/{}/complete", tz_trigger.task.id),
            Some(&admin_cookie),
            None,
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    // Switch household timezone from Etc/GMT+12 to UTC
    let (status, _, _) = app
        .json_request(
            Method::PATCH,
            "/api/v1/household",
            Some(&admin_cookie),
            None,
            Some(json!({ "timezone": "UTC" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = app
        .json_request(
            Method::GET,
            &format!("/api/v1/tasks/{}", tz_target.task.id),
            Some(&admin_cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let tz_target_after: TaskWithProjection = parse_json(&body);
    assert_eq!(
        tz_target_after.projection.bucket,
        TaskStatusBucket::DueToday
    );
    assert_eq!(tz_target_after.projection.next_due_at, None);
    assert_eq!(tz_target_after.projection.reason, "Today");
}

#[tokio::test]
async fn embedded_steward_sessions_tools_and_proposals() {
    use horologia_agent::{
        AgentAutonomy, AgentConfig, ListEventsArgs, ListTasksArgs, ProposeAwayPeriodArgs,
        ProposeCreateTaskArgs, ProposeRuleArgs, ProposeUpdateTasksArgs, StewardBackend,
        TaskUpdateSpec,
    };
    use horologia_store::{AgentProposalRecord, AgentProposalStatus};

    // 1. Disabled by default
    let app = TestApp::new().await;
    let (admin, cookie) = app.setup_admin().await;

    // Unauthenticated requests are rejected
    let (status, _, _) = app
        .json_request(Method::GET, "/api/v1/agent/status", None, None, None)
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _, body) = app
        .json_request(
            Method::GET,
            "/api/v1/agent/status",
            Some(&cookie),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let st: Value = parse_json(&body);
    assert_eq!(st["enabled"], false);
    assert_eq!(st["model"], Value::Null);
    assert_eq!(st["autonomy"], "propose");

    // 2. Enabled status when AgentConfig is configured
    let store = Store::connect_in_memory().await.unwrap();
    let enabled_state = AppState::new(store).with_agent_config(Some(AgentConfig {
        base_url: "http://127.0.0.1:1/v1".to_string(),
        api_key: "test-key".to_string(),
        model: "test-model".to_string(),
        title_model: None,
        autonomy: AgentAutonomy::Propose,
        max_turns: 4,
    }));
    let enabled_app = TestApp {
        state: enabled_state.clone(),
        router: build_router(enabled_state),
    };
    let (admin2, cookie2) = enabled_app.setup_admin().await;

    let (status, _, body) = enabled_app
        .json_request(
            Method::GET,
            "/api/v1/agent/status",
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let st2: Value = parse_json(&body);
    assert_eq!(st2["enabled"], true);
    assert_eq!(st2["model"], "test-model");
    assert_eq!(st2["autonomy"], "propose");

    // 3. Session CRUD (create, list, get, rename, delete)
    let (status, _, body) = enabled_app
        .json_request(
            Method::POST,
            "/api/v1/agent/sessions",
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let session: Value = parse_json(&body);
    let session_id = session["id"].as_str().unwrap().to_string();
    assert_eq!(session["title"], "New conversation");
    assert_eq!(session["running"], false);

    let (status, _, body) = enabled_app
        .json_request(
            Method::PATCH,
            &format!("/api/v1/agent/sessions/{session_id}"),
            Some(&cookie2),
            None,
            Some(json!({ "title": "Yard & Laundry Rules" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let renamed: Value = parse_json(&body);
    assert_eq!(renamed["title"], "Yard & Laundry Rules");

    // Seed an area & tasks to exercise StewardBackend read + proposal tools
    let (status, _, body) = enabled_app
        .json_request(
            Method::POST,
            "/api/v1/areas",
            Some(&cookie2),
            None,
            Some(json!({ "name": "Yard" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let yard: Area = parse_json(&body);

    let (status, _, body) = enabled_app
        .json_request(
            Method::POST,
            "/api/v1/tasks",
            Some(&cookie2),
            None,
            Some(json!({
                "title": "Mow lawn",
                "areaId": yard.id,
                "schedule": {
                    "kind": "after_completion",
                    "interval": { "count": 7, "unit": "days" }
                }
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let mow: TaskWithProjection = parse_json(&body);

    // 4. Read tools grounded in live store
    let overview = enabled_app.state.get_household_overview().await.unwrap();
    assert_eq!(overview["householdName"], "Maple House");
    assert_eq!(overview["totalActiveTasks"], 1);

    let listed = enabled_app
        .state
        .list_tasks(ListTasksArgs {
            area: Some("Yard".to_string()),
            bucket: None,
            search: None,
            include_archived: None,
        })
        .await
        .unwrap();
    assert_eq!(listed["count"], 1);
    assert_eq!(listed["tasks"][0]["slug"], mow.task.slug);

    let events = enabled_app
        .state
        .list_task_events(ListEventsArgs {
            task: Some(mow.task.slug.clone()),
            limit: Some(10),
        })
        .await
        .unwrap();
    assert_eq!(events["count"], 1);

    // 5. Propose creating a task -> pending -> approve via HTTP -> double approve returns 409
    let create_prop = enabled_app
        .state
        .propose_create_task(
            session_id.clone(),
            admin2.id.clone(),
            AgentAutonomy::Propose,
            ProposeCreateTaskArgs {
                title: "Trim hedges".to_string(),
                notes: Some("Front yard".to_string()),
                area: Some("Yard".to_string()),
                ownership: Some(json!({ "kind": "fixed", "userId": "alice" })),
                schedule: json!({
                    "kind": "after_completion",
                    "interval": { "count": 30, "unit": "days" }
                }),
                modifiers: None,
                paused: None,
                summary: Some("Monthly hedge trim".to_string()),
            },
        )
        .await
        .unwrap();
    assert_eq!(create_prop.status, AgentProposalStatus::Pending);

    // Verify task is NOT created before approval
    assert_eq!(
        enabled_app
            .state
            .store
            .list_tasks(false)
            .await
            .unwrap()
            .len(),
        1
    );

    let (status, _, body) = enabled_app
        .json_request(
            Method::POST,
            &format!("/api/v1/agent/proposals/{}/approve", create_prop.id),
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let approved_create: AgentProposalRecord = parse_json(&body);
    assert_eq!(approved_create.status, AgentProposalStatus::Applied);
    assert!(
        approved_create
            .result_summary
            .as_deref()
            .unwrap_or("")
            .contains("Trim hedges")
    );
    assert_eq!(
        enabled_app
            .state
            .store
            .list_tasks(false)
            .await
            .unwrap()
            .len(),
        2
    );

    // Second approve must fail with 409 Conflict (atomic double-apply protection)
    let (status, _, _) = enabled_app
        .json_request(
            Method::POST,
            &format!("/api/v1/agent/proposals/{}/approve", create_prop.id),
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // 6. Propose bulk task update (season Apr-Oct) -> approve
    let bulk_prop = enabled_app
        .state
        .propose_update_tasks(
            session_id.clone(),
            admin2.id.clone(),
            AgentAutonomy::Propose,
            ProposeUpdateTasksArgs {
                title: "Set Apr-Oct season on Yard tasks".to_string(),
                summary: "Active April through October".to_string(),
                updates: vec![
                    TaskUpdateSpec {
                        task: mow.task.slug.clone(),
                        title: None,
                        notes: None,
                        area: None,
                        ownership: None,
                        schedule: None,
                        modifiers: Some(json!({
                            "season": {
                                "start": { "month": 4, "day": 1 },
                                "end": { "month": 10, "day": 31 }
                            }
                        })),
                        paused: None,
                    },
                    TaskUpdateSpec {
                        task: "trim-hedges".to_string(),
                        title: None,
                        notes: None,
                        area: None,
                        ownership: None,
                        schedule: None,
                        modifiers: Some(json!({
                            "season": {
                                "start": { "month": 4, "day": 1 },
                                "end": { "month": 10, "day": 31 }
                            }
                        })),
                        paused: None,
                    },
                ],
            },
        )
        .await
        .unwrap();

    let (status, _, _) = enabled_app
        .json_request(
            Method::POST,
            &format!("/api/v1/agent/proposals/{}/approve", bulk_prop.id),
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let updated_mow = enabled_app
        .state
        .store
        .get_task(&mow.task.id)
        .await
        .unwrap()
        .unwrap();
    assert!(updated_mow.modifiers.season.is_some());

    // 7. Propose away period -> dismiss -> approve returns 409
    let away_prop = enabled_app
        .state
        .propose_away_period(
            session_id.clone(),
            admin2.id.clone(),
            AgentAutonomy::Propose,
            ProposeAwayPeriodArgs {
                label: "Spring Break".to_string(),
                start_date: "2027-03-10".to_string(),
                end_date: "2027-03-18".to_string(),
                summary: None,
            },
        )
        .await
        .unwrap();

    let (status, _, body) = enabled_app
        .json_request(
            Method::POST,
            &format!("/api/v1/agent/proposals/{}/dismiss", away_prop.id),
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let dismissed_away: AgentProposalRecord = parse_json(&body);
    assert_eq!(dismissed_away.status, AgentProposalStatus::Dismissed);
    assert!(
        enabled_app
            .state
            .store
            .list_away_periods()
            .await
            .unwrap()
            .is_empty()
    );

    let (status, _, _) = enabled_app
        .json_request(
            Method::POST,
            &format!("/api/v1/agent/proposals/{}/approve", away_prop.id),
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // 8. Propose rule rejects invalid Starlark before persisting
    let bad_rule = enabled_app
        .state
        .propose_rule(
            session_id.clone(),
            admin2.id.clone(),
            AgentAutonomy::Propose,
            ProposeRuleArgs {
                rule_id: None,
                name: "Broken".to_string(),
                description: None,
                mode: None,
                source: "def on_complete(:\n  pass".to_string(),
                summary: "Broken".to_string(),
                simulate_trigger_kind: None,
                simulate_trigger_task: None,
            },
        )
        .await;
    assert!(bad_rule.is_err());

    // Valid rule runs 60-day simulation and applies cleanly on approval
    let good_rule = enabled_app
        .state
        .propose_rule(
            session_id.clone(),
            admin2.id.clone(),
            AgentAutonomy::Propose,
            ProposeRuleArgs {
                rule_id: None,
                name: "Follow-up trim".to_string(),
                description: Some("Schedule hedge trim after mowing".to_string()),
                mode: Some("enabled".to_string()),
                source: format!(
                    "def on_complete(ctx, event):\n    if event.task.slug != \"{}\":\n        return []\n    return [schedule_task(task=\"trim-hedges\", due_at=ctx.today(), reason=\"after mow\")]\n",
                    mow.task.slug
                ),
                summary: "Schedule trim-hedges after mowing".to_string(),
                simulate_trigger_kind: Some("completed".to_string()),
                simulate_trigger_task: Some(mow.task.slug.clone()),
            },
        )
        .await
        .unwrap();
    let preview = good_rule.preview.as_ref().unwrap();
    assert_eq!(preview["simulationDays"], 60);
    assert_eq!(preview["simulationActionCount"], 1);

    let (status, _, _) = enabled_app
        .json_request(
            Method::POST,
            &format!("/api/v1/agent/proposals/{}/approve", good_rule.id),
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let rules = enabled_app.state.store.list_rules().await.unwrap();
    assert_eq!(rules.len(), 1);
    assert_eq!(rules[0].name, "Follow-up trim");

    // 9. Direct autonomy mode applies away period immediately without needing approval
    let direct_away = enabled_app
        .state
        .propose_away_period(
            session_id.clone(),
            admin2.id.clone(),
            AgentAutonomy::Direct,
            ProposeAwayPeriodArgs {
                label: "Summer Trip".to_string(),
                start_date: "2027-07-01".to_string(),
                end_date: "2027-07-10".to_string(),
                summary: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(direct_away.status, AgentProposalStatus::Applied);
    assert_eq!(
        enabled_app
            .state
            .store
            .list_away_periods()
            .await
            .unwrap()
            .len(),
        1
    );

    // 10. Delete session cascades messages and proposals
    let (status, _, _) = enabled_app
        .json_request(
            Method::DELETE,
            &format!("/api/v1/agent/sessions/{session_id}"),
            Some(&cookie2),
            None,
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(
        enabled_app
            .state
            .store
            .get_agent_session(&session_id)
            .await
            .unwrap()
            .is_none()
    );
    let _ = admin;
}

#[tokio::test]
async fn mobile_oidc_pkce_handoff_and_bearer_logout() {
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use sha2::{Digest, Sha256};

    let app = TestApp::new().await;
    let (admin, _cookie) = app.setup_admin().await;

    // 1. Valid PKCE S256 exchange mints a bearer token and authenticates API calls
    let verifier = "horologia-test-pkce-verifier-0123456789abcdefghijklmnopqrstuvwxyz";
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let code = app
        .state
        .issue_mobile_auth_code(admin.id.clone(), challenge.clone());

    let (status, _, body) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/oidc/mobile/exchange",
            None,
            None,
            Some(json!({
                "code": code,
                "codeVerifier": verifier,
                "deviceName": "Pixel 9"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let exchanged: Value = parse_json(&body);
    let token = exchanged["token"].as_str().unwrap().to_string();
    assert!(token.starts_with("horo_"));
    assert_eq!(exchanged["user"]["id"], admin.id);

    // Bearer token authenticates widget and tasks
    let (status, _, _) = app
        .json_request(Method::GET, "/api/v1/widget", None, Some(&token), None)
        .await;
    assert_eq!(status, StatusCode::OK);

    // 2. Replaying the same code fails with 401
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/oidc/mobile/exchange",
            None,
            None,
            Some(json!({
                "code": code,
                "codeVerifier": verifier
            })),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 3. Wrong PKCE verifier fails with 401 and consumes the code
    let code2 = app
        .state
        .issue_mobile_auth_code(admin.id.clone(), challenge);
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/oidc/mobile/exchange",
            None,
            None,
            Some(json!({
                "code": code2,
                "codeVerifier": "wrong-verifier-0123456789abcdefghijklmnopqrstuvwxyz0123456"
            })),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 4. Logout with Bearer token revokes the device's token cleanly
    let (status, _, _) = app
        .json_request(
            Method::POST,
            "/api/v1/auth/logout",
            None,
            Some(&token),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _, _) = app
        .json_request(Method::GET, "/api/v1/widget", None, Some(&token), None)
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
