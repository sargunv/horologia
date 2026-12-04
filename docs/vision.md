# Horologia Vision & Architecture

## 1. Thesis

Household task apps are stuck between two bad extremes:

1. **Phone-locked gamified cleaning apps** (most notably Tody), which get one
   core insight right—treating chores as a continuous _dueness_ gradient rather
   than a brittle calendar that punishes you for missing a day—while trapping
   you in a cramped mobile-only UI, deep room-hierarchy navigation, rigid "every
   N days after completion" scheduling, and unnecessary scorekeeping.
2. **Over-engineered project managers ("Jira for your house")**, including the
   first attempt at Horologia (`horologia-old`), which drown everyday routines
   in multi-tenant spaces, custom status/priority/effort schemas, ten-way task
   relation graphs, raw `RRULE` strings, and side-quests like recipes—while
   still making ordinary household chores tedious to configure and maintain.

Horologia starts from a simpler premise: **keep the daily surface ruthlessly
calm, invest the engineering depth into a pure, deterministic recurrence kernel,
and isolate complex household workflows in pure embedded Starlark backed by an
embedded AI steward.**

- **Daily use stays effortless.** One shared household, flat optional areas,
  one-off and recurring chores side by side, native-feeling iOS (SwiftUI) and
  Android (Material 3) apps with Home Screen widgets, and a calm desktop/mobile
  web UI.
- **Recurrence models real life accurately.** First-class support for
  after-completion decay, calendar-anchored obligations with explicit miss
  policies, preferred-day snapping, active seasons, lead time, skip/snooze, and
  vacation pauses—all computed by one pure Rust engine with live previews.
- **Advanced routines don't pollute the core schema.** Chained chores,
  time-of-day handoffs, and every-Nth-completion triggers live in sandboxed
  Starlark rules that can be simulated before enabling and authored in plain
  English by the built-in agent.
- **Self-hosted without drama.** A single static Rust binary with embedded
  SQLite WAL, OIDC auth, and zero external queues or push-notification
  certificate infrastructure required.

---

## 2. Failure Modes We Are Designing Against

These are recurring problems observed in Tody, generic to-do apps, and
`horologia-old`:

1. **Raw `RRULE` strings and one-size-fits-all recurrence.** `RRULE` was
   designed for calendar invites, not household maintenance. It cannot express
   "every 2 weeks after I actually vacuumed, snapped to Saturday," and forcing
   calendar-anchored obligations into Tody-style completion intervals breaks
   bills, trash night, and seasonal maintenance.
2. **Conflated miss policies.** Missing rent, missing an HVAC filter change, and
   missing Tuesday trash night require three completely different behaviors
   (pile up, stay overdue as one item, or roll forward after a grace window).
   Treating them identically guarantees either missed bills or walls of phantom
   debt.
3. **Schema bloat for edge-case workflows.** Hardcoding ten relation edge kinds,
   custom workflow pipelines, and multi-tenant RBAC spaces into the database to
   handle a handful of chained routines makes the 90% simple case painful to use
   and impossible to maintain.
4. **Vacation and seasonal guilt walls.** Going out of town for ten days—or
   having a lawn-mowing chore sit dormant through winter—should not greet you
   with a wall of red overdue debt.
5. **Phone-only lock-in or second-class mobile apps.** A household app without
   desktop web access is painful to configure; a household app without a fast
   native-feeling mobile app and Home Screen widgets never replaces Tody in
   daily life.
6. **Opinionated component-kit UI slop.** Reaching for heavy themed UI kits
   (such as daisyUI) bakes in a generic template aesthetic that fights calm,
   tactile household design.
7. **Partner scorekeeping friction.** Gamified fairness points and dust-bunny
   guilt meters add noise rather than clarity. Partners need clear default
   ownership, painless turn-taking, and zero friction when pitching in on each
   other's chores.

---

## 3. Core Design Principles

