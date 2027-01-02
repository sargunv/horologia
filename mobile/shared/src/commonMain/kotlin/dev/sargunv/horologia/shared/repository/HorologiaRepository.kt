package dev.sargunv.horologia.shared.repository

import dev.sargunv.horologia.shared.date.isRecentlyDone
import dev.sargunv.horologia.shared.model.*
import dev.sargunv.horologia.shared.network.HorologiaApi
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.storage.NoOpWidgetBridge
import dev.sargunv.horologia.shared.storage.WidgetBridge
import kotlin.time.Instant
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class ToastTone {
  INFO,
  ERROR,
}

data class ToastMessage(
  val id: Long,
  val title: String,
  val tone: ToastTone = ToastTone.INFO,
  val actionLabel: String? = null,
  val onAction: (() -> Unit)? = null,
)

data class HorologiaDataState(
  val tasks: List<TaskWithProjection> = emptyList(),
  val areas: List<AreaSummary> = emptyList(),
  val users: List<User> = emptyList(),
  val household: HouseholdSettings? = null,
  val awayPeriods: List<AwayPeriod> = emptyList(),
  val hasLoadedTasks: Boolean = false,
  val isLoading: Boolean = false,
  val isRefreshing: Boolean = false,
  val errorMessage: String? = null,
)

