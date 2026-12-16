@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.model.Area
import dev.sargunv.horologia.shared.model.AreaSummary
import dev.sargunv.horologia.shared.viewmodel.AreasUiState
import dev.sargunv.horologia.shared.viewmodel.AreasViewModel
import dev.sargunv.horologia.ui.designsystem.HorologiaEmptyState
import dev.sargunv.horologia.ui.designsystem.HorologiaGroupedListRow
import dev.sargunv.horologia.ui.designsystem.HorologiaLoadingState
import dev.sargunv.horologia.ui.designsystem.HorologiaRefreshableList
import dev.sargunv.horologia.ui.designsystem.HorologiaSpacing
import dev.sargunv.horologia.ui.theme.LocalHorologiaSemanticColors

@Composable
fun AreasTabContent(
  state: AreasUiState,
  onRefresh: () -> Unit,
  onSelectArea: (AreaSummary) -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current

  HorologiaRefreshableList(
    isRefreshing = state.isRefreshing,
    onRefresh = onRefresh,
    verticalSpacing = ListItemDefaults.SegmentedGap,
  ) {
    when {
      state.isLoading -> {
        item(key = "loading") { HorologiaLoadingState() }
      }
      state.areas.isEmpty() -> {
        item(key = "empty") {
          HorologiaEmptyState(
            title = "No areas yet",
            description = "Group tasks by room or domain like Kitchen, Patio, or Car.",
          )
        }
      }
      else -> {
        items(state.areas.size, key = { state.areas[it].id }) { idx ->
          val area = state.areas[idx]
          val dotColor =
            when {
              area.overdueCount > 0 -> MaterialTheme.colorScheme.error
              area.dueCount > 0 -> semantics.today
              else -> semantics.fresh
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

          HorologiaGroupedListRow(
            index = idx,
            count = state.areas.size,
            onClick = { onSelectArea(area) },
            leadingContent = {
              Box(modifier = Modifier.size(11.dp).clip(CircleShape).background(dotColor))
            },
            supportingContent = { Text(countLine) },
            trailingContent = {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.xs),
              ) {
                Text(
                  text = statusLabel,
                  style = MaterialTheme.typography.labelMedium,
                  fontWeight =
                    if (area.overdueCount > 0 || area.dueCount > 0) FontWeight.SemiBold
                    else FontWeight.Medium,
                  color = dotColor,
                )
                Icon(
                  imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
              }
            },
          ) {
            Text(
              text = area.name,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
              fontWeight = FontWeight.SemiBold,
            )
          }
        }
      }
    }
  }
}

/** Names and creates a new area, then hands it to [onCreated]. */
@Composable
fun NewAreaDialog(
  areasViewModel: AreasViewModel,
  onDismiss: () -> Unit,
  onCreated: (Area) -> Unit,
) {
  val form by areasViewModel.newArea.collectAsState()
  val focusRequester = remember { FocusRequester() }
  val submit = { areasViewModel.createArea(onSuccess = onCreated) }

  LaunchedEffect(Unit) { focusRequester.requestFocus() }

  AlertDialog(
    onDismissRequest = { if (!form.isSaving) onDismiss() },
    title = { Text("New area") },
    text = {
      OutlinedTextField(
        value = form.name,
        onValueChange = areasViewModel::setNewAreaName,
        label = { Text("Name") },
        placeholder = { Text("Kitchen, Yard, Admin…") },
        singleLine = true,
        enabled = !form.isSaving,
        isError = form.errorMessage != null,
        supportingText = form.errorMessage?.let { { Text(it) } },
        keyboardOptions =
          KeyboardOptions(
            capitalization = KeyboardCapitalization.Words,
            imeAction = ImeAction.Done,
          ),
        keyboardActions = KeyboardActions(onDone = { submit() }),
        modifier = Modifier.fillMaxWidth().focusRequester(focusRequester),
      )
    },
    confirmButton = {
      TextButton(onClick = submit, enabled = form.canSave) {
        Text(if (form.isSaving) "Adding…" else "Add area")
      }
    },
    dismissButton = {
      TextButton(onClick = onDismiss, enabled = !form.isSaving) { Text("Cancel") }
    },
  )
}

@Composable
fun AreaDetailScreen(
  areaId: String,
  areasViewModel: AreasViewModel,
  snackbarHostState: SnackbarHostState,
  onBack: () -> Unit,
  onOpenTask: (String) -> Unit,
  onAddTaskInArea: () -> Unit,
) {
  val detailFlow = remember(areaId) { areasViewModel.areaDetailState(areaId) }
  val state by detailFlow.collectAsState()

  Scaffold(
    topBar = {
      TopAppBar(
        title = { Text(state.areaName) },
        navigationIcon = {
          IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
          }
        },
      )
    },
    floatingActionButton = {
      FloatingActionButton(onClick = onAddTaskInArea) {
        Icon(Icons.Outlined.Add, contentDescription = "New task")
      }
    },
    snackbarHost = { SnackbarHost(snackbarHostState) },
  ) { innerPadding ->
    Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
      TaskListContent<Nothing>(
        sections = state.sections,
        areaMap = state.areaMap,
        userMap = state.userMap,
        isLoading = state.isLoading,
        isRefreshing = state.isRefreshing,
        errorMessage = state.errorMessage,
        completingTaskId = state.completingTaskId,
        activeAway = null,
        onPressAway = null,
        filter = null,
        emptyTitle = "No tasks in ${state.areaName}",
        emptyDescription = "Add a task to start tracking it here.",
        onRefresh = areasViewModel::refresh,
        onPressTask = { onOpenTask(it.id) },
        onTaskAction = areasViewModel::perform,
      )
    }
  }
}
