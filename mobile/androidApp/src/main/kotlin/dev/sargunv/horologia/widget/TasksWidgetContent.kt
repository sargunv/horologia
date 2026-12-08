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
import androidx.glance.appwidget.CheckBox
import androidx.glance.appwidget.CircularProgressIndicator
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.components.CircleIconButton
import androidx.glance.appwidget.components.FilledButton
import androidx.glance.appwidget.components.Scaffold
import androidx.glance.appwidget.components.TitleBar
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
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
import dev.sargunv.horologia.shared.model.WidgetScope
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
              config = snapshot.config,
              pendingTaskIds = snapshot.pendingTaskIds,
            )
          }
        }
    }
  }
}

@Composable
private fun TaskList(
  items: List<WidgetTaskItem>,
  moreCount: Int,
  config: TasksWidgetConfig,
  pendingTaskIds: Set<String>,
) {
  val context = LocalContext.current
  LazyColumn(modifier = GlanceModifier.fillMaxSize()) {
    items(items, itemId = { it.id.hashCode().toLong() }) { item ->
      TaskRow(item = item, config = config, pending = item.id in pendingTaskIds)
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
              .padding(start = RowTextStart, end = 16.dp, top = 12.dp, bottom = 12.dp),
        )
      }
    }
  }
}

@Composable
private fun TaskRow(item: WidgetTaskItem, config: TasksWidgetConfig, pending: Boolean) {
  val context = LocalContext.current
  val wide = LocalSize.current.width >= TasksWidgetSizes.wideShort.width
  val details =
    listOfNotNull(
        item.areaName.takeIf { config.areaId == null },
        item.assigneeName.takeIf { config.scope == WidgetScope.HOUSEHOLD },
      )
      .filter { it.isNotBlank() }
      .takeIf { wide }
      .orEmpty()

  Row(
    verticalAlignment = Alignment.CenterVertically,
    modifier =
      GlanceModifier.fillMaxWidth()
        .clickable(openTaskAction(context, item.id))
        .padding(start = 4.dp, end = 16.dp),
  ) {
    CheckBox(
      checked = pending,
      onCheckedChange =
        if (pending) null
        else
          actionRunCallback<CompleteTaskAction>(
            actionParametersOf(CompleteTaskAction.TaskIdKey to item.id),
          ),
      modifier =
        GlanceModifier.semantics {
          contentDescription = context.getString(R.string.widget_complete_task, item.title)
        },
    )
    Column(modifier = GlanceModifier.defaultWeight().padding(vertical = 8.dp)) {
      Text(
        text = item.title,
        maxLines = 1,
        style =
          TextStyle(
            color =
              if (pending) GlanceTheme.colors.onSurfaceVariant else GlanceTheme.colors.onSurface,
            fontSize = if (wide) 16.sp else 14.sp,
            fontWeight = FontWeight.Medium,
            textDecoration = if (pending) TextDecoration.LineThrough else TextDecoration.None,
          ),
      )
      if (item.reason.isNotBlank() || details.isNotEmpty()) {
        Row {
          if (item.reason.isNotBlank()) {
            Text(
              text = item.reason,
              maxLines = 1,
              style =
                TextStyle(
                  color =
                    if (item.bucket == TaskStatusBucket.OVERDUE && !pending) {
                      GlanceTheme.colors.error
                    } else {
                      GlanceTheme.colors.onSurfaceVariant
                    },
                  fontSize = 12.sp,
                ),
            )
          }
          if (details.isNotEmpty()) {
            val prefix = if (item.reason.isNotBlank()) " · " else ""
            Text(
              text = prefix + details.joinToString(" · "),
              maxLines = 1,
              style = TextStyle(color = GlanceTheme.colors.onSurfaceVariant, fontSize = 12.sp),
              modifier = GlanceModifier.defaultWeight(),
            )
          }
        }
      }
    }
  }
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

/** Start inset of row text: row padding plus the checkbox's touch target. */
private val RowTextStart = 36.dp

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
