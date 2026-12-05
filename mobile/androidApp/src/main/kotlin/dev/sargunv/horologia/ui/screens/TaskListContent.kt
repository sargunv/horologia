@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.FlightTakeoff
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.SkipNext
import androidx.compose.material3.Badge
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.AwayPeriod
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.TaskWithProjection
import dev.sargunv.horologia.shared.viewmodel.SectionTone
import dev.sargunv.horologia.shared.viewmodel.TaskSection
import dev.sargunv.horologia.shared.viewmodel.buildTaskSubtitle
import dev.sargunv.horologia.shared.viewmodel.shouldHideRedundantReason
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
  onSkipTask: (TaskWithProjection) -> Unit,
  onSnoozeTomorrow: (TaskWithProjection) -> Unit,
  onSnoozeNextWeek: (TaskWithProjection) -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current
  val hasItems = sections.any { it.items.isNotEmpty() }

  PullToRefreshBox(
    isRefreshing = isRefreshing,
    onRefresh = onRefresh,
    modifier = Modifier.fillMaxSize(),
  ) {
    LazyColumn(
      contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 96.dp),
      verticalArrangement = Arrangement.spacedBy(14.dp),
      modifier = Modifier.fillMaxSize(),
    ) {
      if (filter != null) {
        item(key = "filter") {
          SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
            filter.options.forEachIndexed { idx, opt ->
              SegmentedButton(
                selected = opt == filter.selected,
                onClick = { filter.onSelect(opt) },
                shape = SegmentedButtonDefaults.itemShape(index = idx, count = filter.options.size),
                label = { Text(filter.labelOf(opt), maxLines = 1) },
              )
            }
          }
        }
      }

      if (activeAway != null) {
        item(key = "away-banner") {
          Card(
            onClick = { onPressAway?.invoke() },
            enabled = onPressAway != null,
            colors =
              CardDefaults.cardColors(
                containerColor = semantics.todayContainer,
                contentColor = semantics.onTodayContainer,
              ),
            modifier = Modifier.fillMaxWidth(),
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(12.dp),
              modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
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
          item(key = "loading") {
            Box(
              contentAlignment = Alignment.Center,
              modifier = Modifier.fillMaxWidth().padding(vertical = 56.dp),
            ) {
              LoadingIndicator()
            }
          }
        }
        errorMessage != null && !hasItems -> {
          item(key = "error") {
            Column(
              horizontalAlignment = Alignment.CenterHorizontally,
              verticalArrangement = Arrangement.spacedBy(12.dp),
              modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 48.dp),
            ) {
              Text(
                text = "Could not reach Horologia",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.error,
                textAlign = TextAlign.Center,
              )
              Text(
                text = errorMessage,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
              )
              FilledTonalButton(onClick = onRefresh) { Text("Try again") }
            }
          }
        }
        !hasItems -> {
          item(key = "empty") {
            Column(
              horizontalAlignment = Alignment.CenterHorizontally,
              verticalArrangement = Arrangement.spacedBy(10.dp),
              modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 56.dp),
            ) {
              Box(
                contentAlignment = Alignment.Center,
                modifier =
                  Modifier.size(64.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primaryContainer),
              ) {
                Icon(
                  imageVector = Icons.Outlined.CheckCircle,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.onPrimaryContainer,
                  modifier = Modifier.size(30.dp),
                )
              }
              Text(
                text = emptyTitle,
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onSurface,
                textAlign = TextAlign.Center,
              )
              Text(
                text = emptyDescription,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
              )
            }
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
}

@Composable
private fun TaskSectionGroup(
  section: TaskSection,
  areaMap: Map<String, String>,
  userMap: Map<String, String>,
  completingTaskId: String?,
  onPressTask: (TaskWithProjection) -> Unit,
  onCompleteTask: (TaskWithProjection) -> Unit,
  onSkipTask: (TaskWithProjection) -> Unit,
  onSnoozeTomorrow: (TaskWithProjection) -> Unit,
  onSnoozeNextWeek: (TaskWithProjection) -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current
  val headerColor =
    when (section.tone) {
      SectionTone.OVERDUE -> MaterialTheme.colorScheme.error
      SectionTone.TODAY -> semantics.today
      SectionTone.MUTED -> MaterialTheme.colorScheme.onSurfaceVariant
    }

  Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.fillMaxWidth()) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
    ) {
      Text(
        text = section.title,
        style = MaterialTheme.typography.titleSmall,
        color = headerColor,
      )
      Spacer(Modifier.weight(1f))
      Text(
        text = section.items.size.toString(),
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }

    section.items.forEachIndexed { idx, item ->
      val topR = if (idx == 0) 20.dp else 4.dp
      val bottomR = if (idx == section.items.lastIndex) 20.dp else 4.dp
      val shape =
        RoundedCornerShape(
          topStart = topR,
          topEnd = topR,
          bottomStart = bottomR,
          bottomEnd = bottomR,
        )
      TaskRowItem(
        item = item,
        section = section,
        shape = shape,
        subtitle = buildTaskSubtitle(item, areaMap, userMap),
        isCompleting = completingTaskId == item.id,
        onPress = { onPressTask(item) },
        onComplete = { onCompleteTask(item) },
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
  shape: RoundedCornerShape,
  subtitle: String?,
  isCompleting: Boolean,
  onPress: () -> Unit,
  onComplete: () -> Unit,
  onSkip: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
) {
  val semantics = LocalHorologiaSemanticColors.current
  var menuExpanded by remember { mutableStateOf(false) }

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

  ListItem(
    colors =
      ListItemDefaults.colors(
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
      ),
    modifier = Modifier.fillMaxWidth().clip(shape).clickable(onClick = onPress),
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
    headlineContent = {
      Text(
        text = item.title,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        color =
          if (item.paused) MaterialTheme.colorScheme.onSurfaceVariant
          else MaterialTheme.colorScheme.onSurface,
      )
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
        horizontalArrangement = Arrangement.spacedBy(4.dp),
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
        Box {
          IconButton(onClick = { menuExpanded = true }) {
            Icon(
              imageVector = Icons.Outlined.MoreVert,
              contentDescription = "More actions for ${item.title}",
              tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          }
          DropdownMenuPopup(
            expanded = menuExpanded,
            onDismissRequest = { menuExpanded = false },
          ) {
            DropdownMenuGroup(shapes = MenuDefaults.groupShapes()) {
              DropdownMenuItem(
                text = { Text("Snooze until tomorrow") },
                leadingIcon = { Icon(Icons.Outlined.Schedule, contentDescription = null) },
                shape = MenuDefaults.itemShape(0, 3).shape,
                onClick = {
                  menuExpanded = false
                  onSnoozeTomorrow()
                },
              )
              DropdownMenuItem(
                text = { Text("Snooze 1 week") },
                leadingIcon = { Icon(Icons.Outlined.CalendarToday, contentDescription = null) },
                shape = MenuDefaults.itemShape(1, 3).shape,
                onClick = {
                  menuExpanded = false
                  onSnoozeNextWeek()
                },
              )
              DropdownMenuItem(
                text = { Text("Skip") },
                leadingIcon = { Icon(Icons.Outlined.SkipNext, contentDescription = null) },
                shape = MenuDefaults.itemShape(2, 3).shape,
                onClick = {
                  menuExpanded = false
                  onSkip()
                },
              )
            }
          }
        }
      }
    },
  )
}
