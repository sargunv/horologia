package dev.sargunv.horologia.widget

import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.annotation.StringRes
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.state.getAppWidgetState
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.state.PreferencesGlanceStateDefinition
import dev.sargunv.horologia.BuildConfig
import dev.sargunv.horologia.R
import dev.sargunv.horologia.platform.AndroidCredentialStore
import dev.sargunv.horologia.shared.model.WidgetScope
import dev.sargunv.horologia.shared.model.WidgetSummary
import dev.sargunv.horologia.shared.model.WidgetView
import dev.sargunv.horologia.shared.network.HorologiaApi
import dev.sargunv.horologia.shared.network.HorologiaApiException
import dev.sargunv.horologia.shared.network.HorologiaJson
import dev.sargunv.horologia.shared.storage.PlatformInfo
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Items fetched per widget; the list scrolls, and anything past this shows as "+N more". */
internal const val WIDGET_ITEM_LIMIT = 15

/** Per-instance options chosen in [TasksWidgetConfigActivity]. */
data class TasksWidgetConfig(
  val view: WidgetView = WidgetView.TODAY,
  val scope: WidgetScope = WidgetScope.MINE,
  val areaId: String? = null,
  val areaName: String? = null,
) {
  /**
   * Identifies which query a cached summary answers, so a reconfigured widget never shows stale
   * rows.
   */
  val queryKey: String
    get() = "${view.name}/${scope.name}/${areaId.orEmpty()}"

  companion object {
    fun from(prefs: Preferences): TasksWidgetConfig =
      TasksWidgetConfig(
        view =
          prefs[Keys.view]?.let { runCatching { WidgetView.valueOf(it) }.getOrNull() }
            ?: WidgetView.TODAY,
        scope =
          prefs[Keys.scope]?.let { runCatching { WidgetScope.valueOf(it) }.getOrNull() }
            ?: WidgetScope.MINE,
        areaId = prefs[Keys.areaId],
        areaName = prefs[Keys.areaName],
      )
  }
}

/** Display name of a widget view, shared by the widget title and the config activity. */
@StringRes
internal fun WidgetView.labelRes(): Int =
  when (this) {
    WidgetView.TODAY -> R.string.widget_view_today
    WidgetView.SCHEDULED -> R.string.widget_view_scheduled
    WidgetView.ANYTIME -> R.string.widget_view_anytime
  }

/** Everything the widget renders, read from its Glance state. */
data class TasksWidgetSnapshot(
  val config: TasksWidgetConfig,
  val summary: WidgetSummary?,
  val signedOut: Boolean,
  val error: String?,
  val fetchedAtMillis: Long,
  val lastAttemptMillis: Long,
  val pendingTaskIds: Set<String>,
) {
  /**
   * Whether an update should kick off a fetch: never while signed out (signing in refreshes every
   * widget), and at most once per [maxAgeMillis] whether or not the last attempt worked, so a cold
   * widget that can't reach the server doesn't refetch on every update.
   */
  fun needsRefresh(nowMillis: Long, maxAgeMillis: Long): Boolean =
    !signedOut && nowMillis - lastAttemptMillis > maxAgeMillis

  companion object {
    fun from(prefs: Preferences): TasksWidgetSnapshot {
      val config = TasksWidgetConfig.from(prefs)
      val summary =
        prefs[Keys.summaryJson]
          ?.takeIf { prefs[Keys.summaryQuery] == config.queryKey }
          ?.let { runCatching { HorologiaJson.decodeFromString<WidgetSummary>(it) }.getOrNull() }
      return TasksWidgetSnapshot(
        config = config,
        summary = summary,
        signedOut = prefs[Keys.signedOut] ?: false,
        error = prefs[Keys.error],
        fetchedAtMillis = prefs[Keys.fetchedAt] ?: 0L,
        lastAttemptMillis = prefs[Keys.lastAttempt] ?: 0L,
        pendingTaskIds = prefs[Keys.pending].orEmpty(),
      )
    }
  }
}

private object Keys {
  val view = stringPreferencesKey("view")
  val scope = stringPreferencesKey("scope")
  val areaId = stringPreferencesKey("area_id")
  val areaName = stringPreferencesKey("area_name")
  val summaryJson = stringPreferencesKey("summary_json")
  val summaryQuery = stringPreferencesKey("summary_query")
  val signedOut = booleanPreferencesKey("signed_out")
  val error = stringPreferencesKey("error")
  val fetchedAt = longPreferencesKey("fetched_at")
  val lastAttempt = longPreferencesKey("last_attempt")
  val pending = stringSetPreferencesKey("pending_task_ids")
  val appliedRequestStart = longPreferencesKey("applied_request_start")
}

