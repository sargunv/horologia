@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.FlightTakeoff
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material3.Badge
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.AwayPeriod
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskWithProjection
import dev.sargunv.horologia.shared.viewmodel.TaskAction
import dev.sargunv.horologia.shared.viewmodel.TaskSection
import dev.sargunv.horologia.shared.viewmodel.availableActionsFor
import dev.sargunv.horologia.shared.viewmodel.buildTaskSubtitle
import dev.sargunv.horologia.shared.viewmodel.shouldHideRedundantReason
import dev.sargunv.horologia.shared.viewmodel.showsAsDone
import dev.sargunv.horologia.ui.designsystem.HorologiaEmptyState
import dev.sargunv.horologia.ui.designsystem.HorologiaErrorState
import dev.sargunv.horologia.ui.designsystem.HorologiaGroupedListRow
import dev.sargunv.horologia.ui.designsystem.HorologiaLoadingState
import dev.sargunv.horologia.ui.designsystem.HorologiaRefreshableList
import dev.sargunv.horologia.ui.designsystem.HorologiaSectionHeader
import dev.sargunv.horologia.ui.designsystem.HorologiaSegmentedChoice
import dev.sargunv.horologia.ui.designsystem.HorologiaShapes
import dev.sargunv.horologia.ui.designsystem.HorologiaSpacing
import dev.sargunv.horologia.ui.designsystem.HorologiaTaskOverflowMenu
import dev.sargunv.horologia.ui.theme.LocalHorologiaSemanticColors

data class TaskFilterConfig<T>(
  val options: List<T>,
  val selected: T,
  val labelOf: (T) -> String,
  val onSelect: (T) -> Unit,
)

@Composable
fun <T> TaskListContent(
  sections: List<TaskSection>,
  areaMap: Map<String, String>,
  userMap: Map<String, String>,
  isLoading: Boolean,
  isRefreshing: Boolean,
  errorMessage: String?,
  completingTaskId: String?,
  activeAway: AwayPeriod?,
  onPressAway: (() -> Unit)?,
  filter: TaskFilterConfig<T>?,
  emptyTitle: String,
  emptyDescription: String,
  onRefresh: () -> Unit,
  onPressTask: (TaskWithProjection) -> Unit,
  onTaskAction: (TaskWithProjection, TaskAction) -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current
  val (doneSections, openSections) =
    sections.filter { it.items.isNotEmpty() }.partition { it.isDone }
  val hasItems = openSections.isNotEmpty()
  // Finished work follows the open work, or the empty state once everything is done.
  val shownSections = if (isLoading) emptyList() else openSections + doneSections

  HorologiaRefreshableList(
    isRefreshing = isRefreshing,
    onRefresh = onRefresh,
    verticalSpacing = HorologiaSpacing.md,
  ) {
    if (filter != null) {
      item(key = "filter") {
        HorologiaSegmentedChoice(
          options = filter.options,
          selected = filter.selected,
          labelOf = filter.labelOf,
          onSelect = filter.onSelect,
        )
      }
    }

    if (activeAway != null) {
      item(key = "away-banner") {
        Card(
          onClick = { onPressAway?.invoke() },
          enabled = onPressAway != null,
          shape = HorologiaShapes.sectionCard,
          colors =
            CardDefaults.cardColors(
              containerColor = semantics.todayContainer,
              contentColor = semantics.onTodayContainer,
            ),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.md),
            modifier =
              Modifier.fillMaxWidth()
                .padding(horizontal = HorologiaSpacing.lg, vertical = HorologiaSpacing.md),
          ) {
            Icon(
              imageVector = Icons.Outlined.FlightTakeoff,
              contentDescription = null,
              tint = semantics.onTodayContainer,
            )
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = "Away: ${activeAway.label}",
                style = MaterialTheme.typography.titleSmall,
                color = semantics.onTodayContainer,
              )
              Text(
                text =
                  "${DateFormatting.formatPlainDate(activeAway.startDate)} – ${DateFormatting.formatPlainDate(activeAway.endDate)}",
                style = MaterialTheme.typography.bodySmall,
                color = semantics.onTodayContainer.copy(alpha = 0.8f),
              )
            }
          }
        }
      }
    }

    when {
      isLoading -> {
        item(key = "loading") { HorologiaLoadingState() }
      }
      errorMessage != null && !hasItems -> {
        item(key = "error") {
          HorologiaErrorState(
            title = "Could not reach Horologia",
            message = errorMessage,
            onRetry = onRefresh,
          )
        }
      }
      !hasItems -> {
        item(key = "empty") {
          HorologiaEmptyState(
            title = emptyTitle,
            description = emptyDescription,
            icon = Icons.Outlined.CheckCircle,
          )
        }
      }
    }

    shownSections.forEach { section ->
      item(key = "section-${section.key}") {
        TaskSectionGroup(
          section = section,
          areaMap = areaMap,
          userMap = userMap,
          completingTaskId = completingTaskId,
          onPressTask = onPressTask,
          onTaskAction = onTaskAction,
        )
      }
    }
  }
}

