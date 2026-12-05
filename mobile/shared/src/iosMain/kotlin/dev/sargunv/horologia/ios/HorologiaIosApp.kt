package dev.sargunv.horologia.ios

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import dev.nucleusframework.composeswiftui.*
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.*
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastMessage
import dev.sargunv.horologia.shared.repository.ToastTone
import dev.sargunv.horologia.shared.viewmodel.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.atStartOfDayIn
import kotlinx.datetime.toLocalDateTime

/** Bridge invoked by the thin Swift `HorologiaApp` entry point. */
object HorologiaIosBridge {
  var onReloadWidgets: () -> Unit = {}

  val appViewModel: AppViewModel by lazy {
    AppViewModel(
      credentialStore = IosCredentialStore(),
      platformInfo = iosPlatformInfo(),
      widgetBridge = IosWidgetBridge { onReloadWidgets() },
    )
  }

  fun onForegrounded() {
    appViewModel.onAppForegrounded()
  }

  fun handleOpenUrl(url: String) {
    if (!url.startsWith("horologia://")) return
    val rest = url.removePrefix("horologia://")
    if (rest.startsWith("task/")) {
      val taskId = rest.removePrefix("task/").substringBefore('?').substringBefore('/')
      if (taskId.isNotBlank()) {
        appViewModel.onDeepLinkTask(taskId)
      }
    } else if (rest.startsWith("auth/callback")) {
      appViewModel.handleOidcCallback(url)
    }
  }
}

private enum class IosTab {
  TODAY,
  UPCOMING,
  AREAS,
  STEWARD,
}

private sealed interface IosRoute {
  data class TaskDetail(val taskId: String) : IosRoute

  data class AreaDetail(val areaId: String) : IosRoute
}

/**
 * Root Compose SwiftUI entry point hosted by `ComposeView { HorologiaIosAppKt.horologiaApp() }`.
 */
fun horologiaApp() = composeSwiftUI { HorologiaIosRoot(HorologiaIosBridge.appViewModel) }

@Composable
private fun HorologiaIosRoot(appViewModel: AppViewModel) {
  val auth by appViewModel.auth.collectAsState()
  val toast by appViewModel.toast.collectAsState()

  ZStack(alignment = Alignment.bottom) {
    when {
      auth.hydrating -> {
        VStack(spacing = 12.0) { ProgressView() }
      }
      !auth.isAuthenticated -> {
        SignInIosView(appViewModel = appViewModel)
      }
      else -> {
        AuthenticatedIosShell(appViewModel = appViewModel)
      }
    }

    toast?.let { currentToast ->
      IosToastBanner(
        toast = currentToast,
        onDismiss = { appViewModel.dismissToast(currentToast.id) },
      )
    }
  }
}

@Composable
private fun IosToastBanner(toast: ToastMessage, onDismiss: () -> Unit) {
  LaunchedEffect(toast.id) {
    delay(if (toast.actionLabel != null) 4_500L else 2_500L)
    onDismiss()
  }
  HStack(
    spacing = 12.0,
    modifier =
      Modifier.padding(EdgeInsets(top = 12.0, leading = 16.0, bottom = 12.0, trailing = 16.0))
        .background(
          if (toast.tone == ToastTone.ERROR) Color.red.opacity(0.92) else Color.black.opacity(0.86),
        )
        .cornerRadius(14.0)
        .padding(EdgeInsets(top = 12.0, leading = 16.0, bottom = 12.0, trailing = 16.0)),
  ) {
    Text(
      toast.title,
      modifier = Modifier.font(Font.subheadline).foregroundStyle(Color.white),
    )
    toast.actionLabel?.let { label ->
      Spacer()
      Button(
        label,
        modifier = Modifier.font(Font.subheadline.bold()).foregroundStyle(Color.yellow),
      ) {
        toast.onAction?.invoke()
        onDismiss()
      }
    }
  }
}

@Composable
private fun SignInIosView(appViewModel: AppViewModel) {
  val auth by appViewModel.auth.collectAsState()
  var authTrigger by remember { mutableStateOf(0) }
  var pendingUrl by remember { mutableStateOf("") }

  NavigationStack {
    Form(modifier = Modifier.navigationTitle("Horologia")) {
      Section("Server") {
        TextField(
          "Server URL",
          text = auth.serverUrl,
          prompt = "https://horologia.example.com",
          onTextChange = appViewModel::updateServerUrlInput,
          modifier = Modifier.keyboardType(KeyboardType.Url).textContentType(TextContentType.Url),
        )
      }

      Section {
        Button(
          auth.probedStatus?.oidcLabel?.let { "Sign in with $it" } ?: "Sign in",
          modifier =
            Modifier.disabled(auth.signingIn || auth.serverUrl.isBlank()).webAuthenticationSession(
              trigger = authTrigger,
              url = pendingUrl,
              callbackUrlScheme = "horologia",
              ephemeral = false,
            ) { callbackUrl, failure ->
              if (callbackUrl != null) {
                appViewModel.handleOidcCallback(callbackUrl)
              } else {
                appViewModel.cancelOidcSignIn(failure)
              }
            },
        ) {
          val pending = appViewModel.beginOidcSignIn(auth.serverUrl)
          if (pending != null) {
            pendingUrl = pending.loginUrl
            authTrigger++
          }
        }

        Button(
          if (auth.probing) "Checking server…" else "Check server",
          modifier = Modifier.disabled(auth.probing || auth.serverUrl.isBlank()),
        ) {
          appViewModel.probeServer()
        }
      }

      auth.probedStatus?.let { status ->
        if (status.oidcEnabled) {
          Section {
            Text(
              "Connected · ${status.oidcLabel}",
              modifier = Modifier.foregroundStyle(Color.green),
            )
          }
        }
      }

      auth.errorMessage?.let { err ->
        Section { Text(err, modifier = Modifier.foregroundStyle(Color.red)) }
      }
    }
  }
}

