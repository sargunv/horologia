@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.expressiveLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext

@Immutable
data class HorologiaSemanticColors(
  val today: Color,
  val todayContainer: Color,
  val onTodayContainer: Color,
  val fresh: Color,
  val freshContainer: Color,
  val onFreshContainer: Color,
)

private val LightSemanticColors =
  HorologiaSemanticColors(
    today = Color(0xFF9A5B00),
    todayContainer = Color(0xFFFFEFD6),
    onTodayContainer = Color(0xFF5C3400),
    fresh = Color(0xFF1E6B38),
    freshContainer = Color(0xFFD6F5DF),
    onFreshContainer = Color(0xFF0B3D1C),
  )

private val DarkSemanticColors =
  HorologiaSemanticColors(
    today = Color(0xFFFFB951),
    todayContainer = Color(0xFF4A2E00),
    onTodayContainer = Color(0xFFFFDCAB),
    fresh = Color(0xFF82DB9B),
    freshContainer = Color(0xFF0F4722),
    onFreshContainer = Color(0xFFB6F5C7),
  )

val LocalHorologiaSemanticColors = staticCompositionLocalOf { LightSemanticColors }

@Composable
fun HorologiaTheme(
  darkTheme: Boolean = isSystemInDarkTheme(),
  content: @Composable () -> Unit,
) {
  val context = LocalContext.current
  val colorScheme =
    when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ->
        if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
      darkTheme -> darkColorScheme()
      else -> expressiveLightColorScheme()
    }
  val semantics = if (darkTheme) DarkSemanticColors else LightSemanticColors

  CompositionLocalProvider(LocalHorologiaSemanticColors provides semantics) {
    MaterialExpressiveTheme(colorScheme = colorScheme, content = content)
  }
}
