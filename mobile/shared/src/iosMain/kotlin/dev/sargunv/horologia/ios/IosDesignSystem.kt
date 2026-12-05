package dev.sargunv.horologia.ios

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import dev.nucleusframework.composeswiftui.*
import dev.sargunv.horologia.shared.repository.ToastMessage
import dev.sargunv.horologia.shared.repository.ToastTone
import dev.sargunv.horologia.shared.viewmodel.SectionTone
import dev.sargunv.horologia.shared.viewmodel.StatusTone
import dev.sargunv.horologia.shared.viewmodel.TaskAvailableActions
import kotlinx.coroutines.delay

internal fun iosStatusColor(tone: StatusTone): Color =
  when (tone) {
    StatusTone.OVERDUE -> Color.red
    StatusTone.TODAY -> Color.orange
    StatusTone.FRESH -> Color.green
    StatusTone.MUTED -> Color.secondary
  }

internal fun iosSectionColor(tone: SectionTone): Color =
  when (tone) {
    SectionTone.OVERDUE -> Color.red
    SectionTone.TODAY -> Color.orange
    SectionTone.MUTED -> Color.secondary
  }

@Composable
internal fun IosStatusDot(color: Color, size: Double = 9.0) {
  ColorView(
    color = color,
    modifier = Modifier.frame(width = size, height = size).clipShape(Circle()),
  )
}

@Composable
internal fun IosStatusDotRow(label: String, tone: StatusTone) {
  val color = iosStatusColor(tone)
  HStack(spacing = 10.0) {
    IosStatusDot(color = color)
    Text(label, modifier = Modifier.font(Font.subheadline.bold()).foregroundStyle(color))
  }
}

@Composable
internal fun IosKeyValueRow(label: String, value: String) {
  HStack {
    Text(label)
    Spacer()
    Text(value, modifier = Modifier.foregroundStyle(ShapeStyle.secondary))
  }
}

@Composable
internal fun IosLoadingRow() {
  HStack {
    Spacer()
    ProgressView()
    Spacer()
  }
}

@Composable
internal fun IosErrorBlock(title: String, message: String, onRetry: () -> Unit) {
  VStack(spacing = 8.0) {
    Text(title, modifier = Modifier.font(Font.headline).foregroundStyle(Color.red))
    Text(
      message,
      modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
    )
    Button("Try again", action = onRetry)
  }
}

@Composable
internal fun IosEmptyBlock(title: String, description: String, symbol: SFSymbol? = null) {
  VStack(spacing = 8.0, modifier = Modifier.padding(Edge.Set.vertical, 24.0)) {
    if (symbol != null) {
      Image(
        systemName = symbol,
        modifier = Modifier.font(Font.largeTitle).foregroundStyle(ShapeStyle.secondary),
      )
    }
    Text(title, modifier = Modifier.font(Font.headline))
    Text(
      description,
      modifier = Modifier.font(Font.subheadline).foregroundStyle(ShapeStyle.secondary),
    )
  }
}

/**
 * Contextual, explicitly labeled task actions for the iOS Task Detail form.
 *
 * Only actions valid for the task's schedule archetype are shown.
 */
@Composable
internal fun IosTaskActionBar(
  actions: TaskAvailableActions,
  acting: Boolean,
  onComplete: () -> Unit,
  onDoToday: () -> Unit,
  onSkip: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
  onRemoveDate: () -> Unit,
) {
  if (!actions.hasPrimaryActions && !actions.canRemoveDate) return
  HStack(spacing = 8.0) {
    if (actions.canComplete) {
      Button(
        "Done",
        systemImage = SFSymbol.checkmark,
        modifier = Modifier.buttonStyle(PrimitiveButtonStyle.borderedProminent).disabled(acting),
        action = onComplete,
      )
    }
    if (actions.canDoToday) {
      Button(
        "Do today",
        systemImage = SFSymbol.sunMax,
        modifier = Modifier.buttonStyle(PrimitiveButtonStyle.bordered).disabled(acting),
        action = onDoToday,
      )
    }
    if (actions.canSnooze) {
      Menu("Snooze", systemImage = SFSymbol.clock) {
        Button("Until tomorrow", systemImage = SFSymbol.clock, action = onSnoozeTomorrow)
        Button("Next week", systemImage = SFSymbol.calendar, action = onSnoozeNextWeek)
      }
    }
    if (actions.canSkip) {
      Button(
        "Skip",
        systemImage = SFSymbol.forwardEnd,
        modifier = Modifier.buttonStyle(PrimitiveButtonStyle.bordered).disabled(acting),
        action = onSkip,
      )
    }
    if (actions.canRemoveDate) {
      Button(
        "Remove date",
        modifier = Modifier.buttonStyle(PrimitiveButtonStyle.bordered).disabled(acting),
        action = onRemoveDate,
      )
    }
  }
}

/** Contextual overflow menu for iOS task rows — omits actions invalid for the task. */
@Composable
internal fun IosTaskOverflowMenu(
  actions: TaskAvailableActions,
  onDoToday: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
  onSkip: () -> Unit,
  onRemoveDate: () -> Unit,
) {
  if (!actions.hasOverflowActions) return
  Menu("More", systemImage = SFSymbol.ellipsis) {
    if (actions.canDoToday) {
      Button("Do today", systemImage = SFSymbol.sunMax, action = onDoToday)
    }
    if (actions.canSnooze) {
      Button("Snooze until tomorrow", systemImage = SFSymbol.clock, action = onSnoozeTomorrow)
      Button("Snooze 1 week", systemImage = SFSymbol.calendar, action = onSnoozeNextWeek)
    }
    if (actions.canSkip) {
      Button("Skip this time", systemImage = SFSymbol.forwardEnd, action = onSkip)
    }
    if (actions.canRemoveDate) {
      Button("Remove date", systemImage = SFSymbol.calendar, action = onRemoveDate)
    }
  }
}

@Composable
internal fun IosToastBanner(toast: ToastMessage, onDismiss: () -> Unit) {
  LaunchedEffect(toast.id) {
    delay(if (toast.actionLabel != null) 4_500L else 2_500L)
    onDismiss()
  }
  HStack(
    spacing = 12.0,
    modifier =
      Modifier.padding(EdgeInsets(top = 12.0, leading = 16.0, bottom = 12.0, trailing = 16.0))
        .background(
          if (toast.tone == ToastTone.ERROR) Color.red.opacity(0.92) else Color.black.opacity(0.86),
        )
        .cornerRadius(14.0)
        .padding(EdgeInsets(top = 12.0, leading = 16.0, bottom = 12.0, trailing = 16.0)),
  ) {
    Text(
      toast.title,
      modifier = Modifier.font(Font.subheadline).foregroundStyle(Color.white),
    )
    toast.actionLabel?.let { label ->
      Spacer()
      Button(
        label,
        modifier = Modifier.font(Font.subheadline.bold()).foregroundStyle(Color.yellow),
      ) {
        toast.onAction?.invoke()
        onDismiss()
      }
    }
  }
}