@Composable
private fun AuthenticatedIosShell(appViewModel: AppViewModel) {
  val auth by appViewModel.auth.collectAsState()
  val pendingDeepLink by appViewModel.pendingDeepLinkTaskId.collectAsState()
  val currentUserIdFlow = remember { MutableStateFlow(auth.user?.id) }
  LaunchedEffect(auth.user?.id) { currentUserIdFlow.value = auth.user?.id }

  val todayViewModel =
    remember(appViewModel) { TodayViewModel(appViewModel.repository, currentUserIdFlow) }
  val upcomingViewModel = remember(appViewModel) { UpcomingViewModel(appViewModel.repository) }
  val areasViewModel = remember(appViewModel) { AreasViewModel(appViewModel.repository) }
  val settingsViewModel =
    remember(appViewModel) { SettingsViewModel(appViewModel.repository, appViewModel.auth) }
  val stewardViewModel = remember(appViewModel) { StewardViewModel(appViewModel.repository) }

  var activeTab by remember { mutableStateOf(IosTab.TODAY) }
  var todayPath by remember { mutableStateOf(listOf<IosRoute>()) }
  var upcomingPath by remember { mutableStateOf(listOf<IosRoute>()) }
  var areasPath by remember { mutableStateOf(listOf<IosRoute>()) }
  var newTaskAreaId by remember { mutableStateOf<String?>(null) }
  var showNewTask by remember { mutableStateOf(false) }
  var showSettings by remember { mutableStateOf(false) }
  var showStewardHistory by remember { mutableStateOf(false) }

  LaunchedEffect(pendingDeepLink) {
    val id = pendingDeepLink ?: return@LaunchedEffect
    appViewModel.consumeDeepLinkTask()
    activeTab = IosTab.TODAY
    todayPath = listOf(IosRoute.TaskDetail(id))
  }

  LaunchedEffect(activeTab) {
    if (activeTab == IosTab.STEWARD) {
      stewardViewModel.loadIfNeeded()
    }
  }

  TabView(
    selection = activeTab,
    onSelectionChange = { activeTab = it },
    modifier =
      Modifier.tabBarMinimizeBehavior(TabBarMinimizeBehavior.onScrollDown)
        .sheet(isPresented = showNewTask, onIsPresentedChange = { showNewTask = it }) {
          NewTaskIosSheet(
            repository = appViewModel.repository,
            initialAreaId = newTaskAreaId,
            onDismiss = { showNewTask = false },
          )
        }
        .sheet(isPresented = showSettings, onIsPresentedChange = { showSettings = it }) {
          SettingsIosSheet(
            settingsViewModel = settingsViewModel,
            onDismiss = { showSettings = false },
            onSignOut = {
              showSettings = false
              appViewModel.signOut()
            },
          )
        },
  ) {
    // Today tab — NO red badge.
    Tab("Today", systemImage = SFSymbol.sunMax, value = IosTab.TODAY) {
      val state by todayViewModel.uiState.collectAsState()
      NavigationStack(
        path = todayPath,
        onPathChange = { todayPath = it },
        destination = { route ->
          IosRouteDestination(
            route = route,
            repository = appViewModel.repository,
            areasViewModel = areasViewModel,
            onPop = { todayPath = todayPath.dropLast(1) },
            onPushTask = { id -> todayPath = todayPath + IosRoute.TaskDetail(id) },
            onAddTaskInArea = { areaId ->
              newTaskAreaId = areaId
              showNewTask = true
            },
          )
        },
      ) {
        TaskListIosView(
          title = "Today",
          sections = state.sections,
          areaMap = state.areaMap,
          userMap = state.userMap,
          isLoading = state.isLoading,
          errorMessage = state.errorMessage,
          completingTaskId = state.completingTaskId,
          activeAway = state.activeAway,
          onPressAway = { showSettings = true },
          filterOptions = ScopeFilter.entries,
          selectedFilter = state.scope,
          filterLabel = { it.label },
          onSelectFilter = todayViewModel::setScope,
          emptyTitle = "All caught up",
          emptyDescription = "No tasks due.",
          emptySymbol = SFSymbol.checkmarkCircle,
          onRefresh = { todayViewModel.refresh() },
          onOpenTask = { id -> todayPath = todayPath + IosRoute.TaskDetail(id) },
          onComplete = todayViewModel::completeTask,
          onSkip = todayViewModel::skipTask,
          onSnoozeTomorrow = todayViewModel::snoozeTomorrow,
          onSnoozeNextWeek = todayViewModel::snoozeNextWeek,
          toolbarContent = {
            Button(
              "New task",
              systemImage = SFSymbol.plus,
            ) {
              newTaskAreaId = null
              showNewTask = true
            }
            Button("Settings", systemImage = SFSymbol.gearshape) { showSettings = true }
          },
        )
      }
    }

    // Upcoming tab
    Tab("Upcoming", systemImage = SFSymbol.calendar, value = IosTab.UPCOMING) {
      val state by upcomingViewModel.uiState.collectAsState()
      NavigationStack(
        path = upcomingPath,
        onPathChange = { upcomingPath = it },
        destination = { route ->
          IosRouteDestination(
            route = route,
            repository = appViewModel.repository,
            areasViewModel = areasViewModel,
            onPop = { upcomingPath = upcomingPath.dropLast(1) },
            onPushTask = { id -> upcomingPath = upcomingPath + IosRoute.TaskDetail(id) },
            onAddTaskInArea = { areaId ->
              newTaskAreaId = areaId
              showNewTask = true
            },
          )
        },
      ) {
        TaskListIosView(
          title = "Upcoming",
          sections = state.sections,
          areaMap = state.areaMap,
          userMap = state.userMap,
          isLoading = state.isLoading,
          errorMessage = state.errorMessage,
          completingTaskId = state.completingTaskId,
          activeAway = null,
          onPressAway = null,
          filterOptions = UpcomingMode.entries,
          selectedFilter = state.mode,
          filterLabel = { it.label },
          onSelectFilter = upcomingViewModel::setMode,
          emptyTitle =
            if (state.mode == UpcomingMode.SCHEDULED) "No scheduled tasks" else "No anytime tasks",
          emptyDescription =
            if (state.mode == UpcomingMode.SCHEDULED) "Tasks with a schedule appear here."
            else "Unscheduled, seasonal, and paused tasks appear here.",
          emptySymbol = SFSymbol.calendar,
          onRefresh = { upcomingViewModel.refresh() },
          onOpenTask = { id -> upcomingPath = upcomingPath + IosRoute.TaskDetail(id) },
          onComplete = upcomingViewModel::completeTask,
          onSkip = upcomingViewModel::skipTask,
          onSnoozeTomorrow = upcomingViewModel::snoozeTomorrow,
          onSnoozeNextWeek = upcomingViewModel::snoozeNextWeek,
          toolbarContent = {
            Button("New task", systemImage = SFSymbol.plus) {
              newTaskAreaId = null
              showNewTask = true
            }
          },
        )
      }
    }

    // Areas tab
    Tab("Areas", systemImage = SFSymbol.squareGrid2x2, value = IosTab.AREAS) {
      val state by areasViewModel.uiState.collectAsState()
      NavigationStack(
        path = areasPath,
        onPathChange = { areasPath = it },
        destination = { route ->
          IosRouteDestination(
            route = route,
            repository = appViewModel.repository,
            areasViewModel = areasViewModel,
            onPop = { areasPath = areasPath.dropLast(1) },
            onPushTask = { id -> areasPath = areasPath + IosRoute.TaskDetail(id) },
            onAddTaskInArea = { areaId ->
              newTaskAreaId = areaId
              showNewTask = true
            },
          )
        },
      ) {
        AreasIosListView(
          state = state,
          onRefresh = { areasViewModel.refresh() },
          onOpenArea = { areaId -> areasPath = areasPath + IosRoute.AreaDetail(areaId) },
          onAddTask = {
            newTaskAreaId = null
            showNewTask = true
          },
        )
      }
    }

    // Steward tab
    Tab("Steward", systemImage = SFSymbol.sparkles, value = IosTab.STEWARD) {
      val state by stewardViewModel.uiState.collectAsState()
      NavigationStack {
        StewardIosView(
          state = state,
          showHistory = showStewardHistory,
          onShowHistoryChange = { showStewardHistory = it },
          onSelectSession = {
            showStewardHistory = false
            stewardViewModel.selectSession(it)
          },
          onNewConversation = {
            showStewardHistory = false
            stewardViewModel.startNewConversation()
          },
          onDraftChange = stewardViewModel::setDraft,
          onSend = { stewardViewModel.sendMessage(it) },
          onCancelRun = stewardViewModel::cancelRun,
          onApproveProposal = stewardViewModel::approveProposal,
          onDismissProposal = stewardViewModel::dismissProposal,
          onRefresh = stewardViewModel::refresh,
        )
      }
    }
  }
}

