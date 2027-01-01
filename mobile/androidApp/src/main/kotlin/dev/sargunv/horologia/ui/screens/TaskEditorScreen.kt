@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.CalendarDuration
import dev.sargunv.horologia.shared.model.CalendarPattern
import dev.sargunv.horologia.shared.model.DayOfMonth
import dev.sargunv.horologia.shared.model.DurationUnit
import dev.sargunv.horologia.shared.model.Schedule
import dev.sargunv.horologia.shared.model.Weekday
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.viewmodel.ScheduleMode
import dev.sargunv.horologia.shared.viewmodel.SchedulePreviewUiState
import dev.sargunv.horologia.shared.viewmodel.TaskAction
import dev.sargunv.horologia.shared.viewmodel.TaskEditorViewModel
import dev.sargunv.horologia.shared.viewmodel.canUndo
import dev.sargunv.horologia.shared.viewmodel.closesDetail
import dev.sargunv.horologia.shared.viewmodel.inferMode
import dev.sargunv.horologia.ui.designsystem.HorologiaChoiceFlow
import dev.sargunv.horologia.ui.designsystem.HorologiaInsetSurface
import dev.sargunv.horologia.ui.designsystem.HorologiaMotion
import dev.sargunv.horologia.ui.designsystem.HorologiaMultiToggleRow
import dev.sargunv.horologia.ui.designsystem.HorologiaScreenColumn
import dev.sargunv.horologia.ui.designsystem.HorologiaSection
import dev.sargunv.horologia.ui.designsystem.HorologiaSegmentedChoice
import dev.sargunv.horologia.ui.designsystem.HorologiaSpacing
import dev.sargunv.horologia.ui.designsystem.HorologiaStatusDotRow
import dev.sargunv.horologia.ui.designsystem.HorologiaStepperRow
import dev.sargunv.horologia.ui.designsystem.HorologiaTaskActionBar
import dev.sargunv.horologia.ui.designsystem.HorologiaToggleRow
import dev.sargunv.horologia.ui.designsystem.TaskMenuEntry
import dev.sargunv.horologia.ui.designsystem.TaskMenuPopup
import dev.sargunv.horologia.ui.designsystem.manageEntries
import kotlin.time.Instant
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.atStartOfDayIn
import kotlinx.datetime.toLocalDateTime

private data class AreaOption(val id: String?, val label: String)

