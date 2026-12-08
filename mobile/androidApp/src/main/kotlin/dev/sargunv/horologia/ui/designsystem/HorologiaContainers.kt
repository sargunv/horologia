@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedListItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.viewmodel.SectionTone
import dev.sargunv.horologia.shared.viewmodel.StatusTone
import dev.sargunv.horologia.ui.theme.LocalHorologiaSemanticColors

@Composable
fun statusToneColor(tone: StatusTone): Color {
  val semantics = LocalHorologiaSemanticColors.current
  return when (tone) {
    StatusTone.OVERDUE -> MaterialTheme.colorScheme.error
    StatusTone.TODAY -> semantics.today
    StatusTone.FRESH -> semantics.fresh
    StatusTone.MUTED -> MaterialTheme.colorScheme.onSurfaceVariant
  }
}

@Composable
fun sectionToneColor(tone: SectionTone): Color {
  val semantics = LocalHorologiaSemanticColors.current
  return when (tone) {
    SectionTone.OVERDUE -> MaterialTheme.colorScheme.error
    SectionTone.TODAY -> semantics.today
    SectionTone.MUTED -> MaterialTheme.colorScheme.onSurfaceVariant
  }
}

/** Centered, responsive scrolling form/detail column with standardized gutters and max width. */
@Composable
fun HorologiaScreenColumn(
  modifier: Modifier = Modifier,
  contentPadding: PaddingValues =
    PaddingValues(
      horizontal = HorologiaSpacing.lg,
      vertical = HorologiaSpacing.md,
    ),
  verticalSpacing: Dp = HorologiaSpacing.lg,
  maxWidth: Dp = HorologiaLayout.maxContentWidth,
  content: @Composable ColumnScope.() -> Unit,
) {
  Box(
    contentAlignment = Alignment.TopCenter,
    modifier = modifier.fillMaxSize().imePadding(),
  ) {
    Column(
      verticalArrangement = Arrangement.spacedBy(verticalSpacing),
      modifier =
        Modifier.fillMaxWidth()
          .widthIn(max = maxWidth)
          .verticalScroll(rememberScrollState())
          .navigationBarsPadding()
          .padding(contentPadding),
      content = content,
    )
  }
}

/** Centered, responsive pull-to-refresh list container with standardized padding and max width. */
@Composable
fun HorologiaRefreshableList(
  isRefreshing: Boolean,
  onRefresh: () -> Unit,
  modifier: Modifier = Modifier,
  verticalSpacing: Dp = HorologiaSpacing.md,
  bottomPadding: Dp = HorologiaSpacing.listBottomFabClearance,
  maxWidth: Dp = HorologiaLayout.maxContentWidth,
  content: LazyListScope.() -> Unit,
) {
  PullToRefreshBox(
    isRefreshing = isRefreshing,
    onRefresh = onRefresh,
    modifier = modifier.fillMaxSize(),
  ) {
    Box(contentAlignment = Alignment.TopCenter, modifier = Modifier.fillMaxSize()) {
      LazyColumn(
        contentPadding =
          PaddingValues(
            start = HorologiaSpacing.lg,
            end = HorologiaSpacing.lg,
            top = HorologiaSpacing.sm,
            bottom = bottomPadding,
          ),
        verticalArrangement = Arrangement.spacedBy(verticalSpacing),
        modifier = Modifier.fillMaxWidth().widthIn(max = maxWidth),
        content = content,
      )
    }
  }
}

/** Canonical labeled surface section used across all forms and detail screens. */
@Composable
fun HorologiaSection(
  modifier: Modifier = Modifier,
  title: String? = null,
  contentPadding: PaddingValues = PaddingValues(HorologiaSpacing.lg),
  content: @Composable ColumnScope.() -> Unit,
) {
  Column(
    verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.sm),
    modifier = modifier.fillMaxWidth(),
  ) {
    if (title != null) {
      Text(
        text = title,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = HorologiaSpacing.xs),
      )
    }
    Surface(
      color = MaterialTheme.colorScheme.surfaceContainerLow,
      shape = HorologiaShapes.sectionCard,
      modifier = Modifier.fillMaxWidth(),
    ) {
      Column(
        verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.md),
        modifier = Modifier.fillMaxWidth().padding(contentPadding),
        content = content,
      )
    }
  }
}

/** Subtle nested container inside a [HorologiaSection], e.g., for schedule previews. */
@Composable
fun HorologiaInsetSurface(
  modifier: Modifier = Modifier,
  contentPadding: PaddingValues = PaddingValues(horizontal = 14.dp, vertical = HorologiaSpacing.md),
  content: @Composable ColumnScope.() -> Unit,
) {
  Surface(
    color = MaterialTheme.colorScheme.surfaceContainer,
    shape = HorologiaShapes.insetCard,
    modifier = modifier.fillMaxWidth(),
  ) {
    Column(
      verticalArrangement = Arrangement.spacedBy(6.dp),
      modifier = Modifier.fillMaxWidth().padding(contentPadding),
      content = content,
    )
  }
}