@Composable
private fun IosRouteDestination(
  route: IosRoute,
  repository: HorologiaRepository,
  areasViewModel: AreasViewModel,
  onPop: () -> Unit,
  onPushTask: (String) -> Unit,
  onAddTaskInArea: (String) -> Unit,
) {
  when (route) {
    is IosRoute.TaskDetail -> {
      TaskDetailIosView(repository = repository, taskId = route.taskId, onPop = onPop)
    }
    is IosRoute.AreaDetail -> {
      val detailFlow = remember(route.areaId) { areasViewModel.areaDetailState(route.areaId) }
      val state by detailFlow.collectAsState()
      TaskListIosView<Nothing>(
        title = state.areaName,
        sections = state.sections,
        areaMap = state.areaMap,
        userMap = state.userMap,
        isLoading = state.isLoading,
        errorMessage = state.errorMessage,
        completingTaskId = state.completingTaskId,
        activeAway = null,
        onPressAway = null,
        filterOptions = emptyList(),
        selectedFilter = null,
        filterLabel = { "" },
        onSelectFilter = {},
        emptyTitle = "No tasks in ${state.areaName}",
        emptyDescription = "Add a task to start tracking it here.",
        emptySymbol = SFSymbol.checkmarkCircle,
        onRefresh = { areasViewModel.refresh() },
        onOpenTask = onPushTask,
        onComplete = areasViewModel::completeTask,
        onSkip = areasViewModel::skipTask,
        onSnoozeTomorrow = areasViewModel::snoozeTomorrow,
        onSnoozeNextWeek = areasViewModel::snoozeNextWeek,
        toolbarContent = {
          Button("Add task", systemImage = SFSymbol.plus) { onAddTaskInArea(route.areaId) }
        },
      )
    }
  }
}