1. **Tiny domain surface, deep scheduling core.** The entire domain consists of
   six first-class concepts: **Users**, **Areas**, **Tasks**, **Task Events**,
   **Away Periods**, and **Starlark Rules**. No multi-tenant spaces, no
   customizable status workflows, no recipes, no fairness points.
2. **Pure, deterministic scheduling kernel.** Task projection is a pure Rust
   function: `(task, events, away_periods, now, tz) -> TaskProjection`. The
   exact same engine drives live task state, Home Screen widget payloads, and
   the stateless `/api/schedules/preview` endpoint—zero duplicated date, DST, or
   month-end math in TypeScript clients.
3. **Two-layer expressiveness (90 / 10 split).**
   - **Layer 1 (structured UI):** Typed schedules + orthogonal modifiers cover
     ~90% of household tasks and take three taps to edit on a phone.
   - **Layer 2 (embedded Starlark):** Pure, sandboxed event hooks handle the
     remaining 10% (chaining, conditional handoffs, every-Nth maintenance)
     without adding a single column to the core task model.
4. **SQLite WAL as canonical source of truth.** Unlike infrastructure config
   (`domusd`), household chores are mutated dozens of times a day from phones.
   SQLite WAL is the single source of truth for both tasks and Starlark rules,
   with immutable revision history on every rule for instant diffing and
   one-click rollback. (An optional read-only `--rules-dir` loader can be added
   later if filesystem GitOps for rules is ever desired.)
5. **Separate service, clean boundaries.** Horologia runs alongside `domusd` on
   the homelab as its own small static binary rather than a pillar inside
   `domusd`—keeping blast radius, deploy cadence, UX surface, and state
   lifecycle cleanly decoupled. Any future smart-home synergy (e.g., washer
   power plug hitting 0W → triggering "Move laundry to dryer") happens over a
   clean HTTP/webhook API boundary.
6. **Native feel on both phones, one typed contract.** A single `api/main.tsp`
   TypeSpec contract emits OpenAPI 3, generating one shared TypeScript client
   (`packages/api-client`) consumed by both the React web SPA and the Expo
   mobile app.

---

## 4. Domain Model & Recurrence Engine

### 4.1 Core Entities

| Entity                            | Role                                                                                                                                                                                                                                                                  |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`User`**                        | Household member (OIDC subject and/or local login, display name, accent color).                                                                                                                                                                                       |
| **`Area`**                        | Flat optional grouping (e.g. Kitchen, Bathroom, Yard, Admin). Used for browsing and filtering, never a mandatory folder hierarchy.                                                                                                                                    |
| **`Task`**                        | A one-off or recurring household obligation: title, optional notes, optional `area_id`, `ownership`, `schedule`, `modifiers`, `paused` flag, optional `snoozed_until`, and `archived_at`.                                                                             |
| **`TaskEvent`**                   | Append-only event log (`completed`, `skipped`, `snoozed`, `rule_triggered`, `created`) storing `actor_user_id`, `occurred_at`, optional `for_occurrence_date`, and optional note. Powers "when did we last...?" history, undo, and deterministic schedule projection. |
| **`AwayPeriod`**                  | Named household date range (`start_date..=end_date`, e.g. "Japan trip") with configurable away policy (freezes decay clocks by default).                                                                                                                              |
| **`RuleScript` & `RuleRevision`** | Named Starlark automation script (`enabled                                                                                                                                                                                                                            | shadow | disabled`) with immutable versioned source snapshots, author/agent metadata, and execution logs. |

### 4.2 Schedule Primitives

Every task has a strongly typed `Schedule` discriminated union (no raw `RRULE`
strings):

```rust
enum Schedule {
    /// Ad-hoc task. Done means archived/completed.
    Once {
        due: Option<PlainDate>,
    },

    /// Floating / "decay" chore: next due date is `interval` after the last
    /// completion (or skip), measured in local household calendar days.
    AfterCompletion {
        interval: CalendarDuration, // days | weeks | months | years
    },

    /// Wall-clock calendar obligation with an explicit miss policy.
    Calendar {
        pattern: CalendarPattern,
        miss_policy: MissPolicy,
    },
}
```

