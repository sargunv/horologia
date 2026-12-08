package dev.sargunv.horologia.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import androidx.glance.GlanceId
import androidx.glance.action.ActionParameters
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.ToggleableStateKey
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import dev.sargunv.horologia.shared.network.HorologiaApiException
import dev.sargunv.horologia.shared.storage.WidgetBridge
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Lets the app nudge every placed widget to refetch after data changes or sign-in/out. */
class AndroidWidgetBridge(private val context: Context) : WidgetBridge {
  override fun requestRefresh() {
    val ids =
      AppWidgetManager.getInstance(context)
        .getAppWidgetIds(ComponentName(context, TasksWidgetReceiver::class.java))
    if (ids.isNotEmpty()) TasksWidgetRefreshWorker.enqueue(context)
  }
}

/**
 * Refetches widget data outside of a Glance session, so the result also reaches widgets whose
 * session is still running (a running session only reloads state on `update`, it doesn't rerun
 * `provideGlance`).
 */
class TasksWidgetRefreshWorker(context: Context, params: WorkerParameters) :
  CoroutineWorker(context, params) {
  override suspend fun doWork(): Result {
    val appWidgetId = inputData.getInt(KEY_APP_WIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
      TasksWidgetStore.refreshAll(applicationContext)
    } else {
      val glanceId = GlanceAppWidgetManager(applicationContext).getGlanceIdBy(appWidgetId)
      TasksWidgetStore.refresh(applicationContext, glanceId)
      TasksWidget().update(applicationContext, glanceId)
    }
    return Result.success()
  }

  companion object {
    private const val KEY_APP_WIDGET_ID = "app_widget_id"

    /** Refreshes all widgets, or only [appWidgetId] when given. */
    fun enqueue(context: Context, appWidgetId: Int? = null) {
      val request =
        OneTimeWorkRequestBuilder<TasksWidgetRefreshWorker>()
          .apply {
            if (appWidgetId != null) setInputData(workDataOf(KEY_APP_WIDGET_ID to appWidgetId))
          }
          .build()
      WorkManager.getInstance(context)
        .enqueueUniqueWork(
          "tasks-widget-refresh-${appWidgetId ?: "all"}",
          ExistingWorkPolicy.REPLACE,
          request,
        )
    }
  }
}

/**
 * Completes a task checked off in a widget. Runs in WorkManager so the request survives the
 * widget's short-lived session and retries once the network is back; the row stays checked until
 * then.
 */
class CompleteTaskWorker(context: Context, params: WorkerParameters) :
  CoroutineWorker(context, params) {
  override suspend fun doWork(): Result {
    val taskId = inputData.getString(KEY_TASK_ID) ?: return Result.failure()
    val api = createWidgetApi(applicationContext)
    if (api != null) {
      try {
        api.use { it.completeTask(taskId) }
      } catch (e: IOException) {
        if (runAttemptCount < MAX_ATTEMPTS) return Result.retry()
      } catch (e: HorologiaApiException) {
        if (e.status >= 500 && runAttemptCount < MAX_ATTEMPTS) return Result.retry()
      }
    }
    TasksWidgetStore.refreshAll(applicationContext, resolvedTaskIds = setOf(taskId))
    return Result.success()
  }

  companion object {
    private const val KEY_TASK_ID = "task_id"
    private const val MAX_ATTEMPTS = 5

    fun enqueue(context: Context, taskId: String) {
      val request =
        OneTimeWorkRequestBuilder<CompleteTaskWorker>()
          .setInputData(workDataOf(KEY_TASK_ID to taskId))
          .setConstraints(Constraints(requiredNetworkType = NetworkType.CONNECTED))
          .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
          .build()
      WorkManager.getInstance(context)
        .enqueueUniqueWork("complete-task-$taskId", ExistingWorkPolicy.KEEP, request)
    }
  }
}

/** Checkbox handler: marks the row done right away, then completes the task in the background. */
class CompleteTaskAction : ActionCallback {
  override suspend fun onAction(
    context: Context,
    glanceId: GlanceId,
    parameters: ActionParameters,
  ) {
    val taskId = parameters[TaskIdKey] ?: return
    if (parameters[ToggleableStateKey] == false) return
    TasksWidgetStore.setPending(context, glanceId, taskId, pending = true)
    TasksWidget().update(context, glanceId)
    CompleteTaskWorker.enqueue(context, taskId)
  }

  companion object {
    val TaskIdKey = ActionParameters.Key<String>("task_id")
  }
}

/** Title bar refresh button. */
class RefreshAction : ActionCallback {
  override suspend fun onAction(
    context: Context,
    glanceId: GlanceId,
    parameters: ActionParameters,
  ) {
    TasksWidgetRefreshWorker.enqueue(
      context,
      GlanceAppWidgetManager(context).getAppWidgetId(glanceId),
    )
  }
}
