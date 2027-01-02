package dev.sargunv.horologia.shared

import dev.sargunv.horologia.shared.auth.Pkce
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.*
import dev.sargunv.horologia.shared.network.HorologiaApi
import dev.sargunv.horologia.shared.network.HorologiaJson
import dev.sargunv.horologia.shared.network.normalizeServerUrl
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastTone
import dev.sargunv.horologia.shared.storage.PlatformInfo
import dev.sargunv.horologia.shared.viewmodel.ScheduleMode
import dev.sargunv.horologia.shared.viewmodel.ScopeFilter
import dev.sargunv.horologia.shared.viewmodel.StatusTone
import dev.sargunv.horologia.shared.viewmodel.TaskAction
import dev.sargunv.horologia.shared.viewmodel.TaskAvailableActions
import dev.sargunv.horologia.shared.viewmodel.TaskEditorViewModel
import dev.sargunv.horologia.shared.viewmodel.TodayViewModel
import dev.sargunv.horologia.shared.viewmodel.availableActionsFor
import dev.sargunv.horologia.shared.viewmodel.buildTaskStatusDisplay
import dev.sargunv.horologia.shared.viewmodel.canUndo
import dev.sargunv.horologia.shared.viewmodel.inferMode
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.MockEngineConfig
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.hours
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain

@OptIn(ExperimentalCoroutinesApi::class)
class SharedCoreTest {

  @Test
  fun pkceMatchesRfc7636Vector() {
    // RFC 7636 Appendix B test vector
    val verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
    val expectedChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    assertEquals(expectedChallenge, Pkce.codeChallengeS256(verifier))
  }

  @Test
  fun pkceExtractsQueryParams() {
    val url = "horologia://auth/callback?code=abc%20123&state=ok#frag"
    assertEquals("abc 123", Pkce.extractQueryParam(url, "code"))
    assertEquals("ok", Pkce.extractQueryParam(url, "state"))
    assertNull(Pkce.extractQueryParam(url, "error"))
  }

  @Test
  fun normalizeServerUrlAddsSchemeAndTrimsSlash() {
    assertEquals(
      "https://horologia.home.sargunv.dev",
      normalizeServerUrl("horologia.home.sargunv.dev/"),
    )
    assertEquals("http://localhost:8080", normalizeServerUrl(" http://localhost:8080/// "))
    assertEquals("", normalizeServerUrl("   "))
  }

  @Test
  fun scheduleAndAgentMessagePolymorphismRoundTrips() {
    val calendar =
      Schedule.Calendar(
        pattern =
          CalendarPattern.Weekly(
            everyNWeeks = 2,
            weekdays = listOf(Weekday.MON, Weekday.FRI),
          ),
        missPolicy = MissPolicy.Sticky,
      )
    val encoded = HorologiaJson.encodeToString<Schedule>(calendar)
    assertTrue(encoded.contains("\"kind\":\"calendar\""))
    assertTrue(encoded.contains("\"kind\":\"weekly\""))
    assertEquals(calendar, HorologiaJson.decodeFromString<Schedule>(encoded))

    val onceNull = Schedule.Once(due = null)
    val onceEncoded = HorologiaJson.encodeToString<Schedule>(onceNull)
    assertEquals(onceNull, HorologiaJson.decodeFromString<Schedule>(onceEncoded))

    val partJson =
      """{"type":"tool_call","id":"t1","tool":"create_task","arguments":{},"status":"ok"}"""
    val part = HorologiaJson.decodeFromString<AgentMessagePart>(partJson)
    assertTrue(part is AgentMessagePart.ToolCall)
    assertEquals("create_task", part.tool)
  }

  @Test
  fun undatedAnytimeTaskNeverProducesBlankStatusLabel() {
    val task =
      sampleTask(
        id = "asl-1",
        title = "Practice ASL flashcards",
        bucket = TaskStatusBucket.ANYTIME,
        reason = "",
        assigneeId = "u1",
      )
    val display = buildTaskStatusDisplay(task)
    assertEquals("Anytime", display.label)
    assertEquals(StatusTone.MUTED, display.tone)
  }