#### Calendar Patterns

- `Daily { every_n_days: u16 }`
- `Weekly { every_n_weeks: u16, weekdays: Vec<Weekday> }` (anchored to a
  `start_date` when `every_n_weeks > 1`)
- `MonthlyDay { every_n_months: u16, day: DayOfMonth }` where `DayOfMonth` is
  `Day(1..=31)` (clamped to month length, e.g. `31` → Feb 28/29) or `Last`
- `MonthlyWeekday { every_n_months: u16, nth: NthWeekday, weekday: Weekday }`
  (`First | Second | Third | Fourth | Last`, e.g. "first Sunday")
- `Yearly { dates: Vec<MonthDay> }` (e.g. `Apr 1` & `Nov 1` for gutters)

#### Miss Policies (Calendar Schedules Only)

Every calendar schedule declares one of three explicit behaviors when a due slot
passes without completion:

| Policy                       | Real-world examples                           | Semantics                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`Accumulate`**             | Rent, monthly bills, quarterly filings        | Every missed slot remains open as a distinct obligation. Completing the task clears the oldest pending occurrence, leaving newer ones due.                                                                               |
| **`Sticky`**                 | HVAC filter, water filter, deep-clean oven    | At most one active instance. Stays overdue indefinitely until completed or manually skipped, then advances to the next calendar slot after that action.                                                                  |
| **`Expire { grace_hours }`** | Trash night, compost pickup, weekly recycling | At most one active instance. Remains overdue during `grace_hours` (`0` = expires at end of due day; e.g. `12` = visible through next morning), then automatically rolls forward to the next slot without piling up debt. |

_(After-completion chores do not need a miss policy: their interval clock simply
restarts when completed or skipped.)_

#### Continuous Dueness & Ranking

To preserve Tody's best insight without its rigidity, the kernel computes a
normalized **dueness** metric for urgency ranking in the Focus view and widgets:

- **`AfterCompletion`:** `dueness = effective_elapsed_days / interval_days`
  (where `0.0` is freshly done, `1.0` is due today, and `> 1.0` grows smoothly
  as it becomes overdue—so a daily chore 1 day late ranks higher than a 90-day
  chore 1 day late, while a 90-day chore 60 days late still surfaces clearly).
- **`Calendar` & `Once`:** `dueness` maps smoothly across the lead-time window
  (`0.0 → 1.0` as the due date approaches, `1.0` on the due date, and `> 1.0`
  past due, weighted by stacked occurrence count for `Accumulate` chores).

All date math runs in the household's configured IANA timezone on civil
`PlainDate` values (with optional time-of-day only for short-horizon snoozes and
Starlark-scheduled handoffs), preventing DST drift.

### 4.3 Orthogonal Modifiers

Modifiers compose cleanly across any recurring schedule:

1. **Preferred weekday / snap window** _(applies to `AfterCompletion`)_:
   `PreferredDays { weekdays: Vec<Weekday>, mode: SnapMode (Next | Nearest) }`.
   Example: _"Vacuum every 2 weeks after completion, snapped to Saturday."_
   Finishing on a Wednesday does not permanently shift the routine to
   Wednesdays.
2. **Active season:** `SeasonWindow { start: MonthDay, end: MonthDay }`.
   Supports wrap-around windows (e.g. `Nov 1..Mar 31` for humidifier cleaning,
   `Apr 15..Oct 31` for lawn mowing). Tasks go dormant outside their active
   season and wake cleanly at season start without accumulated overdue debt.
3. **Lead time / visibility window:** Controls when an upcoming chore begins
   surfacing in "Ready / Soon" (`lead_days` for calendar/one-off tasks, or a
   dueness threshold such as `0.75` for after-completion tasks).
