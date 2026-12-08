import "@typespec/http";
import "@typespec/openapi";

using TypeSpec.Http;

// NOTE — v0 API evolution policy:
// During the v0 epoch, breaking changes to this schema are welcome whenever
// they keep the API cleaner. Do NOT add backwards-compatibility shims,
// deprecated aliases, or fallback fields yet.
//
// The `/api/v1` prefix and the `HealthResponse` version/capability handshake
// (`apiVersion`, `minClientVersion`, `capabilities`) are lightweight
// scaffolding to prepare for a future v1.0 store release, when self-hosted
// servers and store-updated mobile apps will skew in both directions.
@service(#{ title: "Horologia API" })
@server("/api/v1", "Horologia API v1")
namespace Horologia;

@error
model ApiError {
  error: string;
  code: string;
}

model HealthResponse {
  status: "ok";
  version: string;

  /** Monotonic wire-contract version; frozen to additive-only evolution at v1.0. */
  apiVersion: int32;

  /** Minimum client version required by this server, or null when unenforced (v0). */
  minClientVersion: string | null;

  /** Open-ended feature flags advertised by this server (clients must ignore unknown entries). */
  capabilities: string[];

  timezone: string;
}

model HouseholdSettings {
  name: string;
  timezone: string;
}

model HouseholdSettingsUpdate {
  name?: string;
  timezone?: string;
}

model User {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  accentColor: string;
  isAdmin: boolean;
  disabled: boolean;
  createdAt: utcDateTime;
}

model UserCreate {
  username: string;
  displayName: string;
  email?: string | null;
  password?: string;
  accentColor?: string;
  isAdmin?: boolean;
}

model UserUpdate {
  username?: string;
  displayName?: string;
  email?: string | null;
  accentColor?: string;
  password?: string;
  disabled?: boolean;
}

model AuthStatus {
  authenticated: boolean;
  setupRequired: boolean;
  oidcEnabled: boolean;
  oidcAutoRedirect: boolean;
  oidcLabel: string;
  passwordAuthEnabled: boolean;
  user: User | null;
}

model SetupRequest {
  username: string;
  displayName: string;
  password: string;
  householdName?: string;
  timezone?: string;
}

model LoginRequest {
  username: string;
  password: string;
}

model AuthSessionResponse {
  user: User;
}

model ApiToken {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  lastUsedAt: utcDateTime | null;
  createdAt: utcDateTime;
}

model ApiTokenCreate {
  name: string;
}

model CreatedApiToken {
  token: ApiToken;
  plaintext: string;
}

model Area {
  id: string;
  slug: string;
  name: string;
  icon: string;
  color: string;
  sortOrder: int32;
  createdAt: utcDateTime;
}

model AreaSummary {
  ...Area;
  taskCount: int32;
  dueCount: int32;
  overdueCount: int32;
  anytimeCount: int32;
  scheduledCount: int32;
  maxDueness: float64 | null;
}

model AreaCreate {
  name: string;
  icon?: string;
  color?: string;
  sortOrder?: int32;
}

model AreaUpdate {
  name?: string;
  icon?: string;
  color?: string;
  sortOrder?: int32;
}

enum Weekday {
  mon,
  tue,
  wed,
  thu,
  fri,
  sat,
  sun,
}

enum DurationUnit {
  days,
  weeks,
  months,
  years,
}

model CalendarDuration {
  count: int32;
  unit: DurationUnit;
}

model MonthDay {
  month: int32;
  day: int32;
}

model DayOfMonthNumber {
  kind: "day";
  day: int32;
}

model DayOfMonthLast {
  kind: "last";
}

union DayOfMonth {
  DayOfMonthNumber,
  DayOfMonthLast,
}

enum NthWeekday {
  first,
  second,
  third,
  fourth,
  last,
}

model CalendarPatternDaily {
  kind: "daily";
  everyNDays: int32;
  anchorDate?: plainDate | null;
}

model CalendarPatternWeekly {
  kind: "weekly";
  everyNWeeks: int32;
  weekdays: Weekday[];
  anchorDate?: plainDate | null;
}

model CalendarPatternMonthlyDay {
  kind: "monthly_day";
  everyNMonths: int32;
  day: DayOfMonth;
  anchorDate?: plainDate | null;
}

model CalendarPatternMonthlyWeekday {
  kind: "monthly_weekday";
  everyNMonths: int32;
  nth: NthWeekday;
  weekday: Weekday;
  anchorDate?: plainDate | null;
}

model CalendarPatternYearly {
  kind: "yearly";
  dates: MonthDay[];
}

union CalendarPattern {
  CalendarPatternDaily,
  CalendarPatternWeekly,
  CalendarPatternMonthlyDay,
  CalendarPatternMonthlyWeekday,
  CalendarPatternYearly,
}

model MissPolicyAccumulate {
  kind: "accumulate";
}

model MissPolicySticky {
  kind: "sticky";
}

model MissPolicyExpire {
  kind: "expire";
  graceHours: int32;
}

union MissPolicy {
  MissPolicyAccumulate,
  MissPolicySticky,
  MissPolicyExpire,
}

model ScheduleOnce {
  kind: "once";
  due?: plainDate | null;
}

model ScheduleAfterCompletion {
  kind: "after_completion";
  interval: CalendarDuration;
}

model ScheduleCalendar {
  kind: "calendar";
  pattern: CalendarPattern;
  missPolicy: MissPolicy;
}

union Schedule {
  ScheduleOnce,
  ScheduleAfterCompletion,
  ScheduleCalendar,
}

enum SnapMode {
  next,
  nearest,
}

model PreferredDays {
  weekdays: Weekday[];
  mode: SnapMode;
}

model SeasonWindow {
  start: MonthDay;
  end: MonthDay;
}

enum AwayBehavior {
  pause_while_away,
  keep_active,
}

model TaskModifiers {
  preferredDays?: PreferredDays | null;
  season?: SeasonWindow | null;
  leadDays?: int32 | null;
  leadDueness?: float64 | null;
  awayBehavior?: AwayBehavior | null;
}

model OwnershipUnassigned {
  kind: "unassigned";
}

model OwnershipFixed {
  kind: "fixed";
  userId: string;
}

model OwnershipRotating {
  kind: "rotating";
  userIds: string[];
  nextIndex: int32;
}

union Ownership {
  OwnershipUnassigned,
  OwnershipFixed,
  OwnershipRotating,
}

enum TaskStatusBucket {
  overdue,
  due_today,
  upcoming,
  anytime,
  scheduled,
  fresh,
  snoozed,
  paused,
  dormant_season,
  paused_away,
  completed,
}

model TaskProjection {
  bucket: TaskStatusBucket;
  dueness: float64 | null;
  nextDueDate: plainDate | null;
  nextDueAt: utcDateTime | null;
  openOccurrenceCount: int32;
  openOccurrenceDates: plainDate[];
  effectiveAssigneeId: string | null;
  lastCompletedAt: utcDateTime | null;
  lastCompletedBy: string | null;
  reason: string;
}

model Task {
  id: string;
  slug: string;
  title: string;
  notes: string;
  areaId: string | null;
  ownership: Ownership;
  schedule: Schedule;
  modifiers: TaskModifiers;
  paused: boolean;
  snoozedUntil: utcDateTime | null;
  dueOverrideAt: utcDateTime | null;
  archivedAt: utcDateTime | null;
  createdAt: utcDateTime;
  updatedAt: utcDateTime;
}

model TaskWithProjection {
  ...Task;
  `projection`: TaskProjection;
}

model TaskCreate {
  title: string;
  slug?: string;
  notes?: string;
  areaId?: string | null;
  ownership?: Ownership;
  schedule: Schedule;
  modifiers?: TaskModifiers;
  paused?: boolean;
}

model TaskUpdate {
  title?: string;
  slug?: string;
  notes?: string;
  areaId?: string | null;
  ownership?: Ownership;
  schedule?: Schedule;
  modifiers?: TaskModifiers;
  paused?: boolean;
  archived?: boolean;
}

enum TaskEventKind {
  created,
  completed,
  skipped,
  snoozed,
  unsnoozed,
  rule_triggered,
}

model TaskEvent {
  id: string;
  taskId: string;
  taskTitle: string;
  kind: TaskEventKind;
  actorUserId: string | null;
  occurredAt: utcDateTime;
  forOccurrenceDate: plainDate | null;
  note: string | null;
  undoneAt: utcDateTime | null;
}

model CompleteTaskRequest {
  note?: string;

  /** When it was actually done. Defaults to now; may be backdated, never in the future. */
  completedAt?: utcDateTime;

  actorUserId?: string;
}

model SkipTaskRequest {
  note?: string;
}

model SnoozeTaskRequest {
  until: utcDateTime;
  note?: string;
}

model UndoTaskEventRequest {
  eventId: string;
}

model RuleExecutionRecord {
  id: string;
  ruleId: string;
  ruleName: string;
  hook: string;
  shadow: boolean;
  actionsJson: string;
  error: string | null;
  occurredAt: utcDateTime;
}

model TaskActionResponse {
  task: TaskWithProjection;
  event: TaskEvent;
  triggeredRules: RuleExecutionRecord[];
}

model SchedulePreviewRequest {
  schedule: Schedule;
  modifiers?: TaskModifiers;
  startDate?: plainDate;
  anchorFallbackDate?: plainDate;
  count?: int32;
  simulateLateDays?: int32;
  simulateMissCount?: int32;
  includeActiveAwayPeriods?: boolean;
}

model PreviewOccurrence {
  date: plainDate;
  label: string;
}

model PreviewMissOutcome {
  summary: string;
  openCount: int32;
  nextDueDate: plainDate | null;
}

model SchedulePreviewResponse {
  summary: string;
  upcoming: PreviewOccurrence[];
  ifCompletedLate: PreviewOccurrence[];
  ifMissed: PreviewMissOutcome | null;
}

model AwayPeriod {
  id: string;
  label: string;
  startDate: plainDate;
  endDate: plainDate;
  createdAt: utcDateTime;
}

model AwayPeriodCreate {
  label: string;
  startDate: plainDate;
  endDate: plainDate;
}

model AwayPeriodUpdate {
  label?: string;
  startDate?: plainDate;
  endDate?: plainDate;
}

enum RuleMode {
  enabled,
  shadow,
  disabled,
}

model RuleScript {
  id: string;
  slug: string;
  name: string;
  description: string;
  mode: RuleMode;
  source: string;
  currentRevisionId: string;
  createdAt: utcDateTime;
  updatedAt: utcDateTime;
}

model RuleScriptCreate {
  name: string;
  slug?: string;
  description?: string;
  mode?: RuleMode;
  source: string;
  summary?: string;
}

model RuleScriptUpdate {
  name?: string;
  description?: string;
  mode?: RuleMode;
  source?: string;
  summary?: string;
}

model RuleRevision {
  id: string;
  ruleId: string;
  revisionNumber: int32;
  source: string;
  summary: string;
  authorUserId: string | null;
  createdAt: utcDateTime;
}

model RuleRollbackRequest {
  revisionId: string;
}

enum SimulateTriggerKind {
  completed,
  skipped,
  overdue,
  day_tick,
}

model RuleSimulateRequest {
  source: string;
  days?: int32;
  triggerTaskSlug?: string;
  triggerKind?: SimulateTriggerKind;
}

model SimulatedRuleAction {
  dayOffset: int32;
  date: plainDate;
  hook: string;
  actionKind: string;
  targetTask: string;
  detail: string;
}

model RuleSimulateResponse {
  valid: boolean;
  error: string | null;
  timeline: SimulatedRuleAction[];
}

enum WidgetScope {
  mine,
  household,
}

/** Which list a widget shows; mirrors the app's Today and Upcoming tabs. */
enum WidgetView {
  today,
  scheduled,
  anytime,
}

model WidgetTaskItem {
  id: string;
  title: string;
  areaName: string | null;
  bucket: TaskStatusBucket;
  dueness: float64 | null;
  nextDueDate: plainDate | null;
  assigneeName: string | null;
  reason: string;
}

model WidgetSummary {
  generatedAt: utcDateTime;
  overdueCount: int32;
  dueTodayCount: int32;

  /** Tasks matching the view before `limit` was applied. */
  totalCount: int32;

  items: WidgetTaskItem[];
}

@route("/health")
@tag("System")
interface Health {
  @get get(): HealthResponse;
}

@route("/household")
@tag("Household")
interface Household {
  @get get(): HouseholdSettings | ApiError;
  @patch update(@body body: HouseholdSettingsUpdate):
    | HouseholdSettings
    | ApiError;
}

model MobileOidcExchangeRequest {
  code: string;
  codeVerifier: string;
  deviceName?: string;
}

model MobileOidcExchangeResponse {
  token: string;
  tokenId: string;
  user: User;
}

@route("/auth")
@tag("Auth")
interface Auth {
  @get @route("/status") status(): AuthStatus;
  @post @route("/setup") setup(@body body: SetupRequest):
    | AuthSessionResponse
    | ApiError;
  @post @route("/login") login(@body body: LoginRequest):
    | AuthSessionResponse
    | ApiError;
  @post @route("/logout") logout(): {
    @statusCode statusCode: 204;
  };
  @post @route("/oidc/mobile/exchange") exchangeMobileOidc(
    @body body: MobileOidcExchangeRequest,
  ): MobileOidcExchangeResponse | ApiError;
}

@route("/users")
@tag("Users")
interface Users {
  @get list(): User[] | ApiError;
  @post create(@body body: UserCreate):
    | {
        @statusCode statusCode: 201;
        @body body: User;
      }
    | ApiError;
  @patch @route("/{id}") update(@path id: string, @body body: UserUpdate):
    | User
    | ApiError;
  @delete @route("/{id}") delete(@path id: string):
    | {
        @statusCode statusCode: 204;
      }
    | ApiError;
}

@route("/tokens")
@tag("Tokens")
interface Tokens {
  @get list(): ApiToken[] | ApiError;
  @post create(@body body: ApiTokenCreate):
    | {
        @statusCode statusCode: 201;
        @body body: CreatedApiToken;
      }
    | ApiError;
  @delete @route("/{id}") delete(@path id: string):
    | {
        @statusCode statusCode: 204;
      }
    | ApiError;
}

@route("/areas")
@tag("Areas")
interface Areas {
  @get list(): AreaSummary[] | ApiError;
  @post create(@body body: AreaCreate):
    | {
        @statusCode statusCode: 201;
        @body body: Area;
      }
    | ApiError;
  @patch @route("/{id}") update(@path id: string, @body body: AreaUpdate):
    | Area
    | ApiError;
  @delete @route("/{id}") delete(@path id: string):
    | {
        @statusCode statusCode: 204;
      }
    | ApiError;
}

@route("/tasks")
@tag("Tasks")
interface Tasks {
  @get list(
    @query areaId?: string,
    @query assigneeId?: string,
    @query includeArchived?: boolean,
    @query includePaused?: boolean,
  ): TaskWithProjection[] | ApiError;
  @post create(@body body: TaskCreate):
    | {
        @statusCode statusCode: 201;
        @body body: TaskWithProjection;
      }
    | ApiError;
  @get @route("/{id}") get(@path id: string): TaskWithProjection | ApiError;
  @patch @route("/{id}") update(@path id: string, @body body: TaskUpdate):
    | TaskWithProjection
    | ApiError;
  @delete @route("/{id}") delete(@path id: string):
    | {
        @statusCode statusCode: 204;
      }
    | ApiError;
  @post @route("/{id}/complete") complete(
    @path id: string,
    @body body: CompleteTaskRequest,
  ): TaskActionResponse | ApiError;
  @post @route("/{id}/skip") skip(
    @path id: string,
    @body body: SkipTaskRequest,
  ): TaskActionResponse | ApiError;
  @post @route("/{id}/snooze") snooze(
    @path id: string,
    @body body: SnoozeTaskRequest,
  ): TaskActionResponse | ApiError;
  @post @route("/{id}/unsnooze") unsnooze(@path id: string):
    | TaskWithProjection
    | ApiError;
  @post @route("/{id}/undo") undo(
    @path id: string,
    @body body: UndoTaskEventRequest,
  ): TaskWithProjection | ApiError;
}

@route("/schedules/preview")
@tag("Schedules")
interface Schedules {
  @post preview(@body body: SchedulePreviewRequest):
    | SchedulePreviewResponse
    | ApiError;
}

@route("/events")
@tag("History")
interface Events {
  @get list(
    @query taskId?: string,
    @query userId?: string,
    @query limit?: int32,
  ): TaskEvent[] | ApiError;
}

@route("/away-periods")
@tag("Away")
interface AwayPeriods {
  @get list(): AwayPeriod[] | ApiError;
  @post create(@body body: AwayPeriodCreate):
    | {
        @statusCode statusCode: 201;
        @body body: AwayPeriod;
      }
    | ApiError;
  @patch @route("/{id}") update(
    @path id: string,
    @body body: AwayPeriodUpdate,
  ): AwayPeriod | ApiError;
  @delete @route("/{id}") delete(@path id: string):
    | {
        @statusCode statusCode: 204;
      }
    | ApiError;
}

@route("/rules")
@tag("Rules")
interface Rules {
  @get list(): RuleScript[] | ApiError;
  @post create(@body body: RuleScriptCreate):
    | {
        @statusCode statusCode: 201;
        @body body: RuleScript;
      }
    | ApiError;
  @get @route("/{id}") get(@path id: string): RuleScript | ApiError;
  @patch @route("/{id}") update(
    @path id: string,
    @body body: RuleScriptUpdate,
  ): RuleScript | ApiError;
  @delete @route("/{id}") delete(@path id: string):
    | {
        @statusCode statusCode: 204;
      }
    | ApiError;
  @get @route("/{id}/revisions") revisions(@path id: string):
    | RuleRevision[]
    | ApiError;
  @post @route("/{id}/rollback") rollback(
    @path id: string,
    @body body: RuleRollbackRequest,
  ): RuleScript | ApiError;
  @get @route("/{id}/runs") runs(@path id: string):
    | RuleExecutionRecord[]
    | ApiError;
  @post @route("/simulate") simulate(@body body: RuleSimulateRequest):
    | RuleSimulateResponse
    | ApiError;
}

@route("/widget")
@tag("Widget")
interface Widget {
  @get summary(
    @query scope?: WidgetScope,
    @query view?: WidgetView,
    @query areaId?: string,
    @query limit?: int32,
  ): WidgetSummary | ApiError;
}

// ============================================================================
// Embedded AI Steward
// ============================================================================

enum AgentAutonomy {
  propose,
  direct,
}

enum ActiveToolStatus {
  running,
  ok,
  error,
}

enum AgentProposalStatus {
  pending,
  applied,
  dismissed,
}

model AgentStatus {
  enabled: boolean;
  `model`: string | null;
  autonomy: AgentAutonomy;
}

model AgentModelsResponse {
  defaultModel: string | null;
  models: string[];
  effortLevels: string[];
}

model AgentToolCallRecord {
  tool: string;
  arguments: Record<unknown>;
  result: string;
  ok: boolean;
}

model ActiveToolCall {
  id: string;
  tool: string;
  arguments: Record<unknown>;
  status: ActiveToolStatus;
  result?: string | null;
}

model AgentReasoningPart {
  type: "reasoning";
  text: string;
}

model AgentTextPart {
  type: "text";
  text: string;
}

model AgentToolCallPart {
  type: "tool_call";
  id: string;
  tool: string;
  arguments: Record<unknown>;
  status: ActiveToolStatus;
  result?: string | null;
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "type" })
union AgentMessagePart {
  reasoning: AgentReasoningPart,
  text: AgentTextPart,
  tool_call: AgentToolCallPart,
}

