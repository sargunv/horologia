package dev.sargunv.horologia.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.text.format.DateFormat
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.expressiveLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.CircularProgressIndicator
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.components.CircleIconButton
import androidx.glance.appwidget.components.FilledButton
import androidx.glance.appwidget.components.Scaffold
import androidx.glance.appwidget.components.TitleBar
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.material3.ColorProviders
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import dev.sargunv.horologia.MainActivity
import dev.sargunv.horologia.R
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.WidgetSummary
import dev.sargunv.horologia.shared.model.WidgetTaskItem
import dev.sargunv.horologia.shared.model.WidgetView
import java.util.Date

/** Wallpaper-based dynamic color on Android 12+, the app's baseline Material 3 scheme before. */
@Composable
internal fun TasksWidgetTheme(content: @Composable () -> Unit) {
  GlanceTheme(
    colors =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) GlanceTheme.colors else FallbackColors,
    content = content,
  )
}

/** Matches the app's own pre-Android 12 scheme in `HorologiaTheme`. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
private val FallbackColors =
  ColorProviders(light = expressiveLightColorScheme(), dark = darkColorScheme())

@Composable
internal fun TasksWidgetContent(snapshot: TasksWidgetSnapshot) {
  val context = LocalContext.current
  val summary = snapshot.summary
  val wide = LocalSize.current.width >= TasksWidgetSizes.wideShort.width
  Scaffold(
    titleBar = {
      TitleBar(
        startIcon = ImageProvider(R.drawable.ic_brand_mark),
        title = snapshot.config.title(context),
        iconColor = GlanceTheme.colors.primary,
        textColor = GlanceTheme.colors.onSurface,
        modifier = GlanceModifier.clickable(openAppAction(context)),
        actions = {
          if (summary != null && !snapshot.signedOut) DueCount(summary, snapshot.config.view, wide)
          // Compact widths give the title (and short status lines) the room instead.
          if (wide && !snapshot.signedOut) {
            CircleIconButton(
              imageProvider = ImageProvider(R.drawable.ic_widget_refresh),
              contentDescription = context.getString(R.string.widget_refresh),
              onClick = actionRunCallback<RefreshAction>(),
              backgroundColor = null,
              contentColor = GlanceTheme.colors.onSurfaceVariant,
            )
          }
        },
      )
    },
    horizontalPadding = 0.dp,
    modifier = GlanceModifier.padding(bottom = 12.dp),
  ) {
    when {
      snapshot.signedOut ->
        MessageContent(
          icon = null,
          title = context.getString(R.string.widget_signed_out_title),
          button = context.getString(R.string.widget_open_app) to openAppAction(context),
        )
      summary == null && snapshot.error != null ->
        MessageContent(
          icon = R.drawable.ic_widget_cloud_off,
          title = context.getString(R.string.widget_error_title),
          button = context.getString(R.string.widget_retry) to actionRunCallback<RefreshAction>(),
        )
      summary == null ->
        Box(contentAlignment = Alignment.Center, modifier = GlanceModifier.fillMaxSize()) {
          CircularProgressIndicator(color = GlanceTheme.colors.primary)
        }
      else ->
        Column(modifier = GlanceModifier.fillMaxSize()) {
          if (snapshot.error != null) StaleNotice(snapshot.fetchedAtMillis)
          if (summary.items.isEmpty()) {
            EmptyContent(snapshot.config.view)
          } else {
            TaskList(
              items = summary.items,
              moreCount = summary.totalCount - summary.items.size,
              pendingTaskIds = snapshot.pendingTaskIds,
            )
          }
        }
    }
  }
}

@Composable
private fun TaskList(items: List<WidgetTaskItem>, moreCount: Int, pendingTaskIds: Set<String>) {
  val context = LocalContext.current
  LazyColumn(modifier = GlanceModifier.fillMaxSize().padding(horizontal = 8.dp)) {
    itemsIndexed(items, itemId = { _, item -> item.id.hashCode().toLong() }) { index, item ->
      TaskRow(
        item = item,
        shape = TileShape.of(index, items.size),
        pending = item.id in pendingTaskIds,
      )
    }
    if (moreCount > 0) {
      item(itemId = Long.MIN_VALUE) {
        Text(
          text = context.getString(R.string.widget_more, moreCount),
          style =
            TextStyle(
              color = GlanceTheme.colors.primary,
              fontSize = 14.sp,
              fontWeight = FontWeight.Medium,
            ),
          modifier =
            GlanceModifier.fillMaxWidth()
              .clickable(openAppAction(context))
              .padding(horizontal = 8.dp, vertical = 10.dp),
        )
      }
    }
  }
}

/** Where a row sits in the grouped list, which decides which of its corners are rounded. */
private enum class TileShape(val background: Int, val ripple: Int) {
  Single(R.drawable.widget_tile_single, R.drawable.widget_tile_single_ripple),
  Top(R.drawable.widget_tile_top, R.drawable.widget_tile_top_ripple),
  Middle(R.drawable.widget_tile_middle, R.drawable.widget_tile_middle_ripple),
  Bottom(R.drawable.widget_tile_bottom, R.drawable.widget_tile_bottom_ripple);