  @Test
  fun todayViewModelDefaultsToMineScope() = runTest {
    val dispatcher = StandardTestDispatcher(testScheduler)
    Dispatchers.setMain(dispatcher)
    try {
      val tasks =
        listOf(
          sampleTask("t1", "My task", TaskStatusBucket.DUE_TODAY, "Today", assigneeId = "u1"),
          sampleTask("t2", "Partner task", TaskStatusBucket.DUE_TODAY, "Today", assigneeId = "u2"),
        )
      val api = mockApi(tasks = tasks, dispatcher = dispatcher)
      val repo = HorologiaRepository(apiProvider = { api })
      repo.refreshAll(showSpinner = true)

      val vm = TodayViewModel(repo, MutableStateFlow("u1"))
      advanceUntilIdle()

      assertEquals(ScopeFilter.MINE, vm.uiState.value.scope)
      val todayMine = vm.uiState.value.sections.first { it.key == "today" }.items
      assertEquals(listOf("t1"), todayMine.map { it.id })

      vm.setScope(ScopeFilter.EVERYONE)
      advanceUntilIdle()
      val todayAll = vm.uiState.value.sections.first { it.key == "today" }.items
      assertEquals(listOf("t1", "t2"), todayAll.map { it.id })
    } finally {
      Dispatchers.resetMain()
    }
  }

  @Test
  fun recentlyDoneListsWhatIDidAndTakesItBack() = runTest {
    val dispatcher = StandardTestDispatcher(testScheduler)
    Dispatchers.setMain(dispatcher)
    try {
      val now = kotlin.time.Clock.System.now()
      fun doneTask(id: String, by: String, at: kotlin.time.Instant, assignee: String) =
        sampleTask(id, id, TaskStatusBucket.UPCOMING, "in 3d", assigneeId = assignee).let {
          it.copy(
            projection = it.projection.copy(lastCompletedAt = at.toString(), lastCompletedBy = by),
          )
        }
      fun noon(daysAgo: Int) =
        kotlin.time.Instant.parse(
          DateFormatting.completedAtIsoOn(DateFormatting.addDaysPlainDate(-daysAgo)),
        )
      // Rotating: I did it, so it's my partner's turn next.
      val mine = doneTask("mine", by = "u1", at = now, assignee = "u2")
      val partners = doneTask("partners", by = "u2", at = now, assignee = "u1")
      val yesterday = doneTask("yesterday", by = "u1", at = noon(1), assignee = "u1")
      val older = doneTask("older", by = "u1", at = noon(2), assignee = "u1")
      fun oneOff(id: String, at: kotlin.time.Instant) =
        doneTask(id, by = "u1", at = at, assignee = "u1").let {
          it.copy(projection = it.projection.copy(bucket = TaskStatusBucket.COMPLETED))
        }
      val errand = oneOff("errand", at = noon(1) - 1.hours)
      val oldErrand = oneOff("old-errand", at = noon(2))
      val events =
        listOf(
          TaskEvent(
            "ev-old",
            "mine",
            "mine",
            TaskEventKind.COMPLETED,
            occurredAt = "2026-12-01T00:00:00Z",
          ),
          TaskEvent("ev-new", "mine", "mine", TaskEventKind.COMPLETED, occurredAt = now.toString()),
        )
      val undone =
        mine.copy(
          projection =
            mine.projection.copy(
              bucket = TaskStatusBucket.OVERDUE,
              effectiveAssigneeId = "u1",
              lastCompletedAt = null,
              lastCompletedBy = null,
            ),
        )
      val undoneIds = mutableListOf<String>()
      val api =
        mockApi(
          tasks = listOf(mine, partners, yesterday, older, errand, oldErrand),
          dispatcher = dispatcher,
          events = events,
          undone = undone,
          onUndo = undoneIds::add,
        )
      val repo = HorologiaRepository(apiProvider = { api })
      repo.refreshAll()
      val vm = TodayViewModel(repo, MutableStateFlow("u1"))
      advanceUntilIdle()
      fun ids(key: String) = vm.uiState.value.sections.first { it.key == key }.items.map { it.id }

      assertEquals(listOf("mine", "yesterday", "errand"), ids("done"))
      assertFalse(repo.data.value.tasks.any { it.id == "old-errand" })
      // What I did today isn't listed twice, but what I did yesterday may be due again soon.
      assertEquals(listOf("partners", "yesterday", "older"), ids("upcoming"))

      vm.perform(mine, TaskAction.MarkNotDone)
      advanceUntilIdle()
      assertEquals(listOf("ev-new"), undoneIds)
      assertEquals(listOf("yesterday", "errand"), ids("done"))
      assertEquals(listOf("mine"), ids("overdue"))

      // Nothing left to undo, such as when someone else got there first: don't claim success.
      vm.perform(errand, TaskAction.MarkNotDone)
      advanceUntilIdle()
      assertEquals(listOf("ev-new"), undoneIds)
      assertEquals(ToastTone.ERROR, repo.toast.value?.tone)
    } finally {
      Dispatchers.resetMain()
    }
  }

