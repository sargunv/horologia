use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, COOKIE, SET_COOKIE};
use axum::http::{Method, Request, StatusCode};
use chrono::{Duration, Utc};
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
use horologiad::rules::run_day_tick;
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
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(c) = cookie {
            builder = builder.header(COOKIE, c);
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
    // Alice's `scope=mine` includes Alice's tasks + unassigned tasks, excludes Bob's fixed task
    assert!(
        !widget_mine
            .items
            .iter()
            .any(|i| i.id == fresh_sheets.task.id)
    );
    assert!(
        widget_mine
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

    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let handshake = format!(
        "GET /api/v1/rules/lsp HTTP/1.1\r\n\
         Host: {addr}\r\n\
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
