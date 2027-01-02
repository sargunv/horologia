package dev.sargunv.horologia.shared.viewmodel

import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskWithProjection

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
  /** Holds finished work, whose rows show a filled circle that marks the task not done. */
  val isDone: Boolean = false,
  /** How many rows to show before "Show all"; null shows every row. */
  val collapsedCount: Int? = null,
) {
  val canCollapse: Boolean
    get() = collapsedCount != null && items.size > collapsedCount

  fun visibleItems(expanded: Boolean): List<TaskWithProjection> =
    if (expanded || collapsedCount == null) items else items.take(collapsedCount)
}

/** Whether [item]'s row in this section offers to take a completion back rather than add one. */
fun TaskSection.showsAsDone(item: TaskWithProjection): Boolean =
  isDone || (item.projection.bucket == TaskStatusBucket.COMPLETED && item.archivedAt == null)

fun buildTaskSubtitle(
  item: TaskWithProjection,
  areaMap: Map<String, String>,
  userMap: Map<String, String>,
  done: Boolean = false,
): String? {
  // A done row names who did it; a rotating task may already belong to someone else.
  val person = if (done) item.projection.lastCompletedBy else item.projection.effectiveAssigneeId
  val parts = buildList {
    item.areaId?.let { areaMap[it] }?.let(::add)
    person?.let { userMap[it] }?.let(::add)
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
