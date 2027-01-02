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
import dev.sargunv.horologia.shared.viewmodel.*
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
      preferences = IosAppPreferences(),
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

  ZStack(alignment = Alignment.top) {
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
private fun SignInIosView(appViewModel: AppViewModel) {
  val auth by appViewModel.auth.collectAsState()
  var authTrigger by remember { mutableStateOf(0) }
  var pendingUrl by remember { mutableStateOf("") }

  fun beginSignIn() {
    val pending = appViewModel.beginOidcSignIn(auth.serverUrl)
    if (pending != null) {
      pendingUrl = pending.loginUrl
      authTrigger++
    }
  }

  NavigationStack {
    Form(
      modifier =
        Modifier.navigationTitle("Horologia")
          .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
          .scrollDismissesKeyboard(ScrollDismissesKeyboardMode.interactively),
    ) {
      Section {
        VStack(
          spacing = 8.0,
          modifier =
            Modifier.frame(maxWidth = Double.POSITIVE_INFINITY)
              .padding(Edge.Set.vertical, 12.0)
              .listRowBackground { ColorView(Color.clear) },
        ) {
          Image(
            systemName = SFSymbol.clock,
            modifier =
              Modifier.font(Font.largeTitle)
                .symbolRenderingMode(SymbolRenderingMode.hierarchical)
                .foregroundStyle(Color.accentColor),
          )
          Text("Horologia", modifier = Modifier.font(Font.title.bold()))
          Text(
            "Household task cadence",
            modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
          )
        }
      }

      Section("Server") {
        TextField(
          "Server URL",
          text = auth.serverUrl,
          prompt = "https://horologia.example.com",
          onTextChange = appViewModel::updateServerUrlInput,
          modifier =
            Modifier.keyboardType(KeyboardType.Url)
              .textContentType(TextContentType.Url)
              .textInputAutocapitalization(TextInputAutocapitalization.never)
              .autocorrectionDisabled(true)
              .submitLabel(SubmitLabel.go),
        )
      }

      Section {
        Button(
          action = { beginSignIn() },
          modifier =
            Modifier.frame(maxWidth = Double.POSITIVE_INFINITY)
              .buttonStyle(PrimitiveButtonStyle.borderedProminent)
              .controlSize(ControlSize.large)
              .disabled(auth.signingIn || auth.serverUrl.isBlank())
              .webAuthenticationSession(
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
              }
              .listRowBackground { ColorView(Color.clear) }
              .listRowInsets(EdgeInsets(top = 0.0, leading = 0.0, bottom = 0.0, trailing = 0.0)),
        ) {
          Text(
            auth.probedStatus?.oidcLabel?.let { "Sign in with $it" } ?: "Sign in",
            modifier = Modifier.frame(maxWidth = Double.POSITIVE_INFINITY),
          )
        }
      }

      Section {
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
            Label(
              "Connected · ${status.oidcLabel}",
              systemImage = SFSymbol.checkmarkCircleFill,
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
    remember(appViewModel) {
      SettingsViewModel(
        appViewModel.repository,
        appViewModel.auth,
        appViewModel.stewardEnabled,
        appViewModel::setStewardEnabled,
      )
    }
  val stewardViewModel = remember(appViewModel) { StewardViewModel(appViewModel.repository) }

  var activeTab by remember { mutableStateOf(IosTab.TODAY) }
  var todayPath by remember { mutableStateOf(listOf<IosRoute>()) }
  var upcomingPath by remember { mutableStateOf(listOf<IosRoute>()) }
  var areasPath by remember { mutableStateOf(listOf<IosRoute>()) }
  var newTaskAreaId by remember { mutableStateOf<String?>(null) }
  var showNewTask by remember { mutableStateOf(false) }
  var showNewArea by remember { mutableStateOf(false) }
  var showSettings by remember { mutableStateOf(false) }
  var showStewardHistory by remember { mutableStateOf(false) }
  val stewardEnabled by appViewModel.stewardEnabled.collectAsState()

  LaunchedEffect(stewardEnabled) {
    if (!stewardEnabled && activeTab == IosTab.STEWARD) activeTab = IosTab.TODAY
  }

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
        .sheet(isPresented = showNewArea, onIsPresentedChange = { showNewArea = it }) {
          NewAreaIosSheet(
            areasViewModel = areasViewModel,
            onDismiss = { showNewArea = false },
            onCreated = { area ->
              showNewArea = false
              activeTab = IosTab.AREAS
              areasPath = listOf(IosRoute.AreaDetail(area.id))
            },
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
          onTaskAction = todayViewModel::perform,
          toolbarItems =
            listOf(
              {
                Button("New task", systemImage = SFSymbol.plus) {
                  newTaskAreaId = null
                  showNewTask = true
                }
              },
              { Button("Settings", systemImage = SFSymbol.gearshape) { showSettings = true } },
            ),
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
          onTaskAction = upcomingViewModel::perform,
          toolbarItems =
            listOf(
              {
                Button("New task", systemImage = SFSymbol.plus) {
                  newTaskAreaId = null
                  showNewTask = true
                }
              },
            ),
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
          onAddArea = {
            areasViewModel.resetNewAreaForm()
            showNewArea = true
          },
        )
      }
    }

    // Steward tab
    if (stewardEnabled)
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
        onTaskAction = areasViewModel::perform,
        toolbarItems =
          listOf(
            {
              Button("Add task", systemImage = SFSymbol.plus) { onAddTaskInArea(route.areaId) }
            },
          ),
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
  onTaskAction: (TaskWithProjection, TaskAction) -> Unit,
  /** One trailing `ToolbarItem` per entry; a single item renders only its first child. */
  toolbarItems: List<@Composable () -> Unit>,
) {
  val (doneSections, openSections) =
    sections.filter { it.items.isNotEmpty() }.partition { it.isDone }
  val hasItems = openSections.isNotEmpty()
  // Finished work follows the open work, or the empty state once everything is done.
  val shownSections = if (isLoading) emptyList() else openSections + doneSections

  List(
    modifier =
      Modifier.navigationTitle(title)
        .scrollDismissesKeyboard(ScrollDismissesKeyboardMode.interactively)
        .let { base ->
          toolbarItems.fold(base) { m, item ->
            m.toolbarItem(ToolbarItemPlacement.topBarTrailing) { item() }
          }
        }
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
          modifier =
            Modifier.pickerStyle(PickerStyle.segmented)
              .listRowBackground { ColorView(Color.clear) }
              .listRowInsets(EdgeInsets(top = 0.0, leading = 0.0, bottom = 0.0, trailing = 0.0)),
        ) {
          for (opt in filterOptions) key(opt) {
            Text(filterLabel(opt), modifier = Modifier.tag(opt))
          }
        }
      }
    }

    if (activeAway != null) {
      Section {
        Button(
          action = { onPressAway?.invoke() },
          modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
        ) {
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
            Spacer()
            Image(
              systemName = SFSymbol.chevronRight,
              modifier = Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
            )
          }
        }
      }
    }

    when {
      isLoading -> {
        Section { IosLoadingRow() }
      }
      errorMessage != null && !hasItems -> {
        Section {
          IosErrorState(
            title = "Could not reach Horologia",
            message = errorMessage,
            onRetry = onRefresh,
            modifier =
              Modifier.padding(Edge.Set.vertical, 24.0).listRowBackground {
                ColorView(Color.clear)
              },
          )
        }
      }
      !hasItems -> {
        Section {
          IosEmptyState(
            title = emptyTitle,
            description = emptyDescription,
            symbol = emptySymbol,
            modifier =
              Modifier.padding(Edge.Set.vertical, 32.0).listRowBackground {
                ColorView(Color.clear)
              },
          )
        }
      }
    }

    for (section in shownSections) key(section.key) {
      var expanded by remember { mutableStateOf(false) }
      Section(
        content = {
          for (item in section.visibleItems(expanded)) key(item.id) {
            IosTaskRow(
              item = item,
              section = section,
              subtitle =
                buildTaskSubtitle(item, areaMap, userMap, done = section.showsAsDone(item)),
              isCompleting = completingTaskId == item.id,
              onOpen = { onOpenTask(item.id) },
              onAction = { action -> onTaskAction(item, action) },
            )
          }
          if (section.canCollapse) {
            Button(if (expanded) "Show less" else "Show all") { expanded = !expanded }
          }
        },
        header = {
          HStack {
            Text(
              section.title,
              modifier = Modifier.foregroundStyle(iosSectionColor(section.tone)),
            )
            Spacer()
            Text(section.items.size.toString(), modifier = Modifier.monospacedDigit())
          }
        },
      )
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
  onAction: (TaskAction) -> Unit,
) {
  val done = section.showsAsDone(item)
  // While a tap is being saved, show the state it leads to.
  val checked = done != isCompleting
  // A done row only offers to take it back; the other actions are about the next time.
  val actions = if (done) TaskAvailableActions() else availableActionsFor(item)
  val toggle = if (done) TaskAction.MarkNotDone else TaskAction.Complete()
  val bucket = item.projection.bucket
  val circleColor =
    when {
      done && checked -> Color.green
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
            if (done) {
              Button("Not done", systemImage = SFSymbol.arrowUturnBackward) { onAction(toggle) }
            } else if (actions.canComplete) {
              Button(
                "Done",
                systemImage = SFSymbol.checkmarkCircle,
                modifier = Modifier.tint(Color.green),
              ) {
                onAction(toggle)
              }
            }
          },
        )
        .swipeActions(
          edge = HorizontalEdge.trailing,
          allowsFullSwipe = false,
          content = {
            if (actions.canSkip) {
              Button(
                "Skip",
                systemImage = SFSymbol.forwardEnd,
                modifier = Modifier.tint(Color.orange),
              ) {
                onAction(TaskAction.Skip)
              }
            }
            if (actions.canSnooze) {
              Button(
                "Tomorrow",
                systemImage = SFSymbol.clock,
                modifier = Modifier.tint(Color.indigo),
              ) {
                onAction(TaskAction.snoozeTomorrow())
              }
            }
            if (actions.canResume) {
              Button(
                "Resume",
                systemImage = SFSymbol.play,
                modifier = Modifier.tint(Color.indigo),
              ) {
                onAction(TaskAction.Resume)
              }
            }
            if (actions.canDoToday) {
              Button(
                "Do today",
                systemImage = SFSymbol.sunMax,
                modifier = Modifier.tint(Color.orange),
              ) {
                onAction(TaskAction.DoToday)
              }
            }
          },
        )
        .contextMenu { IosTaskContextMenuItems(actions = actions, onAction = onAction) },
  ) {
    Button(
      action = { onAction(toggle) },
      modifier =
        Modifier.buttonStyle(PrimitiveButtonStyle.plain)
          .disabled(isCompleting)
          .accessibilityLabel(
            if (done) "Mark ${item.title} not done" else "Complete ${item.title}",
          ),
    ) {
      Image(
        systemName = if (checked) SFSymbol.checkmarkCircleFill else SFSymbol.circle,
        modifier = Modifier.font(Font.title3).foregroundStyle(circleColor),
      )
    }

    Button(
      action = onOpen,
      modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
    ) {
      HStack(spacing = 8.0, modifier = Modifier.contentShape(Rectangle())) {
        VStack(alignment = HorizontalAlignment.leading, spacing = 2.0) {
          Text(
            item.title,
            modifier =
              // Text styles must come first: the renderer drops them after a View modifier.
              Modifier.strikethrough(done)
                .lineLimit(1)
                .foregroundStyle(if (item.paused || done) Color.secondary else Color.primary),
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
        if (done) {
          item.projection.lastCompletedAt?.let {
            Text(
              DateFormatting.formatRelativeTime(it),
              modifier =
                Modifier.font(Font.caption).monospacedDigit().foregroundStyle(ShapeStyle.secondary),
            )
          }
        } else if (!hideReason) {
          Text(
            item.projection.reason,
            modifier = Modifier.font(Font.caption).monospacedDigit().foregroundStyle(reasonColor),
          )
        }
        if (!done && item.projection.openOccurrenceCount > 1) {
          Text(
            "×${item.projection.openOccurrenceCount}",
            modifier =
              Modifier.font(Font.caption2.bold())
                .monospacedDigit()
                .foregroundStyle(Color.red)
                .padding(EdgeInsets(top = 2.0, leading = 6.0, bottom = 2.0, trailing = 6.0))
                .background(Color.red.opacity(0.14))
                .clipShape(Capsule()),
          )
        }
        Image(
          systemName = SFSymbol.chevronRight,
          modifier = Modifier.font(Font.caption2).foregroundStyle(ShapeStyle.secondary),
        )
      }
    }
  }
}

@Composable
private fun AreasIosListView(
  state: AreasUiState,
  onRefresh: () -> Unit,
  onOpenArea: (String) -> Unit,
  onAddArea: () -> Unit,
) {
  List(
    modifier =
      Modifier.navigationTitle("Areas")
        .toolbarItem(ToolbarItemPlacement.topBarTrailing) {
          Button("New area", systemImage = SFSymbol.plus, action = onAddArea)
        }
        .refreshable { onRefresh() },
  ) {
    if (state.isLoading) {
      Section { IosLoadingRow() }
    } else if (state.areas.isEmpty()) {
      Section {
        IosEmptyState(
          title = "No areas yet",
          description = "Group tasks by room or domain like Kitchen, Patio, or Car.",
          symbol = SFSymbol.squareGrid2x2,
          modifier =
            Modifier.padding(Edge.Set.vertical, 32.0).listRowBackground { ColorView(Color.clear) },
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
        val taskWord = if (area.taskCount == 1) "task" else "tasks"
        val countLine =
          if (area.anytimeCount > 0) {
            "${area.taskCount} $taskWord, ${area.anytimeCount} anytime"
          } else {
            "${area.taskCount} $taskWord"
          }
        Button(
          action = { onOpenArea(area.id) },
          modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
        ) {
          HStack(spacing = 12.0, modifier = Modifier.contentShape(Rectangle())) {
            IosStatusDot(color = statusColor, size = 10.0)
            VStack(alignment = HorizontalAlignment.leading, spacing = 2.0) {
              Text(area.name, modifier = Modifier.font(Font.headline))
              Text(
                countLine,
                modifier = Modifier.font(Font.caption).foregroundStyle(ShapeStyle.secondary),
              )
            }
            Spacer()
            Text(
              statusLabel,
              modifier = Modifier.font(Font.caption).monospacedDigit().foregroundStyle(statusColor),
            )
            Image(
              systemName = SFSymbol.chevronRight,
              modifier = Modifier.font(Font.caption2).foregroundStyle(ShapeStyle.secondary),
            )
          }
        }
      }
    }
  }
}

@Composable
private fun NewAreaIosSheet(
  areasViewModel: AreasViewModel,
  onDismiss: () -> Unit,
  onCreated: (Area) -> Unit,
) {
  val form by areasViewModel.newArea.collectAsState()
  NavigationStack {
    Form(
      modifier =
        Modifier.navigationTitle("New area")
          .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
          .interactiveDismissDisabled(form.isSaving)
          .toolbarItem(ToolbarItemPlacement.cancellationAction) {
            Button("Cancel", action = onDismiss, modifier = Modifier.disabled(form.isSaving))
          }
          .toolbarItem(ToolbarItemPlacement.confirmationAction) {
            Button(
              if (form.isSaving) "Adding…" else "Add",
              modifier = Modifier.disabled(!form.canSave),
            ) {
              areasViewModel.createArea(onSuccess = onCreated)
            }
          },
    ) {
      Section {
        TextField(
          "Name",
          text = form.name,
          prompt = "Kitchen, Yard, Admin…",
          onTextChange = areasViewModel::setNewAreaName,
        )
        form.errorMessage?.let { Text(it, modifier = Modifier.foregroundStyle(Color.red)) }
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
  var confirmDelete by remember { mutableStateOf(false) }
  var datePurpose by remember { mutableStateOf<IosTaskDatePurpose?>(null) }
  val perform: (TaskAction) -> Unit = { action ->
    viewModel.perform(action, onSuccess = { if (action.closesDetail) onPop() })
  }

  if (state.taskNotFound) {
    IosEmptyState(
      title = "Task not found",
      description = "This task may have been deleted.",
      symbol = SFSymbol.exclamationmarkTriangle,
    )
    return
  }

  TaskEditorIosForm(
    state = state,
    viewModel = viewModel,
    onAction = perform,
    onPickDate = { datePurpose = it },
    modifier =
      Modifier.navigationTitle("")
        .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
        .let { base ->
          if (!state.isDirty) return@let base
          base.toolbarItem(ToolbarItemPlacement.topBarTrailing) {
            Button(
              if (state.isSaving) "Saving…" else "Save",
              modifier = Modifier.disabled(state.title.isBlank() || state.isSaving),
            ) {
              viewModel.save(onSuccess = {})
            }
          }
        }
        .toolbarItem(ToolbarItemPlacement.topBarTrailing) {
          Menu("More", systemImage = SFSymbol.ellipsisCircle) {
            IosTaskManageItems(actions = state.availableActions, onAction = perform)
            if (state.availableActions.hasManageActions) Divider()
            Button("Delete task", systemImage = SFSymbol.trash, role = ButtonRole.destructive) {
              confirmDelete = true
            }
          }
        }
        .alert(
          "Delete task?",
          isPresented = confirmDelete,
          onIsPresentedChange = { confirmDelete = it },
          actions = {
            Button("Cancel", role = ButtonRole.cancel) {}
            Button("Delete", role = ButtonRole.destructive) { perform(TaskAction.Delete) }
          },
          message = {
            Text("\"${state.title}\" and its history will be removed. This can't be undone.")
          },
        )
        .sheet(
          isPresented = datePurpose != null,
          onIsPresentedChange = { if (!it) datePurpose = null },
        ) {
          datePurpose?.let { purpose ->
            IosTaskDateSheet(
              purpose = purpose,
              onCancel = { datePurpose = null },
              onPick = { date ->
                datePurpose = null
                perform(
                  when (purpose) {
                    IosTaskDatePurpose.DONE -> TaskAction.Complete(doneOn = date)
                    IosTaskDatePurpose.SNOOZE -> TaskAction.snoozeUntil(date)
                  },
                )
              },
            )
          }
        },
  )
}

/** Picks when a task was done (today or earlier) or when a snooze ends (tomorrow or later). */
@Composable
private fun IosTaskDateSheet(
  purpose: IosTaskDatePurpose,
  onCancel: () -> Unit,
  onPick: (plainDate: String) -> Unit,
) {
  val done = purpose == IosTaskDatePurpose.DONE
  val today = DateFormatting.todayLocalDateString()
  var selected by remember { mutableStateOf(DateFormatting.addDaysPlainDate(if (done) -1 else 1)) }
  val valid = if (done) selected <= today else selected > today
  NavigationStack {
    Form(
      modifier =
        Modifier.navigationTitle(if (done) "When was it done?" else "Snooze until")
          .toolbarTitleDisplayMode(ToolbarTitleDisplayMode.inline)
          .toolbarItem(ToolbarItemPlacement.cancellationAction) {
            Button("Cancel", action = onCancel)
          }
          .toolbarItem(ToolbarItemPlacement.confirmationAction) {
            Button(if (done) "Mark done" else "Snooze", modifier = Modifier.disabled(!valid)) {
              onPick(selected)
            }
          },
    ) {
      DatePicker(
        if (done) "Done on" else "Until",
        selection = plainDateToEpochSeconds(selected),
        displayedComponents = DatePickerComponents.date,
        onSelectionChange = { selected = epochSecondsToPlainDate(it) },
        modifier = Modifier.datePickerStyle(DatePickerStyle.graphical),
      )
      if (!valid) {
        Text(
          if (done) "Pick today or an earlier day." else "Pick a day after today.",
          modifier = Modifier.font(Font.footnote).foregroundStyle(Color.red),
        )
      }
    }
  }
}

@Composable
private fun TaskEditorIosForm(
  state: TaskEditorUiState,
  viewModel: TaskEditorViewModel,
  modifier: Modifier,
  onAction: (TaskAction) -> Unit = {},
  onPickDate: (IosTaskDatePurpose) -> Unit = {},
) {
  Form(
    modifier = modifier.scrollDismissesKeyboard(ScrollDismissesKeyboardMode.interactively),
  ) {
    // What it is, where it stands, and what you can do about it — then the details.
    Section {
      TextField(
        "Title",
        text = state.title,
        prompt = "e.g., Water patio herbs",
        onTextChange = viewModel::setTitle,
        modifier = Modifier.font(Font.title3.bold()),
      )
      if (!state.isNew) {
        VStack(
          alignment = HorizontalAlignment.leading,
          spacing = 12.0,
          modifier =
            Modifier.frame(maxWidth = Double.POSITIVE_INFINITY, alignment = Alignment.leading)
              .padding(Edge.Set.vertical, 4.0),
        ) {
          state.statusDisplay?.let { status ->
            IosStatusDotRow(label = status.label, tone = status.tone)
          }
          IosTaskDetailActionBar(
            actions = state.availableActions,
            acting = state.isActing,
            onAction = onAction,
            onPickDate = onPickDate,
          )
        }
      }
    }

    Section("Details") {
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
        for (opt in ScheduleMode.pickable) key(opt) {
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
              IosWeekdayPicker(
                selectedDays = pattern.weekdays.toSet(),
                onToggle = viewModel::toggleWeekday,
              )
              Stepper(
                if (pattern.everyNWeeks == 1) "Every week"
                else "Every ${pattern.everyNWeeks} weeks",
                value = pattern.everyNWeeks,
                bounds = 1..12,
                onValueChange = viewModel::setEveryNWeeks,
              )
            }
            is CalendarPattern.MonthlyDay -> {
              val day = pattern.day
              if (day is DayOfMonth.Day) {
                Stepper(
                  "Day ${day.day} of month",
                  value = day.day,
                  bounds = 1..31,
                  onValueChange = viewModel::setMonthlyDay,
                )
              } else {
                IosCustomScheduleNote()
              }
            }
            else -> IosCustomScheduleNote()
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
                .monospacedDigit()
                .foregroundStyle(ShapeStyle.secondary)
                .opacity(if (state.preview.isLoading && state.preview.isStale) 0.45 else 1.0),
          )
        }
      }
    }

    if (!state.isNew) {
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
                    .strikethrough(ev.undoneAt != null)
                    .foregroundStyle(if (ev.undoneAt != null) Color.secondary else Color.primary),
              )
              Spacer()
              Text(
                DateFormatting.formatRelativeTime(ev.occurredAt),
                modifier =
                  Modifier.font(Font.caption)
                    .monospacedDigit()
                    .foregroundStyle(ShapeStyle.secondary),
              )
              if (ev.canUndo) {
                // Without an explicit style, a Form makes the whole row the button.
                Button(
                  "Undo",
                  modifier =
                    Modifier.buttonStyle(PrimitiveButtonStyle.borderless)
                      .font(Font.subheadline)
                      .disabled(state.isActing),
                ) {
                  viewModel.undoEvent(ev)
                }
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun IosCustomScheduleNote() {
  Text(
    "This schedule uses options the app can't edit yet. Edit it on the web, or pick a mode " +
      "above to replace it.",
    modifier = Modifier.font(Font.footnote).foregroundStyle(ShapeStyle.secondary),
  )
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
        IosKeyValueRow("Signed in", state.userDisplayName)
        IosKeyValueRow("Household", state.householdName)
        IosKeyValueRow("Time zone", state.timeZoneDisplay)
        IosKeyValueRow("Server", state.serverHostDisplay)
        if (state.webSettingsUrl.isNotEmpty()) {
          // Not Link(title, destination): ComposeSwiftUI 1.0.0 overwrites that view's renderer with
          // List(selection:) on iOS, so it draws an empty row. The label overload renders fine.
          Link(destination = state.webSettingsUrl) { Text("Manage household & members on web") }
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

      Section(
        content = {
          Toggle(
            "Show Steward",
            isOn = state.stewardEnabled,
            onIsOnChange = settingsViewModel::setStewardEnabled,
          )
        },
        header = { Text("Features") },
        footer = {
          Text("Hides the Steward tab on this device. Your server's Steward is unaffected.")
        },
      )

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
          .scrollDismissesKeyboard(ScrollDismissesKeyboardMode.interactively)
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
        .let { base ->
          if (state.status?.enabled != true) return@let base
          base
            .toolbarItem(ToolbarItemPlacement.topBarTrailing) {
              Button("History", systemImage = SFSymbol.clockArrowCirclepath) {
                onShowHistoryChange(true)
              }
            }
            .toolbarItem(ToolbarItemPlacement.topBarTrailing) {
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
                Section {
                  IosEmptyState(
                    title = "No conversations yet",
                    description = "Start a conversation with Steward to see history here.",
                    symbol = SFSymbol.sparkles,
                    modifier =
                      Modifier.padding(Edge.Set.vertical, 24.0).listRowBackground {
                        ColorView(Color.clear)
                      },
                  )
                }
              } else {
                for (s in state.sessions) key(s.id) {
                  Button(
                    action = { onSelectSession(s.id) },
                    modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
                  ) {
                    VStack(
                      alignment = HorizontalAlignment.leading,
                      spacing = 2.0,
                      modifier =
                        Modifier.frame(
                            maxWidth = Double.POSITIVE_INFINITY,
                            alignment = Alignment.leading,
                          )
                          .contentShape(Rectangle()),
                    ) {
                      Text(
                        s.title.ifBlank { "Conversation" },
                        modifier =
                          Modifier.font(
                            if (s.id == state.selectedSessionId) Font.headline else Font.body,
                          ),
                      )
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
        IosErrorState(
          title = "Could not load Steward",
          message = state.errorMessage,
          onRetry = onRefresh,
        )
      }
      state.status?.enabled == false -> {
        IosEmptyState(
          title = "Steward is not enabled",
          description = "Configure an AI model on your Horologia server to use Steward.",
          symbol = SFSymbol.sparkles,
        )
      }
      else -> {
        if (!state.hasMessages) {
          ScrollView(
            modifier = Modifier.scrollDismissesKeyboard(ScrollDismissesKeyboardMode.interactively),
          ) {
            VStack(
              alignment = HorizontalAlignment.leading,
              spacing = 12.0,
              modifier = Modifier.padding(),
            ) {
              Image(
                systemName = SFSymbol.sparkles,
                modifier =
                  Modifier.font(Font.largeTitle)
                    .symbolRenderingMode(SymbolRenderingMode.hierarchical)
                    .foregroundStyle(Color.accentColor),
              )
              Text("Ask Steward", modifier = Modifier.font(Font.title2.bold()))
              Text(
                "Plan schedules, adjust tasks, or review what's due.",
                modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
              )
              for (starter in STEWARD_STARTERS) key(starter) {
                Button(
                  action = { onSend(starter) },
                  modifier =
                    Modifier.buttonStyle(PrimitiveButtonStyle.bordered)
                      .controlSize(ControlSize.regular),
                ) {
                  Text(
                    starter,
                    modifier =
                      Modifier.frame(
                        maxWidth = Double.POSITIVE_INFINITY,
                        alignment = Alignment.leading,
                      ),
                  )
                }
              }
            }
          }
        } else {
          val session = state.session
          ScrollView(
            modifier = Modifier.scrollDismissesKeyboard(ScrollDismissesKeyboardMode.interactively),
          ) {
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
                          .cornerRadius(16.0),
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
                      Modifier.padding(14.0)
                        .background(Color.secondary.opacity(0.12))
                        .cornerRadius(16.0),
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
            modifier =
              Modifier.textFieldStyle(TextFieldStyle.roundedBorder).submitLabel(SubmitLabel.send),
          )
          if (state.isRunning) {
            Button(
              "Stop",
              systemImage = SFSymbol.stopCircleFill,
              modifier =
                Modifier.labelStyle(LabelStyle.iconOnly)
                  .font(Font.title2)
                  .foregroundStyle(Color.red),
              action = onCancelRun,
            )
          } else {
            Button(
              "Send",
              systemImage = SFSymbol.arrowUpCircleFill,
              modifier =
                Modifier.labelStyle(LabelStyle.iconOnly)
                  .font(Font.title2)
                  .disabled(state.draft.isBlank() || state.isSending),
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
