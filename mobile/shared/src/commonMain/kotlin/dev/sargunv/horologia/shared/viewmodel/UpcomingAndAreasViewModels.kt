package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.Area
import dev.sargunv.horologia.shared.model.AreaCreate
import dev.sargunv.horologia.shared.model.AreaSummary
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskWithProjection
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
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

  private val performer = TaskActionPerformer(repository, viewModelScope)

  fun perform(item: TaskWithProjection, action: TaskAction) {
    viewModelScope.launch {
      val completing = action is TaskAction.Complete || action == TaskAction.MarkNotDone
      if (completing) completingId.value = item.id
      try {
        performer.perform(item, action)
      } finally {
        if (completing) completingId.value = null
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

data class NewAreaUiState(
  val name: String = "",
  val isSaving: Boolean = false,
  val errorMessage: String? = null,
) {
  val canSave: Boolean
    get() = name.isNotBlank() && !isSaving
}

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

  private val _newArea = MutableStateFlow(NewAreaUiState())
  val newArea: StateFlow<NewAreaUiState> = _newArea.asStateFlow()

  fun resetNewAreaForm() {
    _newArea.value = NewAreaUiState()
  }

  fun setNewAreaName(value: String) {
    _newArea.update { it.copy(name = value, errorMessage = null) }
  }

  /** Creates the area from the new-area form and hands the created area to [onSuccess]. */
  fun createArea(onSuccess: (Area) -> Unit) {
    val form = _newArea.value
    if (!form.canSave) return
    viewModelScope.launch {
      _newArea.update { it.copy(isSaving = true, errorMessage = null) }
      try {
        val created = repository.createArea(AreaCreate(name = form.name.trim()))
        _newArea.value = NewAreaUiState()
        onSuccess(created)
      } catch (err: Throwable) {
        // Inline, not a toast: the form covers the app's toast surfaces.
        _newArea.update { it.copy(isSaving = false, errorMessage = err.userMessage()) }
      }
    }
  }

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

  private val performer = TaskActionPerformer(repository, viewModelScope)

  fun perform(item: TaskWithProjection, action: TaskAction) {
    viewModelScope.launch {
      val completing = action is TaskAction.Complete || action == TaskAction.MarkNotDone
      if (completing) completingId.value = item.id
      try {
        performer.perform(item, action)
      } finally {
        if (completing) completingId.value = null
      }
    }
  }
}
