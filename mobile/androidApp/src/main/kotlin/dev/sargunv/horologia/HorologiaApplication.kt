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
  lateinit var appViewModel: AppViewModel
    private set

  override fun onCreate() {
    super.onCreate()
    val model = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android"
    appViewModel =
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
    TasksWidgetPreviews.publishIfNeeded(this)
  }
}
