package dev.sargunv.horologia.ui.designsystem

import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp

/** Canonical spacing scale shared across every screen and component. */
object HorologiaSpacing {
  val xxs = 2.dp
  val xs = 4.dp
  val sm = 8.dp
  val md = 12.dp
  val lg = 16.dp
  val xl = 20.dp
  val xxl = 24.dp
  val listBottomFabClearance = 96.dp
}

/** Canonical shape scale across cards, inset surfaces, and chat chrome. */
object HorologiaShapes {
  val sectionCard = RoundedCornerShape(20.dp)
  val insetCard = RoundedCornerShape(14.dp)
  val messageBubble = RoundedCornerShape(18.dp)
  val composerField = RoundedCornerShape(24.dp)
}

/** Responsive layout bounds so screens remain readable on foldables and tablets. */
object HorologiaLayout {
  val maxContentWidth = 600.dp
  val maxConversationWidth = 680.dp
  val maxAuthCardWidth = 420.dp
}

/**
 * Symmetric navigation and content motion specs.
 *
 * Push, button-back, and Android predictive-back all share the exact inverse horizontal Shared Axis
 * X geometry so navigating forward and backward always feels paired.
 */
object HorologiaMotion {
  private const val NAV_DURATION_MS = 260
  private const val ENTER_FADE_MS = 220
  private const val EXIT_FADE_MS = 180

  fun forwardTransition(): ContentTransform =
    ContentTransform(
      targetContentEnter =
        slideInHorizontally(
          initialOffsetX = { (it * 0.25f).toInt() },
          animationSpec = tween(NAV_DURATION_MS, easing = FastOutSlowInEasing),
        ) + fadeIn(tween(ENTER_FADE_MS)),
      initialContentExit =
        slideOutHorizontally(
          targetOffsetX = { -(it * 0.12f).toInt() },
          animationSpec = tween(NAV_DURATION_MS, easing = FastOutSlowInEasing),
        ) + fadeOut(tween(EXIT_FADE_MS)),
      targetContentZIndex = 1f,
    )

  fun popTransition(): ContentTransform =
    ContentTransform(
      targetContentEnter =
        slideInHorizontally(
          initialOffsetX = { -(it * 0.12f).toInt() },
          animationSpec = tween(NAV_DURATION_MS, easing = FastOutSlowInEasing),
        ) + fadeIn(tween(ENTER_FADE_MS)),
      initialContentExit =
        slideOutHorizontally(
          targetOffsetX = { (it * 0.25f).toInt() },
          animationSpec = tween(NAV_DURATION_MS, easing = FastOutSlowInEasing),
        ) + fadeOut(tween(ENTER_FADE_MS)),
      targetContentZIndex = -1f,
    )

  fun tabFadeThrough(): ContentTransform =
    (fadeIn(animationSpec = tween(210, delayMillis = 70)) +
      scaleIn(initialScale = 0.96f, animationSpec = tween(210, delayMillis = 70))) togetherWith
      fadeOut(animationSpec = tween(90))

  fun inlineCrossfade(): ContentTransform = fadeIn(tween(160)) togetherWith fadeOut(tween(110))
}