4. **First-class Skip, Snooze, Pause, and Away Periods:**
   - **Skip:** Advances the cycle (or clears the oldest accumulated occurrence)
     and appends a `skipped` event—never faking a completion in history.
   - **Snooze:** Defers visibility until a chosen date/time without modifying
     the underlying schedule.
   - **Pause:** Suspends a single chore indefinitely until manually resumed.
   - **Away periods:** While an `AwayPeriod` is active, `AfterCompletion` chores
     pause elapsed-time accrual by default (freezing their dueness until you
     return). Calendar chores honor a simple per-task away flag (`keep_active`
     for bills vs. `pause_while_away` for household routines; `Expire` chores
     like trash naturally roll forward).

### 4.4 Ownership & Turn-Taking

Household coordination stays lightweight with zero gamification:

```rust
enum Ownership {
    /// Shared pool — visible to everyone.
    Unassigned,
    /// Owned by a specific household member by default.
    Fixed { user_id: UserId },
    /// Alternates across listed members.
    Rotating { user_ids: Vec<UserId>, next_index: usize },
}
```

- **Anyone can complete any task.** History records who actually completed it
  (`actor_user_id`).
- **Smart rotation on pitch-in:** When someone completes a `Rotating` task,
  `next_index` advances to the member _after whoever actually did it_ (if they
  are in the rotation pool)—so covering your partner's turn naturally hands the
  next turn to them instead of immediately assigning you twice in a row.
- **No points, no fairness leaderboards.** Just clear ownership and a clean
  history log.

---

## 5. Embedded Starlark & AI Steward

### 5.1 Sandboxed Starlark Rules

Complex routines that don't belong in the core schema run in an embedded
`starlark-rust` interpreter (pure, deterministic, zero network/filesystem I/O,
strict step budget):

- **Hooks:**
  - `on_complete(ctx, event)`
  - `on_skip(ctx, event)`
  - `on_overdue(ctx, event)`
  - `on_day_tick(ctx, date)`
- **Read-only `ctx`:** Task lookup by slug/id, area lookup, household members,
  completion counts and recent events, active away periods, and current local
  date/time.
- **Typed return actions:**
  - `schedule_task(task, due_at, assignee=None, reason="")`
  - `spawn_task(title, area=None, due_at=None, assignee=None, notes="")`
  - `snooze_task(task, until, reason="")`
  - `reassign_task(task, user, reason="")`
  - `complete_task(task, reason="")`
- **Safety invariants:** Bounded cascade depth (max 4 hops per originating
  event), cycle detection, and idempotency keys so `on_day_tick` or retries
  never duplicate spawned tasks.

#### Example: Chained Handoff with Time-of-Day Guard

```python
def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []

    # Prompt putting fresh sheets on 2 hours later, or 9:00 AM next morning
    # if finishing late at night.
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
```

#### Example: Every-Nth-Completion Deep Clean

```python
def on_complete(ctx, event):
    if event.task.slug != "clean-espresso-grouphead":
        return []

    count = ctx.completion_count("clean-espresso-grouphead")
    if count > 0 and count % 4 == 0:
        return [
            schedule_task(
                task="descale-espresso-machine",
                due_at=ctx.today(),
                reason="every 4th grouphead clean",
            ),
        ]
    return []
```

#### Simulation & Revision History

- **Shadow mode & dry-run simulation:** Every rule can run in `shadow` mode
  (recording what it _would_ have done without mutating tasks) or be simulated
  offline via `horoctl simulate --days 60` and the web UI simulator.
- **SQLite revisions:** Saving a rule appends an immutable `RuleRevision` row
  with timestamp, author (human or agent), and summary, allowing side-by-side
  diffs and one-click rollback.

### 5.2 Embedded AI Steward

Modeled on `domusd`'s provider-agnostic `rig-agent` harness, the embedded agent
lives in an optional drawer/sheet—never competing with the daily task list:

