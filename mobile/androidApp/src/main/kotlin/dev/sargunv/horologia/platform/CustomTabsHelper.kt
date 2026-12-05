package dev.sargunv.horologia.platform

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent

object CustomTabsHelper {
  fun openUrl(context: Context, url: String) {
    val uri = Uri.parse(url)
    runCatching {
      CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri)
    }
      .onFailure {
        val fallback =
          Intent(Intent.ACTION_VIEW, uri).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        context.startActivity(fallback)
      }
  }
}
