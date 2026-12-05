@file:OptIn(
  ExperimentalLayoutApi::class,
  ExperimentalMaterial3Api::class,
  ExperimentalMaterial3ExpressiveApi::class,
)

package dev.sargunv.horologia.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.SkipNext
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.FloatingToolbarDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.HorizontalFloatingToolbar
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.CalendarPattern
import dev.sargunv.horologia.shared.model.DayOfMonth
import dev.sargunv.horologia.shared.model.DurationUnit
import dev.sargunv.horologia.shared.model.Schedule
import dev.sargunv.horologia.shared.model.Weekday
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.viewmodel.ScheduleMode
import dev.sargunv.horologia.shared.viewmodel.SchedulePreviewUiState
import dev.sargunv.horologia.shared.viewmodel.StatusTone
import dev.sargunv.horologia.shared.viewmodel.TaskEditorViewModel
import dev.sargunv.horologia.shared.viewmodel.inferMode
import dev.sargunv.horologia.ui.theme.LocalHorologiaSemanticColors
import kotlin.time.Instant
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.atStartOfDayIn
import kotlinx.datetime.toLocalDateTime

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
  val semantics = LocalHorologiaSemanticColors.current

  Scaffold(
    topBar = {
      TopAppBar(
        title = { Text(if (state.isNew) "New task" else "Task") },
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
          } else if (state.isDirty) {
            TextButton(
              onClick = { viewModel.save(onSuccess = {}) },
              enabled = state.title.isNotBlank() && !state.isSaving,
            ) {
              Text(if (state.isSaving) "Saving…" else "Save")
            }
          }
        },
      )
    },
    bottomBar = {
      if (!state.isNew && !state.taskNotFound) {
        TaskDetailBottomToolbar(
          acting = state.isActing,
          onComplete = { viewModel.complete(onDone = onBack) },
          onSkip = { viewModel.skip(onDone = onBack) },
          onSnoozeTomorrow = { viewModel.snoozeTomorrow(onDone = onBack) },
          onSnoozeNextWeek = { viewModel.snoozeNextWeek(onDone = onBack) },
        )
      }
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

    Column(
      verticalArrangement = Arrangement.spacedBy(18.dp),
      modifier =
        Modifier.fillMaxSize()
          .padding(innerPadding)
          .imePadding()
          .verticalScroll(rememberScrollState())
          .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
      // Status banner (detail only — guaranteed non-empty label even for undated Anytime tasks)
      state.statusDisplay?.let { status ->
        val toneColor =
          when (status.tone) {
            StatusTone.OVERDUE -> MaterialTheme.colorScheme.error
            StatusTone.TODAY -> semantics.today
            StatusTone.FRESH -> semantics.fresh
            StatusTone.MUTED -> MaterialTheme.colorScheme.onSurfaceVariant
          }
        Surface(
          color = MaterialTheme.colorScheme.surfaceContainerLow,
          shape = RoundedCornerShape(16.dp),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 13.dp),
          ) {
            Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(toneColor))
            Text(
              text = status.label,
              style = MaterialTheme.typography.titleSmall,
              color = toneColor,
            )
          }
        }
      }

      // Details card
      SectionBlock(title = "Details") {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
          OutlinedTextField(
            value = state.title,
            onValueChange = viewModel::setTitle,
            label = { Text("Title") },
            placeholder = { Text("e.g., Water patio herbs") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
          )

          Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
              text = "Area",
              style = MaterialTheme.typography.labelLarge,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            // Symmetric AnimatedVisibility on FilterChip leading checkmark avoids instant-shrink
            // snapping.
            FlowRow(
              horizontalArrangement = Arrangement.spacedBy(8.dp),
              verticalArrangement = Arrangement.spacedBy(4.dp),
              modifier = Modifier.fillMaxWidth(),
            ) {
              AreaFilterChip(
                label = "No area",
                selected = state.areaId == null,
                onClick = { viewModel.setAreaId(null) },
              )
              state.areas.forEach { area ->
                AreaFilterChip(
                  label = area.name,
                  selected = state.areaId == area.id,
                  onClick = { viewModel.setAreaId(area.id) },
                )
              }
            }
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
      }

      // Schedule card
      SectionBlock(title = "Schedule") {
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

      // Paused toggle (detail only)
      if (!state.isNew) {
        Surface(
          color = MaterialTheme.colorScheme.surfaceContainerLow,
          shape = RoundedCornerShape(16.dp),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
          ) {
            Text(
              text = "Paused",
              style = MaterialTheme.typography.bodyLarge,
              color = MaterialTheme.colorScheme.onSurface,
            )
            Switch(checked = state.paused, onCheckedChange = viewModel::setPaused)
          }
        }
      }

      // History (detail only)
      if (!state.isNew) {
        SectionBlock(title = "History") {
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
                }
              }
            }
          }
        }
      }

      Spacer(Modifier.height(12.dp))
    }
  }
}

