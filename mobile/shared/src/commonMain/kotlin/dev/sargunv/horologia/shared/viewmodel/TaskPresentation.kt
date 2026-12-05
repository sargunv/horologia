package dev.sargunv.horologia.shared.viewmodel

import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.Schedule
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskWithProjection

/**
 * Contextual actions valid for a task's schedule archetype and current state.
 *
 * Shared across Android and iOS so UI never offers nonsensical actions (like Skip or Snooze on an
 * undated Anytime one-off task).
 */
data class TaskAvailableActions(
  val canComplete: Boolean = false,
  val canDoToday: Boolean = false,
  val canRemoveDate: Boolean = false,
  val canSnooze: Boolean = false,
  val canSkip: Boolean = false,
) {
  val hasPrimaryActions: Boolean
    get() = canComplete || canDoToday || canSnooze || canSkip

  val hasOverflowActions: Boolean
    get() = canDoToday || canSnooze || canSkip || canRemoveDate
}

fun availableActionsFor(
  item: TaskWithProjection,
  today: String = DateFormatting.todayLocalDateString(),
): TaskAvailableActions {
  val isArchived = item.archivedAt != null
  val isCompleted = item.projection.bucket == TaskStatusBucket.COMPLETED
  if (isArchived || isCompleted) {
    return TaskAvailableActions()
  }
  val onceSchedule = item.schedule as? Schedule.Once
  val isOnce = onceSchedule != null
  val onceDue = onceSchedule?.due
  return TaskAvailableActions(
    canComplete = true,
    canDoToday = isOnce && onceDue != today,
    canRemoveDate = isOnce && onceDue != null,
    canSnooze = !isOnce || onceDue != null,
    canSkip = !isOnce,
  )
}

enum class SectionTone {
  OVERDUE,
  TODAY,
  MUTED,
}

enum class StatusTone {
  OVERDUE,
  TODAY,
  FRESH,
  MUTED,
}

data class TaskStatusDisplay(val label: String, val tone: StatusTone)

data class TaskSection(
  val key: String,
  val title: String,
  val tone: SectionTone,
  val items: List<TaskWithProjection>,
)

fun buildTaskSubtitle(
  item: TaskWithProjection,
  areaMap: Map<String, String>,
  userMap: Map<String, String>,
): String? {
  val parts = buildList {
    item.areaId?.let { areaMap[it] }?.let(::add)
    item.projection.effectiveAssigneeId?.let { userMap[it] }?.let(::add)
    if (item.paused) add("Paused")
  }
  return if (parts.isEmpty()) null else parts.joinToString(" · ")
}

fun shouldHideRedundantReason(section: TaskSection, item: TaskWithProjection): Boolean {
  val reason = item.projection.reason.trim()
  if (reason.isEmpty()) return true
  if (
    (section.key == "today" || section.title.equals("Today", ignoreCase = true)) &&
      reason.equals("Today", ignoreCase = true)
  ) {
    return true
  }
  return reason.equals(section.title, ignoreCase = true)
}

/**
 * Formats the task detail status pill so undated/anytime tasks never render an empty green-dot row.
 */
fun buildTaskStatusDisplay(item: TaskWithProjection): TaskStatusDisplay {
  val rawReason = item.projection.reason.trim()
  val bucket = item.projection.bucket
  val label =
    when {
      rawReason.isNotEmpty() -> rawReason
      item.paused || bucket == TaskStatusBucket.PAUSED -> "Paused"
      bucket == TaskStatusBucket.PAUSED_AWAY -> "Paused while away"
      bucket == TaskStatusBucket.DORMANT_SEASON -> "Out of season"
      bucket == TaskStatusBucket.SNOOZED -> "Snoozed"
      bucket == TaskStatusBucket.COMPLETED -> "Completed"
      bucket == TaskStatusBucket.FRESH -> "Fresh"
      bucket == TaskStatusBucket.ANYTIME -> "Anytime"
      bucket == TaskStatusBucket.DUE_TODAY -> "Due today"
      bucket == TaskStatusBucket.OVERDUE -> "Overdue"
      else -> "Scheduled"
    }
  val tone =
    when (bucket) {
      TaskStatusBucket.OVERDUE -> StatusTone.OVERDUE
      TaskStatusBucket.DUE_TODAY -> StatusTone.TODAY
      TaskStatusBucket.FRESH,
      TaskStatusBucket.COMPLETED -> StatusTone.FRESH
      else -> StatusTone.MUTED
    }
  return TaskStatusDisplay(label = label, tone = tone)
}
