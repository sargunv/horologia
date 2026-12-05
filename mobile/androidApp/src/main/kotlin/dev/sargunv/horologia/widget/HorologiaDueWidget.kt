package dev.sargunv.horologia.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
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
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import dev.sargunv.horologia.MainActivity
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.WidgetSummary
import dev.sargunv.horologia.shared.network.HorologiaJson
import dev.sargunv.horologia.shared.storage.WidgetBridge
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

private const val WIDGET_PREFS = "horologia_widget_cache"
private const val KEY_SUMMARY_JSON = "summary_json"

class AndroidWidgetBridge(private val context: Context) : WidgetBridge {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override fun syncWidget(summary: WidgetSummary) {
    val encoded = HorologiaJson.encodeToString(summary)
    context.applicationContext
      .getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_SUMMARY_JSON, encoded)
      .apply()
    scope.launch { runCatching { HorologiaDueWidget().updateAll(context.applicationContext) } }
  }
}

class HorologiaDueWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = HorologiaDueWidget()
}

class HorologiaDueWidget : GlanceAppWidget() {
  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val raw =
      context.applicationContext
        .getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE)
        .getString(KEY_SUMMARY_JSON, null)
    val summary = raw?.let {
      runCatching { HorologiaJson.decodeFromString<WidgetSummary>(it) }.getOrNull()
    }

    provideContent { GlanceTheme { HorologiaWidgetContent(context, summary) } }
  }
}

@Composable
private fun HorologiaWidgetContent(context: Context, summary: WidgetSummary?) {
  val openAppIntent =
    Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
  val totalDue = (summary?.overdueCount ?: 0) + (summary?.dueTodayCount ?: 0)
  val overdueCount = summary?.overdueCount ?: 0
  val visible = summary?.items?.take(4).orEmpty()

  val badgeColor =
    when {
      overdueCount > 0 -> GlanceTheme.colors.error
      totalDue > 0 -> GlanceTheme.colors.primary
      else -> GlanceTheme.colors.onSurfaceVariant
    }

  Column(
    modifier =
      GlanceModifier.fillMaxSize()
        .cornerRadius(24.dp)
        .background(GlanceTheme.colors.widgetBackground)
        .clickable(actionStartActivity(openAppIntent))
        .padding(12.dp),
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      modifier =
        GlanceModifier.fillMaxWidth()
          .cornerRadius(12.dp)
          .background(GlanceTheme.colors.secondaryContainer)
          .padding(horizontal = 10.dp, vertical = 7.dp),
    ) {
      Text(
        text = "Horologia",
        maxLines = 1,
        style =
          TextStyle(
            color = GlanceTheme.colors.onSecondaryContainer,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
          ),
      )
      Spacer(modifier = GlanceModifier.defaultWeight())
      Text(
        text = if (totalDue == 0) "All caught up" else "$totalDue due",
        maxLines = 1,
        style =
          TextStyle(
            color = badgeColor,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
          ),
      )
    }

    Spacer(modifier = GlanceModifier.height(8.dp))

    if (visible.isEmpty()) {
      Column(modifier = GlanceModifier.padding(horizontal = 4.dp, vertical = 2.dp)) {
        Text(
          text = "No tasks due",
          maxLines = 1,
          style =
            TextStyle(
              color = GlanceTheme.colors.onSurface,
              fontSize = 13.sp,
              fontWeight = FontWeight.Medium,
            ),
        )
        Spacer(modifier = GlanceModifier.height(2.dp))
        Text(
          text = if (summary == null) "Open Horologia to sync" else "Up to date",
          maxLines = 1,
          style = TextStyle(color = GlanceTheme.colors.onSurfaceVariant, fontSize = 11.sp),
        )
      }
    } else {
      Column(modifier = GlanceModifier.fillMaxWidth().padding(horizontal = 4.dp)) {
        visible.forEachIndexed { idx, item ->
          if (idx > 0) Spacer(modifier = GlanceModifier.height(6.dp))
          val isOverdue = item.bucket == TaskStatusBucket.OVERDUE
          val taskIntent =
            Intent(Intent.ACTION_VIEW, Uri.parse("horologia://task/${item.id}")).apply {
              setClass(context, MainActivity::class.java)
              flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
          Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = GlanceModifier.fillMaxWidth().clickable(actionStartActivity(taskIntent)),
          ) {
            Box(
              modifier =
                GlanceModifier.size(7.dp)
                  .cornerRadius(4.dp)
                  .background(
                    if (isOverdue) GlanceTheme.colors.error else GlanceTheme.colors.primary,
                  ),
            ) {}
            Spacer(modifier = GlanceModifier.width(8.dp))
            Column(modifier = GlanceModifier.defaultWeight()) {
              Text(
                text = item.title,
                maxLines = 1,
                style =
                  TextStyle(
                    color = GlanceTheme.colors.onSurface,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                  ),
              )
              if (item.reason.isNotBlank()) {
                Text(
                  text = item.reason,
                  maxLines = 1,
                  style =
                    TextStyle(
                      color =
                        if (isOverdue) GlanceTheme.colors.error
                        else GlanceTheme.colors.onSurfaceVariant,
                      fontSize = 11.sp,
                      fontWeight = if (isOverdue) FontWeight.Bold else FontWeight.Normal,
                    ),
                )
              }
            }
          }
        }
      }
    }
  }
}
