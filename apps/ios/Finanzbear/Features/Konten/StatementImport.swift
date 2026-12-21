import AppIntents
import Foundation
import UniformTypeIdentifiers

// Account statements without questions (CAMT.053/052, MT940, CSV): each file goes to the
// account with its IBAN, bookings without duplicates, closing balance as account balance,
// then rules / transfers / sure matches (TS: statement.importStatementFile). Three ways in:
// "Öffnen in finanzbear", a watched statements folder and the Shortcuts action.

enum StatementImport {
    /// File types the automatic import reads.
    static let types: [UTType] = [
        .xml, .commaSeparatedText, .plainText,
        UTType("de.finanzbear.mt940") ?? .plainText,
    ]
    static let extensions: Set<String> = ["xml", "csv", "sta", "mt940", "txt"]

    struct Result: Decodable, Sendable {
        let account: String?
        let accountName: String?
        let format: String
        let added: Int
        let skipped: Int
        let balanceSet: Bool
    }
    private struct Answer: Decodable { let project: Project; let results: [Result] }

    /// UTF-8 if valid, otherwise Windows-1252 (Sparkasse, Volksbank, MT940) – like csv.decode.
    static func text(_ data: Data) -> String {
        var s = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .windowsCP1252) ?? ""
        if s.hasPrefix("\u{FEFF}") { s.removeFirst() }
        return s
    }

    /// Imports the files into the plan of `store`; returns the results per statement.
    @MainActor
    static func run(_ files: [(name: String, data: Data)], store: PlanStore) async throws -> [Result] {
        var results: [Result] = []
        for f in files {
            guard let project = store.project else { break }
            let answer: Answer = try await Engine.shared.call("statement.importStatementFile", [project, text(f.data), todayISO(), JSON.null])
            results += answer.results
            if answer.results.contains(where: { $0.added > 0 || $0.balanceSet }) { await store.update(answer.project) }
        }
        return results
    }

    /// One line for a notice / the Shortcuts answer.
    static func summary(_ results: [Result]) -> String {
        if results.isEmpty { return String(localized: "Kein Kontoauszug erkannt (CAMT, MT940 oder CSV).") }
        var parts: [String] = []
        for r in results {
            if r.account == nil {
                parts.append(String(localized: "Konto \(r.accountName ?? String(localized: "ohne IBAN")) ist im Plan nicht hinterlegt – IBAN beim Konto eintragen"))
            } else {
                let name = r.accountName ?? String(localized: "Konto")
                let new = String(localized: "\(r.added) neue Buchungen")
                parts.append(r.balanceSet ? String(localized: "\(name): \(new), Kontostand aktualisiert") : "\(name): \(new)")
            }
        }
        return parts.joined(separator: " · ")
    }
}

// ---------- watched folder ----------

/// A folder (iCloud Drive, Downloads on the Mac …) whose new statement files are imported
/// whenever the app comes to the foreground. Kept as a bookmark; seen files by name, size and date.
@MainActor
enum StatementFolder {
    private static let bookmarkKey = "finanzbear.statementFolder"
    private static let seenKey = "finanzbear.statementFolder.seen"

    static var url: URL? {
        guard let data = UserDefaults.standard.data(forKey: bookmarkKey) else { return nil }
        var stale = false
        return try? URL(resolvingBookmarkData: data, options: options(resolving: true), relativeTo: nil, bookmarkDataIsStale: &stale)
    }

    static var name: String? { url?.lastPathComponent }

    private static func options(resolving: Bool) -> URL.BookmarkResolutionOptions {
        #if os(macOS)
        return [.withSecurityScope]
        #else
        return []
        #endif
    }

    /// Remembers the folder; the files already in it count as seen (only new ones are imported).
    static func set(_ folder: URL) throws {
        let access = folder.startAccessingSecurityScopedResource()
        defer { if access { folder.stopAccessingSecurityScopedResource() } }
        #if os(macOS)
        let data = try folder.bookmarkData(options: [.withSecurityScope], includingResourceValuesForKeys: nil, relativeTo: nil)
        #else
        let data = try folder.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
        #endif
        UserDefaults.standard.set(data, forKey: bookmarkKey)
        UserDefaults.standard.set(candidates(in: folder).map(\.key), forKey: seenKey)
    }

    static func clear() {
        UserDefaults.standard.removeObject(forKey: bookmarkKey)
        UserDefaults.standard.removeObject(forKey: seenKey)
    }

    private struct Candidate { let url: URL; let key: String }

    private static func candidates(in folder: URL) -> [Candidate] {
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])) ?? []
        return files.compactMap { f in
            guard StatementImport.extensions.contains(f.pathExtension.lowercased()),
                  let v = try? f.resourceValues(forKeys: Set(keys)), v.isRegularFile == true else { return nil }
            let date = v.contentModificationDate?.timeIntervalSince1970 ?? 0
            return Candidate(url: f, key: "\(f.lastPathComponent)|\(v.fileSize ?? 0)|\(Int(date))")
        }
    }

    /// Imports new files of the folder into the plan; nil if there was nothing new.
    static func scan(store: PlanStore) async -> String? {
        guard let folder = url else { return nil }
        let access = folder.startAccessingSecurityScopedResource()
        defer { if access { folder.stopAccessingSecurityScopedResource() } }
        var seen = Set(UserDefaults.standard.stringArray(forKey: seenKey) ?? [])
        let new = candidates(in: folder).filter { !seen.contains($0.key) }
        guard !new.isEmpty else { return nil }
        let files = new.compactMap { c in (try? Data(contentsOf: c.url)).map { (name: c.url.lastPathComponent, data: $0) } }
        do {
            let results = try await StatementImport.run(files, store: store)
            new.forEach { seen.insert($0.key) }
            UserDefaults.standard.set(Array(seen), forKey: seenKey)
            // Files that are no statements are remembered too, but only real results are announced.
            return results.isEmpty ? nil : String(localized: "Auszugsordner: \(StatementImport.summary(results))")
        } catch {
            return String(localized: "Auszugsordner: \(error.localizedDescription)")
        }
    }
}

// ---------- Shortcuts ----------

struct ImportStatementIntent: AppIntent {
    static let title: LocalizedStringResource = "Kontoauszug importieren"
    static let description = IntentDescription(
        "Liest einen Kontoauszug (CAMT, MT940 oder CSV) in den aktuellen Plan ein: Buchungen ohne Doppelte, Kontostand und Zuordnung nach deinen Regeln.",
        categoryName: "Erfassen"
    )
    static let openAppWhenRun = false

    @Parameter(title: "Datei", supportedContentTypes: StatementImport.types)
    var file: IntentFile

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<String> {
        let (results, _) = try await HeadlessStore.with { store, _ in
            try await StatementImport.run([(name: file.filename, data: file.data)], store: store)
        }
        return .result(value: StatementImport.summary(results))
    }
}
