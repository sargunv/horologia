package dev.sargunv.horologia.widget

import android.content.Context
import android.os.Build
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
import dev.sargunv.horologia.platform.AndroidCredentialStore
import dev.sargunv.horologia.shared.model.WidgetScope
import dev.sargunv.horologia.shared.model.WidgetSummary
import dev.sargunv.horologia.shared.model.WidgetView
import dev.sargunv.horologia.shared.network.HorologiaApi
import dev.sargunv.horologia.shared.network.HorologiaApiException
import dev.sargunv.horologia.shared.network.HorologiaJson
import dev.sargunv.horologia.shared.storage.PlatformInfo
import kotlinx.coroutines.CancellationException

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
  val revision: Long,
) {
  fun needsRefresh(nowMillis: Long, maxAgeMillis: Long): Boolean =
    summary == null || nowMillis - lastAttemptMillis > maxAgeMillis

  companion object {
    fun from(prefs: Preferences): TasksWidgetSnapshot {
      val config =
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
        revision = prefs[Keys.revision] ?: 0L,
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
  val revision = longPreferencesKey("revision")
}

/**
 * Reads and writes per-widget Glance state and fetches widget data with the app's stored
 * credentials. Every write bumps a revision so the widget can tell which copy of its state is
 * newer.
 */
object TasksWidgetStore {
  suspend fun read(context: Context, glanceId: GlanceId): TasksWidgetSnapshot =
    TasksWidgetSnapshot.from(
      getAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId),
    )

  suspend fun writeConfig(context: Context, glanceId: GlanceId, config: TasksWidgetConfig) {
    edit(context, glanceId) { prefs ->
      prefs[Keys.view] = config.view.name
      prefs[Keys.scope] = config.scope.name
      prefs.setOrRemove(Keys.areaId, config.areaId)
      prefs.setOrRemove(Keys.areaName, config.areaName)
    }
  }

  suspend fun setPending(context: Context, glanceId: GlanceId, taskId: String, pending: Boolean) {
    edit(context, glanceId) { prefs ->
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
   * the error is recorded alongside it.
   */
  suspend fun refresh(
    context: Context,
    glanceId: GlanceId,
    resolvedTaskIds: Set<String> = emptySet(),
  ) {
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
    val unauthorized = (result?.exceptionOrNull() as? HorologiaApiException)?.status == 401
    edit(context, glanceId) { prefs ->
      val now = System.currentTimeMillis()
      prefs[Keys.lastAttempt] = now
      prefs[Keys.pending] = prefs[Keys.pending].orEmpty() - resolvedTaskIds
      when {
        result == null || unauthorized -> {
          prefs[Keys.signedOut] = true
          prefs.remove(Keys.summaryJson)
          prefs.remove(Keys.summaryQuery)
          prefs.remove(Keys.error)
          prefs.remove(Keys.pending)
        }
        result.isSuccess -> {
          prefs[Keys.signedOut] = false
          prefs[Keys.summaryJson] = HorologiaJson.encodeToString(result.getOrThrow())
          prefs[Keys.summaryQuery] = config.queryKey
          prefs[Keys.fetchedAt] = now
          prefs.remove(Keys.error)
        }
        else -> {
          prefs[Keys.signedOut] = false
          prefs[Keys.error] = result.exceptionOrNull()?.message ?: "Couldn't refresh"
        }
      }
    }
  }

  private suspend fun edit(
    context: Context,
    glanceId: GlanceId,
    block: (MutablePreferences) -> Unit,
  ) {
    updateAppWidgetState(context, glanceId) { prefs ->
      block(prefs)
      prefs[Keys.revision] = (prefs[Keys.revision] ?: 0L) + 1
    }
  }

  private fun <T> MutablePreferences.setOrRemove(key: Preferences.Key<T>, value: T?) {
    if (value == null) remove(key) else this[key] = value
  }
}

/** Builds an API client from the app's stored credentials, or null when signed out. */
internal fun createWidgetApi(context: Context): HorologiaApi? {
  val credentials = AndroidCredentialStore(context)
  val token = credentials.getToken()?.takeIf { it.isNotBlank() } ?: return null
  return HorologiaApi(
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