  companion object {
    fun of(index: Int, count: Int): TileShape =
      when {
        count == 1 -> Single
        index == 0 -> Top
        index == count - 1 -> Bottom
        else -> Middle
      }
  }
}

/**
 * One line per task: a ring that completes it, the title, and the status when there's room. The
 * ring turns red for overdue tasks so narrow widgets, which drop the status text, still show it.
 */
@Composable
private fun TaskRow(item: WidgetTaskItem, shape: TileShape, pending: Boolean) {
  val context = LocalContext.current
  val wide = LocalSize.current.width >= TasksWidgetSizes.wideShort.width
  val overdue = item.bucket == TaskStatusBucket.OVERDUE && !pending
  val last = shape == TileShape.Single || shape == TileShape.Bottom

  Box(modifier = GlanceModifier.fillMaxWidth().padding(bottom = if (last) 0.dp else 2.dp)) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      modifier =
        GlanceModifier.fillMaxWidth()
          .height(TaskRowHeight)
          .background(ImageProvider(shape.background))
          .clickable(openTaskAction(context, item.id), rippleOverride = shape.ripple)
          .padding(end = if (wide) 16.dp else 12.dp),
    ) {
      val ring =
        GlanceModifier.width(40.dp).height(TaskRowHeight).semantics {
          contentDescription = context.getString(R.string.widget_complete_task, item.title)
        }
      Box(
        contentAlignment = Alignment.Center,
        modifier =
          if (pending) ring
          else
            ring.clickable(
              actionRunCallback<CompleteTaskAction>(
                actionParametersOf(CompleteTaskAction.TaskIdKey to item.id),
              ),
              rippleOverride = R.drawable.widget_ripple_circle,
            ),
      ) {
        Image(
          provider =
            ImageProvider(
              if (pending) R.drawable.ic_widget_task_done else R.drawable.ic_widget_task_open,
            ),
          contentDescription = null,
          colorFilter =
            ColorFilter.tint(
              when {
                pending -> GlanceTheme.colors.primary
                overdue -> GlanceTheme.colors.error
                else -> GlanceTheme.colors.outline
              },
            ),
          modifier = GlanceModifier.size(22.dp),
        )
      }
      Text(
        text = item.title,
        maxLines = 1,
        style =
          TextStyle(
            color =
              if (pending) GlanceTheme.colors.onSurfaceVariant else GlanceTheme.colors.onSurface,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            textDecoration = if (pending) TextDecoration.LineThrough else TextDecoration.None,
          ),
        modifier = GlanceModifier.defaultWeight(),
      )
      if (wide && item.reason.isNotBlank()) {
        Text(
          text = item.reason,
          maxLines = 1,
          style =
            TextStyle(
              color =
                if (overdue) GlanceTheme.colors.error else GlanceTheme.colors.onSurfaceVariant,
              fontSize = 12.sp,
              fontWeight = if (overdue) FontWeight.Medium else FontWeight.Normal,
            ),
          modifier = GlanceModifier.padding(start = 8.dp),
        )
      }
    }
  }
}

