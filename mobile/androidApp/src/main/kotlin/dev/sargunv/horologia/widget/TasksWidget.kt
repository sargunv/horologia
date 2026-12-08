package dev.sargunv.horologia.widget

import android.appwidget.AppWidgetProviderInfo
import android.content.Context
import android.os.Build
import androidx.collection.intSetOf
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.datastore.preferences.core.Preferences
import androidx.glance.GlanceId
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.provideContent
import androidx.glance.currentState
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.work.ExistingWorkPolicy
import dev.sargunv.horologia.BuildConfig
import dev.sargunv.horologia.shared.model.TaskStatusBucket
import dev.sargunv.horologia.shared.model.WidgetScope
import dev.sargunv.horologia.shared.model.WidgetSummary
import dev.sargunv.horologia.shared.model.WidgetTaskItem
import dev.sargunv.horologia.shared.model.WidgetView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

class TasksWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = TasksWidget()
}

/**
 * Home screen task list. Each instance shows one view (Today, Scheduled, Anytime) for Mine or
 * Everyone, optionally narrowed to one area, and fetches its own data with the app's credentials.
 */
class TasksWidget : GlanceAppWidget() {
  override val stateDefinition = PreferencesGlanceStateDefinition

  override val sizeMode = SizeMode.Responsive(TasksWidgetSizes.all)

  override val previewSizeMode = SizeMode.Responsive(TasksWidgetSizes.all)

  override suspend fun provideGlance(context: Context, id: GlanceId): Unit = coroutineScope {
    // Render from stored state right away; fetching happens in TasksWidgetRefreshWorker, which
    // writes the result to state and calls update().
    launch {
      val snapshot = TasksWidgetStore.read(context, id)
      if (snapshot.needsRefresh(System.currentTimeMillis(), FRESH_FOR_MILLIS)) {
        // KEEP: a routine update must not cancel a fetch that's already running.
        TasksWidgetRefreshWorker.enqueue(
          context,
          GlanceAppWidgetManager(context).getAppWidgetId(id),
          ExistingWorkPolicy.KEEP,
        )
      }
    }
    provideContent {
      TasksWidgetTheme {
        TasksWidgetContent(TasksWidgetSnapshot.from(currentState<Preferences>()))
      }
    }
  }

  override suspend fun providePreview(context: Context, widgetCategory: Int) {
    provideContent { TasksWidgetTheme { TasksWidgetContent(PreviewSnapshot) } }
  }

  private companion object {
    /** Updates within this window of the last fetch attempt don't start another one. */
    const val FRESH_FOR_MILLIS = 60_000L
  }
}

/**
 * Publishes generated widget picker previews (Android 15+) once per app version; the system
 * rate-limits this call, and older versions use the static `previewLayout` instead.
 */
internal object TasksWidgetPreviews {
  private const val PREFS = "horologia_widget_previews"
  private const val KEY_VERSION = "published_version"

  fun publishIfNeeded(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (prefs.getInt(KEY_VERSION, -1) == BuildConfig.VERSION_CODE) return
    CoroutineScope(SupervisorJob() + Dispatchers.Default).launch {
      val result = runCatching {
        GlanceAppWidgetManager(context)
          .setWidgetPreviews(
            TasksWidgetReceiver::class,
            intSetOf(AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN),
          )
      }
        .getOrNull()
      if (result == GlanceAppWidgetManager.SET_WIDGET_PREVIEWS_RESULT_SUCCESS) {
        prefs.edit().putInt(KEY_VERSION, BuildConfig.VERSION_CODE).apply()
      }
    }
  }
}

/** Width/height breakpoints: two-column vs. wider widgets, and short (landscape) vs. tall. */
internal object TasksWidgetSizes {
  val compactShort = DpSize(110.dp, 110.dp)
  val wideShort = DpSize(200.dp, 110.dp)
  val compactTall = DpSize(110.dp, 180.dp)
  val wideTall = DpSize(200.dp, 180.dp)
  val all = setOf(compactShort, wideShort, compactTall, wideTall)
}

private val PreviewSnapshot =
  TasksWidgetSnapshot(
    config = TasksWidgetConfig(view = WidgetView.TODAY, scope = WidgetScope.MINE),
    summary =
      WidgetSummary(
        generatedAt = "",
        overdueCount = 1,
        dueTodayCount = 2,
        totalCount = 4,
        items =
          listOf(
            previewItem("1", "Water the plants", "Garden", TaskStatusBucket.OVERDUE, "2d late"),
            previewItem("2", "Take out recycling", "Kitchen", TaskStatusBucket.DUE_TODAY, "Today"),
            previewItem("3", "Wipe down counters", "Kitchen", TaskStatusBucket.DUE_TODAY, "Today"),
            previewItem(
              "4",
              "Replace HVAC filter",
              "Utility",
              TaskStatusBucket.UPCOMING,
              "Tomorrow",
            ),
          ),
      ),
    signedOut = false,
    error = null,
    fetchedAtMillis = 0L,
    lastAttemptMillis = 0L,
    pendingTaskIds = emptySet(),
  )

private fun previewItem(
  id: String,
  title: String,
  area: String,
  bucket: TaskStatusBucket,
  reason: String,
) = WidgetTaskItem(id = id, title = title, areaName = area, bucket = bucket, reason = reason)
