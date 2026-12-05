@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AddComment
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.WbSunny
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.GridView
import androidx.compose.material.icons.rounded.WbSunny
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.ui.NavDisplay
import dev.sargunv.horologia.shared.viewmodel.AppViewModel
import dev.sargunv.horologia.shared.viewmodel.AreasViewModel
import dev.sargunv.horologia.shared.viewmodel.ScopeFilter
import dev.sargunv.horologia.shared.viewmodel.SettingsViewModel
import dev.sargunv.horologia.shared.viewmodel.StewardViewModel
import dev.sargunv.horologia.shared.viewmodel.TodayViewModel
import dev.sargunv.horologia.shared.viewmodel.UpcomingMode
import dev.sargunv.horologia.shared.viewmodel.UpcomingViewModel
import dev.sargunv.horologia.ui.screens.AddAwayScreen
import dev.sargunv.horologia.ui.screens.AreaDetailScreen
import dev.sargunv.horologia.ui.screens.AreasTabContent
import dev.sargunv.horologia.ui.screens.SettingsScreen
import dev.sargunv.horologia.ui.screens.SignInScreen
import dev.sargunv.horologia.ui.screens.StewardTabContent
import dev.sargunv.horologia.ui.screens.TaskEditorScreen
import dev.sargunv.horologia.ui.screens.TaskFilterConfig
import dev.sargunv.horologia.ui.screens.TaskListContent
import kotlinx.coroutines.flow.MutableStateFlow

private enum class MainTab(
  val label: String,
  val selectedIcon: ImageVector,
  val unselectedIcon: ImageVector,
) {
  TODAY("Today", Icons.Rounded.WbSunny, Icons.Outlined.WbSunny),
  UPCOMING("Upcoming", Icons.Rounded.CalendarMonth, Icons.Outlined.CalendarMonth),
  AREAS("Areas", Icons.Rounded.GridView, Icons.Outlined.GridView),
  STEWARD("Steward", Icons.Rounded.AutoAwesome, Icons.Outlined.AutoAwesome),
}

private sealed interface AppRoute {
  data object Tabs : AppRoute

  data class AreaDetail(val areaId: String) : AppRoute

  data class TaskDetail(val taskId: String) : AppRoute

  data class NewTask(val areaId: String? = null) : AppRoute

  data object Settings : AppRoute

  data object AddAway : AppRoute
}

@Composable
fun HorologiaAppRoot(appViewModel: AppViewModel) {
  val auth by appViewModel.auth.collectAsState()
  val toast by appViewModel.toast.collectAsState()
  val pendingDeepLinkTaskId by appViewModel.pendingDeepLinkTaskId.collectAsState()

  val snackbarHostState = remember { SnackbarHostState() }

  LaunchedEffect(toast?.id) {
    val current = toast ?: return@LaunchedEffect
    val result =
      snackbarHostState.showSnackbar(
        message = current.title,
        actionLabel = current.actionLabel,
        duration =
          if (current.actionLabel != null) SnackbarDuration.Long else SnackbarDuration.Short,
      )
    if (result == SnackbarResult.ActionPerformed) {
      current.onAction?.invoke()
    }
    appViewModel.dismissToast(current.id)
  }

  Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
    when {
      auth.hydrating -> {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
          LoadingIndicator()
        }
      }
      !auth.isAuthenticated -> {
        SignInScreen(appViewModel = appViewModel)
      }
      else -> {
        AuthenticatedApp(
          appViewModel = appViewModel,
          snackbarHostState = snackbarHostState,
          pendingDeepLinkTaskId = pendingDeepLinkTaskId,
        )
      }
    }
  }
}