@Composable
private fun <T : Any> TaskListIosView(
  title: String,
  sections: List<TaskSection>,
  areaMap: Map<String, String>,
  userMap: Map<String, String>,
  isLoading: Boolean,
  errorMessage: String?,
  completingTaskId: String?,
  activeAway: AwayPeriod?,
  onPressAway: (() -> Unit)?,
  filterOptions: List<T>,
  selectedFilter: T?,
  filterLabel: (T) -> String,
  onSelectFilter: (T) -> Unit,
  emptyTitle: String,
  emptyDescription: String,
  emptySymbol: SFSymbol,
  onRefresh: () -> Unit,
  onOpenTask: (String) -> Unit,
  onComplete: (TaskWithProjection) -> Unit,
  onSkip: (TaskWithProjection) -> Unit,
  onSnoozeTomorrow: (TaskWithProjection) -> Unit,
  onSnoozeNextWeek: (TaskWithProjection) -> Unit,
  toolbarContent: @Composable () -> Unit,
) {
  val hasItems = sections.any { it.items.isNotEmpty() }

  List(
    modifier =
      Modifier.navigationTitle(title)
        .toolbarItem(ToolbarItemPlacement.topBarTrailing) { toolbarContent() }
        .refreshable { onRefresh() },
  ) {
    if (filterOptions.isNotEmpty() && selectedFilter != null) {
      Section {
        Picker(
          "Filter",
          selection = selectedFilter,
          onSelectionChange = { next ->
            @Suppress("UNCHECKED_CAST") onSelectFilter(next as T)
          },
          modifier = Modifier.pickerStyle(PickerStyle.segmented),
        ) {
          for (opt in filterOptions) key(opt) {
            Text(filterLabel(opt), modifier = Modifier.tag(opt))
          }
        }
      }
    }

    if (activeAway != null) {
      Section {
        Button(action = { onPressAway?.invoke() }) {
          HStack(spacing = 10.0) {
            Image(systemName = SFSymbol.airplane, modifier = Modifier.foregroundStyle(Color.orange))
            VStack(alignment = HorizontalAlignment.leading, spacing = 2.0) {
              Text(
                "Away: ${activeAway.label}",
                modifier = Modifier.font(Font.subheadline.bold()).foregroundStyle(Color.primary),
              )
              Text(
                "${DateFormatting.formatPlainDate(activeAway.startDate)} – ${DateFormatting.formatPlainDate(activeAway.endDate)}",
                modifier = Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
              )
            }
          }
        }
      }
    }

    when {
      isLoading -> {
        Section {
          HStack {
            Spacer()
            ProgressView()
            Spacer()
          }
        }
      }
      errorMessage != null && !hasItems -> {
        Section {
          VStack(spacing = 8.0) {
            Text(
              "Could not reach Horologia",
              modifier = Modifier.font(Font.headline).foregroundStyle(Color.red),
            )
            Text(
              errorMessage,
              modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
            )
            Button("Try again", action = onRefresh)
          }
        }
      }
      !hasItems -> {
        Section {
          VStack(spacing = 8.0, modifier = Modifier.padding(Edge.Set.vertical, 24.0)) {
            Image(
              systemName = emptySymbol,
              modifier = Modifier.font(Font.largeTitle).foregroundStyle(ShapeStyle.secondary),
            )
            Text(emptyTitle, modifier = Modifier.font(Font.headline))
            Text(
              emptyDescription,
              modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
            )
          }
        }
      }
      else -> {
        for (section in sections.filter { it.items.isNotEmpty() }) key(section.key) {
          Section(
            content = {
              for (item in section.items) key(item.id) {
                IosTaskRow(
                  item = item,
                  section = section,
                  subtitle = buildTaskSubtitle(item, areaMap, userMap),
                  isCompleting = completingTaskId == item.id,
                  onOpen = { onOpenTask(item.id) },
                  onComplete = { onComplete(item) },
                  onSkip = { onSkip(item) },
                  onSnoozeTomorrow = { onSnoozeTomorrow(item) },
                  onSnoozeNextWeek = { onSnoozeNextWeek(item) },
                )
              }
            },
            header = {
              HStack {
                Text(
                  section.title,
                  modifier =
                    Modifier.foregroundStyle(
                      when (section.tone) {
                        SectionTone.OVERDUE -> Color.red
                        SectionTone.TODAY -> Color.orange
                        SectionTone.MUTED -> Color.secondary
                      },
                    ),
                )
                Spacer()
                Text(section.items.size.toString())
              }
            },
          )
        }
      }
    }
  }
}

@Composable
private fun IosTaskRow(
  item: TaskWithProjection,
  section: TaskSection,
  subtitle: String?,
  isCompleting: Boolean,
  onOpen: () -> Unit,
  onComplete: () -> Unit,
  onSkip: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
) {
  val bucket = item.projection.bucket
  val circleColor =
    when {
      isCompleting -> Color.accentColor
      bucket == TaskStatusBucket.OVERDUE -> Color.red
      bucket == TaskStatusBucket.DUE_TODAY -> Color.orange
      else -> Color.secondary
    }
  val reasonColor =
    when (bucket) {
      TaskStatusBucket.OVERDUE -> Color.red
      TaskStatusBucket.DUE_TODAY -> Color.orange
      else -> Color.secondary
    }
  val hideReason = shouldHideRedundantReason(section, item)

  HStack(
    spacing = 12.0,
    modifier =
      Modifier.swipeActions(
          edge = HorizontalEdge.leading,
          allowsFullSwipe = true,
          content = {
            Button("Complete", systemImage = SFSymbol.checkmarkCircle, action = onComplete).also {}
          },
        )
        .swipeActions(
          edge = HorizontalEdge.trailing,
          allowsFullSwipe = false,
          content = {
            Button("Skip", systemImage = SFSymbol.forwardEnd, action = onSkip)
            Button("Tomorrow", systemImage = SFSymbol.clock, action = onSnoozeTomorrow)
          },
        ),
  ) {
    Button(
      action = onComplete,
      modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
    ) {
      Image(
        systemName = if (isCompleting) SFSymbol.checkmarkCircleFill else SFSymbol.circle,
        modifier = Modifier.font(Font.title3).foregroundStyle(circleColor),
      )
    }

    Button(
      action = onOpen,
      modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
    ) {
      HStack {
        VStack(alignment = HorizontalAlignment.leading, spacing = 2.0) {
          Text(
            item.title,
            modifier =
              Modifier.lineLimit(1)
                .foregroundStyle(if (item.paused) Color.secondary else Color.primary),
          )
          subtitle?.let {
            Text(
              it,
              modifier =
                Modifier.font(Font.caption).lineLimit(1).foregroundStyle(ShapeStyle.secondary),
            )
          }
        }
        Spacer()
        if (!hideReason) {
          Text(
            item.projection.reason,
            modifier = Modifier.font(Font.caption).foregroundStyle(reasonColor),
          )
        }
      }
    }

    Menu("More", systemImage = SFSymbol.ellipsis) {
      Button("Snooze until tomorrow", systemImage = SFSymbol.clock, action = onSnoozeTomorrow)
      Button("Snooze 1 week", systemImage = SFSymbol.calendar, action = onSnoozeNextWeek)
      Button("Skip", systemImage = SFSymbol.forwardEnd, action = onSkip)
    }
  }
}

