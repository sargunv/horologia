@file:OptIn(
  ExperimentalLayoutApi::class,
  ExperimentalMaterial3Api::class,
  ExperimentalMaterial3ExpressiveApi::class,
)

package dev.sargunv.horologia.ui.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilledTonalToggleButton
import androidx.compose.material3.FilledTonalToggleButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButtonColors
import androidx.compose.material3.ToggleButtonShapes
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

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
