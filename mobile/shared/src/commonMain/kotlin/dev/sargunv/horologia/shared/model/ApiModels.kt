@file:OptIn(ExperimentalSerializationApi::class)

package dev.sargunv.horologia.shared.model

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

// NOTE (v0 epoch): Breaking API changes are fine during v0 to keep things clean —
// do not add backwards-compatibility fallbacks or legacy field shims yet.
// `X-Horologia-Client` and `HealthResponse` (`apiVersion`, `minClientVersion`,
// `capabilities`) are scaffolding for a future v1.0 store release.

@Serializable data class ApiError(val error: String, val code: String)

@Serializable
data class HealthResponse(
  val status: String,
  val version: String,
  val apiVersion: Int = 1,
  val minClientVersion: String? = null,
  val capabilities: List<String> = emptyList(),
  val timezone: String,
)

@Serializable data class HouseholdSettings(val name: String, val timezone: String)

@Serializable
data class User(
  val id: String,
  val username: String,
  val displayName: String,
  val email: String? = null,
  val accentColor: String,
  val isAdmin: Boolean,
  val disabled: Boolean,
  val createdAt: String,
)

@Serializable
data class AuthStatus(
  val authenticated: Boolean,
  val setupRequired: Boolean,
  val oidcEnabled: Boolean,
  val oidcAutoRedirect: Boolean,
  val oidcLabel: String,
  val passwordAuthEnabled: Boolean,
  val user: User? = null,
)

@Serializable
data class MobileOidcExchangeRequest(
  val code: String,
  val codeVerifier: String,
  val deviceName: String? = null,
)

@Serializable
data class MobileOidcExchangeResponse(val token: String, val tokenId: String, val user: User)

@Serializable
data class Area(
  val id: String,
  val slug: String,
  val name: String,
  val icon: String,
  val color: String,
  val sortOrder: Int,
  val createdAt: String,
)

@Serializable data class AreaCreate(val name: String)

@Serializable
data class AreaSummary(
  val id: String,
  val slug: String,
  val name: String,
  val icon: String,
  val color: String,
  val sortOrder: Int,
  val createdAt: String,
  val taskCount: Int,
  val dueCount: Int,
  val overdueCount: Int,
  val anytimeCount: Int,
  val scheduledCount: Int,
  val maxDueness: Double? = null,
)

@Serializable
enum class Weekday(val shortLabel: String, val singleLetter: String) {
  @SerialName("mon") MON("Mon", "M"),
  @SerialName("tue") TUE("Tue", "T"),
  @SerialName("wed") WED("Wed", "W"),
  @SerialName("thu") THU("Thu", "T"),
  @SerialName("fri") FRI("Fri", "F"),
  @SerialName("sat") SAT("Sat", "S"),
  @SerialName("sun") SUN("Sun", "S"),
}

@Serializable
enum class DurationUnit(val label: String, val singular: String) {
  @SerialName("days") DAYS("Days", "day"),
  @SerialName("weeks") WEEKS("Weeks", "week"),
  @SerialName("months") MONTHS("Months", "month"),
  @SerialName("years") YEARS("Years", "year"),
}

@Serializable data class CalendarDuration(val count: Int, val unit: DurationUnit)

@Serializable data class MonthDay(val month: Int, val day: Int)

@Serializable
@JsonClassDiscriminator("kind")
sealed interface DayOfMonth {
  @Serializable @SerialName("day") data class Day(val day: Int) : DayOfMonth

  @Serializable @SerialName("last") data object Last : DayOfMonth
}