@Composable
private fun AreasIosListView(
  state: AreasUiState,
  onRefresh: () -> Unit,
  onOpenArea: (String) -> Unit,
  onAddTask: () -> Unit,
) {
  List(
    modifier =
      Modifier.navigationTitle("Areas")
        .toolbarItem(ToolbarItemPlacement.topBarTrailing) {
          Button("Add task", systemImage = SFSymbol.plus, action = onAddTask)
        }
        .refreshable { onRefresh() },
  ) {
    if (state.isLoading) {
      HStack {
        Spacer()
        ProgressView()
        Spacer()
      }
    } else if (state.areas.isEmpty()) {
      VStack(spacing = 8.0, modifier = Modifier.padding(Edge.Set.vertical, 24.0)) {
        Text("No areas yet", modifier = Modifier.font(Font.headline))
        Text(
          "Group tasks by room or domain like Kitchen, Patio, or Car.",
          modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
        )
      }
    } else {
      for (area in state.areas) key(area.id) {
        val statusColor =
          when {
            area.overdueCount > 0 -> Color.red
            area.dueCount > 0 -> Color.orange
            else -> Color.green
          }
        val statusLabel =
          when {
            area.overdueCount > 0 -> "${area.overdueCount} overdue"
            area.dueCount > 0 -> "${area.dueCount} due"
            else -> "All caught up"
          }
        Button(
          action = { onOpenArea(area.id) },
          modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
        ) {
          HStack(spacing = 12.0) {
            ColorView(
              color = statusColor,
              modifier = Modifier.frame(width = 10.0, height = 10.0).clipShape(Circle()),
            )
            VStack(alignment = HorizontalAlignment.leading, spacing = 2.0) {
              Text(area.name, modifier = Modifier.font(Font.headline))
              Text(
                "${area.taskCount} ${if (area.taskCount == 1) "task" else "tasks"}",
                modifier = Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
              )
            }
            Spacer()
            Text(statusLabel, modifier = Modifier.font(Font.caption).foregroundStyle(statusColor))
            Image(
              systemName = SFSymbol.chevronRight,
              modifier = Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
            )
          }
        }
      }
    }
  }
}

@Composable
private fun NewTaskIosSheet(
  repository: HorologiaRepository,
  initialAreaId: String?,
  onDismiss: () -> Unit,
) {
  val viewModel =
    remember(initialAreaId) {
      TaskEditorViewModel(repository = repository, taskId = null, initialAreaId = initialAreaId)
    }
  val state by viewModel.uiState.collectAsState()

  NavigationStack {
    TaskEditorIosForm(
      state = state,
      viewModel = viewModel,
      modifier =
        Modifier.navigationTitle("New task")
          .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
          .toolbarItem(ToolbarItemPlacement.cancellationAction) {
            Button("Cancel", action = onDismiss)
          }
          .toolbarItem(ToolbarItemPlacement.confirmationAction) {
            Button(
              if (state.isSaving) "Adding…" else "Add",
              modifier = Modifier.disabled(state.title.isBlank() || state.isSaving),
            ) {
              viewModel.save(onSuccess = onDismiss)
            }
          },
    )
  }
}

@Composable
private fun TaskDetailIosView(
  repository: HorologiaRepository,
  taskId: String,
  onPop: () -> Unit,
) {
  val viewModel = remember(taskId) { TaskEditorViewModel(repository = repository, taskId = taskId) }
  val state by viewModel.uiState.collectAsState()

  if (state.taskNotFound) {
    VStack { Text("Task not found.", modifier = Modifier.foregroundStyle(ShapeStyle.secondary)) }
    return
  }

  TaskEditorIosForm(
    state = state,
    viewModel = viewModel,
    modifier =
      Modifier.navigationTitle("Task")
        .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
        .toolbarItem(ToolbarItemPlacement.confirmationAction) {
          if (state.isDirty) {
            Button(
              if (state.isSaving) "Saving…" else "Save",
              modifier = Modifier.disabled(state.title.isBlank() || state.isSaving),
            ) {
              viewModel.save(onSuccess = {})
            }
          }
        }
        .toolbarItem(ToolbarItemPlacement.bottomBar) {
          HStack(spacing = 16.0) {
            Button("Skip", systemImage = SFSymbol.forwardEnd) {
              viewModel.skip(onDone = onPop)
            }
            Menu("Snooze", systemImage = SFSymbol.clock) {
              Button("Until tomorrow", systemImage = SFSymbol.clock) {
                viewModel.snoozeTomorrow(onDone = onPop)
              }
              Button("Next week", systemImage = SFSymbol.calendar) {
                viewModel.snoozeNextWeek(onDone = onPop)
              }
            }
            Spacer()
            Button(
              "Complete",
              systemImage = SFSymbol.checkmark,
              modifier = Modifier.buttonStyle(PrimitiveButtonStyle.borderedProminent),
            ) {
              viewModel.complete(onDone = onPop)
            }
          }
        },
  )
}

