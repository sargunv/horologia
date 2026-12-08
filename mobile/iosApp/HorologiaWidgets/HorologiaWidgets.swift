import SwiftUI
import WidgetKit

struct TaskListEntry: TimelineEntry {
    enum Content {
        case signedOut
        /// `isStale` marks a cached result shown because the latest fetch failed.
        case loaded(WidgetSummary, isStale: Bool)
        case unavailable
    }

    let date: Date
    let view: TaskListView
    let areaName: String?
    let content: Content

    var title: String {
        guard let areaName, !areaName.isEmpty else { return view.title }
        return "\(areaName) · \(view.title)"
    }
}

struct TaskListProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TaskListEntry {
        .sample(view: .today, family: context.family)
    }

    func snapshot(for configuration: TaskListConfigurationIntent, in context: Context) async
        -> TaskListEntry
    {
        let entry = await entry(for: configuration, family: context.family)
        // Show the gallery something representative before the user has signed in.
        if context.isPreview, case .signedOut = entry.content {
            return .sample(view: configuration.view, family: context.family)
        }
        return entry
    }

    func timeline(for configuration: TaskListConfigurationIntent, in context: Context) async
        -> Timeline<TaskListEntry>
    {
        let entry = await entry(for: configuration, family: context.family)
        let now = Date.now
        let refresh: Date
        switch entry.content {
        case .loaded(_, isStale: false):
            refresh = now.addingTimeInterval(30 * 60)
        case .loaded(_, isStale: true), .unavailable:
            refresh = now.addingTimeInterval(15 * 60)
        case .signedOut:
            // The app reloads widgets when the user signs in.
            return Timeline(entries: [entry], policy: .never)
        }
        // Reasons like "Today" become "1d late" at midnight, so refetch then too.
        let midnight = Calendar.current.nextDate(
            after: now,
            matching: DateComponents(hour: 0, minute: 0, second: 5),
            matchingPolicy: .nextTime
        )
        return Timeline(entries: [entry], policy: .after(min(refresh, midnight ?? refresh)))
    }

    private func entry(for configuration: TaskListConfigurationIntent, family: WidgetFamily) async
        -> TaskListEntry
    {
        let limit = family.fetchLimit
        let key = configuration.cacheKey(limit: limit)
        let content: TaskListEntry.Content
        do {
            let summary = try await HorologiaAPI().widgetSummary(
                view: configuration.view.rawValue,
                scope: configuration.scope.rawValue,
                areaID: configuration.filterArea?.id,
                limit: limit
            )
            WidgetCache.store(summary, for: key)
            content = .loaded(summary, isStale: false)
        } catch HorologiaAPIError.signedOut, HorologiaAPIError.unauthorized {
            WidgetCache.clear()
            content = .signedOut
        } catch {
            content = WidgetCache.summary(for: key).map { .loaded($0, isStale: true) } ?? .unavailable
        }
        return TaskListEntry(
            date: .now,
            view: configuration.view,
            areaName: configuration.filterArea?.name,
            content: content
        )
    }
}

extension WidgetFamily {
    /// How many tasks to request: enough to fill the family. Views trim to what fits.
    var fetchLimit: Int {
        switch self {
        case .systemSmall: 3
        case .systemMedium: 4
        case .systemLarge: 11
        case .systemExtraLarge: 11
        case .accessoryRectangular: 2
        case .accessoryInline: 1
        default: 3
        }
    }
}

struct HorologiaTasksWidget: Widget {
    // Kept from the original static widget so placed widgets carry over.
    let kind = "HorologiaDueWidget"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: kind,
            intent: TaskListConfigurationIntent.self,
            provider: TaskListProvider()
        ) { entry in
            TaskListWidgetView(entry: entry)
        }
        .configurationDisplayName("Tasks")
        .description("See what's due and check tasks off from your Home Screen.")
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
        HorologiaTasksWidget()
    }
}