model AgentMessage {
  id: string;
  sessionId: string;
  role: string;
  content: string;
  thinking: string;
  toolCalls: AgentToolCallRecord[];
  parts: AgentMessagePart[];
  createdAt: utcDateTime;
}

model AgentProposal {
  id: string;
  sessionId: string;
  status: AgentProposalStatus;
  kind: string;
  title: string;
  summary: string;
  action: Record<unknown>;
  preview?: Record<unknown> | null;
  resultSummary?: string | null;
  appliedByUserId?: string | null;
  createdAt: utcDateTime;
  resolvedAt?: utcDateTime | null;
}

model ActiveAgentRun {
  sessionId: string;
  startedAt: utcDateTime;
  thinking: string;
  text: string;
  toolCalls: ActiveToolCall[];
  parts: AgentMessagePart[];
}

model AgentSessionSummary {
  id: string;
  title: string;
  createdAt: utcDateTime;
  updatedAt: utcDateTime;
  messageCount: int32;
  pendingProposalCount: int32;
  running: boolean;
}

model AgentSessionDetail {
  id: string;
  title: string;
  createdAt: utcDateTime;
  updatedAt: utcDateTime;
  messages: AgentMessage[];
  proposals: AgentProposal[];
  running: boolean;
  activeRun: ActiveAgentRun | null;
  lastError: string | null;
}

