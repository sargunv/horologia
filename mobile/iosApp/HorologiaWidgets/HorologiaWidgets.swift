import SwiftUI
import WidgetKit

private let appGroupId = "group.dev.sargunv.horologia"
private let summaryKey = "horologia.widgetSummaryJson"

struct WidgetTaskItem: Decodable, Identifiable {
    let id: String
    let title: String
    let areaName: String?
    let bucket: String
    let nextDueDate: String?
    let assigneeName: String?
    let reason: String

    var isOverdue: Bool { bucket == "overdue" }
}

struct WidgetSummaryPayload: Decodable {
    let generatedAt: String
    let overdueCount: Int
    let dueTodayCount: Int
    let items: [WidgetTaskItem]

    static let empty = WidgetSummaryPayload(
        generatedAt: "",
        overdueCount: 0,
        dueTodayCount: 0,
        items: []
    )
}

struct HorologiaEntry: TimelineEntry {
    let date: Date
    let summary: WidgetSummaryPayload
    let hasSynced: Bool
}

struct HorologiaTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> HorologiaEntry {
        HorologiaEntry(date: .now, summary: .empty, hasSynced: false)
    }

    func getSnapshot(in context: Context, completion: @escaping (HorologiaEntry) -> Void) {
        completion(loadEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<HorologiaEntry>) -> Void) {
        let nowEntry = loadEntry()
        let cal = Calendar.current
        let nextMidnight = cal.nextDate(
            after: .now,
            matching: DateComponents(hour: 0, minute: 0, second: 5),
            matchingPolicy: .nextTime
        ) ?? Date().addingTimeInterval(3600 * 6)
        let midnightEntry = HorologiaEntry(
            date: nextMidnight,
            summary: nowEntry.summary,
            hasSynced: nowEntry.hasSynced
        )
        completion(Timeline(entries: [nowEntry, midnightEntry], policy: .after(nextMidnight)))
    }

    private func loadEntry() -> HorologiaEntry {
        guard
            let defaults = UserDefaults(suiteName: appGroupId),
            let raw = defaults.string(forKey: summaryKey),
            let data = raw.data(using: .utf8),
            let decoded = try? JSONDecoder().decode(WidgetSummaryPayload.self, from: data)
        else {
            return HorologiaEntry(date: .now, summary: .empty, hasSynced: false)
        }
        return HorologiaEntry(date: .now, summary: decoded, hasSynced: true)
    }
}

struct HorologiaWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: HorologiaEntry

    private var totalDue: Int {
        entry.summary.overdueCount + entry.summary.dueTodayCount
    }

    private var badgeColor: Color {
        if entry.summary.overdueCount > 0 { return .red }
        if totalDue > 0 { return .orange }
        return .green
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryInline:
                inlineView
            case .accessoryRectangular:
                rectangularView
            case .systemSmall:
                smallView
            default:
                mediumOrLargeView(maxItems: family == .systemLarge ? 7 : 4)
            }
        }
        .widgetURL(URL(string: "horologia://"))
        .containerBackground(.fill.tertiary, for: .widget)
    }

    private var inlineView: some View {
        HStack(spacing: 4) {
            Image(systemName: "clock.badge.checkmark")
            if totalDue == 0 {
                Text("Horologia: All caught up")
            } else if let first = entry.summary.items.first {
                Text("\(totalDue) due: \(first.title)")
            } else {
                Text("\(totalDue) due")
            }
        }
        .lineLimit(1)
    }

    private var rectangularView: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Text("Horologia").font(.caption.weight(.semibold))
                Spacer()
                Text(totalDue == 0 ? "Caught up" : "\(totalDue) due")
                    .font(.caption2.weight(.semibold))
                    .monospacedDigit()
            }
            let visible = Array(entry.summary.items.prefix(2))
            if visible.isEmpty {
                Text("No tasks due").font(.caption).lineLimit(1)
            } else {
                ForEach(visible) { item in
                    Text(item.title).font(.caption).lineLimit(1)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var smallView: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 5) {
                Image(systemName: "clock.badge.checkmark")
                    .font(.caption)
                    .foregroundStyle(.tint)
                Text("Horologia")
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
            }

            Text(totalDue == 0 ? "Caught up" : "\(totalDue) due")
                .font(.title2.weight(.bold))
                .foregroundStyle(badgeColor)
                .monospacedDigit()
                .lineLimit(1)

            let visible = Array(entry.summary.items.prefix(2))
            if visible.isEmpty {
                Text(entry.hasSynced ? "No tasks due" : "Open Horologia to sync")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(visible) { item in
                        HStack(spacing: 5) {
                            Image(systemName: item.isOverdue ? "exclamationmark.circle.fill" : "circle")
                                .font(.caption2)
                                .foregroundStyle(item.isOverdue ? .red : .orange)
                            Text(item.title)
                                .font(.caption.weight(.medium))
                                .lineLimit(1)
                        }
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func mediumOrLargeView(maxItems: Int) -> some View {
        let visible = Array(entry.summary.items.prefix(maxItems))
        let overflow = max(0, totalDue - visible.count)

        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "clock.badge.checkmark")
                    .font(.subheadline)
                    .foregroundStyle(.tint)
                Text("Horologia")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Spacer()
                Text(totalDue == 0 ? "All caught up" : "\(totalDue) due")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(badgeColor)
                    .monospacedDigit()
            }

            Divider()

            if visible.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text("No tasks due")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.green)
                    Text(entry.hasSynced ? "Up to date" : "Open Horologia to sync")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(visible) { item in
                        if let dest = URL(string: "horologia://task/\(item.id)") {
                            Link(destination: dest) {
                                widgetTaskRow(item)
                            }
                        } else {
                            widgetTaskRow(item)
                        }
                    }
                    if overflow > 0 {
                        Text("+\(overflow) more due")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func widgetTaskRow(_ item: WidgetTaskItem) -> some View {
        HStack(spacing: 7) {
            Image(systemName: item.isOverdue ? "exclamationmark.circle.fill" : "circle")
                .font(.caption)
                .foregroundStyle(item.isOverdue ? .red : .orange)
            Text(item.title)
                .font(.footnote.weight(.medium))
                .foregroundStyle(.primary)
                .lineLimit(1)
            Spacer()
            if !item.reason.isEmpty {
                Text(item.reason)
                    .font(.caption2.weight(item.isOverdue ? .semibold : .regular))
                    .foregroundStyle(item.isOverdue ? Color.red : Color.secondary)
                    .monospacedDigit()
                    .lineLimit(1)
            }
        }
    }
}

struct HorologiaDueWidget: Widget {
    let kind: String = "HorologiaDueWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: HorologiaTimelineProvider()) { entry in
            HorologiaWidgetView(entry: entry)
        }
        .configurationDisplayName("Horologia Due")
        .description("Overdue and due-today tasks.")
        .supportedFamilies([
            .systemSmall,
            .systemMedium,
            .systemLarge,
            .accessoryRectangular,
            .accessoryInline,
        ])
    }
}

@main
struct HorologiaWidgetBundle: WidgetBundle {
    var body: some Widget {
        HorologiaDueWidget()
    }
}
