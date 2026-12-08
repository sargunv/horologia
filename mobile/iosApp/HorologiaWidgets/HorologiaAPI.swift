import Foundation
import Security

// Shared with the app's `IosCredentialStore` (Kotlin). The App Group doubles as the keychain
// access group, so the extension can read the token without a team-prefixed
// keychain-access-groups entitlement.
private let appGroupID = "group.dev.sargunv.horologia"
private let serverURLKey = "horologia.serverUrl"
private let keychainService = "dev.sargunv.horologia.auth"
private let keychainAccount = "bearerToken"

struct WidgetTaskItem: Codable, Hashable, Identifiable, Sendable {
    let id: String
    let title: String
    let areaName: String?
    let bucket: String
    let dueness: Double?
    let nextDueDate: String?
    let assigneeName: String?
    let reason: String

    var isOverdue: Bool { bucket == "overdue" }
    var isDueToday: Bool { bucket == "due_today" }
    var deepLink: URL { URL(string: "horologia://task/\(id)")! }
}

struct WidgetSummary: Codable, Sendable {
    let generatedAt: String
    let overdueCount: Int
    let dueTodayCount: Int
    let totalCount: Int
    let items: [WidgetTaskItem]

    var dueCount: Int { overdueCount + dueTodayCount }
}

struct AreaSummary: Codable, Sendable {
    let id: String
    let name: String
}

struct Credentials: Sendable {
    let serverURL: URL
    let token: String

    /// Reads what the app saved at sign-in; `nil` means signed out.
    static func load() -> Credentials? {
        guard
            let token = readToken(),
            let raw = UserDefaults(suiteName: appGroupID)?.string(forKey: serverURLKey),
            let url = URL(string: raw.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")))
        else { return nil }
        return Credentials(serverURL: url, token: token)
    }

    private static func readToken() -> String? {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: keychainService,
            kSecAttrAccount: keychainAccount,
            kSecAttrAccessGroup: appGroupID,
            kSecReturnData: true,
            kSecMatchLimit: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        guard
            SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
            let data = result as? Data,
            let token = String(data: data, encoding: .utf8),
            !token.isEmpty
        else { return nil }
        return token
    }
}

enum HorologiaAPIError: Error {
    case signedOut
    case unauthorized
    case http(Int)
}

/// Minimal client for the endpoints the widget needs.
struct HorologiaAPI: Sendable {
    let credentials: Credentials

    init(credentials: Credentials) {
        self.credentials = credentials
    }

    init() throws {
        guard let credentials = Credentials.load() else { throw HorologiaAPIError.signedOut }
        self.init(credentials: credentials)
    }

    func widgetSummary(view: String, scope: String, areaID: String?, limit: Int) async throws
        -> WidgetSummary
    {
        var query = [
            URLQueryItem(name: "view", value: view),
            URLQueryItem(name: "scope", value: scope),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        if let areaID { query.append(URLQueryItem(name: "areaId", value: areaID)) }
        return try await decode(send(request(path: "widget", query: query)))
    }

    func areas() async throws -> [AreaSummary] {
        try await decode(send(request(path: "areas")))
    }

    func complete(taskID: String) async throws {
        var request = request(path: "tasks/\(taskID)/complete")
        request.httpMethod = "POST"
        do {
            _ = try await send(request)
        } catch HorologiaAPIError.http(409) {
            // Already completed elsewhere; the reload will catch up.
        }
    }

    private func request(path: String, query: [URLQueryItem] = []) -> URLRequest {
        var url = credentials.serverURL.appending(path: "api/v1/\(path)")
        if !query.isEmpty { url.append(queryItems: query) }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.clientHeader, forHTTPHeaderField: "X-Horologia-Client")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return request
    }

    private func send(_ request: URLRequest) async throws -> Data {
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw HorologiaAPIError.unauthorized }
        guard (200..<300).contains(status) else { throw HorologiaAPIError.http(status) }
        return data
    }

    private func decode<T: Decodable>(_ data: Data) throws -> T {
        try JSONDecoder().decode(T.self, from: data)
    }

    private static let clientHeader: String = {
        let version =
            Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
            ?? "0"
        return "horologia-mobile/\(version) (ios)"
    }()
}

/// Last good responses, so widgets keep showing something useful while offline.
enum WidgetCache {
    private static var defaults: UserDefaults { .standard }

    static func summary(for key: String) -> WidgetSummary? {
        decode(defaults.data(forKey: "summary.\(key)"))
    }

    static func store(_ summary: WidgetSummary, for key: String) {
        defaults.set(try? JSONEncoder().encode(summary), forKey: "summary.\(key)")
    }

    static var areas: [AreaSummary]? {
        get { decode(defaults.data(forKey: "areas")) }
        set { defaults.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: "areas") }
    }

    /// Drops everything tied to the signed-in account.
    static func clear() {
        for key in defaults.dictionaryRepresentation().keys
        where key.hasPrefix("summary.") || key == "areas" {
            defaults.removeObject(forKey: key)
        }
    }

    private static func decode<T: Decodable>(_ data: Data?) -> T? {
        data.flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }
}