- **Plain-English rule authoring:** Describe a partner's multi-step routine in
  natural language; the agent drafts the Starlark script, runs a 60-day
  simulation, explains the resulting timeline, and saves only after approval.
- **Conversational household management:** _"We're out of town Dec 15–28, set up
  an away period"_, _"When did we last change the fridge water filter?"_, or
  _"Move all yard tasks into an Apr–Oct season."_
- **Read vs. write discipline:** Read/query/simulate tools run freely; mutations
  and rule edits present a clear, reviewable diff/action preview before
  applying.

---

## 6. Clients & UX Surface

### 6.1 Web UI (`web/`)

Built with **Vite (`vite-plus`), React 19, TypeScript, Tailwind CSS v4, unstyled
Radix UI primitives, Lucide icons, TanStack Router, TanStack Query, and
`openapi-typescript` / `openapi-fetch`**—no daisyUI or opinionated component
themes.

- **Now (Focus) view (default):** Calm, scannable list ranked smoothly by
  urgency/dueness, grouped simply into _Needs Attention_, _Due Today_, and
  _Coming Up_. Fast filter pills for **Mine / Partner / Everyone** and **Area**.
  One-click Done with an undo toast; unobtrusive Skip and Snooze actions.
- **Areas view:** Clean grid/list of rooms/areas showing aggregate freshness at
  a glance—useful when standing in the kitchen with 15 minutes to spare, without
  forcing room-tree navigation for daily use.
- **Task Editor with Live Schedule Preview:** Structured controls for schedule
  type, miss policy, and modifiers, paired with a live Rust-backed preview
  showing the next 5 dates plus interactive "what if done late / missed?"
  checks.
- **History & Away Periods:** Searchable activity log and simple date-range
  vacation management.
- **Rules & Steward:** CodeMirror Starlark editor, revision diff/rollback,
  simulation timeline, and the embedded agent panel.

### 6.2 Mobile App & Home Screen Widgets (`mobile/`)

Built with **Expo (React Native, TypeScript)** sharing the generated
`@horologia/api-client` package so iOS (partner) and Android (you) stay in
lockstep from one codebase:

- **Native platform feel via `@expo/ui`:**
  - **iOS:** Renders genuine **SwiftUI** controls, sheets, pickers, and system
    typography.
  - **Android:** Renders genuine **Jetpack Compose / Material 3** components
    with dynamic Material You colors and Material Symbols.
- **Home Screen Widgets via `expo-widgets`:**
  - Native **iOS Home Screen & Lock Screen widgets** and **Android Home Screen
    widgets** generated through Expo Continuous Native Generation (CNG).
  - Backed by a compact, fast `GET /api/widget` endpoint returning pre-ranked
    "Due Now" items (configurable per widget instance: _Mine_, _Household_, or a
    specific _Area_), dueness indicator, and deep links into the app—plus
    interactive tap-to-complete where supported by the host OS.
- **Daily-first mobile scope:** Focus list, quick complete/skip/snooze, Areas
  browse, quick add/edit task, and Away periods. (Heavy Starlark editing can
  stay web-first, with read/toggle and Steward chat accessible on mobile.)
- **Distribution:** Built as native development/release builds (TestFlight for
  iOS, signed APK / internal distribution for Android) connecting to your
  self-hosted Horologia server via OIDC or personal bearer token.

---

## 7. Technical Stack, Workspace Layout & Non-Goals

### 7.1 Technical Stack

- **Backend (Rust workspace):**
  - HTTP/SSE server: `axum` + `tower` + `tower-http`
  - Storage & migrations: `sqlx` (SQLite WAL)
  - Date/time & timezones: `jiff` (or `chrono` + `chrono-tz`) for rock-solid
    civil dates and IANA DST handling
  - Embedded scripting: `starlark` (`starlark-rust`)
  - Embedded agent: `rig-core` / `rig-agent` (provider-agnostic)
  - Auth: `openidconnect` (OIDC + PKCE for web & mobile) + local password
    (`argon2`) + long-lived bearer tokens for widgets/CLI
  - CLI: `clap` (`horoctl` for health, task queries, rule check, and offline
    `simulate`)
