package dev.sargunv.horologia.platform

import android.content.Context
import dev.sargunv.horologia.shared.storage.AppPreferences

/** Device-local UI preferences backed by SharedPreferences. */
class AndroidAppPreferences(context: Context) : AppPreferences {
  private val prefs =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  override fun isStewardEnabled(): Boolean = prefs.getBoolean(KEY_STEWARD_ENABLED, true)

  override fun setStewardEnabled(enabled: Boolean) {
    prefs.edit().putBoolean(KEY_STEWARD_ENABLED, enabled).apply()
  }

  private companion object {
    const val PREFS_NAME = "horologia_prefs"
    const val KEY_STEWARD_ENABLED = "steward_enabled"
  }
}
