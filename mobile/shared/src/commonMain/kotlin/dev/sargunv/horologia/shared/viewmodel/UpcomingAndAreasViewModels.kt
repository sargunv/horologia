package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.AreaSummary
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
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

enum class UpcomingMode(val label: String) {
  SCHEDULED("Scheduled"),
  ANYTIME("Anytime"),
}

data class UpcomingUiState(
  val mode: UpcomingMode = UpcomingMode.SCHEDULED,
  val sections: List<TaskSection> = emptyList(),
  val areaMap: Map<String, String> = emptyMap(),
  val userMap: Map<String, String> = emptyMap(),
  val completingTaskId: String? = null,
  val isLoading: Boolean = false,
  val isRefreshing: Boolean = false,
  val errorMessage: String? = null,
) {
  val hasItems: Boolean
    get() = sections.any { it.items.isNotEmpty() }
}

class UpcomingViewModel(private val repository: HorologiaRepository) : ViewModel() {
  private val mode = MutableStateFlow(UpcomingMode.SCHEDULED)
  private val completingId = MutableStateFlow<String?>(null)

  val uiState: StateFlow<UpcomingUiState> =
    combine(repository.data, mode, completingId) { data, selectedMode, completing ->
        val sections =
          if (selectedMode == UpcomingMode.ANYTIME) {
            val items =
              data.tasks.filter {
                it.projection.bucket == TaskStatusBucket.ANYTIME ||
                  it.projection.bucket == TaskStatusBucket.FRESH ||
                  it.projection.bucket == TaskStatusBucket.DORMANT_SEASON ||
                  it.paused
              }
            if (items.isEmpty()) {
              emptyList()
            } else {
              listOf(TaskSection("anytime", "Anytime and fresh", SectionTone.MUTED, items))
            }
          } else {
            val sorted =
              data.tasks
                .filter {
                  !it.paused &&
                    it.projection.nextDueDate != null &&
                    it.projection.bucket != TaskStatusBucket.COMPLETED
                }
                .sortedBy { it.projection.nextDueDate ?: "9999" }

            buildList {
              val overdue = sorted.filter { it.projection.bucket == TaskStatusBucket.OVERDUE }
              if (overdue.isNotEmpty()) {
                add(TaskSection("overdue", "Overdue", SectionTone.OVERDUE, overdue))
              }
              val grouped = linkedMapOf<String, MutableList<TaskWithProjection>>()
              for (item in sorted) {
                if (item.projection.bucket == TaskStatusBucket.OVERDUE) continue
                val dateKey = item.projection.nextDueDate ?: "Later"
                grouped.getOrPut(dateKey) { mutableListOf() }.add(item)
              }
              for ((dateKey, items) in grouped) {
                val tone =
                  if (items.any { it.projection.bucket == TaskStatusBucket.DUE_TODAY }) {
                    SectionTone.TODAY
                  } else {
                    SectionTone.MUTED
                  }
                add(
                  TaskSection(
                    key = dateKey,
                    title = DateFormatting.formatSectionDate(dateKey),
                    tone = tone,
                    items = items,
                  ),
                )
              }
            }
          }

        UpcomingUiState(
          mode = selectedMode,
          sections = sections,
          areaMap = data.areas.associate { it.id to it.name },
          userMap = data.users.associate { it.id to it.displayName },
          completingTaskId = completing,
          isLoading = data.isLoading,
          isRefreshing = data.isRefreshing,
          errorMessage = data.errorMessage,
        )
      }
      .stateIn(viewModelScope, SharingStarted.Eagerly, UpcomingUiState())

  fun setMode(next: UpcomingMode) {
    mode.value = next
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

data class AreasUiState(
  val areas: List<AreaSummary> = emptyList(),
  val isLoading: Boolean = false,
  val isRefreshing: Boolean = false,
  val errorMessage: String? = null,
)

data class AreaDetailUiState(
  val areaName: String = "Area",
  val sections: List<TaskSection> = emptyList(),
  val areaMap: Map<String, String> = emptyMap(),
  val userMap: Map<String, String> = emptyMap(),
  val completingTaskId: String? = null,
  val isLoading: Boolean = false,
  val isRefreshing: Boolean = false,
  val errorMessage: String? = null,
) {
  val hasItems: Boolean
    get() = sections.any { it.items.isNotEmpty() }
}

class AreasViewModel(private val repository: HorologiaRepository) : ViewModel() {
  private val completingId = MutableStateFlow<String?>(null)

  val uiState: StateFlow<AreasUiState> =
    repository.data
      .map { data ->
        AreasUiState(
          areas = data.areas.sortedBy { it.sortOrder },
          isLoading = data.isLoading,
          isRefreshing = data.isRefreshing,
          errorMessage = data.errorMessage,
        )
      }
      .stateIn(viewModelScope, SharingStarted.Eagerly, AreasUiState())

  fun areaDetailState(areaId: String): StateFlow<AreaDetailUiState> =
    combine(repository.data, completingId) { data, completing ->
        val area = data.areas.find { it.id == areaId }
        val tasks = data.tasks.filter { it.areaId == areaId }
        val due = tasks.filter {
          !it.paused &&
            (it.projection.bucket == TaskStatusBucket.OVERDUE ||
              it.projection.bucket == TaskStatusBucket.DUE_TODAY)
        }
        val scheduled = tasks.filter {
          !it.paused &&
            it.projection.bucket != TaskStatusBucket.OVERDUE &&
            it.projection.bucket != TaskStatusBucket.DUE_TODAY &&
            it.projection.bucket != TaskStatusBucket.ANYTIME &&
            it.projection.bucket != TaskStatusBucket.COMPLETED
        }
        val anytime = tasks.filter {
          it.paused ||
            it.projection.bucket == TaskStatusBucket.ANYTIME ||
            it.projection.bucket == TaskStatusBucket.COMPLETED
        }
        AreaDetailUiState(
          areaName = area?.name ?: "Area",
          sections =
            listOf(
              TaskSection("due", "Needs attention", SectionTone.OVERDUE, due),
              TaskSection("scheduled", "Scheduled", SectionTone.MUTED, scheduled),
              TaskSection("anytime", "Anytime & paused", SectionTone.MUTED, anytime),
            ),
          areaMap = data.areas.associate { it.id to it.name },
          userMap = data.users.associate { it.id to it.displayName },
          completingTaskId = completing,
          isLoading = data.isLoading,
          isRefreshing = data.isRefreshing,
          errorMessage = data.errorMessage,
        )
      }
      .stateIn(viewModelScope, SharingStarted.Eagerly, AreaDetailUiState())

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