@Serializable
enum class NthWeekday {
  @SerialName("first") FIRST,
  @SerialName("second") SECOND,
  @SerialName("third") THIRD,
  @SerialName("fourth") FOURTH,
  @SerialName("last") LAST,
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface CalendarPattern {
  @Serializable
  @SerialName("daily")
  data class Daily(val everyNDays: Int, val anchorDate: String? = null) : CalendarPattern

  @Serializable
  @SerialName("weekly")
  data class Weekly(
    val everyNWeeks: Int,
    val weekdays: List<Weekday>,
    val anchorDate: String? = null,
  ) : CalendarPattern

  @Serializable
  @SerialName("monthly_day")
  data class MonthlyDay(
    val everyNMonths: Int,
    val day: DayOfMonth,
    val anchorDate: String? = null,
  ) : CalendarPattern

  @Serializable
  @SerialName("monthly_weekday")
  data class MonthlyWeekday(
    val everyNMonths: Int,
    val nth: NthWeekday,
    val weekday: Weekday,
    val anchorDate: String? = null,
  ) : CalendarPattern

  @Serializable @SerialName("yearly") data class Yearly(val dates: List<MonthDay>) : CalendarPattern
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface MissPolicy {
  @Serializable @SerialName("accumulate") data object Accumulate : MissPolicy

  @Serializable @SerialName("sticky") data object Sticky : MissPolicy

  @Serializable @SerialName("expire") data class Expire(val graceHours: Int) : MissPolicy
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface Schedule {
  @Serializable
  @SerialName("once")
  data class Once(@EncodeDefault val due: String? = null) : Schedule

  @Serializable
  @SerialName("after_completion")
  data class AfterCompletion(val interval: CalendarDuration) : Schedule

  @Serializable
  @SerialName("calendar")
  data class Calendar(val pattern: CalendarPattern, val missPolicy: MissPolicy) : Schedule
}

@Serializable
enum class SnapMode {
  @SerialName("next") NEXT,
  @SerialName("nearest") NEAREST,
}

@Serializable data class PreferredDays(val weekdays: List<Weekday>, val mode: SnapMode)

@Serializable data class SeasonWindow(val start: MonthDay, val end: MonthDay)

@Serializable
enum class AwayBehavior {
  @SerialName("pause_while_away") PAUSE_WHILE_AWAY,
  @SerialName("keep_active") KEEP_ACTIVE,
}

@Serializable
data class TaskModifiers(
  val preferredDays: PreferredDays? = null,
  val season: SeasonWindow? = null,
  val leadDays: Int? = null,
  val leadDueness: Double? = null,
  val awayBehavior: AwayBehavior? = null,
)

@Serializable
@JsonClassDiscriminator("kind")
sealed interface Ownership {
  @Serializable @SerialName("unassigned") data object Unassigned : Ownership

  @Serializable @SerialName("fixed") data class Fixed(val userId: String) : Ownership

  @Serializable
  @SerialName("rotating")
  data class Rotating(val userIds: List<String>, val nextIndex: Int) : Ownership
}

@Serializable
enum class TaskStatusBucket {
  @SerialName("overdue") OVERDUE,
  @SerialName("due_today") DUE_TODAY,
  @SerialName("upcoming") UPCOMING,
  @SerialName("anytime") ANYTIME,
  @SerialName("scheduled") SCHEDULED,
  @SerialName("fresh") FRESH,
  @SerialName("snoozed") SNOOZED,
  @SerialName("paused") PAUSED,
  @SerialName("dormant_season") DORMANT_SEASON,
  @SerialName("paused_away") PAUSED_AWAY,
  @SerialName("completed") COMPLETED,
}

@Serializable
data class TaskProjection(
  val bucket: TaskStatusBucket,
  val dueness: Double? = null,
  val nextDueDate: String? = null,
  val nextDueAt: String? = null,
  val openOccurrenceCount: Int = 0,
  val openOccurrenceDates: List<String> = emptyList(),
  val effectiveAssigneeId: String? = null,
  val lastCompletedAt: String? = null,
  val lastCompletedBy: String? = null,
  val reason: String = "",
)

@Serializable
data class TaskWithProjection(
  val id: String,
  val slug: String,
  val title: String,
  val notes: String = "",
  val areaId: String? = null,
  val ownership: Ownership = Ownership.Unassigned,
  val schedule: Schedule,
  val modifiers: TaskModifiers = TaskModifiers(),
  val paused: Boolean = false,
  val snoozedUntil: String? = null,
  val dueOverrideAt: String? = null,
  val archivedAt: String? = null,
  val createdAt: String,
  val updatedAt: String,
  val projection: TaskProjection,
)

@Serializable
data class TaskCreate(
  val title: String,
  val notes: String? = null,
  val areaId: String? = null,
  val schedule: Schedule,
  val paused: Boolean? = null,
)

@Serializable
data class TaskUpdate(
  val title: String? = null,
  val notes: String? = null,
  @EncodeDefault val areaId: String? = null,
  val paused: Boolean? = null,
  val schedule: Schedule? = null,
  val archived: Boolean? = null,
)

@Serializable
enum class TaskEventKind {
  @SerialName("created") CREATED,
  @SerialName("completed") COMPLETED,
  @SerialName("skipped") SKIPPED,
  @SerialName("snoozed") SNOOZED,
  @SerialName("unsnoozed") UNSNOOZED,
  @SerialName("rule_triggered") RULE_TRIGGERED,
}

@Serializable
data class TaskEvent(
  val id: String,
  val taskId: String,
  val taskTitle: String,
  val kind: TaskEventKind,
  val actorUserId: String? = null,
  val occurredAt: String,
  val forOccurrenceDate: String? = null,
  val note: String? = null,
  val undoneAt: String? = null,
)

@Serializable
data class CompleteTaskRequest(val note: String? = null, val completedAt: String? = null)

@Serializable data class SkipTaskRequest(val note: String? = null)

@Serializable data class SnoozeTaskRequest(val until: String, val note: String? = null)

@Serializable data class UndoTaskEventRequest(val eventId: String)

@Serializable
data class RuleExecutionRecord(
  val id: String,
  val ruleId: String,
  val ruleName: String,
  val hook: String,
  val shadow: Boolean,
  val actionsJson: String,
  val error: String? = null,
  val occurredAt: String,
)

@Serializable
data class TaskActionResponse(
  val task: TaskWithProjection,
  val event: TaskEvent,
  val triggeredRules: List<RuleExecutionRecord> = emptyList(),
)

@Serializable
data class SchedulePreviewRequest(
  val schedule: Schedule,
  val count: Int = 4,
  val includeActiveAwayPeriods: Boolean = true,
)

@Serializable data class PreviewOccurrence(val date: String, val label: String)

@Serializable
data class PreviewMissOutcome(
  val summary: String,
  val openCount: Int,
  val nextDueDate: String? = null,
)

@Serializable
data class SchedulePreviewResponse(
  val summary: String,
  val upcoming: List<PreviewOccurrence> = emptyList(),
  val ifCompletedLate: List<PreviewOccurrence> = emptyList(),
  val ifMissed: PreviewMissOutcome? = null,
)

@Serializable
data class AwayPeriod(
  val id: String,
  val label: String,
  val startDate: String,
  val endDate: String,
  val createdAt: String,
)

@Serializable
data class AwayPeriodCreate(val label: String, val startDate: String, val endDate: String)

@Serializable
enum class WidgetScope {
  @SerialName("mine") MINE,
  @SerialName("household") HOUSEHOLD,
}

@Serializable
enum class WidgetView {
  @SerialName("today") TODAY,
  @SerialName("scheduled") SCHEDULED,
  @SerialName("anytime") ANYTIME,
}

@Serializable
data class WidgetTaskItem(
  val id: String,
  val title: String,
  val areaName: String? = null,
  val bucket: TaskStatusBucket,
  val dueness: Double? = null,
  val nextDueDate: String? = null,
  val assigneeName: String? = null,
  val reason: String = "",
)

@Serializable
data class WidgetSummary(
  val generatedAt: String,
  val overdueCount: Int,
  val dueTodayCount: Int,
  val totalCount: Int,
  val items: List<WidgetTaskItem> = emptyList(),
)

// ============================================================================
// Embedded AI Steward
// ============================================================================

@Serializable
enum class AgentAutonomy {
  @SerialName("propose") PROPOSE,
  @SerialName("direct") DIRECT,
}

@Serializable
enum class ActiveToolStatus {
  @SerialName("running") RUNNING,
  @SerialName("ok") OK,
  @SerialName("error") ERROR,
}

@Serializable
enum class AgentProposalStatus {
  @SerialName("pending") PENDING,
  @SerialName("applied") APPLIED,
  @SerialName("dismissed") DISMISSED,
}

@Serializable
data class AgentStatus(
  val enabled: Boolean,
  val model: String? = null,
  val autonomy: AgentAutonomy = AgentAutonomy.PROPOSE,
)

@Serializable
data class AgentToolCallRecord(
  val tool: String,
  val arguments: JsonObject = JsonObject(emptyMap()),
  val result: String = "",
  val ok: Boolean = true,
)

@Serializable
data class ActiveToolCall(
  val id: String,
  val tool: String,
  val arguments: JsonObject = JsonObject(emptyMap()),
  val status: ActiveToolStatus = ActiveToolStatus.RUNNING,
  val result: String? = null,
)

@Serializable
@JsonClassDiscriminator("type")
sealed interface AgentMessagePart {
  @Serializable @SerialName("reasoning") data class Reasoning(val text: String) : AgentMessagePart

  @Serializable @SerialName("text") data class Text(val text: String) : AgentMessagePart

  @Serializable
  @SerialName("tool_call")
  data class ToolCall(
    val id: String,
    val tool: String,
    val arguments: JsonObject = JsonObject(emptyMap()),
    val status: ActiveToolStatus = ActiveToolStatus.RUNNING,
    val result: String? = null,
  ) : AgentMessagePart
}

@Serializable
data class AgentMessage(
  val id: String,
  val sessionId: String,
  val role: String,
  val content: String = "",
  val thinking: String = "",
  val toolCalls: List<AgentToolCallRecord> = emptyList(),
  val parts: List<AgentMessagePart> = emptyList(),
  val createdAt: String,
)

@Serializable
data class AgentProposal(
  val id: String,
  val sessionId: String,
  val status: AgentProposalStatus,
  val kind: String,
  val title: String,
  val summary: String,
  val action: JsonObject = JsonObject(emptyMap()),
  val preview: JsonElement? = null,
  val resultSummary: String? = null,
  val appliedByUserId: String? = null,
  val createdAt: String,
  val resolvedAt: String? = null,
)

@Serializable
data class ActiveAgentRun(
  val sessionId: String,
  val startedAt: String,
  val thinking: String = "",
  val text: String = "",
  val toolCalls: List<ActiveToolCall> = emptyList(),
  val parts: List<AgentMessagePart> = emptyList(),
)

@Serializable
data class AgentSessionSummary(
  val id: String,
  val title: String,
  val createdAt: String,
  val updatedAt: String,
  val messageCount: Int,
  val pendingProposalCount: Int,
  val running: Boolean,
)

@Serializable
data class AgentSessionDetail(
  val id: String,
  val title: String,
  val createdAt: String,
  val updatedAt: String,
  val messages: List<AgentMessage> = emptyList(),
  val proposals: List<AgentProposal> = emptyList(),
  val running: Boolean = false,
  val activeRun: ActiveAgentRun? = null,
  val lastError: String? = null,
)

@Serializable data class AgentSessionCreate(val title: String? = null)

@Serializable
data class AgentSendMessageRequest(
  val content: String,
  val model: String? = null,
  val reasoningEffort: String? = null,
)

@Serializable
data class AgentSendMessageResponse(
  val sessionId: String,
  val running: Boolean,
  val userMessage: AgentMessage,
)

@Serializable data class AgentCancelResponse(val cancelled: Boolean)
