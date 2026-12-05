package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.*
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastTone
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class ScheduleMode(val label: String) {
  ONCE("Once"),
  AFTER_COMPLETION("After done"),
  WEEKLY("Weekly"),
  MONTHLY("Monthly"),
}

fun Schedule.inferMode(): ScheduleMode =
  when (this) {
    is Schedule.Once -> ScheduleMode.ONCE
    is Schedule.AfterCompletion -> ScheduleMode.AFTER_COMPLETION
    is Schedule.Calendar ->
      when (pattern) {
        is CalendarPattern.MonthlyDay,
        is CalendarPattern.MonthlyWeekday -> ScheduleMode.MONTHLY
        else -> ScheduleMode.WEEKLY
      }
  }

data class SchedulePreviewUiState(
  val isLoading: Boolean = true,
  val summary: String? = null,
  val upcomingDates: List<String> = emptyList(),
  val isStale: Boolean = false,
)

data class TaskEditorUiState(
  val isNew: Boolean = true,
  val taskId: String? = null,
  val taskNotFound: Boolean = false,
  val title: String = "",
  val notes: String = "",
  val areaId: String? = null,
  val paused: Boolean = false,
  val schedule: Schedule =
    Schedule.AfterCompletion(CalendarDuration(count = 7, unit = DurationUnit.DAYS)),
  val statusDisplay: TaskStatusDisplay? = null,
  val availableActions: TaskAvailableActions = TaskAvailableActions(),
  val isDirty: Boolean = false,
  val isSaving: Boolean = false,
  val isActing: Boolean = false,
  val areas: List<AreaSummary> = emptyList(),
  val userMap: Map<String, String> = emptyMap(),
  val historyEvents: List<TaskEvent> = emptyList(),
  val loadingEvents: Boolean = false,
  val preview: SchedulePreviewUiState = SchedulePreviewUiState(),
)

