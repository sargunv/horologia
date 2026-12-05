package dev.sargunv.horologia.ios

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import dev.nucleusframework.composeswiftui.*
import dev.sargunv.horologia.shared.model.Weekday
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
  HStack(spacing = 8.0) {
    IosStatusDot(color = color)
    Text(label, modifier = Modifier.font(Font.subheadline.bold()).foregroundStyle(color))
  }
}

@Composable
internal fun IosKeyValueRow(label: String, value: String) {
  LabeledContent(label, value = value)
}

@Composable
internal fun IosLoadingRow() {
  HStack(
    modifier =
      Modifier.frame(maxWidth = Double.POSITIVE_INFINITY)
        .padding(Edge.Set.vertical, 32.0)
        .listRowBackground { ColorView(Color.clear) },
  ) {
    Spacer()
    ProgressView()
    Spacer()
  }
}

/** Native Apple HIG empty state built on SwiftUI `ContentUnavailableView`. */
@Composable
internal fun IosEmptyState(
  title: String,
  description: String,
  symbol: SFSymbol,
  modifier: Modifier = Modifier,
) {
  ContentUnavailableView(
    label = { Label(title, systemImage = symbol) },
    description = { Text(description) },
    actions = {},
    modifier = modifier.frame(maxWidth = Double.POSITIVE_INFINITY),
  )
}

/** Native Apple HIG error state with a prominent retry action. */
@Composable
internal fun IosErrorState(
  title: String,
  message: String,
  onRetry: () -> Unit,
  modifier: Modifier = Modifier,
) {
  ContentUnavailableView(
    label = { Label(title, systemImage = SFSymbol.exclamationmarkTriangle) },
    description = { Text(message) },
    actions = {
      Button(
        "Try again",
        modifier = Modifier.buttonStyle(PrimitiveButtonStyle.borderedProminent),
        action = onRetry,
      )
    },
    modifier = modifier.frame(maxWidth = Double.POSITIVE_INFINITY),
  )
}

/**
 * Equal-width circular weekday toggle row styled natively for SwiftUI `Form` cells.
 *
 * Uses `PrimitiveButtonStyle.plain` so each day toggles independently inside a Form row without
 * overflowing on compact iPhones.
 */
@Composable
internal fun IosWeekdayPicker(
  selectedDays: Set<Weekday>,
  onToggle: (Weekday) -> Unit,
) {
  HStack(spacing = 6.0) {
    for (day in Weekday.entries) key(day) {
      val selected = day in selectedDays
      Button(
        action = { onToggle(day) },
        modifier = Modifier.buttonStyle(PrimitiveButtonStyle.plain),
      ) {
        Text(
          day.singleLetter,
          modifier =
            Modifier.font(Font.subheadline.bold())
              .foregroundStyle(if (selected) Color.white else Color.primary)
              .frame(maxWidth = Double.POSITIVE_INFINITY, minHeight = 36.0)
              .background(if (selected) Color.accentColor else Color.secondary.opacity(0.14))
              .clipShape(Circle()),
        )
      }
    }
  }
}

/**
 * Contextual, explicitly labeled task actions for the iOS Task Detail header.
 *
 * Rendered in a native SwiftUI `ControlGroup` on the grouped canvas so actions feel like Apple
 * Reminders / Contacts rather than a Material bottom bar.
 */
@Composable
internal fun IosTaskDetailActionBar(
  actions: TaskAvailableActions,
  acting: Boolean,
  onComplete: () -> Unit,
  onDoToday: () -> Unit,
  onSkip: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
) {
  if (!actions.hasPrimaryActions) return
  ControlGroup(modifier = Modifier.disabled(acting)) {
    if (actions.canComplete) {
      Button(
        "Done",
        systemImage = SFSymbol.checkmark,
        action = onComplete,
      )
    }
    if (actions.canDoToday) {
      Button(
        "Do today",
        systemImage = SFSymbol.sunMax,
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
        action = onSkip,
      )
    }
  }
}

/** Contextual SwiftUI `.contextMenu` items for long-pressing a task row. */
@Composable
internal fun IosTaskContextMenuItems(
  actions: TaskAvailableActions,
  onComplete: () -> Unit,
  onDoToday: () -> Unit,
  onSnoozeTomorrow: () -> Unit,
  onSnoozeNextWeek: () -> Unit,
  onSkip: () -> Unit,
  onRemoveDate: () -> Unit,
) {
  if (actions.canComplete) {
    Button("Done", systemImage = SFSymbol.checkmarkCircle, action = onComplete)
  }
  if (actions.canDoToday) {
    Button("Do today", systemImage = SFSymbol.sunMax, action = onDoToday)
  }
  if (actions.canSnooze) {
    Menu("Snooze", systemImage = SFSymbol.clock) {
      Button("Until tomorrow", systemImage = SFSymbol.clock, action = onSnoozeTomorrow)
      Button("Next week", systemImage = SFSymbol.calendar, action = onSnoozeNextWeek)
    }
  }
  if (actions.canSkip) {
    Button("Skip this time", systemImage = SFSymbol.forwardEnd, action = onSkip)
  }
  if (actions.canRemoveDate) {
    Button("Remove due date", systemImage = SFSymbol.calendar, action = onRemoveDate)
  }
}

/**
 * Floating top iOS notification/undo pill.
 *
 * Positioned under the top safe area so it never obscures the `TabView` bar or keyboard.
 */
@Composable
internal fun IosToastBanner(toast: ToastMessage, onDismiss: () -> Unit) {
  LaunchedEffect(toast.id) {
    delay(if (toast.actionLabel != null) 4_500L else 2_500L)
    onDismiss()
  }
  val isError = toast.tone == ToastTone.ERROR
  HStack(
    spacing = 12.0,
    modifier =
      Modifier.padding(EdgeInsets(top = 10.0, leading = 16.0, bottom = 10.0, trailing = 16.0))
        .background(if (isError) Color.red.opacity(0.94) else Color.black.opacity(0.84))
        .clipShape(Capsule())
        .shadow(color = Color.black.opacity(0.18), radius = 10.0, x = 0.0, y = 4.0)
        .padding(EdgeInsets(top = 8.0, leading = 16.0, bottom = 0.0, trailing = 16.0)),
  ) {
    Text(
      toast.title,
      modifier = Modifier.font(Font.subheadline.bold()).foregroundStyle(Color.white).lineLimit(2),
    )
    toast.actionLabel?.let { label ->
      Button(
        label,
        modifier =
          Modifier.font(Font.subheadline.bold())
            .foregroundStyle(if (isError) Color.white else Color.accentColor)
            .buttonStyle(PrimitiveButtonStyle.plain),
      ) {
        toast.onAction?.invoke()
        onDismiss()
      }
    }
  }
}