@Composable
private fun AuthenticatedApp(
  appViewModel: AppViewModel,
  snackbarHostState: SnackbarHostState,
  pendingDeepLinkTaskId: String?,
) {
  val auth by appViewModel.auth.collectAsState()
  val currentUserIdFlow = remember { MutableStateFlow(auth.user?.id) }
  LaunchedEffect(auth.user?.id) { currentUserIdFlow.value = auth.user?.id }

  val todayViewModel =
    remember(appViewModel) { TodayViewModel(appViewModel.repository, currentUserIdFlow) }
  val upcomingViewModel = remember(appViewModel) { UpcomingViewModel(appViewModel.repository) }
  val areasViewModel = remember(appViewModel) { AreasViewModel(appViewModel.repository) }
  val settingsViewModel =
    remember(appViewModel) { SettingsViewModel(appViewModel.repository, appViewModel.auth) }
  val stewardViewModel = remember(appViewModel) { StewardViewModel(appViewModel.repository) }

  val backStack = remember { mutableStateListOf<AppRoute>(AppRoute.Tabs) }
  var activeTab by rememberSaveable { mutableStateOf(MainTab.TODAY) }
  var stewardHistoryOpen by remember { mutableStateOf(false) }

  LaunchedEffect(pendingDeepLinkTaskId) {
    val taskId = pendingDeepLinkTaskId ?: return@LaunchedEffect
    appViewModel.consumeDeepLinkTask()
    if (backStack.lastOrNull() != AppRoute.TaskDetail(taskId)) {
      backStack.add(AppRoute.TaskDetail(taskId))
    }
  }

  fun popBack() {
    if (backStack.size > 1) {
      backStack.removeAt(backStack.lastIndex)
    }
  }

  // Navigation 3 NavDisplay provides built-in Android predictive back across every pushed route.
  NavDisplay(
    backStack = backStack,
    onBack = { popBack() },
    transitionSpec = {
      ContentTransform(
        targetContentEnter =
          slideInHorizontally(initialOffsetX = { it / 4 }, animationSpec = tween(260)) +
            fadeIn(tween(220)),
        initialContentExit =
          slideOutHorizontally(targetOffsetX = { -it / 8 }, animationSpec = tween(260)) +
            fadeOut(tween(160)),
      )
    },
    popTransitionSpec = {
      ContentTransform(
        targetContentEnter =
          slideInHorizontally(initialOffsetX = { -it / 8 }, animationSpec = tween(240)) +
            fadeIn(tween(200)),
        initialContentExit =
          slideOutHorizontally(targetOffsetX = { it / 4 }, animationSpec = tween(240)) +
            fadeOut(tween(180)),
      )
    },
    predictivePopTransitionSpec = {
      ContentTransform(
        targetContentEnter = fadeIn(tween(220)) + scaleIn(initialScale = 0.94f),
        initialContentExit = fadeOut(tween(220)) + scaleOut(targetScale = 0.92f),
      )
    },
    entryProvider = { route ->
      when (route) {
        is AppRoute.Tabs ->
          NavEntry(route) {
            MainTabsScaffold(
              activeTab = activeTab,
              onSelectTab = { activeTab = it },
              snackbarHostState = snackbarHostState,
              todayViewModel = todayViewModel,
              upcomingViewModel = upcomingViewModel,
              areasViewModel = areasViewModel,
              stewardViewModel = stewardViewModel,
              stewardHistoryOpen = stewardHistoryOpen,
              onStewardHistoryOpenChange = { stewardHistoryOpen = it },
              onOpenTask = { id -> backStack.add(AppRoute.TaskDetail(id)) },
              onOpenNewTask = { backStack.add(AppRoute.NewTask()) },
              onOpenArea = { id -> backStack.add(AppRoute.AreaDetail(id)) },
              onOpenSettings = { backStack.add(AppRoute.Settings) },
            )
          }

        is AppRoute.AreaDetail ->
          NavEntry(route) {
            AreaDetailScreen(
              areaId = route.areaId,
              areasViewModel = areasViewModel,
              snackbarHostState = snackbarHostState,
              onBack = { popBack() },
              onOpenTask = { id -> backStack.add(AppRoute.TaskDetail(id)) },
              onAddTaskInArea = { backStack.add(AppRoute.NewTask(areaId = route.areaId)) },
            )
          }

        is AppRoute.TaskDetail ->
          NavEntry(route) {
            TaskEditorScreen(
              repository = appViewModel.repository,
              taskId = route.taskId,
              initialAreaId = null,
              snackbarHostState = snackbarHostState,
              onBack = { popBack() },
            )
          }

        is AppRoute.NewTask ->
          NavEntry(route) {
            TaskEditorScreen(
              repository = appViewModel.repository,
              taskId = null,
              initialAreaId = route.areaId,
              snackbarHostState = snackbarHostState,
              onBack = { popBack() },
            )
          }

        is AppRoute.Settings ->
          NavEntry(route) {
            SettingsScreen(
              settingsViewModel = settingsViewModel,
              onBack = { popBack() },
              onAddAway = {
                settingsViewModel.resetAddAwayForm()
                backStack.add(AppRoute.AddAway)
              },
              onSignOut = {
                backStack.clear()
                backStack.add(AppRoute.Tabs)
                appViewModel.signOut()
              },
            )
          }

        is AppRoute.AddAway ->
          NavEntry(route) {
            AddAwayScreen(
              settingsViewModel = settingsViewModel,
              onBack = { popBack() },
            )
          }
      }
    },
  )
}