/**
 * Canonical Material 3 Expressive segmented list row with automatic group corner & press morphs.
 */
@Composable
fun HorologiaGroupedListRow(
  index: Int,
  count: Int,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  leadingContent: (@Composable () -> Unit)? = null,
  supportingContent: (@Composable () -> Unit)? = null,
  trailingContent: (@Composable () -> Unit)? = null,
  content: @Composable () -> Unit,
) {
  SegmentedListItem(
    onClick = onClick,
    shapes = ListItemDefaults.segmentedShapes(index = index, count = count),
    colors =
      ListItemDefaults.segmentedColors(
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
      ),
    leadingContent = leadingContent,
    supportingContent = supportingContent,
    trailingContent = trailingContent,
    modifier = modifier.fillMaxWidth(),
    content = content,
  )
}

/** Canonical grouped-list section header with optional right-aligned count. */
@Composable
fun HorologiaSectionHeader(
  title: String,
  count: Int? = null,
  tone: SectionTone = SectionTone.MUTED,
  modifier: Modifier = Modifier,
) {
  Row(
    verticalAlignment = Alignment.CenterVertically,
    modifier =
      modifier
        .fillMaxWidth()
        .padding(horizontal = HorologiaSpacing.xs, vertical = HorologiaSpacing.xs),
  ) {
    Text(
      text = title,
      style = MaterialTheme.typography.titleSmall,
      color = sectionToneColor(tone),
    )
    if (count != null) {
      Spacer(Modifier.weight(1f))
      Text(
        text = count.toString(),
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
}

/** Status indicator dot + semantic label row. */
@Composable
fun HorologiaStatusDotRow(
  label: String,
  tone: StatusTone,
  modifier: Modifier = Modifier,
) {
  val color = statusToneColor(tone)
  Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
    modifier = modifier,
  ) {
    Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(color))
    Text(
      text = label,
      style = MaterialTheme.typography.titleSmall,
      color = color,
    )
  }
}

/** Standardized key/value metadata row inside a [HorologiaSection]. */
@Composable
fun HorologiaKeyValueRow(label: String, value: String, modifier: Modifier = Modifier) {
  Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.SpaceBetween,
    modifier = modifier.fillMaxWidth(),
  ) {
    Text(text = label, style = MaterialTheme.typography.bodyMedium)
    Text(
      text = value,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
  }
}

/** Standardized label + optional description + Switch row; the whole row toggles. */
@Composable
fun HorologiaToggleRow(
  label: String,
  checked: Boolean,
  onCheckedChange: (Boolean) -> Unit,
  modifier: Modifier = Modifier,
  description: String? = null,
) {
  Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.md),
    modifier =
      modifier
        .fillMaxWidth()
        .toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange),
  ) {
    Column(
      verticalArrangement = Arrangement.spacedBy(2.dp),
      modifier = Modifier.weight(1f),
    ) {
      Text(
        text = label,
        style = MaterialTheme.typography.bodyLarge,
        color = MaterialTheme.colorScheme.onSurface,
      )
      if (description != null) {
        Text(
          text = description,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
    Switch(checked = checked, onCheckedChange = null)
  }
}

@Composable
fun HorologiaLoadingState(modifier: Modifier = Modifier) {
  Box(
    contentAlignment = Alignment.Center,
    modifier = modifier.fillMaxWidth().padding(vertical = 56.dp),
  ) {
    LoadingIndicator()
  }
}

@Composable
fun HorologiaErrorState(
  title: String,
  message: String,
  onRetry: () -> Unit,
  modifier: Modifier = Modifier,
) {
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(HorologiaSpacing.md),
    modifier = modifier.fillMaxWidth().padding(horizontal = HorologiaSpacing.xxl, vertical = 48.dp),
  ) {
    Text(
      text = title,
      style = MaterialTheme.typography.titleMedium,
      color = MaterialTheme.colorScheme.error,
      textAlign = TextAlign.Center,
    )
    Text(
      text = message,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      textAlign = TextAlign.Center,
    )
    FilledTonalButton(onClick = onRetry) { Text("Try again") }
  }
}

@Composable
fun HorologiaEmptyState(
  title: String,
  description: String,
  modifier: Modifier = Modifier,
  icon: ImageVector? = null,
) {
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(10.dp),
    modifier = modifier.fillMaxWidth().padding(horizontal = HorologiaSpacing.xxl, vertical = 56.dp),
  ) {
    if (icon != null) {
      Box(
        contentAlignment = Alignment.Center,
        modifier =
          Modifier.size(64.dp)
            .clip(CircleShape)
            .background(MaterialTheme.colorScheme.primaryContainer),
      ) {
        Icon(
          imageVector = icon,
          contentDescription = null,
          tint = MaterialTheme.colorScheme.onPrimaryContainer,
          modifier = Modifier.size(30.dp),
        )
      }
    }
    Text(
      text = title,
      style = MaterialTheme.typography.titleLarge,
      color = MaterialTheme.colorScheme.onSurface,
      textAlign = TextAlign.Center,
    )
    Text(
      text = description,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      textAlign = TextAlign.Center,
    )
  }
}