@Composable
private fun TaskEditorIosForm(
  state: TaskEditorUiState,
  viewModel: TaskEditorViewModel,
  modifier: Modifier,
) {
  Form(modifier = modifier) {
    state.statusDisplay?.let { status ->
      val color =
        when (status.tone) {
          StatusTone.OVERDUE -> Color.red
          StatusTone.TODAY -> Color.orange
          StatusTone.FRESH -> Color.green
          StatusTone.MUTED -> Color.secondary
        }
      Section {
        HStack(spacing = 10.0) {
          ColorView(
            color = color,
            modifier = Modifier.frame(width = 9.0, height = 9.0).clipShape(Circle()),
          )
          Text(
            status.label,
            modifier = Modifier.font(Font.subheadline.bold()).foregroundStyle(color),
          )
        }
      }
    }

    Section("Details") {
      TextField(
        "Title",
        text = state.title,
        prompt = "e.g., Water patio herbs",
        onTextChange = viewModel::setTitle,
      )
      Picker(
        "Area",
        selection = state.areaId ?: "__none__",
        onSelectionChange = { next ->
          val v = next as String
          viewModel.setAreaId(if (v == "__none__") null else v)
        },
      ) {
        Text("No area", modifier = Modifier.tag("__none__"))
        for (area in state.areas) key(area.id) {
          Text(area.name, modifier = Modifier.tag(area.id))
        }
      }
      TextField(
        "Notes",
        text = state.notes,
        prompt = "Optional notes",
        axis = Axis.vertical,
        onTextChange = viewModel::setNotes,
        modifier = Modifier.lineLimit(3..6),
      )
    }

    Section("Schedule") {
      val mode = state.schedule.inferMode()
      Picker(
        "Mode",
        selection = mode,
        onSelectionChange = { viewModel.setScheduleMode(it as ScheduleMode) },
        modifier = Modifier.pickerStyle(PickerStyle.segmented),
      ) {
        for (opt in ScheduleMode.entries) key(opt) {
          Text(opt.label, modifier = Modifier.tag(opt))
        }
      }

      when (val s = state.schedule) {
        is Schedule.Once -> {
          Toggle(
            "Set a due date",
            isOn = s.due != null,
            onIsOnChange = viewModel::setOnceHasDueDate,
          )
          s.due?.let { dueStr ->
            val epochSeconds = plainDateToEpochSeconds(dueStr)
            DatePicker(
              "Due date",
              selection = epochSeconds,
              displayedComponents = DatePickerComponents.date,
              onSelectionChange = { secs ->
                viewModel.setOnceDueDate(epochSecondsToPlainDate(secs))
              },
            )
          }
        }
        is Schedule.AfterCompletion -> {
          val unitWord =
            if (s.interval.count == 1) s.interval.unit.singular
            else s.interval.unit.label.lowercase()
          Stepper(
            "Every ${s.interval.count} $unitWord",
            value = s.interval.count,
            bounds = 1..365,
            onValueChange = viewModel::setAfterCompletionCount,
          )
          Picker(
            "Unit",
            selection = s.interval.unit,
            onSelectionChange = { viewModel.setAfterCompletionUnit(it as DurationUnit) },
            modifier = Modifier.pickerStyle(PickerStyle.segmented),
          ) {
            for (u in DurationUnit.entries) key(u) {
              Text(u.label, modifier = Modifier.tag(u))
            }
          }
        }
        is Schedule.Calendar -> {
          when (val pattern = s.pattern) {
            is CalendarPattern.Weekly -> {
              HStack(spacing = 6.0) {
                for (day in Weekday.entries) key(day) {
                  val selected = day in pattern.weekdays
                  Button(
                    day.singleLetter,
                    modifier =
                      Modifier.buttonStyle(
                        if (selected) PrimitiveButtonStyle.borderedProminent
                        else PrimitiveButtonStyle.bordered,
                      ),
                  ) {
                    viewModel.toggleWeekday(day)
                  }
                }
              }
              Stepper(
                if (pattern.everyNWeeks == 1) "Every week"
                else "Every ${pattern.everyNWeeks} weeks",
                value = pattern.everyNWeeks,
                bounds = 1..12,
                onValueChange = viewModel::setEveryNWeeks,
              )
            }
            is CalendarPattern.MonthlyDay -> {
              val dayNum = (pattern.day as? DayOfMonth.Day)?.day ?: 1
              Stepper(
                "Day $dayNum of month",
                value = dayNum,
                bounds = 1..31,
                onValueChange = viewModel::setMonthlyDay,
              )
            }
            else -> Unit
          }
        }
      }

      // Non-jumpy schedule preview row
      VStack(
        alignment = HorizontalAlignment.leading,
        spacing = 4.0,
        modifier = Modifier.frame(minHeight = 44.0, alignment = Alignment.leading),
      ) {
        HStack {
          Text(
            state.preview.summary
              ?: if (state.preview.isLoading) "Calculating schedule…" else "Schedule preview",
            modifier =
              Modifier.font(Font.subheadline.bold())
                .opacity(if (state.preview.isLoading && state.preview.isStale) 0.45 else 1.0),
          )
          Spacer()
          if (state.preview.isLoading) {
            ProgressView()
          }
        }
        if (state.preview.upcomingDates.isNotEmpty()) {
          Text(
            "Next: ${state.preview.upcomingDates.joinToString(" · ")}",
            modifier =
              Modifier.font(Font.caption)
                .foregroundStyle(ShapeStyle.secondary)
                .opacity(if (state.preview.isLoading && state.preview.isStale) 0.45 else 1.0),
          )
        }
      }
    }

    if (!state.isNew) {
      Section {
        Toggle("Paused", isOn = state.paused, onIsOnChange = viewModel::setPaused)
      }

      Section("History") {
        if (state.historyEvents.isEmpty()) {
          Text(
            if (state.loadingEvents) "Loading history…" else "No activity yet.",
            modifier = Modifier.foregroundStyle(ShapeStyle.secondary),
          )
        } else {
          for (ev in state.historyEvents) key(ev.id) {
            val actor = ev.actorUserId?.let { state.userMap[it] ?: "Household member" } ?: "System"
            HStack {
              Text(
                DateFormatting.humanizeEvent(ev.kind, actor),
                modifier =
                  Modifier.font(Font.subheadline)
                    .foregroundStyle(if (ev.undoneAt != null) Color.secondary else Color.primary),
              )
              Spacer()
              Text(
                DateFormatting.formatRelativeTime(ev.occurredAt),
                modifier = Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
              )
            }
          }
        }
      }
    }
  }
}

