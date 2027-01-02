package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.date.isRecentlyDone
import dev.sargunv.horologia.shared.model.AwayPeriod
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskWithProjection
import dev.sargunv.horologia.shared.repository.HorologiaRepository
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
        // By who did it, not who is next: completing a rotating task hands it to someone else.
        // A task that is already due again stays above.
        val recentlyDone =
          data.tasks
            .filter {
              it.projection.bucket != TaskStatusBucket.OVERDUE &&
                it.projection.bucket != TaskStatusBucket.DUE_TODAY &&
                it.isRecentlyDone() &&
                (scope == ScopeFilter.EVERYONE ||
                  currentUserId == null ||
                  it.projection.lastCompletedBy == currentUserId)
            }
            .sortedByDescending { it.projection.lastCompletedAt }
        // Work finished today moves down to Recently done; from tomorrow it's worth a heads-up
        // again.
        val today = DateFormatting.todayLocalDate()
        val comingUp =
          filtered
            .filter {
              it.projection.bucket == TaskStatusBucket.UPCOMING &&
                !(it in recentlyDone &&
                  DateFormatting.localDateOf(it.projection.lastCompletedAt) == today)
            }
            .sortedBy { it.projection.nextDueDate ?: "9999" }
            .take(8)

        TodayUiState(
          scope = scope,
          sections =
            listOf(
              TaskSection("overdue", "Overdue", SectionTone.OVERDUE, overdue),
              TaskSection("today", "Due today", SectionTone.TODAY, dueToday),
              TaskSection("upcoming", "Coming up", SectionTone.MUTED, comingUp),
              TaskSection(
                "done",
                "Recently done",
                SectionTone.MUTED,
                recentlyDone,
                isDone = true,
                collapsedCount = 5,
              ),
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
