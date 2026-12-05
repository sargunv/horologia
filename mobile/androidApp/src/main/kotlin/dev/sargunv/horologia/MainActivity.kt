package dev.sargunv.horologia

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.DisposableEffect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.sargunv.horologia.ui.HorologiaAppRoot
import dev.sargunv.horologia.ui.theme.HorologiaTheme

class MainActivity : ComponentActivity() {
  private val appViewModel
    get() = (application as HorologiaApplication).appViewModel

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    handleIncomingIntent(intent)

    setContent {
      val lifecycleOwner = LocalLifecycleOwner.current
      DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
          if (event == Lifecycle.Event.ON_RESUME) {
            appViewModel.onAppForegrounded()
          }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
      }

      HorologiaTheme { HorologiaAppRoot(appViewModel = appViewModel) }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleIncomingIntent(intent)
  }

  private fun handleIncomingIntent(intent: Intent?) {
    val uri = intent?.data ?: return
    if (uri.scheme != "horologia") return
    when (uri.host) {
      "auth" -> {
        if (uri.path == "/callback") {
          appViewModel.handleOidcCallback(uri.toString())
        }
      }
      "task" -> {
        val taskId = uri.pathSegments.firstOrNull()?.takeIf { it.isNotBlank() }
        if (taskId != null) {
          appViewModel.onDeepLinkTask(taskId)
        }
      }
    }
  }
}