- **API Contract (`api/`):** Single `api/main.tsp` TypeSpec file emitting
  OpenAPI 3, generating one shared TypeScript client in `packages/api-client/`.
- **Web (`web/`):** Vite (`vite-plus`), React 19, Tailwind CSS v4, Radix UI,
  TanStack Router & Query.
- **Mobile (`mobile/`):** Expo, `@expo/ui` (SwiftUI + Jetpack Compose M3),
  `expo-widgets`, TanStack Query.
- **Tooling:** `mise` (`mise.toml` + `mise.lock`), `hk` (`hk.pkl`), `dprint`.

### 7.2 Workspace Layout

```text
horologia/
├── api/
│   └── main.tsp                  # Single TypeSpec API contract
├── crates/
│   ├── horologia-core/           # Domain types, pure recurrence & projection kernel
│   ├── horologia-store/          # SQLite WAL migrations & repositories
│   ├── horologia-starlark/       # Sandboxed Starlark engine & simulator
│   ├── horologia-agent/          # Provider-agnostic embedded agent harness
│   ├── horologiad/               # Axum server, OIDC/token auth, static web serving
│   └── horoctl/                  # CLI (check, simulate, tasks, rules)
├── packages/
│   └── api-client/               # Generated openapi-typescript + openapi-fetch client
├── web/                          # React + Tailwind v4 + Radix UI SPA
├── mobile/                       # Expo app (@expo/ui + expo-widgets)
└── docs/
    └── vision.md
```

### 7.3 Explicit v1 Non-Goals

To keep Horologia focused, maintainable, and fast to ship, the following are
explicitly **out of scope** for v1:

- Multi-tenant Spaces or complex RBAC roles
- Recipes, meal planning, or grocery inventory
- Customizable status pipelines, priority scales, or effort taxonomies
- Subtasks / repeatable checklists inside a task
- Push notification infrastructure (APNs / FCM)
- Automated Tody file/database importer
- Fairness points, streaks, or gamification mascots
- Direct database/process coupling with `domusd`

---

## 8. Phased Roadmap

- **Milestone 0 — Workspace & Contracts:** `mise`/`hk`/`dprint` toolchain, Rust
  workspace, `api/main.tsp` contract, generated `packages/api-client`, empty
  `web/` and `mobile/` shells, Dockerfile.
- **Milestone 1 — Recurrence Kernel & SQLite Store:** Complete `horologia-core`
  engine (`Once`, `AfterCompletion`, `Calendar` with all 3 miss policies,
  preferred-day snap, active seasons, lead time, skip/snooze/pause, away
  periods, smart rotation) with exhaustive unit & property tests (DST, leap
  years, month-end clamping, away freezes), SQLite WAL migrations, and
  `POST /api/schedules/preview`.
- **Milestone 2 — Embedded Starlark & Simulation:** `horologia-starlark` hooks,
  cascade/cycle guards, SQLite revision history, `shadow` mode, and
  `horoctl simulate`.
- **Milestone 3 — HTTP API, Auth & Web UI:** `horologiad` API, OIDC + local +
  bearer-token auth, calm Tailwind v4 + Radix UI web SPA (Focus view, Areas,
  Task Editor with live preview, History, Away periods, Starlark editor +
  simulator).
- **Milestone 4 — Embedded AI Steward & Polish:** Provider-agnostic `rig-agent`
  drawer for natural-language rule authoring, simulation previews, and bulk
  schedule adjustments, plus optional webhooks for future `domusd` integration.
- **Milestone 5 — Expo Mobile App & Home Screen Widgets:** Native-feeling
  `@expo/ui` iOS (SwiftUI) and Android (Material 3) app, `GET /api/widget`, and
  `expo-widgets` Home Screen widgets on both platforms—ready to cut over from
  Tody.
