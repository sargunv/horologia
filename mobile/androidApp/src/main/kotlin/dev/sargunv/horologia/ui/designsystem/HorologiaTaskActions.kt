@file:OptIn(
  ExperimentalLayoutApi::class,
  ExperimentalMaterial3Api::class,
  ExperimentalMaterial3ExpressiveApi::class,
)

package dev.sargunv.horologia.ui.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PauseCircle
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.SkipNext
import androidx.compose.material.icons.outlined.Today
import androidx.compose.material.icons.outlined.Weekend
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.SplitButtonDefaults
import androidx.compose.material3.SplitButtonLayout
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.viewmodel.TaskAction
import dev.sargunv.horologia.shared.viewmodel.TaskAvailableActions
import kotlin.time.Instant
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.atStartOfDayIn
import kotlinx.datetime.plus
import kotlinx.datetime.toLocalDateTime

/** One entry in a task menu; a menu is a list of groups separated by group spacing. */
data class TaskMenuEntry(val label: String, val icon: ImageVector, val onClick: () -> Unit)

/** Which date a [TaskDatePickerDialog] asks for. */
enum class TaskDatePurpose {
  /** When it was done: today or earlier. */
  DONE,

  /** When a snooze ends: tomorrow or later. */
  SNOOZE,
}

/**
 * Lifecycle actions for the task detail screen: **Done** (a split button whose menu logs it as done
 * yesterday or on a picked date), **Snooze** (presets, a picked date, or until resumed) or
 * **Resume**, and **Skip** for recurring tasks or **Do today** for one-offs. Managing the task
 * (Remove date, Won't do, Delete) lives in the top bar's overflow menu instead.
 */
@Composable
fun HorologiaTaskActionBar(
  actions: TaskAvailableActions,
  acting: Boolean,
  onAction: (TaskAction) -> Unit,
  modifier: Modifier = Modifier,
) {
  if (!actions.canComplete) return
  var datePurpose by remember { mutableStateOf<TaskDatePurpose?>(null) }

  FlowRow(
    horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    modifier = modifier.fillMaxWidth(),
  ) {
    DoneSplitButton(
      enabled = !acting,
      onDone = { onAction(TaskAction.Complete()) },
      earlierEntries =
        listOf(
          TaskMenuEntry("Done yesterday", Icons.Outlined.History) {
            onAction(TaskAction.doneYesterday())
          },
          TaskMenuEntry("Done on a date…", Icons.Outlined.EventAvailable) {
            datePurpose = TaskDatePurpose.DONE
          },
        ),
    )

    if (actions.canSnooze) {
      MenuButton(
        label = "Snooze",
        icon = Icons.Outlined.Schedule,
        enabled = !acting,
        groups = listOf(snoozeEntries(onAction) { datePurpose = TaskDatePurpose.SNOOZE }),
      )
    }
    if (actions.canResume) {
      ActionButton("Resume", Icons.Outlined.PlayArrow, !acting) { onAction(TaskAction.Resume) }
    }
    if (actions.canSkip) {
      ActionButton("Skip", Icons.Outlined.SkipNext, !acting) { onAction(TaskAction.Skip) }
    }
    if (actions.canDoToday) {
      ActionButton("Do today", Icons.Outlined.Today, !acting) { onAction(TaskAction.DoToday) }
    }
  }

  datePurpose?.let { purpose ->
    TaskDatePickerDialog(
      purpose = purpose,
      onDismiss = { datePurpose = null },
      onPick = { date ->
        datePurpose = null
        onAction(
          when (purpose) {
            TaskDatePurpose.DONE -> TaskAction.Complete(doneOn = date)
            TaskDatePurpose.SNOOZE -> TaskAction.snoozeUntil(date)
          },
        )
      },
    )
  }
}

/**
 * The ⋮ menu on a task row. Rows have no action bar, so this carries every lifecycle action except
 * plain Done (the row's check circle), grouped as: done earlier · this occurrence · manage.
 */
