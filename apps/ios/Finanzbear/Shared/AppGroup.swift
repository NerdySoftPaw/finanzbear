import Foundation

/// What the app shares with the share extension (and App Intents): server, selected plan
/// and the inbox of shared documents, in the App Group `group.de.finanzbear.app`.
/// Compiled into the app and into FinanzbearShare.
enum AppGroup {
    static let id = "group.de.finanzbear.app"

    /// The group's UserDefaults suite (standard defaults if the group is missing, e.g. unsigned builds).
    nonisolated(unsafe) static let defaults: UserDefaults = UserDefaults(suiteName: id) ?? .standard

    /// The hosted server; it moved from the apex domain to app.finanzbear.de.
    /// No public sync server: people enter their own (empty = not set yet).
    static let defaultServer = ""

    /// A server address as typed or stored: "app.finanzbear.de" gets its https://, and the old
    /// apex domain becomes the hosted instance's new address.
    static func migrated(_ typed: String) -> String {
        var server = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if !server.isEmpty, !server.contains("://") { server = "https://" + server }
        let s = server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return ["https://finanzbear.de", "https://www.finanzbear.de"].contains(s.lowercased()) ? "https://app.finanzbear.de" : s
    }

    static var server: String? {
        get { defaults.string(forKey: "finanzbear.server").map(migrated) }
        set { defaults.set(newValue, forKey: "finanzbear.server") }
    }

    /// Local mode (no account): the share extension can't send documents anywhere.
    static var local: Bool {
        get { defaults.bool(forKey: "finanzbear.local") }
        set { defaults.set(newValue, forKey: "finanzbear.local") }
    }

    static var planId: String? {
        get { defaults.string(forKey: "finanzbear.plan") }
        set { defaults.set(newValue, forKey: "finanzbear.plan") }
    }

    static var planName: String? {
        get { defaults.string(forKey: "finanzbear.planName") }
        set { defaults.set(newValue, forKey: "finanzbear.planName") }
    }

    /// The shared container (falls back to the own Application Support directory).
    static var container: URL {
        let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id) ?? URL.applicationSupportDirectory
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
}

/// A document shared into finanzbear (share sheet → Paperless) that still has to be assigned.
struct InboxItem: Codable, Hashable, Sendable, Identifiable {
    var docId: Int
    var title: String
    /// Day it was shared ("YYYY-MM-DD").
    var added: String
    /// Plan it was uploaded for.
    var planId: String
    /// Document date Paperless read ("YYYY-MM-DD").
    var created: String?
    /// Local copy in the group container (for reading it as a receipt), relative file name.
    var file: String?
    var mime: String?

    var id: Int { docId }
}

/// The inbox file (`inbox.json` in the group container). The extension appends, the app removes.
enum InboxFile {
    private static var url: URL { AppGroup.container.appending(path: "inbox.json") }
    static var filesDir: URL {
        let dir = AppGroup.container.appending(path: "inbox", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static func load() -> [InboxItem] {
        var result: [InboxItem] = []
        coordinate(write: false) { url in
            if let data = try? Data(contentsOf: url) { result = (try? JSONDecoder().decode([InboxItem].self, from: data)) ?? [] }
        }
        return result
    }

    static func append(_ item: InboxItem) {
        modify { items in
            items.removeAll { $0.docId == item.docId && $0.planId == item.planId }
            items.append(item)
        }
    }

    static func remove(docId: Int, planId: String) {
        modify { items in
            for i in items where i.docId == docId && i.planId == planId {
                if let f = i.file { try? FileManager.default.removeItem(at: filesDir.appending(path: f)) }
            }
            items.removeAll { $0.docId == docId && $0.planId == planId }
        }
    }

    static func fileURL(_ item: InboxItem) -> URL? {
        guard let f = item.file else { return nil }
        let u = filesDir.appending(path: f)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    private static func modify(_ change: (inout [InboxItem]) -> Void) {
        coordinate(write: true) { url in
            var items = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode([InboxItem].self, from: $0) } ?? []
            change(&items)
            if let data = try? JSONEncoder().encode(items) { try? data.write(to: url, options: .atomic) }
        }
    }

    /// App and extension are different processes: coordinate file access.
    private static func coordinate(write: Bool, _ body: (URL) -> Void) {
        let c = NSFileCoordinator()
        var error: NSError?
        if write {
            c.coordinate(writingItemAt: url, options: [], error: &error, byAccessor: body)
        } else {
            c.coordinate(readingItemAt: url, options: [], error: &error, byAccessor: body)
        }
    }
}
