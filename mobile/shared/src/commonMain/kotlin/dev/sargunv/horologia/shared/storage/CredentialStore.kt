package dev.sargunv.horologia.shared.storage

import dev.sargunv.horologia.shared.model.WidgetSummary

const val DEFAULT_SERVER_URL = "https://horologia.home.sargunv.dev"
const val MOBILE_REDIRECT_URI = "horologia://auth/callback"
const val APP_GROUP_ID = "group.dev.sargunv.horologia"

interface CredentialStore {
  fun getServerUrl(): String

  fun getToken(): String?

  fun save(serverUrl: String, token: String)

  fun clearToken()
}

interface WidgetBridge {
  fun syncWidget(summary: WidgetSummary)
}

object NoOpWidgetBridge : WidgetBridge {
  override fun syncWidget(summary: WidgetSummary) = Unit
}

data class PlatformInfo(
  val osName: String,
  val appVersion: String,
  val deviceLabel: String,
)