@Composable
fun TaskEditorScreen(
  repository: HorologiaRepository,
  taskId: String?,
  initialAreaId: String?,
  snackbarHostState: SnackbarHostState,
  onBack: () -> Unit,
) {
  val viewModel =
    remember(taskId, initialAreaId) {
      TaskEditorViewModel(
        repository = repository,
        taskId = taskId,
        initialAreaId = initialAreaId,
      )
    }
  val state by viewModel.uiState.collectAsState()
  var moreMenuOpen by remember { mutableStateOf(false) }
  var confirmDelete by remember { mutableStateOf(false) }
  val perform: (TaskAction) -> Unit = { action ->
    viewModel.perform(action, onSuccess = { if (action.closesDetail) onBack() })
  }

  Scaffold(
    topBar = {
      TopAppBar(
        title = { Text(if (state.isNew) "New task" else "") },
        navigationIcon = {
          IconButton(onClick = onBack) {
            Icon(
              imageVector =
                if (state.isNew) Icons.Outlined.Close else Icons.AutoMirrored.Outlined.ArrowBack,
              contentDescription = if (state.isNew) "Cancel" else "Back",
            )
          }
        },
        actions = {
          if (state.isNew) {
            TextButton(
              onClick = { viewModel.save(onSuccess = onBack) },
              enabled = state.title.isNotBlank() && !state.isSaving,
            ) {
              Text(if (state.isSaving) "Adding…" else "Add")
            }
          } else if (!state.taskNotFound) {
            if (state.isDirty) {
              TextButton(
                onClick = { viewModel.save(onSuccess = {}) },
                enabled = state.title.isNotBlank() && !state.isSaving,
              ) {
                Text(if (state.isSaving) "Saving…" else "Save")
              }
            }
            Box {
              IconButton(onClick = { moreMenuOpen = true }, enabled = !state.isActing) {
                Icon(Icons.Outlined.MoreVert, contentDescription = "More actions")
              }
              TaskMenuPopup(
                expanded = moreMenuOpen,
                onDismiss = { moreMenuOpen = false },
                groups =
                  listOf(
                    manageEntries(state.availableActions, perform),
                    listOf(
                      TaskMenuEntry("Delete task", Icons.Outlined.Delete) { confirmDelete = true },
                    ),
                  ),
              )
            }
          }
        },
      )
    },
    snackbarHost = { SnackbarHost(snackbarHostState) },
  ) { innerPadding ->
    if (state.taskNotFound) {
      Box(
        modifier = Modifier.fillMaxSize().padding(innerPadding),
        contentAlignment = Alignment.Center,
      ) {
        Text("Task not found.", color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
      return@Scaffold
    }

    HorologiaScreenColumn(modifier = Modifier.padding(innerPadding)) {
      // What it is, where it stands, and what you can do about it — read-first, then details.
      HorologiaSection {
        OutlinedTextField(
          value = state.title,
          onValueChange = viewModel::setTitle,
          label = { Text("Title") },
          placeholder = { Text("e.g., Water patio herbs") },
          singleLine = true,
          textStyle = MaterialTheme.typography.titleMedium,
          modifier = Modifier.fillMaxWidth(),
        )
        if (!state.isNew) {
          state.statusDisplay?.let { status ->
            HorologiaStatusDotRow(label = status.label, tone = status.tone)
          }
          HorologiaTaskActionBar(
            actions = state.availableActions,
            acting = state.isActing,
            onAction = perform,
          )
        }
      }

      HorologiaSection(title = "Details") {
        val areaOptions =
          remember(state.areas) {
            listOf(AreaOption(null, "No area")) + state.areas.map { AreaOption(it.id, it.name) }
          }
        val selectedArea = areaOptions.find { it.id == state.areaId } ?: areaOptions.first()

        Column(verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm)) {
          Text(
            text = "Area",
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          HorologiaChoiceFlow(
            options = areaOptions,
            selected = selectedArea,
            labelOf = { it.label },
            onSelect = { viewModel.setAreaId(it.id) },
          )
        }

        OutlinedTextField(
          value = state.notes,
          onValueChange = viewModel::setNotes,
          label = { Text("Notes") },
          placeholder = { Text("Optional notes, supplies, or instructions") },
          minLines = 2,
          maxLines = 5,
          modifier = Modifier.fillMaxWidth(),
        )
      }

      HorologiaSection(title = "Schedule") {
        ScheduleBuilderSection(
          schedule = state.schedule,
          preview = state.preview,
          onSelectMode = viewModel::setScheduleMode,
          onOnceHasDueChange = viewModel::setOnceHasDueDate,
          onOnceDueDateChange = viewModel::setOnceDueDate,
          onAfterCountChange = viewModel::setAfterCompletionCount,
          onAfterUnitChange = viewModel::setAfterCompletionUnit,
          onToggleWeekday = viewModel::toggleWeekday,
          onEveryNWeeksChange = viewModel::setEveryNWeeks,
          onMonthlyDayChange = viewModel::setMonthlyDay,
        )
      }

      if (!state.isNew) {
        HorologiaSection(title = "History") {
          if (state.historyEvents.isEmpty()) {
            Text(
              text = if (state.loadingEvents) "Loading history…" else "No activity yet.",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
              state.historyEvents.forEachIndexed { idx, ev ->
                if (idx > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                val actor =
                  ev.actorUserId?.let { state.userMap[it] ?: "Household member" } ?: "System"
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.SpaceBetween,
                  modifier = Modifier.fillMaxWidth(),
                ) {
                  Text(
                    text = DateFormatting.humanizeEvent(ev.kind, actor),
                    style = MaterialTheme.typography.bodyMedium,
                    color =
                      if (ev.undoneAt != null) MaterialTheme.colorScheme.onSurfaceVariant
                      else MaterialTheme.colorScheme.onSurface,
                    textDecoration =
                      if (ev.undoneAt != null) TextDecoration.LineThrough else TextDecoration.None,
                    modifier = Modifier.weight(1f),
                  )
                  Text(
                    text = DateFormatting.formatRelativeTime(ev.occurredAt),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                  )
                  if (ev.canUndo) {
                    TextButton(
                      onClick = { viewModel.undoEvent(ev) },
                      enabled = !state.isActing,
                    ) {
                      Text("Undo")
                    }
                  }
                }
              }
            }
          }
        }
      }

      Spacer(Modifier.height(HorologiaSpacing.md))
    }
  }

  if (confirmDelete) {
    AlertDialog(
      onDismissRequest = { confirmDelete = false },
      title = { Text("Delete task?") },
      text = { Text("\"${state.title}\" and its history will be removed. This can't be undone.") },
      confirmButton = {
        TextButton(
          onClick = {
            confirmDelete = false
            perform(TaskAction.Delete)
          },
        ) {
          Text("Delete", color = MaterialTheme.colorScheme.error)
        }
      },
      dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Cancel") } },
    )
  }
}

@Composable
private fun ScheduleBuilderSection(
  schedule: Schedule,
  preview: SchedulePreviewUiState,
  onSelectMode: (ScheduleMode) -> Unit,
  onOnceHasDueChange: (Boolean) -> Unit,
  onOnceDueDateChange: (String) -> Unit,
  onAfterCountChange: (Int) -> Unit,
  onAfterUnitChange: (DurationUnit) -> Unit,
  onToggleWeekday: (Weekday) -> Unit,
  onEveryNWeeksChange: (Int) -> Unit,
  onMonthlyDayChange: (Int) -> Unit,
) {
  val mode = schedule.inferMode()
  var datePickerOpen by remember { mutableStateOf(false) }

  Column(verticalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.fillMaxWidth()) {
    HorologiaSegmentedChoice(
      options = ScheduleMode.pickable,
      selected = mode,
      labelOf = { it.label },
      onSelect = onSelectMode,
    )

    AnimatedContent(
      targetState = mode,
      transitionSpec = { HorologiaMotion.inlineCrossfade() },
      label = "ScheduleModePanel",
    ) { currentMode ->
      when (currentMode) {
        ScheduleMode.ONCE -> {
          val once = schedule as? Schedule.Once ?: Schedule.Once(null)
          Column(verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.md)) {
            HorologiaToggleRow(
              label = "Set a due date",
              checked = once.due != null,
              onCheckedChange = onOnceHasDueChange,
            )
            AnimatedVisibility(visible = once.due != null) {
              OutlinedButton(
                onClick = { datePickerOpen = true },
                modifier = Modifier.fillMaxWidth(),
              ) {
                Icon(Icons.Outlined.CalendarToday, contentDescription = null)
                Spacer(Modifier.size(HorologiaSpacing.sm))
                Text(once.due?.let(DateFormatting::formatPlainDate) ?: "Pick a date")
              }
            }
          }
        }
        ScheduleMode.AFTER_COMPLETION -> {
          val after =
            schedule as? Schedule.AfterCompletion
              ?: Schedule.AfterCompletion(CalendarDuration(7, DurationUnit.DAYS))
          val unitWord =
            if (after.interval.count == 1) after.interval.unit.singular
            else after.interval.unit.label.lowercase()
          Column(verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.md)) {
            HorologiaStepperRow(
              label = "Every ${after.interval.count} $unitWord",
              value = after.interval.count,
              min = 1,
              max = 365,
              onChange = onAfterCountChange,
            )
            HorologiaSegmentedChoice(
              options = DurationUnit.entries,
              selected = after.interval.unit,
              labelOf = { it.label },
              onSelect = onAfterUnitChange,
            )
          }
        }
        ScheduleMode.WEEKLY -> {
          val weekly = (schedule as? Schedule.Calendar)?.pattern as? CalendarPattern.Weekly
          val selectedDays = weekly?.weekdays.orEmpty().toSet()
          val everyN = weekly?.everyNWeeks ?: 1
          Column(verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.md)) {
            HorologiaMultiToggleRow(
              options = Weekday.entries,
              selected = selectedDays,
              labelOf = { it.singleLetter },
              onToggle = onToggleWeekday,
            )
            HorologiaStepperRow(
              label = if (everyN == 1) "Every week" else "Every $everyN weeks",
              value = everyN,
              min = 1,
              max = 12,
              onChange = onEveryNWeeksChange,
            )
          }
        }
        ScheduleMode.CUSTOM -> {
          Text(
            text =
              "This schedule uses options the app can't edit yet. Edit it on the web, " +
                "or pick a mode above to replace it.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
        ScheduleMode.MONTHLY -> {
          val monthly = (schedule as? Schedule.Calendar)?.pattern as? CalendarPattern.MonthlyDay
          val dayNum = (monthly?.day as? DayOfMonth.Day)?.day ?: 1
          HorologiaStepperRow(
            label = "Day $dayNum of month",
            value = dayNum,
            min = 1,
            max = 31,
            onChange = onMonthlyDayChange,
          )
        }
      }
    }

    SchedulePreviewCard(preview = preview)
  }

  if (datePickerOpen) {
    val currentDue = (schedule as? Schedule.Once)?.due
    val initialMillis = currentDue?.let {
      runCatching { LocalDate.parse(it).atStartOfDayIn(TimeZone.UTC).toEpochMilliseconds() }
        .getOrNull()
    }
    val pickerState = rememberDatePickerState(initialSelectedDateMillis = initialMillis)
    DatePickerDialog(
      onDismissRequest = { datePickerOpen = false },
      confirmButton = {
        TextButton(
          onClick = {
            pickerState.selectedDateMillis?.let { millis ->
              val plain = Instant.fromEpochMilliseconds(millis).toLocalDateTime(TimeZone.UTC).date
              onOnceDueDateChange(plain.toString())
            }
            datePickerOpen = false
          },
        ) {
          Text("Done")
        }
      },
      dismissButton = { TextButton(onClick = { datePickerOpen = false }) { Text("Cancel") } },
    ) {
      DatePicker(state = pickerState)
    }
  }
}

@Composable
private fun SchedulePreviewCard(preview: SchedulePreviewUiState) {
  val contentAlpha by
    animateFloatAsState(
      targetValue = if (preview.isLoading && preview.isStale) 0.45f else 1f,
      animationSpec = tween(160),
      label = "PreviewAlpha",
    )

  HorologiaInsetSurface(
    modifier =
      Modifier.defaultMinSize(minHeight = 76.dp).animateContentSize(animationSpec = tween(180)),
  ) {
    val summary = preview.summary
    Text(
      text =
        when {
          summary != null -> summary
          preview.isLoading -> "Calculating schedule…"
          else -> "Schedule preview"
        },
      style = MaterialTheme.typography.titleSmall,
      color = MaterialTheme.colorScheme.onSurface,
      modifier = Modifier.alpha(contentAlpha),
    )

    if (preview.isLoading) {
      LinearWavyProgressIndicator(modifier = Modifier.fillMaxWidth().height(6.dp))
    }

    val datesLine =
      if (preview.upcomingDates.isNotEmpty()) {
        "Next: ${preview.upcomingDates.joinToString(" · ")}"
      } else if (!preview.isLoading) {
        "No upcoming dates scheduled"
      } else {
        ""
      }
    if (datesLine.isNotEmpty()) {
      Text(
        text = datesLine,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.alpha(contentAlpha),
      )
    }
  }
}
