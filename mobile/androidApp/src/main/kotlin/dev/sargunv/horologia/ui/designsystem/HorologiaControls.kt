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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.SkipNext
import androidx.compose.material.icons.outlined.Today
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilledTonalToggleButton
import androidx.compose.material3.FilledTonalToggleButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButtonColors
import androidx.compose.material3.ToggleButtonShapes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.viewmodel.TaskAvailableActions

/**
 * Shared color tokens for all toggle/choice controls across Horologia.
 *
 * Quiet neutral container when unselected, crisp primaryContainer accent when selected — one visual
 * language for filters, schedule modes, weekdays, duration units, and area pickers.
 */
@Composable
fun horologiaChoiceToggleColors(): ToggleButtonColors =
  FilledTonalToggleButtonDefaults.colors(
    containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
    contentColor = MaterialTheme.colorScheme.onSurfaceVariant,
    checkedContainerColor = MaterialTheme.colorScheme.primaryContainer,
    checkedContentColor = MaterialTheme.colorScheme.onPrimaryContainer,
  )

@Composable
private fun connectedToggleShape(index: Int, count: Int): ToggleButtonShapes =
  when {
    count <= 1 ->
      ToggleButtonShapes(
        shape = CircleShape,
        pressedShape = RoundedCornerShape(12.dp),
        checkedShape = CircleShape,
      )
    index == 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
    index == count - 1 -> ButtonGroupDefaults.connectedTrailingButtonShapes()
    else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
  }

/**
 * Material 3 Expressive connected single-choice control.
 *
 * Replaces legacy `SingleChoiceSegmentedButtonRow` across filters, schedule modes, and units.
 */
@Composable
fun <T> HorologiaSegmentedChoice(
  options: List<T>,
  selected: T,
  labelOf: (T) -> String,
  onSelect: (T) -> Unit,
  modifier: Modifier = Modifier,
) {
  val colors = horologiaChoiceToggleColors()
  Row(
    horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween),
    modifier = modifier.fillMaxWidth(),
  ) {
    options.forEachIndexed { idx, opt ->
      val isSelected = opt == selected
      FilledTonalToggleButton(
        checked = isSelected,
        onCheckedChange = { if (!isSelected) onSelect(opt) },
        shapes = connectedToggleShape(idx, options.size),
        colors = colors,
        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
        modifier = Modifier.weight(1f).heightIn(min = 40.dp).semantics { role = Role.RadioButton },
      ) {
        Text(
          text = labelOf(opt),
          maxLines = 1,
          softWrap = false,
          overflow = TextOverflow.Ellipsis,
          style = MaterialTheme.typography.labelLarge,
          fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
        )
      }
    }
  }
}

/**
 * Material 3 Expressive connected multi-select row (e.g., weekday toggles `M T W T F S S`).
 *
 * Uses the exact same connected toggle shapes and colors as [HorologiaSegmentedChoice] with
 * centered single-glyph labels.
 */
@Composable
fun <T> HorologiaMultiToggleRow(
  options: List<T>,
  selected: Set<T>,
  labelOf: (T) -> String,
  onToggle: (T) -> Unit,
  modifier: Modifier = Modifier,
) {
  val colors = horologiaChoiceToggleColors()
  Row(
    horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween),
    modifier = modifier.fillMaxWidth(),
  ) {
    options.forEachIndexed { idx, opt ->
      val isSelected = opt in selected
      FilledTonalToggleButton(
        checked = isSelected,
        onCheckedChange = { onToggle(opt) },
        shapes = connectedToggleShape(idx, options.size),
        colors = colors,
        contentPadding = PaddingValues(0.dp),
        modifier = Modifier.weight(1f).heightIn(min = 40.dp),
      ) {
        Text(
          text = labelOf(opt),
          maxLines = 1,
          softWrap = false,
          style = MaterialTheme.typography.labelLarge,
          fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
        )
      }
    }
  }
}

/**
 * Wrapping choice-pill flow (e.g., Area selector) built from the exact same M3 Expressive
 * [FilledTonalToggleButton] family — no wireframe chip borders or layout-shifting checkmarks.
 */
@Composable
fun <T> HorologiaChoiceFlow(
  options: List<T>,
  selected: T,
  labelOf: (T) -> String,
  onSelect: (T) -> Unit,
  modifier: Modifier = Modifier,
) {
  val colors = horologiaChoiceToggleColors()
  val pillShapes =
    ToggleButtonShapes(
      shape = CircleShape,
      pressedShape = RoundedCornerShape(10.dp),
      checkedShape = RoundedCornerShape(12.dp),
    )

  FlowRow(
    horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    modifier = modifier.fillMaxWidth(),
  ) {
    options.forEach { opt ->
      val isSelected = opt == selected
      FilledTonalToggleButton(
        checked = isSelected,
        onCheckedChange = { if (!isSelected) onSelect(opt) },
        shapes = pillShapes,
        colors = colors,
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 0.dp),
        modifier = Modifier.heightIn(min = 36.dp).semantics { role = Role.RadioButton },
      ) {
        Text(
          text = labelOf(opt),
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          style = MaterialTheme.typography.labelLarge,
          fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
        )
      }
    }
  }
}