@Composable
private fun SettingsIosSheet(
  settingsViewModel: SettingsViewModel,
  onDismiss: () -> Unit,
  onSignOut: () -> Unit,
) {
  val state by settingsViewModel.uiState.collectAsState()
  var showAddAway by remember { mutableStateOf(false) }
  var confirmSignOut by remember { mutableStateOf(false) }

  NavigationStack {
    Form(
      modifier =
        Modifier.navigationTitle("Settings")
          .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
          .toolbarItem(ToolbarItemPlacement.confirmationAction) {
            Button("Done", action = onDismiss)
          }
          .sheet(isPresented = showAddAway, onIsPresentedChange = { showAddAway = it }) {
            AddAwayIosSheet(
              settingsViewModel = settingsViewModel,
              onDismiss = { showAddAway = false },
            )
          }
          .alert(
            "Sign out",
            isPresented = confirmSignOut,
            onIsPresentedChange = { confirmSignOut = it },
            actions = {
              Button("Cancel", role = ButtonRole.cancel) {}
              Button("Sign out", role = ButtonRole.destructive, action = onSignOut)
            },
            message = {
              Text("This revokes this device's access token on your Horologia server.")
            },
          ),
    ) {
      Section("Account") {
        HStack {
          Text("Signed in")
          Spacer()
          Text(state.userDisplayName, modifier = Modifier.foregroundStyle(ShapeStyle.secondary))
        }
        HStack {
          Text("Household")
          Spacer()
          Text(state.householdName, modifier = Modifier.foregroundStyle(ShapeStyle.secondary))
        }
        HStack {
          Text("Time zone")
          Spacer()
          Text(state.timeZoneDisplay, modifier = Modifier.foregroundStyle(ShapeStyle.secondary))
        }
        HStack {
          Text("Server")
          Spacer()
          Text(state.serverHostDisplay, modifier = Modifier.foregroundStyle(ShapeStyle.secondary))
        }
        if (state.webSettingsUrl.isNotEmpty()) {
          Link("Manage household & members on web", destination = state.webSettingsUrl)
        }
      }

      Section("Away periods") {
        if (state.awayPeriods.isEmpty()) {
          Text("No trips scheduled.", modifier = Modifier.foregroundStyle(ShapeStyle.secondary))
        } else {
          for (period in state.awayPeriods) key(period.id) {
            VStack(
              alignment = HorizontalAlignment.leading,
              spacing = 2.0,
              modifier =
                Modifier.swipeActions(
                  content = {
                    Button(
                      "Delete",
                      systemImage = SFSymbol.trash,
                      role = ButtonRole.destructive,
                    ) {
                      settingsViewModel.deleteAwayPeriod(period.id)
                    }
                  },
                ),
            ) {
              Text(period.label, modifier = Modifier.font(Font.headline))
              Text(
                "${DateFormatting.formatPlainDate(period.startDate)} – ${DateFormatting.formatPlainDate(period.endDate)}",
                modifier = Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
              )
            }
          }
        }
        Button("Add away period", systemImage = SFSymbol.airplane) {
          settingsViewModel.resetAddAwayForm()
          showAddAway = true
        }
      }

      Section {
        Button("Sign out", role = ButtonRole.destructive) { confirmSignOut = true }
      }
    }
  }
}

@Composable
private fun AddAwayIosSheet(settingsViewModel: SettingsViewModel, onDismiss: () -> Unit) {
  val form by settingsViewModel.addAway.collectAsState()
  NavigationStack {
    Form(
      modifier =
        Modifier.navigationTitle("Add away period")
          .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
          .toolbarItem(ToolbarItemPlacement.cancellationAction) {
            Button("Cancel", action = onDismiss)
          }
          .toolbarItem(ToolbarItemPlacement.confirmationAction) {
            Button(
              if (form.isSaving) "Saving…" else "Save",
              modifier = Modifier.disabled(!form.canSave),
            ) {
              settingsViewModel.saveAwayPeriod(onSuccess = onDismiss)
            }
          },
    ) {
      Section("Trip") {
        TextField(
          "Label",
          text = form.label,
          prompt = "e.g., Weekend in Bend",
          onTextChange = settingsViewModel::setAwayLabel,
        )
        DatePicker(
          "Starts",
          selection = plainDateToEpochSeconds(form.startDate),
          displayedComponents = DatePickerComponents.date,
          onSelectionChange = { settingsViewModel.setAwayStartDate(epochSecondsToPlainDate(it)) },
        )
        DatePicker(
          "Ends",
          selection = plainDateToEpochSeconds(form.endDate),
          displayedComponents = DatePickerComponents.date,
          onSelectionChange = { settingsViewModel.setAwayEndDate(epochSecondsToPlainDate(it)) },
        )
      }
    }
  }
}

