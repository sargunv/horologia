package dev.sargunv.horologia

import android.app.Application
import android.os.Build
import dev.sargunv.horologia.platform.AndroidAppPreferences
import dev.sargunv.horologia.platform.AndroidCredentialStore
import dev.sargunv.horologia.shared.storage.PlatformInfo
import dev.sargunv.horologia.shared.viewmodel.AppViewModel
import dev.sargunv.horologia.widget.AndroidWidgetBridge
import dev.sargunv.horologia.widget.TasksWidgetPreviews

class HorologiaApplication : Application() {
  /**
   * Created on first use by [MainActivity], so widget-only process starts (periodic updates,
   * checkbox taps) don't hydrate the app and kick off an app-wide refresh.
   */
  val appViewModel: AppViewModel by lazy {
    val model = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android"
    AppViewModel(
      credentialStore = AndroidCredentialStore(this),
      platformInfo =
        PlatformInfo(
          osName = "android",
          appVersion = BuildConfig.VERSION_NAME,
          deviceLabel = "Mobile · $model",
        ),
      preferences = AndroidAppPreferences(this),
      widgetBridge = AndroidWidgetBridge(this),
    )
  }

  override fun onCreate() {
    super.onCreate()
    TasksWidgetPreviews.publishIfNeeded(this)
  }
}
