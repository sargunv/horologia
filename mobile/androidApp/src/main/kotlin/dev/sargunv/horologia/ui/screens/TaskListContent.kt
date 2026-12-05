@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.AwayPeriod
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskWithProjection
import dev.sargunv.horologia.shared.viewmodel.TaskSection
import dev.sargunv.horologia.shared.viewmodel.availableActionsFor
import dev.sargunv.horologia.shared.viewmodel.buildTaskSubtitle
import dev.sargunv.horologia.shared.viewmodel.shouldHideRedundantReason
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
  onCompleteTask: (TaskWithProjection) -> Unit,
  onDoTodayTask: (TaskWithProjection) -> Unit,
  onRemoveTaskDate: (TaskWithProjection) -> Unit,
  onSkipTask: (TaskWithProjection) -> Unit,
  onSnoozeTomorrow: (TaskWithProjection) -> Unit,
  onSnoozeNextWeek: (TaskWithProjection) -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current
  val hasItems = sections.any { it.items.isNotEmpty() }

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
      else -> {
        sections
          .filter { it.items.isNotEmpty() }
          .forEach { section ->
            item(key = "section-${section.key}") {
              TaskSectionGroup(
                section = section,
                areaMap = areaMap,
                userMap = userMap,
                completingTaskId = completingTaskId,
                onPressTask = onPressTask,
                onCompleteTask = onCompleteTask,
                onDoTodayTask = onDoTodayTask,
                onRemoveTaskDate = onRemoveTaskDate,
                onSkipTask = onSkipTask,
                onSnoozeTomorrow = onSnoozeTomorrow,
                onSnoozeNextWeek = onSnoozeNextWeek,
              )
            }
          }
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
  onCompleteTask: (TaskWithProjection) -> Unit,
  onDoTodayTask: (TaskWithProjection) -> Unit,
  onRemoveTaskDate: (TaskWithProjection) -> Unit,
  onSkipTask: (TaskWithProjection) -> Unit,
  onSnoozeTomorrow: (TaskWithProjection) -> Unit,
  onSnoozeNextWeek: (TaskWithProjection) -> Unit,
) {
  Column(
    verticalArrangement = Arrangement.spacedBy(ListItemDefaults.SegmentedGap),
    modifier = Modifier.fillMaxWidth(),
  ) {
    HorologiaSectionHeader(
      title = section.title,
      count = section.items.size,
      tone = section.tone,
    )

    section.items.forEachIndexed { idx, item ->
      TaskRowItem(
        item = item,
        section = section,
        index = idx,
        count = section.items.size,
        subtitle = buildTaskSubtitle(item, areaMap, userMap),
        isCompleting = completingTaskId == item.id,
        onPress = { onPressTask(item) },
        onComplete = { onCompleteTask(item) },
        onDoToday = { onDoTodayTask(item) },
        onRemoveDate = { onRemoveTaskDate(item) },
        onSkip = { onSkipTask(item) },
        onSnoozeTomorrow = { onSnoozeTomorrow(item) },
        onSnoozeNextWeek = { onSnoozeNextWeek(item) },
      )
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
  onComplete: () -> Unit,
  onDoToday: () -> Unit,
  onRemoveDate: () -> Unit,
  onSkip: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current
  val actions = availableActionsFor(item)

  val bucket = item.projection.bucket
  val reasonColor =
    when (bucket) {
      TaskStatusBucket.OVERDUE -> MaterialTheme.colorScheme.error
      TaskStatusBucket.DUE_TODAY -> semantics.today
      else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
  val circleTint =
    when {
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
      IconButton(onClick = onComplete, enabled = !isCompleting) {
        Icon(
          imageVector =
            if (isCompleting) Icons.Outlined.CheckCircle else Icons.Outlined.RadioButtonUnchecked,
          contentDescription = "Complete ${item.title}",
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
          onDoToday = onDoToday,
          onSnoozeTomorrow = onSnoozeTomorrow,
          onSnoozeNextWeek = onSnoozeNextWeek,
          onSkip = onSkip,
          onRemoveDate = onRemoveDate,
        )
      }
    },
  ) {
    Text(
      text = item.title,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
      color =
        if (item.paused) MaterialTheme.colorScheme.onSurfaceVariant
        else MaterialTheme.colorScheme.onSurface,
    )
  }
}