/** Reads and writes per-widget Glance state and fetches widget data with the app's credentials. */
object TasksWidgetStore {
  suspend fun read(context: Context, glanceId: GlanceId): TasksWidgetSnapshot =
    TasksWidgetSnapshot.from(
      getAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId),
    )

  suspend fun writeConfig(context: Context, glanceId: GlanceId, config: TasksWidgetConfig) {
    updateAppWidgetState(context, glanceId) { prefs ->
      prefs[Keys.view] = config.view.name
      prefs[Keys.scope] = config.scope.name
      prefs.setOrRemove(Keys.areaId, config.areaId)
      prefs.setOrRemove(Keys.areaName, config.areaName)
    }
  }

  suspend fun setPending(context: Context, glanceId: GlanceId, taskId: String, pending: Boolean) {
    updateAppWidgetState(context, glanceId) { prefs ->
      val current = prefs[Keys.pending].orEmpty()
      prefs[Keys.pending] = if (pending) current + taskId else current - taskId
    }
  }

  /** Refreshes every placed widget, then clears [resolvedTaskIds] from their pending sets. */
  suspend fun refreshAll(context: Context, resolvedTaskIds: Set<String> = emptySet()) {
    val widget = TasksWidget()
    GlanceAppWidgetManager(context).getGlanceIds(TasksWidget::class.java).forEach { id ->
      refresh(context, id, resolvedTaskIds)
      widget.update(context, id)
    }
  }

  /**
   * Fetches this widget's view and stores the result. On failure the last good summary is kept and
   * the error is recorded alongside it. A result for a query the widget has since been reconfigured
   * away from is dropped, so a slower, older fetch can't overwrite the new view, and so is any
   * result from a request that started before the one already applied (e.g. a startup refresh
   * landing after the refresh that followed a completion). Request order uses the monotonic
   * `elapsedRealtime` clock, so wall-clock changes can't wedge it; a stored start later than now
   * means the device rebooted and is ignored.
   */
  suspend fun refresh(
    context: Context,
    glanceId: GlanceId,
    resolvedTaskIds: Set<String> = emptySet(),
  ) {
    val startedAt = SystemClock.elapsedRealtime()
    val config = read(context, glanceId).config
    val api = createWidgetApi(context)
    val result: Result<WidgetSummary>? = api?.use {
      try {
        Result.success(
          it.getWidgetSummary(config.scope, config.view, config.areaId, WIDGET_ITEM_LIMIT),
        )
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        Result.failure(e)
      }
    }
    val signedOut =
      result == null || (result.exceptionOrNull() as? HorologiaApiException)?.status == 401
    updateAppWidgetState(context, glanceId) { prefs ->
      prefs[Keys.pending] = prefs[Keys.pending].orEmpty() - resolvedTaskIds
      val applied = prefs[Keys.appliedRequestStart] ?: 0L
      if (startedAt < applied && applied <= SystemClock.elapsedRealtime()) {
        return@updateAppWidgetState
      }
      val superseded = TasksWidgetConfig.from(prefs).queryKey != config.queryKey
      if (!signedOut && superseded) return@updateAppWidgetState
      val now = System.currentTimeMillis()
      prefs[Keys.lastAttempt] = now
      when {
        signedOut || result == null -> {
          prefs[Keys.appliedRequestStart] = startedAt
          prefs[Keys.signedOut] = true
          prefs.remove(Keys.summaryJson)
          prefs.remove(Keys.summaryQuery)
          prefs.remove(Keys.error)
          prefs.remove(Keys.pending)
        }
        result.isSuccess -> {
          prefs[Keys.appliedRequestStart] = startedAt
          prefs[Keys.signedOut] = false
          prefs[Keys.summaryJson] = HorologiaJson.encodeToString(result.getOrThrow())
          prefs[Keys.summaryQuery] = config.queryKey
          prefs[Keys.fetchedAt] = now
          prefs.remove(Keys.error)
        }
        // A failure keeps the cached summary, so it doesn't advance the applied request: a
        // slower request that succeeds afterwards should still replace that summary.
        else -> {
          prefs[Keys.signedOut] = false
          prefs[Keys.error] = result.exceptionOrNull()?.message ?: "Couldn't refresh"
        }
      }
    }
  }

  private fun <T> MutablePreferences.setOrRemove(key: Preferences.Key<T>, value: T?) {
    if (value == null) remove(key) else this[key] = value
  }
}

/**
 * Builds an API client from the app's stored credentials, or null when signed out. Reading the
 * credentials touches SharedPreferences and the Keystore, so it runs on the IO dispatcher.
 */
internal suspend fun createWidgetApi(context: Context): HorologiaApi? =
  withContext(Dispatchers.IO) {
    val credentials = AndroidCredentialStore(context)
    val token = credentials.getToken()?.takeIf { it.isNotBlank() } ?: return@withContext null
    HorologiaApi(
      serverUrl = credentials.getServerUrl(),
      token = token,
      platformInfo =
        PlatformInfo(
          osName = "android",
          appVersion = BuildConfig.VERSION_NAME,
          deviceLabel = "Widget · ${Build.MODEL ?: "Android"}",
        ),
    )
  }

internal inline fun <T> HorologiaApi.use(block: (HorologiaApi) -> T): T =
  try {
    block(this)
  } finally {
    close()
  }