  @Test
  fun scheduleEditorImmediatelyMarksPreviewLoadingAndUpdatesCleanly() = runTest {
    val dispatcher = StandardTestDispatcher(testScheduler)
    Dispatchers.setMain(dispatcher)
    try {
      val api = mockApi(tasks = emptyList(), dispatcher = dispatcher)
      val repo = HorologiaRepository(apiProvider = { api })
      val vm = TaskEditorViewModel(repo, taskId = null, previewDebounceMs = 50L)

      assertTrue(vm.uiState.value.preview.isLoading)
      advanceUntilIdle()
      assertFalse(vm.uiState.value.preview.isLoading)
      assertEquals("Every 7 days after completion", vm.uiState.value.preview.summary)

      vm.setScheduleMode(ScheduleMode.WEEKLY)
      // Must mark loading immediately, before debounce elapses.
      assertTrue(vm.uiState.value.preview.isLoading)
      assertTrue(vm.uiState.value.preview.isStale)
      advanceUntilIdle()
      assertFalse(vm.uiState.value.preview.isLoading)
      assertFalse(vm.uiState.value.preview.isStale)
    } finally {
      Dispatchers.resetMain()
    }
  }

  @Test
  fun undoingAPastCompletionFromHistoryRestoresTheTask() = runTest {
    val dispatcher = StandardTestDispatcher(testScheduler)
    Dispatchers.setMain(dispatcher)
    try {
      val done =
        sampleTask(
          id = "task-1",
          title = "Reset chalkboards",
          bucket = TaskStatusBucket.UPCOMING,
          reason = "",
          assigneeId = null,
        )
      val due = done.copy(projection = done.projection.copy(bucket = TaskStatusBucket.OVERDUE))
      val history =
        listOf(
          TaskEvent("ev-1", "task-1", done.title, TaskEventKind.CREATED, occurredAt = "2026-12-01"),
          TaskEvent(
            "ev-2",
            "task-1",
            done.title,
            TaskEventKind.COMPLETED,
            occurredAt = "2026-12-04",
          ),
        )
      val api =
        mockApi(tasks = listOf(done), dispatcher = dispatcher, events = history, undone = due)
      val repo = HorologiaRepository(apiProvider = { api })
      repo.refreshAll()
      val vm = TaskEditorViewModel(repo, taskId = "task-1")
      advanceUntilIdle()
      vm.setNotes("unsaved")

      val (completed, created) = vm.uiState.value.historyEvents
      assertTrue(completed.canUndo)
      assertFalse(created.canUndo)
      vm.undoEvent(completed)
      assertTrue(vm.uiState.value.isActing)
      advanceUntilIdle()

      val state = vm.uiState.value
      assertFalse(state.isActing)
      assertEquals(listOf(created), state.historyEvents)
      assertEquals(buildTaskStatusDisplay(due), state.statusDisplay)
      assertEquals("unsaved", state.notes)
    } finally {
      Dispatchers.resetMain()
    }
  }