@Composable
private fun MainTabsScaffold(
  activeTab: MainTab,
  onSelectTab: (MainTab) -> Unit,
  snackbarHostState: SnackbarHostState,
  todayViewModel: TodayViewModel,
  upcomingViewModel: UpcomingViewModel,
  areasViewModel: AreasViewModel,
  stewardViewModel: StewardViewModel,
  stewardHistoryOpen: Boolean,
  onStewardHistoryOpenChange: (Boolean) -> Unit,
  onOpenTask: (String) -> Unit,
  onOpenNewTask: () -> Unit,
  onOpenArea: (String) -> Unit,
  onOpenSettings: () -> Unit,
) {
  val todayState by todayViewModel.uiState.collectAsState()
  val upcomingState by upcomingViewModel.uiState.collectAsState()
  val areasState by areasViewModel.uiState.collectAsState()
  val stewardState by stewardViewModel.uiState.collectAsState()

  LaunchedEffect(activeTab) {
    if (activeTab == MainTab.STEWARD) {
      stewardViewModel.loadIfNeeded()
    }
  }

  Scaffold(
    topBar = {
      TopAppBar(
        title = { Text(activeTab.label) },
        actions = {
          when (activeTab) {
            MainTab.TODAY -> {
              IconButton(onClick = onOpenSettings) {
                Icon(Icons.Outlined.Settings, contentDescription = "Settings")
              }
            }
            MainTab.STEWARD -> {
              if (stewardState.status?.enabled == true) {
                IconButton(onClick = { onStewardHistoryOpenChange(true) }) {
                  Icon(Icons.Outlined.History, contentDescription = "Conversations")
                }
                IconButton(onClick = { stewardViewModel.startNewConversation() }) {
                  Icon(Icons.Outlined.AddComment, contentDescription = "New conversation")
                }
              }
            }
            else -> Unit
          }
        },
      )
    },
    bottomBar = {
      NavigationBar {
        MainTab.entries.forEach { tab ->
          val selected = tab == activeTab
          NavigationBarItem(
            selected = selected,
            onClick = { onSelectTab(tab) },
            icon = {
              Icon(
                imageVector = if (selected) tab.selectedIcon else tab.unselectedIcon,
                contentDescription = tab.label,
              )
            },
            label = { Text(tab.label) },
          )
        }
      }
    },
    floatingActionButton = {
      AnimatedVisibility(
        visible = activeTab != MainTab.STEWARD,
        enter = fadeIn(tween(180)) + scaleIn(initialScale = 0.88f, animationSpec = tween(180)),
        exit = fadeOut(tween(120)) + scaleOut(targetScale = 0.88f, animationSpec = tween(120)),
      ) {
        if (activeTab == MainTab.TODAY) {
          ExtendedFloatingActionButton(
            onClick = onOpenNewTask,
            icon = { Icon(Icons.Outlined.Add, contentDescription = null) },
            text = { Text("New task") },
          )
        } else {
          FloatingActionButton(onClick = onOpenNewTask) {
            Icon(Icons.Outlined.Add, contentDescription = "New task")
          }
        }
      }
    },
    snackbarHost = { SnackbarHost(snackbarHostState) },
  ) { innerPadding ->
    // Material 3 fade-through transition between top-level destinations.
    AnimatedContent(
      targetState = activeTab,
      modifier = Modifier.fillMaxSize().padding(innerPadding),
      transitionSpec = {
        (fadeIn(animationSpec = tween(210, delayMillis = 70)) +
          scaleIn(initialScale = 0.96f, animationSpec = tween(210, delayMillis = 70))) togetherWith
          fadeOut(animationSpec = tween(90))
      },
      label = "MainTabTransition",
    ) { tab ->
      when (tab) {
        MainTab.TODAY -> {
          TaskListContent(
            sections = todayState.sections,
            areaMap = todayState.areaMap,
            userMap = todayState.userMap,
            isLoading = todayState.isLoading,
            isRefreshing = todayState.isRefreshing,
            errorMessage = todayState.errorMessage,
            completingTaskId = todayState.completingTaskId,
            activeAway = todayState.activeAway,
            onPressAway = onOpenSettings,
            filter =
              TaskFilterConfig(
                options = ScopeFilter.entries,
                selected = todayState.scope,
                labelOf = { it.label },
                onSelect = todayViewModel::setScope,
              ),
            emptyTitle = "All caught up",
            emptyDescription = "No tasks due.",
            onRefresh = todayViewModel::refresh,
            onPressTask = { onOpenTask(it.id) },
            onCompleteTask = todayViewModel::completeTask,
            onSkipTask = todayViewModel::skipTask,
            onSnoozeTomorrow = todayViewModel::snoozeTomorrow,
            onSnoozeNextWeek = todayViewModel::snoozeNextWeek,
          )
        }
        MainTab.UPCOMING -> {
          TaskListContent(
            sections = upcomingState.sections,
            areaMap = upcomingState.areaMap,
            userMap = upcomingState.userMap,
            isLoading = upcomingState.isLoading,
            isRefreshing = upcomingState.isRefreshing,
            errorMessage = upcomingState.errorMessage,
            completingTaskId = upcomingState.completingTaskId,
            activeAway = null,
            onPressAway = null,
            filter =
              TaskFilterConfig(
                options = UpcomingMode.entries,
                selected = upcomingState.mode,
                labelOf = { it.label },
                onSelect = upcomingViewModel::setMode,
              ),
            emptyTitle =
              if (upcomingState.mode == UpcomingMode.SCHEDULED) "No scheduled tasks"
              else "No anytime tasks",
            emptyDescription =
              if (upcomingState.mode == UpcomingMode.SCHEDULED) {
                "Tasks with a schedule appear here."
              } else {
                "Unscheduled, seasonal, and paused tasks appear here."
              },
            onRefresh = upcomingViewModel::refresh,
            onPressTask = { onOpenTask(it.id) },
            onCompleteTask = upcomingViewModel::completeTask,
            onSkipTask = upcomingViewModel::skipTask,
            onSnoozeTomorrow = upcomingViewModel::snoozeTomorrow,
            onSnoozeNextWeek = upcomingViewModel::snoozeNextWeek,
          )
        }
        MainTab.AREAS -> {
          AreasTabContent(
            state = areasState,
            onRefresh = areasViewModel::refresh,
            onSelectArea = { onOpenArea(it.id) },
          )
        }
        MainTab.STEWARD -> {
          StewardTabContent(
            state = stewardState,
            historySheetOpen = stewardHistoryOpen,
            onDismissHistory = { onStewardHistoryOpenChange(false) },
            onSelectSession = {
              onStewardHistoryOpenChange(false)
              stewardViewModel.selectSession(it)
            },
            onNewConversation = {
              onStewardHistoryOpenChange(false)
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
}
