import AppIntents
import WidgetKit

enum TaskListView: String, AppEnum {
    case today
    case scheduled
    case anytime

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "View"
    static let caseDisplayRepresentations: [TaskListView: DisplayRepresentation] = [
        .today: DisplayRepresentation(title: "Today", image: .init(systemName: "sun.max")),
        .scheduled: DisplayRepresentation(title: "Scheduled", image: .init(systemName: "calendar")),
        .anytime: DisplayRepresentation(title: "Anytime", image: .init(systemName: "tray")),
    ]

    var title: String {
        switch self {
        case .today: "Today"
        case .scheduled: "Scheduled"
        case .anytime: "Anytime"
        }
    }

    var symbol: String {
        switch self {
        case .today: "sun.max"
        case .scheduled: "calendar"
        case .anytime: "tray"
        }
    }
}

enum TaskScope: String, AppEnum {
    case mine
    case household

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Tasks"
    static let caseDisplayRepresentations: [TaskScope: DisplayRepresentation] = [
        .mine: "Mine",
        .household: "Everyone",
    ]
}

struct AreaEntity: AppEntity {
    let id: String
    let name: String

    /// Every area. An explicit choice because optional entity pickers can't be cleared.
    static let all = AreaEntity(id: "", name: "All Areas")

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Area"
    static let defaultQuery = AreaQuery()

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: name.isEmpty ? "Area" : "\(name)")
    }

    /// The area to filter by, or `nil` for every area.
    var filterID: String? { id.isEmpty ? nil : id }
}

struct AreaQuery: EntityQuery {
    func entities(for identifiers: [AreaEntity.ID]) async throws -> [AreaEntity] {
        let known = await Self.areas()
        // Keep a selected area even if it can't be resolved right now, so the filter survives
        // being offline or signed out; the name fills back in once the server is reachable.
        return identifiers.map { id in
            known.first { $0.id == id } ?? AreaEntity(id: id, name: "")
        }
    }

    func suggestedEntities() async throws -> [AreaEntity] {
        await Self.areas()
    }

    func defaultResult() async -> AreaEntity? { .all }

    private static func areas() async -> [AreaEntity] {
        let areas: [AreaSummary]
        if let fetched = try? await HorologiaAPI().areas() {
            WidgetCache.areas = fetched
            areas = fetched
        } else {
            areas = WidgetCache.areas ?? []
        }
        return [.all] + areas.map { AreaEntity(id: $0.id, name: $0.name) }
    }
}

struct TaskListConfigurationIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Tasks"
    static let description = IntentDescription("Choose which tasks the widget shows.")

    @Parameter(title: "View", default: .today)
    var view: TaskListView

    @Parameter(title: "Tasks", default: .mine)
    var scope: TaskScope

    @Parameter(title: "Area")
    var area: AreaEntity?

    /// The selected area, unless that's every area.
    var filterArea: AreaEntity? { area?.filterID == nil ? nil : area }

    /// Identifies the server query, for caching the last good response.
    func cacheKey(limit: Int) -> String {
        "\(view.rawValue).\(scope.rawValue).\(filterArea?.id ?? "all").\(limit)"
    }
}

/// Completes a task from a widget's checkbox. Not offered in Shortcuts: it only makes sense
/// bound to a specific widget row.
struct CompleteTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Complete Task"
    static let isDiscoverable = false

    @Parameter(title: "Task ID")
    var taskID: String

    init() {}

    init(taskID: String) {
        self.taskID = taskID
    }

    func perform() async throws -> some IntentResult {
        // WidgetKit reloads the widget's timeline once this returns.
        try await HorologiaAPI().complete(taskID: taskID)
        return .result()
    }
}