/** "9 due" in the title bar, like the iOS widget's header; just the number on narrow widgets. */
@Composable
private fun DueCount(summary: WidgetSummary, view: WidgetView, wide: Boolean) {
  val due = summary.overdueCount + summary.dueTodayCount
  if (view == WidgetView.ANYTIME || due == 0) return
  val label = LocalContext.current.getString(R.string.widget_due_count, due)
  Text(
    text = if (wide) label else due.toString(),
    maxLines = 1,
    style =
      TextStyle(
        color =
          if (summary.overdueCount > 0) GlanceTheme.colors.error
          else GlanceTheme.colors.onSurfaceVariant,
        fontSize = 14.sp,
        fontWeight = FontWeight.Medium,
      ),
    modifier =
      GlanceModifier.padding(start = 8.dp, end = if (wide) 4.dp else 16.dp).semantics {
        contentDescription = label
      },
  )
}

@Composable
private fun StaleNotice(fetchedAtMillis: Long) {
  val context = LocalContext.current
  val text =
    if (fetchedAtMillis > 0) {
      context.getString(
        R.string.widget_offline_updated,
        DateFormat.getTimeFormat(context).format(Date(fetchedAtMillis)),
      )
    } else {
      context.getString(R.string.widget_offline)
    }
  Text(
    text = text,
    maxLines = 1,
    style = TextStyle(color = GlanceTheme.colors.onSurfaceVariant, fontSize = 12.sp),
    modifier = GlanceModifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 4.dp),
  )
}

@Composable
private fun EmptyContent(view: WidgetView) {
  val context = LocalContext.current
  val (title, body) =
    when (view) {
      WidgetView.TODAY -> R.string.widget_empty_today to R.string.widget_empty_today_body
      WidgetView.SCHEDULED ->
        R.string.widget_empty_scheduled to R.string.widget_empty_scheduled_body
      WidgetView.ANYTIME -> R.string.widget_empty_anytime to R.string.widget_empty_anytime_body
    }
  MessageContent(
    icon = R.drawable.ic_widget_done,
    title = context.getString(title),
    body = context.getString(body),
  )
}

/** Centered icon + message, optionally with supporting text and a button. */
@Composable
private fun MessageContent(
  icon: Int?,
  title: String,
  body: String? = null,
  button: Pair<String, Action>? = null,
) {
  val size = LocalSize.current
  val tall = size.height >= TasksWidgetSizes.compactTall.height
  Column(
    verticalAlignment = Alignment.CenterVertically,
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier = GlanceModifier.fillMaxSize().padding(horizontal = 16.dp),
  ) {
    if (icon != null && tall) {
      Image(
        provider = ImageProvider(icon),
        contentDescription = null,
        colorFilter = ColorFilter.tint(GlanceTheme.colors.secondary),
        modifier = GlanceModifier.size(32.dp),
      )
      Spacer(GlanceModifier.height(8.dp))
    }
    Text(
      text = title,
      maxLines = 2,
      style =
        TextStyle(
          color = GlanceTheme.colors.onSurface,
          fontSize = 16.sp,
          fontWeight = FontWeight.Medium,
          textAlign = TextAlign.Center,
        ),
    )
    if (body != null && tall && size.width >= TasksWidgetSizes.wideShort.width) {
      Spacer(GlanceModifier.height(4.dp))
      Text(
        text = body,
        maxLines = 2,
        style =
          TextStyle(
            color = GlanceTheme.colors.onSurfaceVariant,
            fontSize = 14.sp,
            textAlign = TextAlign.Center,
          ),
      )
    }
    if (button != null) {
      Spacer(GlanceModifier.height(12.dp))
      FilledButton(text = button.first, onClick = button.second)
    }
  }
}

/** Tall enough to be a comfortable tap target, short enough to fit three tasks in a 2x2. */
private val TaskRowHeight = 44.dp

/** "Area · View", area first so it survives truncation on narrow widgets. */
private fun TasksWidgetConfig.title(context: Context): String =
  listOfNotNull(areaName, context.getString(view.labelRes())).joinToString(" · ")

private fun openAppAction(context: Context): Action =
  actionStartActivity(
    Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    },
  )

private fun openTaskAction(context: Context, taskId: String): Action =
  actionStartActivity(
    Intent(Intent.ACTION_VIEW, Uri.parse("horologia://task/$taskId")).apply {
      setClass(context, MainActivity::class.java)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    },
  )