@Composable
private fun AreaFilterChip(label: String, selected: Boolean, onClick: () -> Unit) {
  FilterChip(
    selected = selected,
    onClick = onClick,
    label = { Text(label, maxLines = 1) },
    leadingIcon = {
      AnimatedVisibility(
        visible = selected,
        enter = expandHorizontally(animationSpec = tween(180)) + fadeIn(animationSpec = tween(180)),
        exit = shrinkHorizontally(animationSpec = tween(180)) + fadeOut(animationSpec = tween(140)),
      ) {
        Icon(
          imageVector = Icons.Outlined.Check,
          contentDescription = null,
          modifier = Modifier.size(FilterChipDefaults.IconSize),
        )
      }
    },
  )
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
    SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
      ScheduleMode.entries.forEachIndexed { idx, opt ->
        SegmentedButton(
          selected = opt == mode,
          onClick = { onSelectMode(opt) },
          shape = SegmentedButtonDefaults.itemShape(idx, ScheduleMode.entries.size),
          icon = {},
          label = {
            Text(
              text = opt.label,
              maxLines = 1,
              style = MaterialTheme.typography.labelMedium,
            )
          },
        )
      }
    }

    AnimatedContent(
      targetState = mode,
      transitionSpec = { fadeIn(tween(160)) togetherWith fadeOut(tween(110)) },
      label = "ScheduleModePanel",
    ) { currentMode ->
      when (currentMode) {
        ScheduleMode.ONCE -> {
          val once = schedule as? Schedule.Once ?: Schedule.Once(null)
          Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.SpaceBetween,
              modifier = Modifier.fillMaxWidth(),
            ) {
              Text("Set a due date", style = MaterialTheme.typography.bodyLarge)
              Switch(checked = once.due != null, onCheckedChange = onOnceHasDueChange)
            }
            AnimatedVisibility(visible = once.due != null) {
              OutlinedButton(
                onClick = { datePickerOpen = true },
                modifier = Modifier.fillMaxWidth(),
              ) {
                Icon(Icons.Outlined.CalendarToday, contentDescription = null)
                Spacer(Modifier.size(8.dp))
                Text(once.due?.let(DateFormatting::formatPlainDate) ?: "Pick a date")
              }
            }
          }
        }
        ScheduleMode.AFTER_COMPLETION -> {
          val after =
            schedule as? Schedule.AfterCompletion
              ?: Schedule.AfterCompletion(
                dev.sargunv.horologia.shared.model.CalendarDuration(7, DurationUnit.DAYS),
              )
          val unitWord =
            if (after.interval.count == 1) after.interval.unit.singular
            else after.interval.unit.label.lowercase()
          Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            StepperRow(
              label = "Every ${after.interval.count} $unitWord",
              value = after.interval.count,
              min = 1,
              max = 365,
              onChange = onAfterCountChange,
            )
            SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
              DurationUnit.entries.forEachIndexed { idx, unit ->
                SegmentedButton(
                  selected = after.interval.unit == unit,
                  onClick = { onAfterUnitChange(unit) },
                  shape = SegmentedButtonDefaults.itemShape(idx, DurationUnit.entries.size),
                  icon = {},
                  label = { Text(unit.label, maxLines = 1) },
                )
              }
            }
          }
        }
        ScheduleMode.WEEKLY -> {
          val weekly = (schedule as? Schedule.Calendar)?.pattern as? CalendarPattern.Weekly
          val selectedDays = weekly?.weekdays.orEmpty()
          val everyN = weekly?.everyNWeeks ?: 1
          Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(
              horizontalArrangement = Arrangement.spacedBy(4.dp),
              modifier = Modifier.fillMaxWidth(),
            ) {
              Weekday.entries.forEach { day ->
                val isSelected = day in selectedDays
                FilterChip(
                  selected = isSelected,
                  onClick = { onToggleWeekday(day) },
                  label = {
                    Text(
                      text = day.singleLetter,
                      maxLines = 1,
                      style = MaterialTheme.typography.labelMedium,
                    )
                  },
                  modifier = Modifier.weight(1f),
                )
              }
            }
            StepperRow(
              label = if (everyN == 1) "Every week" else "Every $everyN weeks",
              value = everyN,
              min = 1,
              max = 12,
              onChange = onEveryNWeeksChange,
            )
          }
        }
        ScheduleMode.MONTHLY -> {
          val monthly = (schedule as? Schedule.Calendar)?.pattern as? CalendarPattern.MonthlyDay
          val dayNum = (monthly?.day as? DayOfMonth.Day)?.day ?: 1
          StepperRow(
            label = "Day $dayNum of month",
            value = dayNum,
            min = 1,
            max = 31,
            onChange = onMonthlyDayChange,
          )
        }
      }
    }

    // Non-jumpy schedule preview card: fixed minHeight, immediate progress bar, dimmed stale text.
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

  Card(
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    shape = RoundedCornerShape(14.dp),
    modifier =
      Modifier.fillMaxWidth()
        .defaultMinSize(minHeight = 76.dp)
        .animateContentSize(animationSpec = tween(180)),
  ) {
    Column(
      verticalArrangement = Arrangement.spacedBy(6.dp),
      modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth(),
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
          modifier = Modifier.weight(1f).alpha(contentAlpha),
        )
      }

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
}

