package dev.sargunv.horologia.shared.viewmodel

import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.Schedule
import dev.sargunv.horologia.shared.model.TaskEvent
import dev.sargunv.horologia.shared.model.TaskEventKind
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskUpdate
import dev.sargunv.horologia.shared.model.TaskWithProjection
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastTone
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Clock
import kotlin.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Everything a person can do to a task from a row, a context menu, or the detail screen. The web
 * app offers the same set:
 * - [Complete], optionally backdated ("Done yesterday", "Done on…")
 * - [Snooze] until a time, [SnoozeIndefinitely] until resumed (the `paused` flag), or [Resume]
 * - [Skip] for recurring tasks; [DoToday] for one-offs not due today
 * - [RemoveDate], [WontDo], and [Delete], which manage the task rather than today's occurrence
 */
sealed interface TaskAction {
  /** Takes back the latest completion: tapping a done task's filled circle. */
  data object MarkNotDone : TaskAction

  /** Done now, or on [doneOn] (`YYYY-MM-DD`, today or earlier) when it happened before. */
  data class Complete(val doneOn: String? = null) : TaskAction

  data object Skip : TaskAction

  /** Hide until [untilIso]; [label] completes "Snoozed until …". */
  data class Snooze(val untilIso: String, val label: String) : TaskAction

  data object SnoozeIndefinitely : TaskAction

  /** Ends a snooze or an indefinite snooze, whichever applies. */
  data object Resume : TaskAction

  data object DoToday : TaskAction

  data object RemoveDate : TaskAction

  data object WontDo : TaskAction

  data object Delete : TaskAction

  companion object {
    fun doneYesterday(): TaskAction = Complete(DateFormatting.addDaysPlainDate(-1))

    fun snoozeTomorrow(): TaskAction = Snooze(DateFormatting.tomorrowMorningIso(), "tomorrow")

    fun snoozeNextWeek(): TaskAction = Snooze(DateFormatting.nextWeekMorningIso(), "next week")

    fun snoozeUntil(plainDate: String): TaskAction =
      Snooze(DateFormatting.morningIsoOn(plainDate), DateFormatting.formatPlainDate(plainDate))
  }
}

/**
 * Whether a detail screen should close after this action: true when the task leaves the list the
 * person came from (done, skipped, snoozed, archived, deleted), false when it stays put.
 */
val TaskAction.closesDetail: Boolean
  get() =
    when (this) {
      TaskAction.MarkNotDone,
      TaskAction.Resume,
      TaskAction.DoToday,
      TaskAction.RemoveDate -> false
      else -> true
    }

/** Whether History offers Undo for this event: a done, skip, or snooze that still counts. */
val TaskEvent.canUndo: Boolean
  get() =
    undoneAt == null &&
      when (kind) {
        TaskEventKind.COMPLETED,
        TaskEventKind.SKIPPED,
        TaskEventKind.SNOOZED -> true
        TaskEventKind.CREATED,
        TaskEventKind.UNSNOOZED,
        TaskEventKind.RULE_TRIGGERED -> false
      }

/**
 * Actions valid for a task's schedule archetype and current state, so no surface offers nonsensical
 * ones (like Skip on a one-off, or Snooze on an undated Anytime task).
 */
data class TaskAvailableActions(
  val canComplete: Boolean = false,
  val canDoToday: Boolean = false,
  val canRemoveDate: Boolean = false,
  val canSnooze: Boolean = false,
  val canResume: Boolean = false,
  val canSkip: Boolean = false,
  val canWontDo: Boolean = false,
) {
  /** Actions that manage the task itself; the detail screen keeps these in its overflow menu. */
  val hasManageActions: Boolean
    get() = canRemoveDate || canWontDo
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
  val resting = item.paused || item.projection.bucket == TaskStatusBucket.SNOOZED
  return TaskAvailableActions(
    canComplete = true,
    canDoToday = isOnce && onceDue != today,
    canRemoveDate = isOnce && onceDue != null,
    canSnooze = !resting && (!isOnce || onceDue != null),
    canResume = resting,
    canSkip = !isOnce,
    canWontDo = isOnce,
  )
}