  @Test
  fun availableActionsRespectScheduleArchetype() {
    val anytime =
      sampleTask(
        id = "any-1",
        title = "middle school",
        bucket = TaskStatusBucket.ANYTIME,
        reason = "",
        assigneeId = null,
        schedule = Schedule.Once(due = null),
      )
    val anytimeActions = availableActionsFor(anytime, today = "2026-12-05")
    assertTrue(anytimeActions.canComplete)
    assertTrue(anytimeActions.canDoToday)
    assertFalse(anytimeActions.canSnooze)
    assertFalse(anytimeActions.canSkip)
    assertFalse(anytimeActions.canRemoveDate)

    val datedFuture =
      anytime.copy(
        schedule = Schedule.Once(due = "2026-12-08"),
        projection = anytime.projection.copy(bucket = TaskStatusBucket.UPCOMING),
      )
    val datedFutureActions = availableActionsFor(datedFuture, today = "2026-12-05")
    assertTrue(datedFutureActions.canComplete)
    assertTrue(datedFutureActions.canDoToday)
    assertTrue(datedFutureActions.canSnooze)
    assertTrue(datedFutureActions.canRemoveDate)
    assertFalse(datedFutureActions.canSkip)

    val datedToday =
      anytime.copy(
        schedule = Schedule.Once(due = "2026-12-05"),
        projection = anytime.projection.copy(bucket = TaskStatusBucket.DUE_TODAY),
      )
    val datedTodayActions = availableActionsFor(datedToday, today = "2026-12-05")
    assertTrue(datedTodayActions.canComplete)
    assertFalse(datedTodayActions.canDoToday)
    assertTrue(datedTodayActions.canSnooze)
    assertTrue(datedTodayActions.canRemoveDate)
    assertFalse(datedTodayActions.canSkip)

    val recurring =
      anytime.copy(
        schedule = Schedule.AfterCompletion(CalendarDuration(7, DurationUnit.DAYS)),
        projection = anytime.projection.copy(bucket = TaskStatusBucket.DUE_TODAY),
      )
    val recurringActions = availableActionsFor(recurring, today = "2026-12-05")
    assertTrue(recurringActions.canComplete)
    assertFalse(recurringActions.canDoToday)
    assertTrue(recurringActions.canSnooze)
    assertTrue(recurringActions.canSkip)
    assertFalse(recurringActions.canRemoveDate)

    val completed =
      recurring.copy(projection = recurring.projection.copy(bucket = TaskStatusBucket.COMPLETED))
    val completedActions = availableActionsFor(completed, today = "2026-12-05")
    assertEquals(TaskAvailableActions(), completedActions)

    // A paused (snoozed-until-resumed) or snoozed task offers Resume instead of Snooze.
    val paused = recurring.copy(paused = true)
    val pausedActions = availableActionsFor(paused, today = "2026-12-05")
    assertTrue(pausedActions.canResume)
    assertFalse(pausedActions.canSnooze)
    assertTrue(pausedActions.canComplete)
    val snoozed =
      recurring.copy(projection = recurring.projection.copy(bucket = TaskStatusBucket.SNOOZED))
    assertTrue(availableActionsFor(snoozed, today = "2026-12-05").canResume)
    assertFalse(recurringActions.canResume)

    // Won't do is for one-offs; recurring tasks get Skip and Snooze-until-resumed instead.
    assertTrue(datedTodayActions.canWontDo)
    assertFalse(recurringActions.canWontDo)
  }

  @Test
  fun scheduleModeMarksUneditablePatternsCustom() {
    assertEquals(
      ScheduleMode.MONTHLY,
      Schedule.Calendar(
          CalendarPattern.MonthlyDay(1, DayOfMonth.Day(3), null),
          MissPolicy.Sticky,
        )
        .inferMode(),
    )
    assertEquals(
      ScheduleMode.CUSTOM,
      Schedule.Calendar(CalendarPattern.MonthlyDay(1, DayOfMonth.Last, null), MissPolicy.Sticky)
        .inferMode(),
    )
    assertEquals(
      ScheduleMode.CUSTOM,
      Schedule.Calendar(CalendarPattern.Daily(2), MissPolicy.Sticky).inferMode(),
    )
    assertFalse(ScheduleMode.CUSTOM in ScheduleMode.pickable)
  }