class TaskEditorViewModel(
  private val repository: HorologiaRepository,
  taskId: String? = null,
  initialAreaId: String? = null,
  private val previewDebounceMs: Long = 160L,
) : ViewModel() {

  private val _uiState =
    MutableStateFlow(TaskEditorUiState(isNew = taskId == null, taskId = taskId))
  val uiState: StateFlow<TaskEditorUiState> = _uiState.asStateFlow()

  private var originalTask: TaskWithProjection? = null
  private var previewJob: Job? = null
  private var previewGeneration: Long = 0L

  init {
    val data = repository.data.value
    val areas = data.areas.sortedBy { it.sortOrder }
    val userMap = data.users.associate { it.id to it.displayName }

    if (taskId == null) {
      val defaultSchedule =
        Schedule.AfterCompletion(CalendarDuration(count = 7, unit = DurationUnit.DAYS))
      _uiState.update {
        it.copy(
          isNew = true,
          areaId = initialAreaId,
          schedule = defaultSchedule,
          areas = areas,
          userMap = userMap,
        )
      }
      requestPreview(defaultSchedule, immediate = true)
    } else {
      val existing = data.tasks.find { it.id == taskId }
      if (existing != null) {
        originalTask = existing
        _uiState.update {
          it.copy(
            isNew = false,
            taskId = existing.id,
            title = existing.title,
            notes = existing.notes,
            areaId = existing.areaId,
            paused = existing.paused,
            schedule = existing.schedule,
            statusDisplay = buildTaskStatusDisplay(existing),
            availableActions = availableActionsFor(existing),
            areas = areas,
            userMap = userMap,
            isDirty = false,
          )
        }
        requestPreview(existing.schedule, immediate = true)
        loadHistory(existing.id)
      } else {
        _uiState.update { it.copy(taskNotFound = true, areas = areas, userMap = userMap) }
      }
    }

    // Keep areas/users synchronized if repository refreshes in the background.
    viewModelScope.launch {
      repository.data.collect { latest ->
        _uiState.update { cur ->
          val updatedTask =
            cur.taskId?.let { id -> latest.tasks.find { it.id == id } } ?: originalTask
          if (updatedTask != null && originalTask == null) {
            originalTask = updatedTask
          }
          cur.copy(
            areas = latest.areas.sortedBy { it.sortOrder },
            userMap = latest.users.associate { it.id to it.displayName },
            statusDisplay = updatedTask?.let(::buildTaskStatusDisplay) ?: cur.statusDisplay,
            availableActions = updatedTask?.let(::availableActionsFor) ?: cur.availableActions,
          )
        }
      }
    }
  }

  private fun loadHistory(taskId: String) {
    viewModelScope.launch {
      _uiState.update { it.copy(loadingEvents = true) }
      try {
        val events = repository.listTaskEvents(taskId)
        val sorted =
          events.sortedWith(
            compareBy<TaskEvent> { it.kind == TaskEventKind.CREATED }
              .thenByDescending { it.occurredAt },
          )
        _uiState.update { it.copy(historyEvents = sorted, loadingEvents = false) }
      } catch (_: Throwable) {
        _uiState.update { it.copy(loadingEvents = false) }
      }
    }
  }

  fun setTitle(value: String) = updateEditable { it.copy(title = value) }

  fun setNotes(value: String) = updateEditable { it.copy(notes = value) }

  fun setAreaId(value: String?) = updateEditable { it.copy(areaId = value) }

  fun setPaused(value: Boolean) = updateEditable { it.copy(paused = value) }

  fun setScheduleMode(mode: ScheduleMode) {
    val next: Schedule =
      when (mode) {
        ScheduleMode.ONCE -> Schedule.Once(due = null)
        ScheduleMode.AFTER_COMPLETION ->
          Schedule.AfterCompletion(CalendarDuration(count = 7, unit = DurationUnit.DAYS))
        ScheduleMode.WEEKLY ->
          Schedule.Calendar(
            pattern =
              CalendarPattern.Weekly(
                everyNWeeks = 1,
                weekdays = listOf(Weekday.SAT),
                anchorDate = null,
              ),
            missPolicy = MissPolicy.Sticky,
          )
        ScheduleMode.MONTHLY ->
          Schedule.Calendar(
            pattern =
              CalendarPattern.MonthlyDay(
                everyNMonths = 1,
                day = DayOfMonth.Day(1),
                anchorDate = null,
              ),
            missPolicy = MissPolicy.Sticky,
          )
      }
    setSchedule(next)
  }

  fun setSchedule(next: Schedule) {
    updateEditable { it.copy(schedule = next) }
    requestPreview(next, immediate = false)
  }

  fun setOnceHasDueDate(enabled: Boolean) {
    setSchedule(Schedule.Once(due = if (enabled) DateFormatting.todayLocalDateString() else null))
  }

  fun setOnceDueDate(plainDate: String) {
    setSchedule(Schedule.Once(due = plainDate))
  }

  fun setAfterCompletionCount(count: Int) {
    val cur = _uiState.value.schedule as? Schedule.AfterCompletion ?: return
    setSchedule(cur.copy(interval = cur.interval.copy(count = count.coerceIn(1, 365))))
  }

  fun setAfterCompletionUnit(unit: DurationUnit) {
    val cur = _uiState.value.schedule as? Schedule.AfterCompletion ?: return
    setSchedule(cur.copy(interval = cur.interval.copy(unit = unit)))
  }

  fun toggleWeekday(day: Weekday) {
    val cur = _uiState.value.schedule as? Schedule.Calendar ?: return
    val weekly = cur.pattern as? CalendarPattern.Weekly ?: return
    val nextDays =
      if (day in weekly.weekdays) {
        if (weekly.weekdays.size <= 1) weekly.weekdays else weekly.weekdays - day
      } else {
        Weekday.entries.filter { it == day || it in weekly.weekdays }
      }
    setSchedule(cur.copy(pattern = weekly.copy(weekdays = nextDays)))
  }

  fun setEveryNWeeks(weeks: Int) {
    val cur = _uiState.value.schedule as? Schedule.Calendar ?: return
    val weekly = cur.pattern as? CalendarPattern.Weekly ?: return
    setSchedule(cur.copy(pattern = weekly.copy(everyNWeeks = weeks.coerceIn(1, 12))))
  }

  fun setMonthlyDay(day: Int) {
    val cur = _uiState.value.schedule as? Schedule.Calendar ?: return
    val monthly = cur.pattern as? CalendarPattern.MonthlyDay ?: return
    setSchedule(cur.copy(pattern = monthly.copy(day = DayOfMonth.Day(day.coerceIn(1, 31)))))
  }

  private fun updateEditable(transform: (TaskEditorUiState) -> TaskEditorUiState) {
    _uiState.update { prev ->
      val next = transform(prev)
      val orig = originalTask
      val dirty =
        if (orig == null) {
          next.title.isNotBlank()
        } else {
          next.title.trim() != orig.title ||
            next.notes != orig.notes ||
            next.areaId != orig.areaId ||
            next.paused != orig.paused ||
            next.schedule != orig.schedule
        }
      next.copy(isDirty = dirty)
    }
  }

  /**
   * Immediately marks the preview as loading/stale on any edit (zero dead debounce delay), cancels
   * any in-flight request, and guards against out-of-order responses with a monotonic generation.
   */
  private fun requestPreview(schedule: Schedule, immediate: Boolean) {
    previewJob?.cancel()
    val gen = ++previewGeneration
    _uiState.update { state ->
      state.copy(
        preview =
          state.preview.copy(
            isLoading = true,
            isStale = state.preview.summary != null,
          ),
      )
    }
    previewJob = viewModelScope.launch {
      if (!immediate && previewDebounceMs > 0) {
        delay(previewDebounceMs)
      }
      try {
        val res = repository.previewSchedule(schedule)
        if (gen != previewGeneration) return@launch
        val cleanSummary =
          res.summary.replace(
            Regex("""\s*\(stays overdue as one item\)$""", RegexOption.IGNORE_CASE),
            "",
          )
        val dates = res.upcoming.map { DateFormatting.formatPlainDate(it.date) }
        _uiState.update { state ->
          state.copy(
            preview =
              SchedulePreviewUiState(
                isLoading = false,
                summary = cleanSummary,
                upcomingDates = dates,
                isStale = false,
              ),
          )
        }
      } catch (_: Throwable) {
        if (gen != previewGeneration) return@launch
        _uiState.update { state ->
          state.copy(preview = state.preview.copy(isLoading = false, isStale = false))
        }
      }
    }
  }

  fun save(onSuccess: () -> Unit) {
    val state = _uiState.value
    val cleanTitle = state.title.trim()
    if (cleanTitle.isEmpty()) {
      repository.showToast("Enter a task title.", tone = ToastTone.ERROR)
      return
    }
    viewModelScope.launch {
      _uiState.update { it.copy(isSaving = true) }
      try {
        if (state.isNew) {
          repository.createTask(
            TaskCreate(
              title = cleanTitle,
              notes = state.notes.trim().ifEmpty { null },
              areaId = state.areaId,
              schedule = state.schedule,
            ),
          )
          repository.showToast("Added \"$cleanTitle\"")
          onSuccess()
        } else {
          val id = state.taskId ?: return@launch
          val updated =
            repository.updateTask(
              taskId = id,
              body =
                TaskUpdate(
                  title = cleanTitle,
                  notes = state.notes,
                  areaId = state.areaId,
                  paused = state.paused,
                  schedule = state.schedule,
                ),
            )
          originalTask = updated
          _uiState.update {
            it.copy(
              title = updated.title,
              notes = updated.notes,
              areaId = updated.areaId,
              paused = updated.paused,
              schedule = updated.schedule,
              statusDisplay = buildTaskStatusDisplay(updated),
              availableActions = availableActionsFor(updated),
              isDirty = false,
              isSaving = false,
            )
          }
          repository.showToast("Saved changes")
          onSuccess()
        }
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
        _uiState.update { it.copy(isSaving = false) }
      }
    }
  }

  fun complete(onDone: () -> Unit) {
    val id = _uiState.value.taskId ?: return
    val taskTitle = originalTask?.title ?: _uiState.value.title
    viewModelScope.launch {
      _uiState.update { it.copy(isActing = true) }
      try {
        val res = repository.completeTask(id)
        repository.showToast(
          title = "Completed \"$taskTitle\"",
          actionLabel = "Undo",
          onAction = { undo(id, res.event.id) },
        )
        onDone()
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      } finally {
        _uiState.update { it.copy(isActing = false) }
      }
    }
  }

  fun skip(onDone: () -> Unit) {
    val id = _uiState.value.taskId ?: return
    val taskTitle = originalTask?.title ?: _uiState.value.title
    viewModelScope.launch {
      _uiState.update { it.copy(isActing = true) }
      try {
        val res = repository.skipTask(id)
        repository.showToast(
          title = "Skipped \"$taskTitle\"",
          actionLabel = "Undo",
          onAction = { undo(id, res.event.id) },
        )
        onDone()
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      } finally {
        _uiState.update { it.copy(isActing = false) }
      }
    }
  }

  fun snoozeTomorrow(onDone: () -> Unit) =
    snooze(DateFormatting.tomorrowMorningIso(), "tomorrow", onDone)

  fun snoozeNextWeek(onDone: () -> Unit) =
    snooze(DateFormatting.nextWeekMorningIso(), "next week", onDone)

  private fun snooze(until: String, label: String, onDone: () -> Unit) {
    val id = _uiState.value.taskId ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isActing = true) }
      try {
        repository.snoozeTask(id, until)
        repository.showToast("Snoozed until $label")
        onDone()
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      } finally {
        _uiState.update { it.copy(isActing = false) }
      }
    }
  }

  fun doToday(onDone: () -> Unit = {}) {
    updateOnceSchedule(
      nextDue = DateFormatting.todayLocalDateString(),
      toastTitle = "Moved to today",
      onDone = onDone,
    )
  }

  fun removeDueDate(onDone: () -> Unit = {}) {
    updateOnceSchedule(
      nextDue = null,
      toastTitle = "Moved to Anytime",
      onDone = onDone,
    )
  }

  private fun updateOnceSchedule(nextDue: String?, toastTitle: String, onDone: () -> Unit) {
    val id = _uiState.value.taskId ?: return
    val previousSchedule = originalTask?.schedule
    val nextSchedule = Schedule.Once(due = nextDue)
    viewModelScope.launch {
      _uiState.update { it.copy(isActing = true) }
      try {
        val updated = repository.updateTask(id, TaskUpdate(schedule = nextSchedule))
        originalTask = updated
        _uiState.update {
          it.copy(
            schedule = updated.schedule,
            statusDisplay = buildTaskStatusDisplay(updated),
            availableActions = availableActionsFor(updated),
            isDirty =
              it.title.trim() != updated.title ||
                it.notes != updated.notes ||
                it.areaId != updated.areaId ||
                it.paused != updated.paused,
          )
        }
        requestPreview(updated.schedule, immediate = true)
        repository.showToast(
          title = toastTitle,
          actionLabel = if (previousSchedule != null) "Undo" else null,
          onAction =
            previousSchedule?.let { prev ->
              {
                viewModelScope.launch {
                  runCatching { repository.updateTask(id, TaskUpdate(schedule = prev)) }
                    .onSuccess { restored ->
                      originalTask = restored
                      _uiState.update { cur ->
                        cur.copy(
                          schedule = restored.schedule,
                          statusDisplay = buildTaskStatusDisplay(restored),
                          availableActions = availableActionsFor(restored),
                        )
                      }
                      requestPreview(restored.schedule, immediate = true)
                    }
                }
              }
            },
        )
        onDone()
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      } finally {
        _uiState.update { it.copy(isActing = false) }
      }
    }
  }

  private fun undo(taskId: String, eventId: String) {
    viewModelScope.launch {
      try {
        repository.undoTaskEvent(taskId, eventId)
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }
}