@Composable
private fun StewardIosView(
  state: StewardUiState,
  showHistory: Boolean,
  onShowHistoryChange: (Boolean) -> Unit,
  onSelectSession: (String) -> Unit,
  onNewConversation: () -> Unit,
  onDraftChange: (String) -> Unit,
  onSend: (String?) -> Unit,
  onCancelRun: () -> Unit,
  onApproveProposal: (String) -> Unit,
  onDismissProposal: (String) -> Unit,
  onRefresh: () -> Unit,
) {
  VStack(
    spacing = 0.0,
    modifier =
      Modifier.navigationTitle("Steward")
        .toolbarItem(ToolbarItemPlacement.topBarTrailing) {
          if (state.status?.enabled == true) {
            Button("History", systemImage = SFSymbol.clockArrowCirclepath) {
              onShowHistoryChange(true)
            }
            Button("New", systemImage = SFSymbol.squareAndPencil, action = onNewConversation)
          }
        }
        .sheet(isPresented = showHistory, onIsPresentedChange = onShowHistoryChange) {
          NavigationStack {
            List(
              modifier =
                Modifier.navigationTitle("Conversations")
                  .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
                  .toolbarItem(ToolbarItemPlacement.confirmationAction) {
                    Button("Done") { onShowHistoryChange(false) }
                  },
            ) {
              if (state.sessions.isEmpty()) {
                Text(
                  "No conversations yet.",
                  modifier = Modifier.foregroundStyle(ShapeStyle.secondary),
                )
              } else {
                for (s in state.sessions) key(s.id) {
                  Button(action = { onSelectSession(s.id) }) {
                    VStack(alignment = HorizontalAlignment.leading, spacing = 2.0) {
                      Text(s.title.ifBlank { "Conversation" })
                      Text(
                        "${s.messageCount} messages · ${DateFormatting.formatRelativeTime(s.updatedAt)}",
                        modifier =
                          Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
                      )
                    }
                  }
                }
              }
            }
          }
        },
  ) {
    when {
      state.isLoading -> {
        Spacer()
        ProgressView()
        Spacer()
      }
      state.errorMessage != null -> {
        Spacer()
        VStack(spacing = 8.0) {
          Text(state.errorMessage, modifier = Modifier.foregroundStyle(Color.red))
          Button("Try again", action = onRefresh)
        }
        Spacer()
      }
      state.status?.enabled == false -> {
        Spacer()
        VStack(spacing = 8.0, modifier = Modifier.padding()) {
          Image(systemName = SFSymbol.sparkles, modifier = Modifier.font(Font.largeTitle))
          Text("Steward is not enabled", modifier = Modifier.font(Font.headline))
          Text(
            "Configure an AI model on your Horologia server to use Steward.",
            modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
          )
        }
        Spacer()
      }
      else -> {
        if (!state.hasMessages) {
          ScrollView {
            VStack(
              alignment = HorizontalAlignment.leading,
              spacing = 12.0,
              modifier = Modifier.padding(),
            ) {
              Text("Ask Steward", modifier = Modifier.font(Font.title2.bold()))
              Text(
                "Plan schedules, adjust tasks, or review what's due.",
                modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
              )
              for (starter in STEWARD_STARTERS) key(starter) {
                Button(
                  starter,
                  modifier = Modifier.buttonStyle(PrimitiveButtonStyle.bordered),
                ) {
                  onSend(starter)
                }
              }
            }
          }
        } else {
          val session = state.session
          ScrollView {
            VStack(
              alignment = HorizontalAlignment.leading,
              spacing = 12.0,
              modifier = Modifier.padding(),
            ) {
              if (session != null) {
                for (msg in session.messages) key(msg.id) {
                  VStack(
                    alignment =
                      if (msg.role == "user") HorizontalAlignment.trailing
                      else HorizontalAlignment.leading,
                    spacing = 4.0,
                    modifier =
                      Modifier.frame(
                        maxWidth = Double.POSITIVE_INFINITY,
                        alignment =
                          if (msg.role == "user") Alignment.trailing else Alignment.leading,
                      ),
                  ) {
                    Text(
                      msg.content,
                      modifier =
                        Modifier.padding(12.0)
                          .background(
                            if (msg.role == "user") Color.accentColor.opacity(0.16)
                            else Color.secondary.opacity(0.12),
                          )
                          .cornerRadius(14.0),
                    )
                  }
                }

                if (session.running) {
                  HStack(spacing = 8.0) {
                    ProgressView()
                    Text(
                      session.activeRun?.toolCalls?.lastOrNull()?.let { "Running ${it.tool}…" }
                        ?: "Thinking…",
                      modifier =
                        Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
                    )
                  }
                }

                for (proposal in session.proposals) key(proposal.id) {
                  VStack(
                    alignment = HorizontalAlignment.leading,
                    spacing = 8.0,
                    modifier =
                      Modifier.padding(12.0)
                        .background(Color.secondary.opacity(0.12))
                        .cornerRadius(14.0),
                  ) {
                    HStack {
                      Text(proposal.title, modifier = Modifier.font(Font.headline))
                      Spacer()
                      Text(
                        DateFormatting.humanizeProposalStatus(proposal.status),
                        modifier =
                          Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
                      )
                    }
                    if (proposal.summary.isNotBlank()) {
                      Text(proposal.summary, modifier = Modifier.font(Font.subheadline))
                    }
                    if (proposal.status == AgentProposalStatus.PENDING) {
                      HStack(spacing = 8.0) {
                        Button(
                          "Approve",
                          modifier =
                            Modifier.buttonStyle(PrimitiveButtonStyle.borderedProminent)
                              .disabled(state.actingProposalId == proposal.id),
                        ) {
                          onApproveProposal(proposal.id)
                        }
                        Button(
                          "Dismiss",
                          modifier =
                            Modifier.buttonStyle(PrimitiveButtonStyle.bordered)
                              .disabled(state.actingProposalId == proposal.id),
                        ) {
                          onDismissProposal(proposal.id)
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }

        Divider()
        HStack(
          spacing = 8.0,
          modifier =
            Modifier.padding(EdgeInsets(top = 8.0, leading = 12.0, bottom = 8.0, trailing = 12.0)),
        ) {
          TextField(
            "Message Steward…",
            text = state.draft,
            onTextChange = onDraftChange,
            modifier = Modifier.textFieldStyle(TextFieldStyle.roundedBorder),
          )
          if (state.isRunning) {
            Button("Stop", systemImage = SFSymbol.stopCircleFill, action = onCancelRun)
          } else {
            Button(
              "Send",
              systemImage = SFSymbol.arrowUpCircleFill,
              modifier = Modifier.disabled(state.draft.isBlank() || state.isSending),
            ) {
              onSend(null)
            }
          }
        }
      }
    }
  }
}

private fun plainDateToEpochSeconds(raw: String): Double {
  val date = runCatching { LocalDate.parse(raw) }.getOrElse { DateFormatting.todayLocalDate() }
  return date.atStartOfDayIn(TimeZone.currentSystemDefault()).epochSeconds.toDouble()
}

private fun epochSecondsToPlainDate(seconds: Double): String =
  kotlin.time.Instant.fromEpochSeconds(seconds.toLong())
    .toLocalDateTime(TimeZone.currentSystemDefault())
    .date
    .toString()