/**
 * Runs [TaskAction]s against the repository with one consistent set of toasts and Undo handlers, so
 * list screens and the detail screen behave the same.
 */
class TaskActionPerformer(
  private val repository: HorologiaRepository,
  private val scope: CoroutineScope,
) {
  /** Performs [action] on [item]; returns false (after showing an error toast) if it failed. */
  suspend fun perform(item: TaskWithProjection, action: TaskAction): Boolean =
    try {
      run(item, action)
      true
    } catch (err: CancellationException) {
      throw err
    } catch (err: Throwable) {
      repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      false
    }

  private suspend fun run(item: TaskWithProjection, action: TaskAction) {
    val title = "\"${item.title}\""
    when (action) {
      is TaskAction.Complete -> {
        val backdated =
          action.doneOn != null && action.doneOn != DateFormatting.todayLocalDateString()
        val res =
          repository.completeTask(
            item.id,
            completedAt =
              action.doneOn?.takeIf { backdated }?.let(DateFormatting::completedAtIsoOn),
          )
        val whenText = if (backdated) " ${DateFormatting.dayPhrase(action.doneOn)}" else ""
        undoableToast("Completed $title$whenText") {
          repository.undoTaskEvent(item.id, res.event.id)
        }
      }
      TaskAction.MarkNotDone -> {
        if (repository.undoLastCompletion(item.id) != null) {
          repository.showToast("Marked $title not done")
        } else {
          repository.showToast("No completion of $title to take back", tone = ToastTone.ERROR)
        }
      }
      TaskAction.Skip -> {
        val res = repository.skipTask(item.id)
        undoableToast("Skipped $title") { repository.undoTaskEvent(item.id, res.event.id) }
      }
      is TaskAction.Snooze -> {
        val res = repository.snoozeTask(item.id, action.untilIso)
        undoableToast("Snoozed $title until ${action.label}") {
          repository.undoTaskEvent(item.id, res.event.id)
        }
      }
      TaskAction.SnoozeIndefinitely -> {
        repository.updateTask(item.id, TaskUpdate(paused = true))
        undoableToast("Paused $title until you resume it") {
          repository.updateTask(item.id, TaskUpdate(paused = false))
        }
      }
      TaskAction.Resume -> {
        val snoozed =
          item.snoozedUntil?.let {
            runCatching { Instant.parse(it) > Clock.System.now() }.getOrNull()
          }
        if (item.paused) repository.updateTask(item.id, TaskUpdate(paused = false))
        if (snoozed == true) repository.unsnoozeTask(item.id)
        repository.showToast("Resumed $title")
      }
      TaskAction.DoToday ->
        updateOnceDue(item, DateFormatting.todayLocalDateString(), "Moved $title to today")
      TaskAction.RemoveDate -> updateOnceDue(item, null, "Moved $title to Anytime")
      TaskAction.WontDo -> {
        repository.updateTask(item.id, TaskUpdate(archived = true))
        undoableToast("Won't do $title") {
          repository.updateTask(item.id, TaskUpdate(archived = false))
        }
      }
      TaskAction.Delete -> {
        repository.deleteTask(item.id)
        repository.showToast("Deleted $title")
      }
    }
  }

  private suspend fun updateOnceDue(item: TaskWithProjection, due: String?, toast: String) {
    val previous = item.schedule
    repository.updateTask(item.id, TaskUpdate(schedule = Schedule.Once(due = due)))
    undoableToast(toast) { repository.updateTask(item.id, TaskUpdate(schedule = previous)) }
  }

  private fun undoableToast(title: String, undo: suspend () -> Unit) {
    repository.showToast(
      title = title,
      actionLabel = "Undo",
      onAction = {
        scope.launch {
          try {
            undo()
          } catch (err: CancellationException) {
            throw err
          } catch (err: Throwable) {
            repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
          }
        }
      },
    )
  }
}
