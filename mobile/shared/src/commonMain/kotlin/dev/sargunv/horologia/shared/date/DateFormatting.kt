package dev.sargunv.horologia.shared.date

import dev.sargunv.horologia.shared.model.AgentProposalStatus
import dev.sargunv.horologia.shared.model.AwayPeriod
import dev.sargunv.horologia.shared.model.TaskEventKind
import kotlin.time.Clock
import kotlin.time.Instant
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.DayOfWeek
import kotlinx.datetime.LocalDate
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.Month
import kotlinx.datetime.TimeZone
import kotlinx.datetime.plus
import kotlinx.datetime.toInstant
import kotlinx.datetime.toLocalDateTime

object DateFormatting {
  private val shortMonths =
    mapOf(
      Month.JANUARY to "Jan",
      Month.FEBRUARY to "Feb",
      Month.MARCH to "Mar",
      Month.APRIL to "Apr",
      Month.MAY to "May",
      Month.JUNE to "Jun",
      Month.JULY to "Jul",
      Month.AUGUST to "Aug",
      Month.SEPTEMBER to "Sep",
      Month.OCTOBER to "Oct",
      Month.NOVEMBER to "Nov",
      Month.DECEMBER to "Dec",
    )

  private val shortWeekdays =
    mapOf(
      DayOfWeek.MONDAY to "Mon",
      DayOfWeek.TUESDAY to "Tue",
      DayOfWeek.WEDNESDAY to "Wed",
      DayOfWeek.THURSDAY to "Thu",
      DayOfWeek.FRIDAY to "Fri",
      DayOfWeek.SATURDAY to "Sat",
      DayOfWeek.SUNDAY to "Sun",
    )

  private val longWeekdays =
    mapOf(
      DayOfWeek.MONDAY to "Monday",
      DayOfWeek.TUESDAY to "Tuesday",
      DayOfWeek.WEDNESDAY to "Wednesday",
      DayOfWeek.THURSDAY to "Thursday",
      DayOfWeek.FRIDAY to "Friday",
      DayOfWeek.SATURDAY to "Saturday",
      DayOfWeek.SUNDAY to "Sunday",
    )

  fun todayLocalDate(
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): LocalDate = clock.now().toLocalDateTime(timeZone).date

  fun todayLocalDateString(
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String = todayLocalDate(clock, timeZone).toString()

  fun addDaysPlainDate(
    days: Int,
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String = todayLocalDate(clock, timeZone).plus(days, DateTimeUnit.DAY).toString()

  fun parsePlainDate(raw: String?): LocalDate? = raw?.let {
    runCatching { LocalDate.parse(it) }.getOrNull()
  }

  /** Formats `YYYY-MM-DD` as `Sat, Dec 5`. */
  fun formatPlainDate(raw: String): String {
    val date = parsePlainDate(raw) ?: return raw
    val wd = shortWeekdays[date.dayOfWeek].orEmpty()
    val mo = shortMonths[date.month].orEmpty()
    return "$wd, $mo ${date.day}"
  }

  /** Formats `YYYY-MM-DD` as `"Today"`, `"Tomorrow"`, or `"Saturday, Dec 5"`. */
  fun formatSectionDate(
    raw: String,
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String {
    val today = todayLocalDate(clock, timeZone)
    if (raw == today.toString()) return "Today"
    if (raw == today.plus(1, DateTimeUnit.DAY).toString()) return "Tomorrow"
    val date = parsePlainDate(raw) ?: return raw
    val wd = longWeekdays[date.dayOfWeek].orEmpty()
    val mo = shortMonths[date.month].orEmpty()
    return "$wd, $mo ${date.day}"
  }

  fun formatRelativeTime(
    iso: String,
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String {
    val instant = runCatching { Instant.parse(iso) }.getOrNull() ?: return ""
    val diffSec = (clock.now() - instant).inWholeSeconds
    if (diffSec < 60) return "just now"
    val mins = (diffSec + 30) / 60
    if (mins < 60) return "${mins}m ago"
    val hrs = (mins + 30) / 60
    if (hrs < 24) return "${hrs}h ago"
    val days = (hrs + 12) / 24
    if (days < 14) return "${days}d ago"
    val dt = instant.toLocalDateTime(timeZone)
    return "${shortMonths[dt.month].orEmpty()} ${dt.day}"
  }

  fun isAwayPeriodActive(
    period: AwayPeriod,
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): Boolean {
    val today = todayLocalDateString(clock, timeZone)
    return period.startDate <= today && today <= period.endDate
  }

  fun tomorrowMorningIso(
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String = morningIsoOffsetDays(1, clock, timeZone)

  fun nextWeekMorningIso(
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String = morningIsoOffsetDays(7, clock, timeZone)

  private fun morningIsoOffsetDays(days: Int, clock: Clock, timeZone: TimeZone): String =
    morningIsoOn(todayLocalDate(clock, timeZone).plus(days, DateTimeUnit.DAY).toString(), timeZone)

  /** 9:00 local on `YYYY-MM-DD`, as RFC 3339 — when a snooze to that date ends. */
  fun morningIsoOn(
    plainDate: String,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String {
    val date = LocalDate.parse(plainDate)
    return LocalDateTime(date.year, date.month, date.day, 9, 0, 0, 0).toInstant(timeZone).toString()
  }

  /**
   * The instant to record for "done on `YYYY-MM-DD`": now for today, else noon that day, which
   * keeps a backdated completion on the intended local date.
   */
  fun completedAtIsoOn(
    plainDate: String,
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String {
    if (plainDate == todayLocalDateString(clock, timeZone)) return clock.now().toString()
    val date = LocalDate.parse(plainDate)
    return LocalDateTime(date.year, date.month, date.day, 12, 0, 0, 0)
      .toInstant(timeZone)
      .toString()
  }

  /** `"today"`, `"yesterday"`, or `"on Sat, Dec 5"`, to follow a verb. */
  fun dayPhrase(
    plainDate: String,
    clock: Clock = Clock.System,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
  ): String =
    when (plainDate) {
      todayLocalDateString(clock, timeZone) -> "today"
      addDaysPlainDate(-1, clock, timeZone) -> "yesterday"
      else -> "on ${formatPlainDate(plainDate)}"
    }

  /** Whether the RFC 3339 instant [iso] falls on today's local date. */
  fun isToday(iso: String?): Boolean {
    val instant = iso?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return false
    return instant.toLocalDateTime(TimeZone.currentSystemDefault()).date == todayLocalDate()
  }

  fun humanizeEvent(kind: TaskEventKind, actorName: String): String =
    when (kind) {
      TaskEventKind.COMPLETED -> "Completed by $actorName"
      TaskEventKind.SKIPPED -> "Skipped by $actorName"
      TaskEventKind.SNOOZED -> "Snoozed by $actorName"
      TaskEventKind.UNSNOOZED -> "Unsnoozed by $actorName"
      TaskEventKind.CREATED -> "Created by $actorName"
      TaskEventKind.RULE_TRIGGERED -> "Triggered by rule"
    }

  fun humanizeProposalStatus(status: AgentProposalStatus): String =
    when (status) {
      AgentProposalStatus.PENDING -> "Pending"
      AgentProposalStatus.APPLIED -> "Applied"
      AgentProposalStatus.DISMISSED -> "Dismissed"
    }

  fun formatTimeZoneDisplay(iana: String?): String {
    if (iana.isNullOrBlank()) return "—"
    return iana.substringAfterLast('/').replace('_', ' ').ifBlank { iana }
  }
}
