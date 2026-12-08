import SwiftUI
import WidgetKit

struct TaskListWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TaskListEntry

    var body: some View {
        Group {
            switch family {
            case .accessoryInline: inlineView
            case .accessoryRectangular: rectangularView
            case .systemSmall: smallView
            default: listView
            }
        }
        .widgetURL(URL(string: "horologia://"))
        // Widgets ignore the extension's global accent color and tint system blue; use pine.
        .tint(Color("AccentColor"))
        .containerBackground(.fill.tertiary, for: .widget)
    }

    // MARK: - Status

    private var summary: WidgetSummary? {
        if case .loaded(let summary, _) = entry.content { return summary }
        return nil
    }

    private var isStale: Bool {
        if case .loaded(_, isStale: true) = entry.content { return true }
        return false
    }

    /// The headline count, e.g. "3 due" or "Caught up"; `nil` when the empty state says it all.
    private func status(of summary: WidgetSummary, compact: Bool) -> (text: String, color: Color)? {
        if entry.view != .anytime, summary.dueCount > 0 {
            return ("\(summary.dueCount) due", summary.overdueCount > 0 ? .red : .orange)
        }
        if entry.view == .today {
            return (compact ? "Caught up" : "All caught up", .green)
        }
        if summary.totalCount == 0 { return nil }
        return (summary.totalCount == 1 ? "1 task" : "\(summary.totalCount) tasks", .secondary)
    }

    private var emptyState: (title: String, message: String, color: Color) {
        switch entry.view {
        case .today: ("All caught up", "Nothing due or coming up soon.", .green)
        case .scheduled: ("Nothing scheduled", "Tasks with a due date show up here.", .primary)
        case .anytime: ("No anytime tasks", "Unscheduled tasks show up here.", .primary)
        }
    }

    // MARK: - Medium & large

    private var listView: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                header(font: .subheadline)
                Spacer(minLength: 4)
                if let summary, let status = status(of: summary, compact: false) {
                    Text(status.text)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(status.color)
                        .monospacedDigit()
                        .lineLimit(1)
                        .invalidatableContent()
                }
            }

            Divider()

            Group {
                if let summary, !summary.items.isEmpty {
                    FittingTaskList(
                        items: summary.items,
                        totalCount: summary.totalCount,
                        spacing: family == .systemLarge ? 7 : 3
                    ) { item in
                        TaskRow(item: item)
                    }
                } else {
                    message(font: .subheadline)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    // MARK: - Small

    private var smallView: some View {
        VStack(alignment: .leading, spacing: 6) {
            header(font: .caption)

            VStack(alignment: .leading, spacing: 6) {
                if let summary, !summary.items.isEmpty {
                    if let status = status(of: summary, compact: true) {
                        Text(status.text)
                            .font(.title2.weight(.bold))
                            .foregroundStyle(status.color)
                            .monospacedDigit()
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .invalidatableContent()
                    }

                    FittingTaskList(items: summary.items, totalCount: summary.totalCount, spacing: 4)
                    { item in
                        HStack(spacing: 5) {
                            CompleteButton(
                                item: item,
                                size: 13,
                                lineWidth: 1.5,
                                hitInsets: EdgeInsets(top: 2, leading: 6, bottom: 2, trailing: 4)
                            )
                            Text(item.title)
                                .font(.caption.weight(.medium))
                                .lineLimit(1)
                        }
                        .invalidatableContent()
                    }
                } else {
                    message(font: .headline)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    // MARK: - Lock Screen

    private var rectangularView: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Text(entry.title).font(.caption.weight(.semibold)).lineLimit(1)
                Spacer(minLength: 2)
                if let summary, let status = status(of: summary, compact: true) {
                    Text(status.text)
                        .font(.caption2.weight(.semibold))
                        .monospacedDigit()
                        .lineLimit(1)
                }
            }
            if let summary, !summary.items.isEmpty {
                ForEach(summary.items.prefix(2)) { item in
                    Text(item.title).font(.caption).lineLimit(1)
                }
            } else {
                Text(summary == nil ? unavailableState.title : emptyState.title)
                    .font(.caption)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var inlineView: some View {
        let text: String =
            switch entry.content {
            case .signedOut, .unavailable:
                "Horologia: \(unavailableState.title)"
            case .loaded(let summary, _):
                if let first = summary.items.first {
                    if entry.view == .today, summary.dueCount > 0 {
                        "\(summary.dueCount) due · \(first.title)"
                    } else if first.reason.isEmpty {
                        first.title
                    } else {
                        "\(first.title) · \(first.reason)"
                    }
                } else {
                    "\(entry.view.title): \(emptyState.title)"
                }
            }
        return Label(text, systemImage: entry.view.symbol)
    }

    // MARK: - Shared pieces

    private func header(font: Font) -> some View {
        HStack(spacing: 5) {
            Image(systemName: entry.view.symbol)
                .font(font)
                .foregroundStyle(.tint)
                .widgetAccentable()
            Text(entry.title)
                .font(font.weight(.semibold))
                .lineLimit(1)
            if isStale {
                Image(systemName: "icloud.slash")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("Offline")
            }
        }
    }

    private var unavailableState: (title: String, message: String) {
        if case .signedOut = entry.content {
            return ("Signed out", "Open Horologia to sign in.")
        }
        return ("Can't reach server", "Showing tasks again once Horologia is reachable.")
    }

    /// Empty, signed-out, or unreachable message in place of the task list.
    private func message(font: Font) -> some View {
        let (title, message, color): (String, String, Color) =
            summary == nil
            ? (unavailableState.title, unavailableState.message, .primary)
            : emptyState
        return VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(font.weight(.medium))
                .foregroundStyle(color)
            Text(message)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }
}

/// Shows as many rows as fit, then "+N more" for the rest of `totalCount`.
private struct FittingTaskList<Row: View>: View {
    let items: [WidgetTaskItem]
    let totalCount: Int
    let spacing: CGFloat
    @ViewBuilder let row: (WidgetTaskItem) -> Row

    var body: some View {
        ViewThatFits(in: .vertical) {
            ForEach(Array(stride(from: items.count, through: 1, by: -1)), id: \.self) { count in
                VStack(alignment: .leading, spacing: spacing) {
                    ForEach(items.prefix(count)) { row($0) }
                    if totalCount > count {
                        Text("+\(totalCount - count) more")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                            .invalidatableContent()
                    }
                }
            }
        }
    }
}

/// A medium/large row: a ring that completes the task, then the task itself, which opens it.
private struct TaskRow: View {
    let item: WidgetTaskItem

    var body: some View {
        HStack(spacing: 8) {
            CompleteButton(
                item: item,
                size: 18,
                lineWidth: 1.75,
                hitInsets: EdgeInsets(top: 2, leading: 8, bottom: 2, trailing: 6)
            )

            Link(destination: item.deepLink) {
                HStack(spacing: 6) {
                    Text(item.title)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    if !item.reason.isEmpty {
                        Text(item.reason)
                            .font(.caption2.weight(item.isOverdue ? .semibold : .regular))
                            .foregroundStyle(item.statusColor)
                            .monospacedDigit()
                            .lineLimit(1)
                    }
                }
            }
        }
        // Lets the system show the row as pending after a tap, until the reload drops it.
        .invalidatableContent()
    }
}

/// The ring that completes a task. WidgetKit reloads timelines once the intent finishes.
/// `hitInsets` grow the tap target past the ring without moving it; keep them inside the
/// surrounding spacing so they don't overlap the row's link.
private struct CompleteButton: View {
    let item: WidgetTaskItem
    let size: CGFloat
    let lineWidth: CGFloat
    let hitInsets: EdgeInsets

    var body: some View {
        Button(intent: CompleteTaskIntent(taskID: item.id)) {
            DuenessRing(item: item, lineWidth: lineWidth)
                .frame(width: size, height: size)
                .padding(hitInsets)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(
            EdgeInsets(
                top: -hitInsets.top,
                leading: -hitInsets.leading,
                bottom: -hitInsets.bottom,
                trailing: -hitInsets.trailing
            )
        )
        .accessibilityLabel("Complete \(item.title)")
    }
}

/// A ring filled to the task's dueness: red when overdue, orange when due today.
struct DuenessRing: View {
    let item: WidgetTaskItem
    let lineWidth: CGFloat

    var body: some View {
        let color = item.statusColor
        ZStack {
            if item.isOverdue {
                Circle().fill(color.opacity(0.15))
            }
            Circle().stroke(color.opacity(0.35), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: min(max(item.dueness ?? 0, 0), 1))
                .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .padding(lineWidth / 2)
    }
}

extension WidgetTaskItem {
    var statusColor: Color {
        if isOverdue { return .red }
        if isDueToday { return .orange }
        return .secondary
    }
}

// MARK: - Sample data

extension TaskListEntry {
    /// Gallery and placeholder content.
    static func sample(view: TaskListView, family: WidgetFamily) -> TaskListEntry {
        let items: [WidgetTaskItem] = [
            .init(
                id: "sample-1", title: "Water the plants", areaName: "Garden", bucket: "overdue",
                dueness: 1.4, nextDueDate: nil, assigneeName: nil, reason: "2d late"),
            .init(
                id: "sample-2", title: "Take out recycling", areaName: "Kitchen",
                bucket: "due_today", dueness: 1, nextDueDate: nil, assigneeName: nil,
                reason: "Today"),
            .init(
                id: "sample-3", title: "Vacuum living room", areaName: "Living room",
                bucket: "upcoming", dueness: 0.8, nextDueDate: nil, assigneeName: nil,
                reason: "Tomorrow"),
            .init(
                id: "sample-4", title: "Change bed sheets", areaName: "Bedroom",
                bucket: "upcoming", dueness: 0.6, nextDueDate: nil, assigneeName: nil,
                reason: "in 3d"),
        ]
        let shown = Array(items.prefix(family.fetchLimit))
        let summary = WidgetSummary(
            generatedAt: "", overdueCount: 1, dueTodayCount: 1, totalCount: items.count,
            items: shown)
        return TaskListEntry(
            date: .now, view: view, areaName: nil, content: .loaded(summary, isStale: false))
    }
}