@Composable
fun HorologiaTaskOverflowMenu(
  taskTitle: String,
  actions: TaskAvailableActions,
  onAction: (TaskAction) -> Unit,
  modifier: Modifier = Modifier,
) {
  if (!actions.canComplete) return
  var datePurpose by remember { mutableStateOf<TaskDatePurpose?>(null) }

  val groups = buildList {
    add(
      listOf(
        TaskMenuEntry("Done yesterday", Icons.Outlined.History) {
          onAction(TaskAction.doneYesterday())
        },
        TaskMenuEntry("Done on a date…", Icons.Outlined.EventAvailable) {
          datePurpose = TaskDatePurpose.DONE
        },
      ),
    )
    add(
      buildList {
        if (actions.canSkip) {
          add(
            TaskMenuEntry("Skip this time", Icons.Outlined.SkipNext) { onAction(TaskAction.Skip) },
          )
        }
        if (actions.canDoToday) {
          add(TaskMenuEntry("Do today", Icons.Outlined.Today) { onAction(TaskAction.DoToday) })
        }
        if (actions.canResume) {
          add(TaskMenuEntry("Resume", Icons.Outlined.PlayArrow) { onAction(TaskAction.Resume) })
        }
      },
    )
    if (actions.canSnooze) {
      add(snoozeEntries(onAction, prefix = "Snooze ") { datePurpose = TaskDatePurpose.SNOOZE })
    }
    add(manageEntries(actions, onAction))
  }

  var expanded by remember { mutableStateOf(false) }
  Box(modifier = modifier) {
    IconButton(onClick = { expanded = true }) {
      Icon(
        imageVector = Icons.Outlined.MoreVert,
        contentDescription = "More actions for $taskTitle",
        tint = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    TaskMenuPopup(expanded = expanded, onDismiss = { expanded = false }, groups = groups)
  }

  datePurpose?.let { purpose ->
    TaskDatePickerDialog(
      purpose = purpose,
      onDismiss = { datePurpose = null },
      onPick = { date ->
        datePurpose = null
        onAction(
          when (purpose) {
            TaskDatePurpose.DONE -> TaskAction.Complete(doneOn = date)
            TaskDatePurpose.SNOOZE -> TaskAction.snoozeUntil(date)
          },
        )
      },
    )
  }
}

/** Remove date and Won't do: actions that change the task rather than today's occurrence. */
fun manageEntries(
  actions: TaskAvailableActions,
  onAction: (TaskAction) -> Unit,
): List<TaskMenuEntry> = buildList {
  if (actions.canRemoveDate) {
    add(TaskMenuEntry("Remove date", Icons.Outlined.EventBusy) { onAction(TaskAction.RemoveDate) })
  }
  if (actions.canWontDo) {
    add(TaskMenuEntry("Won't do", Icons.Outlined.Block) { onAction(TaskAction.WontDo) })
  }
}

private fun snoozeEntries(
  onAction: (TaskAction) -> Unit,
  prefix: String = "",
  onPickDate: () -> Unit,
): List<TaskMenuEntry> {
  val until = if (prefix.isEmpty()) "Until" else "until"
  return listOf(
    TaskMenuEntry("$prefix$until tomorrow", Icons.Outlined.Schedule) {
      onAction(TaskAction.snoozeTomorrow())
    },
    TaskMenuEntry("$prefix$until next week", Icons.Outlined.Weekend) {
      onAction(TaskAction.snoozeNextWeek())
    },
    TaskMenuEntry("$prefix$until a date…", Icons.Outlined.CalendarMonth, onPickDate),
    TaskMenuEntry(
      if (prefix.isEmpty()) "Indefinitely" else "${prefix}indefinitely",
      Icons.Outlined.PauseCircle,
    ) {
      onAction(TaskAction.SnoozeIndefinitely)
    },
  )
}

/** A Material 3 Expressive menu of [groups], skipping empty ones. */
@Composable
fun TaskMenuPopup(
  expanded: Boolean,
  onDismiss: () -> Unit,
  groups: List<List<TaskMenuEntry>>,
) {
  val visible = groups.filter { it.isNotEmpty() }
  DropdownMenuPopup(expanded = expanded, onDismissRequest = onDismiss) {
    visible.forEachIndexed { groupIdx, entries ->
      if (groupIdx > 0) Spacer(Modifier.height(MenuDefaults.GroupSpacing))
      DropdownMenuGroup(shapes = MenuDefaults.groupShape(groupIdx, visible.size)) {
        entries.forEachIndexed { idx, entry ->
          DropdownMenuItem(
            text = { Text(entry.label) },
            leadingIcon = { Icon(entry.icon, contentDescription = null) },
            shape = MenuDefaults.itemShape(idx, entries.size).shape,
            onClick = {
              onDismiss()
              entry.onClick()
            },
          )
        }
      }
    }
  }
}

@Composable
private fun DoneSplitButton(
  enabled: Boolean,
  onDone: () -> Unit,
  earlierEntries: List<TaskMenuEntry>,
) {
  var menuOpen by remember { mutableStateOf(false) }
  SplitButtonLayout(
    leadingButton = {
      SplitButtonDefaults.LeadingButton(onClick = onDone, enabled = enabled) {
        Icon(Icons.Outlined.Check, contentDescription = null, modifier = Modifier.size(18.dp))
        Spacer(Modifier.size(6.dp))
        Text("Done")
      }
    },
    trailingButton = {
      Box {
        SplitButtonDefaults.TrailingButton(
          checked = menuOpen,
          onCheckedChange = { menuOpen = it },
          enabled = enabled,
          modifier = Modifier.semantics { contentDescription = "Done earlier" },
        ) {
          Icon(
            Icons.Outlined.KeyboardArrowDown,
            contentDescription = null,
            modifier = Modifier.size(SplitButtonDefaults.TrailingIconSize),
          )
        }
        TaskMenuPopup(
          expanded = menuOpen,
          onDismiss = { menuOpen = false },
          groups = listOf(earlierEntries),
        )
      }
    },
  )
}

@Composable
private fun MenuButton(
  label: String,
  icon: ImageVector,
  enabled: Boolean,
  groups: List<List<TaskMenuEntry>>,
) {
  var open by remember { mutableStateOf(false) }
  Box {
    FilledTonalButton(
      onClick = { open = true },
      enabled = enabled,
      contentPadding = PaddingValues(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 10.dp),
    ) {
      Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
      Spacer(Modifier.size(6.dp))
      Text(label)
      Spacer(Modifier.size(2.dp))
      Icon(
        Icons.Outlined.KeyboardArrowDown,
        contentDescription = null,
        modifier = Modifier.size(18.dp),
      )
    }
    TaskMenuPopup(expanded = open, onDismiss = { open = false }, groups = groups)
  }
}

@Composable
private fun ActionButton(label: String, icon: ImageVector, enabled: Boolean, onClick: () -> Unit) {
  FilledTonalButton(
    onClick = onClick,
    enabled = enabled,
    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
  ) {
    Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
    Spacer(Modifier.size(6.dp))
    Text(label)
  }
}

/** A date picker limited to past dates ([TaskDatePurpose.DONE]) or future ones (SNOOZE). */
@Composable
fun TaskDatePickerDialog(
  purpose: TaskDatePurpose,
  onDismiss: () -> Unit,
  onPick: (plainDate: String) -> Unit,
) {
  val today = remember { DateFormatting.todayLocalDate() }
  val initial = today.plus(if (purpose == TaskDatePurpose.DONE) -1 else 1, DateTimeUnit.DAY)
  val state =
    rememberDatePickerState(
      initialSelectedDateMillis = initial.atStartOfDayIn(TimeZone.UTC).toEpochMilliseconds(),
      selectableDates =
        object : SelectableDates {
          override fun isSelectableDate(utcTimeMillis: Long): Boolean {
            val date = utcMillisToDate(utcTimeMillis)
            return if (purpose == TaskDatePurpose.DONE) date <= today else date > today
          }

          override fun isSelectableYear(year: Int): Boolean =
            if (purpose == TaskDatePurpose.DONE) year <= today.year else year >= today.year
        },
    )
  DatePickerDialog(
    onDismissRequest = onDismiss,
    confirmButton = {
      TextButton(
        enabled = state.selectedDateMillis != null,
        onClick = { state.selectedDateMillis?.let { onPick(utcMillisToDate(it).toString()) } },
      ) {
        Text(if (purpose == TaskDatePurpose.DONE) "Mark done" else "Snooze")
      }
    },
    dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
  ) {
    DatePicker(
      state = state,
      title = {
        Text(
          text = if (purpose == TaskDatePurpose.DONE) "When was it done?" else "Snooze until",
          modifier = Modifier.padding(start = 24.dp, end = 12.dp, top = 16.dp),
          style = MaterialTheme.typography.labelLarge,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      },
    )
  }
}

private fun utcMillisToDate(millis: Long): LocalDate =
  Instant.fromEpochMilliseconds(millis).toLocalDateTime(TimeZone.UTC).date