@Composable
private fun StepperRow(
  label: String,
  value: Int,
  min: Int,
  max: Int,
  onChange: (Int) -> Unit,
) {
  Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Text(
      text = label,
      style = MaterialTheme.typography.bodyLarge,
      fontWeight = FontWeight.Medium,
      modifier = Modifier.weight(1f),
    )
    FilledTonalIconButton(
      onClick = { onChange((value - 1).coerceAtLeast(min)) },
      enabled = value > min,
    ) {
      Icon(Icons.Outlined.Remove, contentDescription = "Decrease")
    }
    FilledTonalIconButton(
      onClick = { onChange((value + 1).coerceAtMost(max)) },
      enabled = value < max,
    ) {
      Icon(Icons.Outlined.Add, contentDescription = "Increase")
    }
  }
}

@Composable
private fun TaskDetailBottomToolbar(
  acting: Boolean,
  onComplete: () -> Unit,
  onSkip: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
) {
  var snoozeOpen by remember { mutableStateOf(false) }

  Surface(
    color = MaterialTheme.colorScheme.surface,
    tonalElevation = 1.dp,
    modifier = Modifier.fillMaxWidth(),
  ) {
    Box(
      contentAlignment = Alignment.Center,
      modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(vertical = 10.dp),
    ) {
      HorizontalFloatingToolbar(
        expanded = true,
        floatingActionButton = {
          FloatingToolbarDefaults.StandardFloatingActionButton(
            onClick = { if (!acting) onComplete() },
          ) {
            Icon(Icons.Outlined.Check, contentDescription = "Complete task")
          }
        },
      ) {
        IconButton(onClick = onSkip, enabled = !acting) {
          Icon(Icons.Outlined.SkipNext, contentDescription = "Skip task")
        }
        Box {
          IconButton(onClick = { snoozeOpen = true }, enabled = !acting) {
            Icon(Icons.Outlined.Schedule, contentDescription = "Snooze task")
          }
          DropdownMenuPopup(
            expanded = snoozeOpen,
            onDismissRequest = { snoozeOpen = false },
          ) {
            DropdownMenuGroup(shapes = MenuDefaults.groupShapes()) {
              DropdownMenuItem(
                text = { Text("Until tomorrow") },
                leadingIcon = { Icon(Icons.Outlined.Schedule, contentDescription = null) },
                shape = MenuDefaults.itemShape(0, 2).shape,
                onClick = {
                  snoozeOpen = false
                  onSnoozeTomorrow()
                },
              )
              DropdownMenuItem(
                text = { Text("Next week") },
                leadingIcon = { Icon(Icons.Outlined.CalendarToday, contentDescription = null) },
                shape = MenuDefaults.itemShape(1, 2).shape,
                onClick = {
                  snoozeOpen = false
                  onSnoozeNextWeek()
                },
              )
            }
          }
        }
      }
    }
  }
}

@Composable
internal fun SectionBlock(title: String, content: @Composable () -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
    Text(
      text = title,
      style = MaterialTheme.typography.titleSmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.padding(horizontal = 4.dp),
    )
    Surface(
      color = MaterialTheme.colorScheme.surfaceContainerLow,
      shape = RoundedCornerShape(16.dp),
      modifier = Modifier.fillMaxWidth(),
    ) {
      Box(modifier = Modifier.fillMaxWidth().padding(PaddingValues(16.dp))) { content() }
    }
  }
}