@Composable
private fun TaskSectionGroup(
  section: TaskSection,
  areaMap: Map<String, String>,
  userMap: Map<String, String>,
  completingTaskId: String?,
  onPressTask: (TaskWithProjection) -> Unit,
  onTaskAction: (TaskWithProjection, TaskAction) -> Unit,
) {
  var expanded by rememberSaveable { mutableStateOf(false) }
  val items = section.visibleItems(expanded)
  Column(
    verticalArrangement = Arrangement.spacedBy(ListItemDefaults.SegmentedGap),
    modifier = Modifier.fillMaxWidth(),
  ) {
    HorologiaSectionHeader(
      title = section.title,
      count = section.items.size,
      tone = section.tone,
    )

    items.forEachIndexed { idx, item ->
      TaskRowItem(
        item = item,
        section = section,
        index = idx,
        count = items.size,
        subtitle = buildTaskSubtitle(item, areaMap, userMap, done = section.showsAsDone(item)),
        isCompleting = completingTaskId == item.id,
        onPress = { onPressTask(item) },
        onAction = { action -> onTaskAction(item, action) },
      )
    }

    if (section.canCollapse) {
      TextButton(
        onClick = { expanded = !expanded },
        modifier = Modifier.align(Alignment.CenterHorizontally),
      ) {
        Text(if (expanded) "Show less" else "Show all")
      }
    }
  }
}

@Composable
private fun TaskRowItem(
  item: TaskWithProjection,
  section: TaskSection,
  index: Int,
  count: Int,
  subtitle: String?,
  isCompleting: Boolean,
  onPress: () -> Unit,
  onAction: (TaskAction) -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current
  val actions = availableActionsFor(item)
  val done = section.showsAsDone(item)
  // While a tap is being saved, show the state it leads to.
  val checked = done != isCompleting

  val bucket = item.projection.bucket
  val reasonColor =
    when (bucket) {
      TaskStatusBucket.OVERDUE -> MaterialTheme.colorScheme.error
      TaskStatusBucket.DUE_TODAY -> semantics.today
      else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
  val circleTint =
    when {
      done && checked -> semantics.fresh
      isCompleting -> MaterialTheme.colorScheme.primary
      bucket == TaskStatusBucket.OVERDUE -> MaterialTheme.colorScheme.error
      bucket == TaskStatusBucket.DUE_TODAY -> semantics.today
      else -> MaterialTheme.colorScheme.outline
    }
  val hideReason = shouldHideRedundantReason(section, item)

  HorologiaGroupedListRow(
    index = index,
    count = count,
    onClick = onPress,
    leadingContent = {
      IconButton(
        onClick = { onAction(if (done) TaskAction.MarkNotDone else TaskAction.Complete()) },
        enabled = !isCompleting,
      ) {
        Icon(
          imageVector =
            when {
              !checked -> Icons.Outlined.RadioButtonUnchecked
              done -> Icons.Filled.CheckCircle
              else -> Icons.Outlined.CheckCircle
            },
          contentDescription =
            if (done) "Mark ${item.title} not done" else "Complete ${item.title}",
          tint = circleTint,
        )
      }
    },
    supportingContent =
      subtitle?.let {
        {
          Text(
            text = it,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      },
    trailingContent = {
      if (done) {
        item.projection.lastCompletedAt?.let {
          Text(
            text = DateFormatting.formatRelativeTime(it),
            maxLines = 1,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
        return@HorologiaGroupedListRow
      }
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(HorologiaSpacing.xs),
      ) {
        if (!hideReason) {
          Text(
            text = item.projection.reason,
            maxLines = 1,
            style = MaterialTheme.typography.labelMedium,
            fontWeight =
              if (bucket == TaskStatusBucket.OVERDUE || bucket == TaskStatusBucket.DUE_TODAY) {
                FontWeight.SemiBold
              } else {
                FontWeight.Normal
              },
            color = reasonColor,
          )
        }
        if (item.projection.openOccurrenceCount > 1) {
          Badge(
            containerColor = MaterialTheme.colorScheme.errorContainer,
            contentColor = MaterialTheme.colorScheme.onErrorContainer,
          ) {
            Text("×${item.projection.openOccurrenceCount}")
          }
        }
        HorologiaTaskOverflowMenu(
          taskTitle = item.title,
          actions = actions,
          onAction = onAction,
        )
      }
    },
  ) {
    Text(
      text = item.title,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
      textDecoration = if (done) TextDecoration.LineThrough else null,
      color =
        if (item.paused || done) MaterialTheme.colorScheme.onSurfaceVariant
        else MaterialTheme.colorScheme.onSurface,
    )
  }
}
