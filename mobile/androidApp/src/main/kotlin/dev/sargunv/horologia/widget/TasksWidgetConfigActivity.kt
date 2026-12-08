@file:OptIn(ExperimentalMaterial3Api::class)

package dev.sargunv.horologia.widget

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.lifecycle.lifecycleScope
import dev.sargunv.horologia.R
import dev.sargunv.horologia.shared.model.WidgetScope
import dev.sargunv.horologia.shared.model.WidgetView
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.ui.designsystem.HorologiaChoiceFlow
import dev.sargunv.horologia.ui.designsystem.HorologiaLoadingState
import dev.sargunv.horologia.ui.designsystem.HorologiaScreenColumn
import dev.sargunv.horologia.ui.designsystem.HorologiaSection
import dev.sargunv.horologia.ui.designsystem.HorologiaSegmentedChoice
import dev.sargunv.horologia.ui.designsystem.HorologiaSpacing
import dev.sargunv.horologia.ui.theme.HorologiaTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Per-instance widget settings. Declared with `reconfigurable|configuration_optional`, so on
 * Android 12+ a new widget starts with the defaults and this opens from the widget's long-press
 * menu; older launchers open it when the widget is placed.
 */
class TasksWidgetConfigActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    val appWidgetId =
      intent
        ?.extras
        ?.getInt(
          AppWidgetManager.EXTRA_APPWIDGET_ID,
          AppWidgetManager.INVALID_APPWIDGET_ID,
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
    if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
      finish()
      return
    }
    val resultIntent = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
    setResult(RESULT_CANCELED, resultIntent)
    val glanceId = GlanceAppWidgetManager(this).getGlanceIdBy(appWidgetId)

    setContent {
      HorologiaTheme {
        val initial by
          produceState<TasksWidgetConfig?>(null) {
            value = TasksWidgetStore.read(applicationContext, glanceId).config
          }
        TasksWidgetConfigScreen(
          initial = initial,
          onClose = ::finish,
          onSave = { config ->
            lifecycleScope.launch {
              TasksWidgetStore.writeConfig(applicationContext, glanceId, config)
              TasksWidget().update(applicationContext, glanceId)
              TasksWidgetRefreshWorker.enqueue(applicationContext, appWidgetId)
              setResult(RESULT_OK, resultIntent)
              finish()
            }
          },
        )
      }
    }
  }
}

private data class AreaOption(val id: String?, val name: String)

private sealed interface AreasState {
  data object Loading : AreasState

  data object SignedOut : AreasState

  data class Loaded(val areas: List<AreaOption>) : AreasState

  data class Failed(val message: String) : AreasState
}

@Composable
private fun TasksWidgetConfigScreen(
  initial: TasksWidgetConfig?,
  onClose: () -> Unit,
  onSave: (TasksWidgetConfig) -> Unit,
) {
  val context = LocalContext.current
  val areasState by
    produceState<AreasState>(AreasState.Loading) {
      value =
        withContext(Dispatchers.IO) {
          val api =
            createWidgetApi(context.applicationContext) ?: return@withContext AreasState.SignedOut
          try {
            api
              .use { it.listAreas() }
              .sortedBy { it.sortOrder }
              .map { AreaOption(it.id, it.name) }
              .let { AreasState.Loaded(it) }
          } catch (e: Exception) {
            AreasState.Failed(e.userMessage())
          }
        }
    }

  Scaffold(
    topBar = {
      TopAppBar(
        title = { Text(stringResource(R.string.widget_config_title)) },
        navigationIcon = {
          IconButton(onClick = onClose) {
            Icon(
              Icons.Outlined.Close,
              contentDescription = stringResource(R.string.widget_config_close),
            )
          }
        },
      )
    },
  ) { innerPadding ->
    if (initial == null) {
      HorologiaLoadingState(modifier = Modifier.padding(innerPadding))
      return@Scaffold
    }
    var config by remember { mutableStateOf(initial) }
    LaunchedEffect(initial) { config = initial }

    HorologiaScreenColumn(
      verticalSpacing = HorologiaSpacing.xl,
      modifier = Modifier.padding(innerPadding),
    ) {
      HorologiaSection(title = stringResource(R.string.widget_config_view)) {
        HorologiaSegmentedChoice(
          options = WidgetView.entries,
          selected = config.view,
          labelOf = { view ->
            when (view) {
              WidgetView.TODAY -> "Today"
              WidgetView.SCHEDULED -> "Scheduled"
              WidgetView.ANYTIME -> "Anytime"
            }
          },
          onSelect = { config = config.copy(view = it) },
        )
        SupportingText(
          when (config.view) {
            WidgetView.TODAY -> "Overdue, due today, and coming up soon."
            WidgetView.SCHEDULED -> "Everything with a due date, soonest first."
            WidgetView.ANYTIME -> "Tasks without a schedule."
          },
        )
      }

      HorologiaSection(title = stringResource(R.string.widget_config_tasks)) {
        HorologiaSegmentedChoice(
          options = listOf(WidgetScope.MINE, WidgetScope.HOUSEHOLD),
          selected = config.scope,
          labelOf = { if (it == WidgetScope.MINE) "Mine" else "Everyone" },
          onSelect = { config = config.copy(scope = it) },
        )
        SupportingText(
          if (config.scope == WidgetScope.MINE) {
            "Tasks assigned to you."
          } else {
            "Tasks for everyone in your household."
          },
        )
      }

      val loadedAreas = (areasState as? AreasState.Loaded)?.areas.orEmpty()
      val allAreas = AreaOption(null, "All areas")
      val savedArea =
        config.areaId
          ?.takeIf { id -> loadedAreas.none { it.id == id } }
          ?.let { AreaOption(it, config.areaName ?: it) }
      val areaOptions = listOf(allAreas) + loadedAreas + listOfNotNull(savedArea)
      val selectedArea = areaOptions.firstOrNull { it.id == config.areaId } ?: allAreas

      HorologiaSection(title = stringResource(R.string.widget_config_area)) {
        when (val state = areasState) {
          AreasState.Loading -> SupportingText("Loading areas…")
          AreasState.SignedOut -> SupportingText("Sign in to Horologia to pick an area.")
          is AreasState.Failed -> SupportingText("Couldn't load areas: ${state.message}")
          is AreasState.Loaded -> Unit
        }
        HorologiaChoiceFlow(
          options = areaOptions,
          selected = selectedArea,
          labelOf = { it.name },
          onSelect = { config = config.copy(areaId = it.id) },
        )
      }

      Button(
        onClick = { onSave(config.copy(areaName = selectedArea.id?.let { selectedArea.name })) },
        modifier = Modifier.fillMaxWidth().padding(top = HorologiaSpacing.xs),
      ) {
        Text(stringResource(R.string.widget_config_save))
      }
    }
  }
}

@Composable
private fun SupportingText(text: String) {
  Text(
    text = text,
    style = MaterialTheme.typography.bodyMedium,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
  )
}