class HorologiaRepository(
  private val apiProvider: () -> HorologiaApi?,
  private val widgetBridge: WidgetBridge = NoOpWidgetBridge,
) {
  private val _data = MutableStateFlow(HorologiaDataState())
  val data: StateFlow<HorologiaDataState> = _data.asStateFlow()

  private val _toast = MutableStateFlow<ToastMessage?>(null)
  val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

  private var nextToastId = 1L

  fun showToast(
    title: String,
    tone: ToastTone = ToastTone.INFO,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
  ) {
    _toast.value =
      ToastMessage(
        id = nextToastId++,
        title = title,
        tone = tone,
        actionLabel = actionLabel,
        onAction = onAction,
      )
  }

  fun dismissToast(id: Long) {
    _toast.update { if (it?.id == id) null else it }
  }

  fun clear() {
    _data.value = HorologiaDataState()
    widgetBridge.requestRefresh()
  }

  private fun requireApi(): HorologiaApi =
    apiProvider() ?: throw IllegalStateException("Not signed in")

  suspend fun loadInitialIfNeeded() {
    if (_data.value.hasLoadedTasks || _data.value.isLoading) return
    refreshAll(showSpinner = true)
  }

  suspend fun refreshAll(showSpinner: Boolean = false) {
    val api = apiProvider() ?: return
    _data.update {
      it.copy(
        isLoading = showSpinner && !it.hasLoadedTasks,
        isRefreshing = !showSpinner,
        errorMessage = null,
      )
    }
    try {
      coroutineScope {
        val tasksDeferred = async { loadTasks(api) }
        val areasDeferred = async { api.listAreas() }
        val usersDeferred = async { runCatching { api.listUsers() }.getOrNull() }
        val householdDeferred = async { runCatching { api.getHousehold() }.getOrNull() }
        val awayDeferred = async { runCatching { api.listAwayPeriods() }.getOrNull() }

        val tasks = tasksDeferred.await()
        val areas = areasDeferred.await()
        val users = usersDeferred.await()
        val household = householdDeferred.await()
        val away = awayDeferred.await()

        _data.update { prev ->
          prev.copy(
            tasks = tasks,
            areas = areas,
            users = users ?: prev.users,
            household = household ?: prev.household,
            awayPeriods = away ?: prev.awayPeriods,
            hasLoadedTasks = true,
            isLoading = false,
            isRefreshing = false,
            errorMessage = null,
          )
        }
      }
    } catch (err: Throwable) {
      _data.update {
        it.copy(
          isLoading = false,
          isRefreshing = false,
          errorMessage = err.userMessage(),
        )
      }
    } finally {
      // Also on failure: after sign-in, widgets must pick up the new credentials even if this
      // fetch failed.
      widgetBridge.requestRefresh()
    }
  }

  suspend fun createArea(body: AreaCreate): Area {
    val created = requireApi().createArea(body)
    refreshTasksAreasWidget()
    return created
  }

  suspend fun createTask(body: TaskCreate): TaskWithProjection {
    val created = requireApi().createTask(body)
    refreshTasksAreasWidget()
    return created
  }

  suspend fun updateTask(taskId: String, body: TaskUpdate): TaskWithProjection {
    val updated = requireApi().updateTask(taskId, body)
    _data.update { state ->
      state.copy(tasks = state.tasks.map { if (it.id == taskId) updated else it })
    }
    refreshTasksAreasWidget()
    return updated
  }

  suspend fun deleteTask(taskId: String) {
    requireApi().deleteTask(taskId)
    _data.update { state -> state.copy(tasks = state.tasks.filterNot { it.id == taskId }) }
    refreshTasksAreasWidget()
  }

  suspend fun completeTask(taskId: String, completedAt: String? = null): TaskActionResponse {
    val res = requireApi().completeTask(taskId, completedAt)
    applyTaskUpdate(res.task)
    refreshTasksAreasWidget()
    return res
  }

  suspend fun skipTask(taskId: String): TaskActionResponse {
    val res = requireApi().skipTask(taskId)
    applyTaskUpdate(res.task)
    refreshTasksAreasWidget()
    return res
  }

  suspend fun snoozeTask(taskId: String, until: String): TaskActionResponse {
    val res = requireApi().snoozeTask(taskId, until)
    applyTaskUpdate(res.task)
    refreshTasksAreasWidget()
    return res
  }

  suspend fun unsnoozeTask(taskId: String): TaskActionResponse {
    val res = requireApi().unsnoozeTask(taskId)
    applyTaskUpdate(res.task)
    refreshTasksAreasWidget()
    return res
  }

  suspend fun undoTaskEvent(taskId: String, eventId: String): TaskWithProjection {
    val updated = requireApi().undoTaskEvent(taskId, eventId)
    applyTaskUpdate(updated)
    refreshTasksAreasWidget()
    return updated
  }

  /** Undoes the latest completion that still counts; null if there is none left to undo. */
  suspend fun undoLastCompletion(taskId: String): TaskWithProjection? {
    val latest =
      // The most the server returns: snoozes or rule runs since then must not hide the completion.
      requireApi()
        .listTaskEvents(taskId, limit = 500)
        .filter { it.kind == TaskEventKind.COMPLETED && it.undoneAt == null }
        .maxByOrNull { Instant.parse(it.occurredAt) }
    if (latest == null) {
      refreshTasksAreasWidget()
      return null
    }
    return undoTaskEvent(taskId, latest.id)
  }

  suspend fun listTaskEvents(taskId: String): List<TaskEvent> =
    requireApi().listTaskEvents(taskId, limit = 30)

  suspend fun previewSchedule(schedule: Schedule): SchedulePreviewResponse =
    requireApi()
      .previewSchedule(
        SchedulePreviewRequest(
          schedule = schedule,
          count = 4,
          includeActiveAwayPeriods = true,
        ),
      )

  suspend fun createAwayPeriod(body: AwayPeriodCreate): AwayPeriod {
    val created = requireApi().createAwayPeriod(body)
    refreshAll(showSpinner = false)
    return created
  }

  suspend fun deleteAwayPeriod(id: String) {
    requireApi().deleteAwayPeriod(id)
    _data.update { it.copy(awayPeriods = it.awayPeriods.filterNot { p -> p.id == id }) }
    refreshTasksAreasWidget()
  }

  // Steward pass-throughs
  suspend fun getAgentStatus(): AgentStatus = requireApi().getAgentStatus()

  suspend fun listAgentSessions(): List<AgentSessionSummary> = requireApi().listAgentSessions()

  suspend fun createAgentSession(title: String? = null): AgentSessionDetail =
    requireApi().createAgentSession(title)

  suspend fun getAgentSession(id: String): AgentSessionDetail = requireApi().getAgentSession(id)

  suspend fun sendAgentMessage(sessionId: String, content: String): AgentSendMessageResponse =
    requireApi().sendAgentMessage(sessionId, content)

  suspend fun cancelAgentRun(sessionId: String): AgentCancelResponse =
    requireApi().cancelAgentRun(sessionId)

  suspend fun approveProposal(id: String): AgentProposal {
    val proposal = requireApi().approveProposal(id)
    refreshTasksAreasWidget()
    return proposal
  }

  suspend fun dismissProposal(id: String): AgentProposal = requireApi().dismissProposal(id)

  /** Current tasks, plus recently done one-offs so a mistaken tap can still be taken back. */
  private suspend fun loadTasks(api: HorologiaApi): List<TaskWithProjection> =
    api.listTasks(includePaused = true, includeArchived = true).filter {
      it.archivedAt == null &&
        (it.projection.bucket != TaskStatusBucket.COMPLETED || it.isRecentlyDone())
    }

  private fun applyTaskUpdate(updated: TaskWithProjection) {
    _data.update { state ->
      state.copy(tasks = state.tasks.map { if (it.id == updated.id) updated else it })
    }
  }

  private suspend fun refreshTasksAreasWidget() {
    val api = apiProvider() ?: return
    coroutineScope {
      val t = async { runCatching { loadTasks(api) }.getOrNull() }
      val a = async { runCatching { api.listAreas() }.getOrNull() }
      awaitAll(t, a)
      val tasks = t.await()
      val areas = a.await()
      _data.update { prev ->
        prev.copy(
          tasks = tasks ?: prev.tasks,
          areas = areas ?: prev.areas,
          hasLoadedTasks = prev.hasLoadedTasks || tasks != null,
        )
      }
      widgetBridge.requestRefresh()
    }
  }
}