  @Test
  fun backdatedCompletionLandsAtNoonOnThatDay() {
    val clock =
      object : kotlin.time.Clock {
        override fun now() = kotlin.time.Instant.parse("2026-12-05T18:30:00Z")
      }
    val tz = kotlinx.datetime.TimeZone.of("America/Los_Angeles")
    assertEquals(
      "2026-12-04T20:00:00Z",
      DateFormatting.completedAtIsoOn("2026-12-04", clock, tz),
    )
    assertEquals("2026-12-05T18:30:00Z", DateFormatting.completedAtIsoOn("2026-12-05", clock, tz))
    assertEquals("yesterday", DateFormatting.dayPhrase("2026-12-04", clock, tz))
    assertEquals("on Wed, Dec 2", DateFormatting.dayPhrase("2026-12-02", clock, tz))
  }

  @Test
  fun plainDateFormattingWorks() {
    assertEquals("Sat, Dec 5", DateFormatting.formatPlainDate("2026-12-05"))
    assertEquals("Los Angeles", DateFormatting.formatTimeZoneDisplay("America/Los_Angeles"))
  }

  private fun sampleTask(
    id: String,
    title: String,
    bucket: TaskStatusBucket,
    reason: String,
    assigneeId: String?,
    schedule: Schedule = Schedule.Once(due = null),
  ): TaskWithProjection =
    TaskWithProjection(
      id = id,
      slug = id,
      title = title,
      schedule = schedule,
      createdAt = "2026-12-01T00:00:00Z",
      updatedAt = "2026-12-01T00:00:00Z",
      projection =
        TaskProjection(
          bucket = bucket,
          effectiveAssigneeId = assigneeId,
          reason = reason,
        ),
    )

  private fun mockApi(
    tasks: List<TaskWithProjection>,
    dispatcher: CoroutineDispatcher,
    events: List<TaskEvent> = emptyList(),
    undone: TaskWithProjection? = null,
    onUndo: (String) -> Unit = {},
  ): HorologiaApi {
    var didUndo = false
    val config =
      MockEngineConfig().apply {
        this.dispatcher = dispatcher
        addHandler { req ->
          val jsonHeaders = headersOf(HttpHeaders.ContentType, "application/json")
          when (req.url.encodedPath) {
            "/api/v1/tasks" ->
              respond(
                HorologiaJson.encodeToString(
                  if (didUndo) tasks.map { if (it.id == undone?.id) undone else it } else tasks,
                ),
                HttpStatusCode.OK,
                jsonHeaders,
              )
            "/api/v1/events" ->
              respond(
                // Like the server, leave out undone events.
                HorologiaJson.encodeToString(events.filterNot { didUndo && it.canUndo }),
                HttpStatusCode.OK,
                jsonHeaders,
              )
            "/api/v1/tasks/${undone?.id}/undo" -> {
              didUndo = true
              val body = (req.body as TextContent).text
              onUndo(HorologiaJson.decodeFromString<UndoTaskEventRequest>(body).eventId)
              respond(HorologiaJson.encodeToString(undone), HttpStatusCode.OK, jsonHeaders)
            }
            "/api/v1/areas" -> respond("[]", HttpStatusCode.OK, jsonHeaders)
            "/api/v1/users" -> respond("[]", HttpStatusCode.OK, jsonHeaders)
            "/api/v1/household" ->
              respond(
                """{"name":"Home","timezone":"America/Los_Angeles"}""",
                HttpStatusCode.OK,
                jsonHeaders,
              )
            "/api/v1/away-periods" -> respond("[]", HttpStatusCode.OK, jsonHeaders)
            "/api/v1/widget" ->
              respond(
                """{"generatedAt":"2026-12-05T00:00:00Z","overdueCount":0,"dueTodayCount":0,"items":[]}""",
                HttpStatusCode.OK,
                jsonHeaders,
              )
            "/api/v1/schedules/preview" ->
              respond(
                """{"summary":"Every 7 days after completion","upcoming":[{"date":"2026-12-12","label":"Sat, Dec 12"}]}""",
                HttpStatusCode.OK,
                jsonHeaders,
              )
            else ->
              respond(
                """{"error":"Not found","code":"not_found"}""",
                HttpStatusCode.NotFound,
                jsonHeaders,
              )
          }
        }
      }
    return HorologiaApi(
      serverUrl = "https://horologia.example.com",
      token = "test-token",
      platformInfo = PlatformInfo("jvm", "0.4.2", "Test"),
      engine = MockEngine(config),
    )
  }
}
