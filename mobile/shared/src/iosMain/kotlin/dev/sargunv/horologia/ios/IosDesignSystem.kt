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
import dev.sargunv.horologia.shared.viewmodel.TaskAction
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

/** Which date an [IosTaskDateSheet] asks for. */
internal enum class IosTaskDatePurpose {
  /** When it was done: today or earlier. */
  DONE,

  /** When a snooze ends: tomorrow or later. */
  SNOOZE,
}

/**
 * Lifecycle actions for the Task Detail header, as one row of bordered buttons: **Done** (tap to
 * finish now, hold for done yesterday or on a date), **Snooze** (presets, a date, or until resumed)
 * or **Resume**, and **Skip** for recurring tasks or **Do today** for one-offs. Remove date, Won't
 * do, and Delete live in the toolbar's More menu.
 */
@Composable
internal fun IosTaskDetailActionBar(
  actions: TaskAvailableActions,
  acting: Boolean,
  onAction: (TaskAction) -> Unit,
  onPickDate: (IosTaskDatePurpose) -> Unit,
) {
  if (!actions.canComplete) return
  // Bordered buttons in one row; inside a Form a ControlGroup degrades to stacked list rows.
  val secondary = Modifier.buttonStyle(PrimitiveButtonStyle.bordered).lineLimit(1).fixedSize()
  HStack(
    spacing = 8.0,
    modifier =
      Modifier.disabled(acting).controlSize(ControlSize.regular).labelStyle(LabelStyle.titleOnly),
  ) {
    Menu(
      LocalizedKey("Done"),
      systemImage = SFSymbol.checkmark,
      content = { IosDoneEarlierItems(onAction = onAction, onPickDate = onPickDate) },
      primaryAction = { onAction(TaskAction.Complete()) },
      modifier =
        Modifier.buttonStyle(PrimitiveButtonStyle.borderedProminent).lineLimit(1).fixedSize(),
    )
    if (actions.canSnooze) {
      Menu("Snooze", systemImage = SFSymbol.clock, modifier = secondary) {
        IosSnoozeItems(onAction = onAction, onPickDate = onPickDate)
      }
    }
    if (actions.canResume) {
      Button("Resume", systemImage = SFSymbol.play, modifier = secondary) {
        onAction(TaskAction.Resume)
      }
    }
    if (actions.canSkip) {
      Button("Skip", systemImage = SFSymbol.forwardEnd, modifier = secondary) {
        onAction(TaskAction.Skip)
      }
    }
    if (actions.canDoToday) {
      Button("Do today", systemImage = SFSymbol.sunMax, modifier = secondary) {
        onAction(TaskAction.DoToday)
      }
    }
  }
}

@Composable
private fun IosDoneEarlierItems(
  onAction: (TaskAction) -> Unit,
  onPickDate: ((IosTaskDatePurpose) -> Unit)?,
) {
  Button("Done yesterday", systemImage = SFSymbol.clockArrowCirclepath) {
    onAction(TaskAction.doneYesterday())
  }
  if (onPickDate != null) {
    Button("Done on a date…", systemImage = SFSymbol.calendar) {
      onPickDate(IosTaskDatePurpose.DONE)
    }
  }
}

@Composable
private fun IosSnoozeItems(
  onAction: (TaskAction) -> Unit,
  onPickDate: ((IosTaskDatePurpose) -> Unit)?,
) {
  Button("Until tomorrow", systemImage = SFSymbol.clock) { onAction(TaskAction.snoozeTomorrow()) }
  Button("Until next week", systemImage = SFSymbol.calendar) {
    onAction(TaskAction.snoozeNextWeek())
  }
  if (onPickDate != null) {
    Button("Until a date…", systemImage = SFSymbol.calendar) {
      onPickDate(IosTaskDatePurpose.SNOOZE)
    }
  }
  Divider()
  Button("Indefinitely", systemImage = SFSymbol.pause) {
    onAction(TaskAction.SnoozeIndefinitely)
  }
}

/** Remove date and Won't do: actions that change the task rather than today's occurrence. */
@Composable
internal fun IosTaskManageItems(actions: TaskAvailableActions, onAction: (TaskAction) -> Unit) {
  if (actions.canRemoveDate) {
    Button("Remove date", systemImage = SFSymbol.calendar) { onAction(TaskAction.RemoveDate) }
  }
  if (actions.canWontDo) {
    Button("Won't do", systemImage = SFSymbol.xmarkCircle) { onAction(TaskAction.WontDo) }
  }
}

/** Long-press `.contextMenu` for a task row: every lifecycle action, grouped like the web menu. */
@Composable
internal fun IosTaskContextMenuItems(
  actions: TaskAvailableActions,
  onAction: (TaskAction) -> Unit,
) {
  if (!actions.canComplete) return
  Button("Done", systemImage = SFSymbol.checkmarkCircle) { onAction(TaskAction.Complete()) }
  IosDoneEarlierItems(onAction = onAction, onPickDate = null)
  Divider()
  if (actions.canSkip) {
    Button("Skip this time", systemImage = SFSymbol.forwardEnd) { onAction(TaskAction.Skip) }
  }
  if (actions.canDoToday) {
    Button("Do today", systemImage = SFSymbol.sunMax) { onAction(TaskAction.DoToday) }
  }
  if (actions.canSnooze) {
    Menu("Snooze", systemImage = SFSymbol.clock) {
      IosSnoozeItems(onAction = onAction, onPickDate = null)
    }
  }
  if (actions.canResume) {
    Button("Resume", systemImage = SFSymbol.play) { onAction(TaskAction.Resume) }
  }
  if (actions.hasManageActions) {
    Divider()
    IosTaskManageItems(actions = actions, onAction = onAction)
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
