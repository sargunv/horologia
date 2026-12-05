package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.AwayPeriod
import dev.sargunv.horologia.shared.model.Schedule
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskUpdate
import dev.sargunv.horologia.shared.model.TaskWithProjection
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastTone
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

enum class ScopeFilter(val label: String) {
  MINE("Mine"),
  EVERYONE("Everyone"),
}

data class TodayUiState(
  val scope: ScopeFilter = ScopeFilter.MINE,
  val sections: List<TaskSection> = emptyList(),
  val areaMap: Map<String, String> = emptyMap(),
  val userMap: Map<String, String> = emptyMap(),
  val activeAway: AwayPeriod? = null,
  val completingTaskId: String? = null,
  val isLoading: Boolean = false,
  val isRefreshing: Boolean = false,
  val errorMessage: String? = null,
) {
  val hasItems: Boolean
    get() = sections.any { it.items.isNotEmpty() }
}

class TodayViewModel(
  private val repository: HorologiaRepository,
  private val currentUserIdFlow: StateFlow<String?>,
) : ViewModel() {

  private val scopeFilter = MutableStateFlow(ScopeFilter.MINE)
  private val completingId = MutableStateFlow<String?>(null)

  val uiState: StateFlow<TodayUiState> =
    combine(repository.data, currentUserIdFlow, scopeFilter, completingId) {
        data,
        currentUserId,
        scope,
        completing ->
        val filtered =
          data.tasks.filter { item ->
            if (item.paused) return@filter false
            if (scope == ScopeFilter.MINE && currentUserId != null) {
              item.projection.effectiveAssigneeId == currentUserId
            } else {
              true
            }
          }
        val overdue =
          filtered
            .filter { it.projection.bucket == TaskStatusBucket.OVERDUE }
            .sortedByDescending { it.projection.dueness ?: 0.0 }
        val dueToday = filtered.filter { it.projection.bucket == TaskStatusBucket.DUE_TODAY }
        val comingUp =
          filtered
            .filter { it.projection.bucket == TaskStatusBucket.UPCOMING }
            .sortedBy { it.projection.nextDueDate ?: "9999" }
            .take(8)

        TodayUiState(
          scope = scope,
          sections =
            listOf(
              TaskSection("overdue", "Overdue", SectionTone.OVERDUE, overdue),
              TaskSection("today", "Due today", SectionTone.TODAY, dueToday),
              TaskSection("upcoming", "Coming up", SectionTone.MUTED, comingUp),
            ),
          areaMap = data.areas.associate { it.id to it.name },
          userMap = data.users.associate { it.id to it.displayName },
          activeAway = data.awayPeriods.firstOrNull { DateFormatting.isAwayPeriodActive(it) },
          completingTaskId = completing,
          isLoading = data.isLoading,
          isRefreshing = data.isRefreshing,
          errorMessage = data.errorMessage,
        )
      }
      .stateIn(viewModelScope, SharingStarted.Eagerly, TodayUiState())

  fun setScope(next: ScopeFilter) {
    scopeFilter.value = next
  }

  fun refresh() {
    viewModelScope.launch { repository.refreshAll(showSpinner = false) }
  }

  fun completeTask(item: TaskWithProjection) {
    viewModelScope.launch {
      completingId.value = item.id
      try {
        val res = repository.completeTask(item.id)
        repository.showToast(
          title = "Completed \"${item.title}\"",
          actionLabel = "Undo",
          onAction = { undoEvent(item.id, res.event.id) },
        )
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      } finally {
        completingId.value = null
      }
    }
  }

  fun skipTask(item: TaskWithProjection) {
    viewModelScope.launch {
      try {
        val res = repository.skipTask(item.id)
        repository.showToast(
          title = "Skipped \"${item.title}\"",
          actionLabel = "Undo",
          onAction = { undoEvent(item.id, res.event.id) },
        )
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  fun snoozeTomorrow(item: TaskWithProjection) =
    snoozeTask(item, DateFormatting.tomorrowMorningIso(), "tomorrow")

  fun snoozeNextWeek(item: TaskWithProjection) =
    snoozeTask(item, DateFormatting.nextWeekMorningIso(), "next week")

  fun doTodayTask(item: TaskWithProjection) =
    updateOnceDue(item, DateFormatting.todayLocalDateString(), "Moved \"${item.title}\" to today")

  fun removeTaskDate(item: TaskWithProjection) =
    updateOnceDue(item, null, "Moved \"${item.title}\" to Anytime")

  private fun updateOnceDue(item: TaskWithProjection, due: String?, toastTitle: String) {
    val previous = item.schedule
    viewModelScope.launch {
      try {
        repository.updateTask(item.id, TaskUpdate(schedule = Schedule.Once(due = due)))
        repository.showToast(
          title = toastTitle,
          actionLabel = "Undo",
          onAction = {
            viewModelScope.launch {
              try {
                repository.updateTask(item.id, TaskUpdate(schedule = previous))
              } catch (err: Throwable) {
                repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
              }
            }
          },
        )
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  private fun snoozeTask(item: TaskWithProjection, until: String, label: String) {
    viewModelScope.launch {
      try {
        repository.snoozeTask(item.id, until)
        repository.showToast("Snoozed until $label")
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  private fun undoEvent(taskId: String, eventId: String) {
    viewModelScope.launch {
      try {
        repository.undoTaskEvent(taskId, eventId)
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }
}
