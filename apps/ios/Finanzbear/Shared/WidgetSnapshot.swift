import Foundation
#if canImport(WidgetKit)
import WidgetKit
#endif

/// What the widgets show: written by the app (Start page, after every change of the plan)
/// into the App Group, read by FinanzbearWidgets. No network in the widgets.
/// Compiled into the app and into FinanzbearWidgets.
struct WidgetSnapshot: Codable, Sendable {
    struct Account: Codable, Sendable, Hashable {
        var name: String
        /// "Stand 12.12.2026" or "Limit 2.500 € · noch 1.983 € frei".
        var sub: String
        var balance: Double?
        /// PayPal, credit card, cash (not part of `available`).
        var separate: Bool
    }

    struct Booking: Codable, Sendable, Hashable {
        var date: String
        var name: String
        var sub: String
        var amount: Double
    }

    struct Due: Codable, Sendable, Hashable {
        var date: String
        var title: String
        var body: String
        /// Due now (transfer, savings goal) rather than on a day.
        var now: Bool
    }

    /// The month's plan for one view (person, joint account, household).
    struct Plan: Codable, Sendable, Hashable {
        var id: String
        var label: String
        var eyebrow: String
        var value: Double
        var sub: String
        /// The logged-in user's own person.
        var mine: Bool
    }

    var updated: Date
    var planName: String
    /// Sum of the Girokonten.
    var available: Double
    /// False if a Girokonto has no known balance.
    var complete: Bool
    /// `available` plus the unused Dispo; nil without Dispo.
    var withOverdraft: Double?
    var accounts: [Account]
    var recent: [Booking]
    var upcoming: [Due]
    var plans: [Plan]

    private static var url: URL { AppGroup.container.appendingPathComponent("widget-snapshot.json") }

    static func load() -> WidgetSnapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return try? d.decode(WidgetSnapshot.self, from: data)
    }

    /// Saves and asks WidgetKit to redraw – only if something changed.
    func save() {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        var cmp = self
        cmp.updated = .distantPast
        if var old = Self.load() {
            old.updated = .distantPast
            if (try? e.encode(old)) == (try? e.encode(cmp)) { return }
        }
        guard let data = try? e.encode(self) else { return }
        #if os(iOS)
        try? data.write(to: Self.url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try? data.write(to: Self.url, options: .atomic)
        #endif
        Self.reload()
    }

    /// On logout / account deletion: no financial data left behind for the widgets.
    static func clear() {
        try? FileManager.default.removeItem(at: url)
        reload()
    }

    private static func reload() {
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadAllTimelines()
        #endif
    }
}