model AgentSessionCreate {
  title?: string;
}

model AgentSessionRename {
  title: string;
}

model AgentSendMessageRequest {
  content: string;
  `model`?: string;
  reasoningEffort?: string;
}

model AgentSendMessageResponse {
  sessionId: string;
  running: boolean;
  userMessage: AgentMessage;
}

model AgentCancelResponse {
  cancelled: boolean;
}

@route("/agent")
@tag("Agent")
interface Agent {
  @get @route("/status") status(): AgentStatus | ApiError;
  @get @route("/models") models(): AgentModelsResponse | ApiError;
  @get @route("/sessions") listSessions(): AgentSessionSummary[] | ApiError;
  @post @route("/sessions") createSession(@body body?: AgentSessionCreate):
    | {
        @statusCode statusCode: 201;
        @body body: AgentSessionDetail;
      }
    | ApiError;
  @get @route("/sessions/{id}") getSession(@path id: string):
    | AgentSessionDetail
    | ApiError;
  @patch @route("/sessions/{id}") renameSession(
    @path id: string,
    @body body: AgentSessionRename,
  ): AgentSessionSummary | ApiError;
  @delete @route("/sessions/{id}") deleteSession(@path id: string):
    | {
        @statusCode statusCode: 204;
      }
    | ApiError;
  @post @route("/sessions/{id}/messages") sendMessage(
    @path id: string,
    @body body: AgentSendMessageRequest,
  ):
    | {
        @statusCode statusCode: 202;
        @body body: AgentSendMessageResponse;
      }
    | ApiError;
  @post @route("/sessions/{id}/cancel") cancelRun(@path id: string):
    | AgentCancelResponse
    | ApiError;
  @post @route("/proposals/{id}/approve") approveProposal(@path id: string):
    | AgentProposal
    | ApiError;
  @post @route("/proposals/{id}/dismiss") dismissProposal(@path id: string):
    | AgentProposal
    | ApiError;
}