/** Standardized numeric stepper row using circular tonal icon buttons. */
@Composable
fun HorologiaStepperRow(
  label: String,
  value: Int,
  min: Int,
  max: Int,
  onChange: (Int) -> Unit,
  modifier: Modifier = Modifier,
) {
  Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    modifier = modifier.fillMaxWidth(),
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

/**
 * Contextual, explicitly labeled task actions for the Task Detail screen.
 *
 * Only actions valid for the task's schedule archetype are rendered (e.g., an Anytime one-off task
 * offers Done and Do today — never Skip or Snooze).
 */
@Composable
fun HorologiaTaskActionBar(
  actions: TaskAvailableActions,
  acting: Boolean,
  onComplete: () -> Unit,
  onDoToday: () -> Unit,
  onSkip: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
  modifier: Modifier = Modifier,
) {
  if (!actions.hasPrimaryActions) return
  var snoozeOpen by remember { mutableStateOf(false) }

  FlowRow(
    horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    modifier = modifier.fillMaxWidth(),
  ) {
    if (actions.canComplete) {
      Button(
        onClick = onComplete,
        enabled = !acting,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
      ) {
        Icon(Icons.Outlined.Check, contentDescription = null, modifier = Modifier.size(18.dp))
        Spacer(Modifier.size(6.dp))
        Text("Done")
      }
    }

    if (actions.canDoToday) {
      FilledTonalButton(
        onClick = onDoToday,
        enabled = !acting,
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
      ) {
        Icon(Icons.Outlined.Today, contentDescription = null, modifier = Modifier.size(18.dp))
        Spacer(Modifier.size(6.dp))
        Text("Do today")
      }
    }

    if (actions.canSnooze) {
      Box {
        FilledTonalButton(
          onClick = { snoozeOpen = true },
          enabled = !acting,
          contentPadding = PaddingValues(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 10.dp),
        ) {
          Icon(Icons.Outlined.Schedule, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.size(6.dp))
          Text("Snooze")
          Spacer(Modifier.size(2.dp))
          Icon(
            Icons.Outlined.KeyboardArrowDown,
            contentDescription = null,
            modifier = Modifier.size(18.dp),
          )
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

    if (actions.canSkip) {
      FilledTonalButton(
        onClick = onSkip,
        enabled = !acting,
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
      ) {
        Icon(Icons.Outlined.SkipNext, contentDescription = null, modifier = Modifier.size(18.dp))
        Spacer(Modifier.size(6.dp))
        Text("Skip")
      }
    }
  }
}

private data class OverflowMenuAction(
  val label: String,
  val icon: ImageVector,
  val onClick: () -> Unit,
)

/**
 * Contextual overflow menu for task rows and headers — omits actions that do not apply to the task.
 */
@Composable
fun HorologiaTaskOverflowMenu(
  taskTitle: String,
  actions: TaskAvailableActions,
  onDoToday: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
  onSkip: () -> Unit,
  onRemoveDate: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val items = buildList {
    if (actions.canDoToday) {
      add(OverflowMenuAction("Do today", Icons.Outlined.Today, onDoToday))
    }
    if (actions.canSnooze) {
      add(OverflowMenuAction("Snooze until tomorrow", Icons.Outlined.Schedule, onSnoozeTomorrow))
      add(OverflowMenuAction("Snooze 1 week", Icons.Outlined.CalendarToday, onSnoozeNextWeek))
    }
    if (actions.canSkip) {
      add(OverflowMenuAction("Skip this time", Icons.Outlined.SkipNext, onSkip))
    }
    if (actions.canRemoveDate) {
      add(OverflowMenuAction("Remove date", Icons.Outlined.EventBusy, onRemoveDate))
    }
  }
  if (items.isEmpty()) return

  var expanded by remember { mutableStateOf(false) }
  Box(modifier = modifier) {
    IconButton(onClick = { expanded = true }) {
      Icon(
        imageVector = Icons.Outlined.MoreVert,
        contentDescription = "More actions for $taskTitle",
        tint = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    DropdownMenuPopup(expanded = expanded, onDismissRequest = { expanded = false }) {
      DropdownMenuGroup(shapes = MenuDefaults.groupShapes()) {
        items.forEachIndexed { idx, action ->
          DropdownMenuItem(
            text = { Text(action.label) },
            leadingIcon = { Icon(action.icon, contentDescription = null) },
            shape = MenuDefaults.itemShape(idx, items.size).shape,
            onClick = {
              expanded = false
              action.onClick()
            },
          )
        }
      }
    }
  }
}
