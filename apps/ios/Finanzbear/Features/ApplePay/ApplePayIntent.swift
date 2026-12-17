import AppIntents
import Foundation
import UserNotifications

// Apple Pay → finanzbear: FinanceKit has no German cards, so a Shortcuts automation
// ("Transaktion", run immediately) calls this intent with amount, merchant and card.
// It runs in the background: one-off cost of today, category/owner learned from earlier
// entries of the merchant (TS: native.learnFromMerchant), then a notification with "Ändern".

struct ApplePayPaymentIntent: AppIntent {
    static let title: LocalizedStringResource = "Apple-Pay-Zahlung erfassen"
    static let description = IntentDescription(
        "Erfasst eine Kartenzahlung als einmalige Ausgabe im aktuellen Plan – Kategorie und Person lernt finanzbear aus früheren Einträgen des Händlers.",
        categoryName: "Erfassen"
    )
    static let openAppWhenRun = false

    @Parameter(title: "Betrag", description: "Betrag in Euro")
    var amount: Double

    @Parameter(title: "Händler")
    var merchant: String

    @Parameter(title: "Karte")
    var card: String?

    static var parameterSummary: some ParameterSummary {
        Summary("\(\.$amount) bei \(\.$merchant) erfassen") {
            \.$card
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<String> {
        do {
            let r = try await ApplePayCapture.capture(amount: amount, merchant: merchant, card: card)
            await ApplePayNotification.captured(r)
            return .result(value: r.message)
        } catch {
            await ApplePayNotification.failed(merchant: merchant, amount: amount, error: error.localizedDescription)
            throw error
        }
    }
}

struct FinanzbearShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: ApplePayPaymentIntent(),
            phrases: [
                "Apple-Pay-Zahlung in \(.applicationName) erfassen",
                "Zahlung in \(.applicationName) erfassen",
            ],
            shortTitle: "Apple-Pay-Zahlung erfassen",
            systemImageName: "creditcard"
        )
    }
}

// ---------- capture ----------

enum ApplePayCapture {
    struct Captured: Sendable {
        let costId: String
        let name: String
        let amount: Double
        let category: String
        /// Not yet on the server (offline): sent on the next app start.
        let queued: Bool
        var message: String { "\(name): \(Fmt.money(amount)) erfasst" }
    }

    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// `native.learnFromMerchant`
    private struct Guess: Decodable, Sendable {
        let category: String
        let owner: String
        let name: String
    }

    @MainActor
    static func capture(amount raw: Double, merchant: String, card: String?) async throws -> Captured {
        let amount = (abs(raw) * 100).rounded() / 100
        guard amount > 0 else { throw Failure(message: "Kein Betrag übergeben.") }
        let local = UserDefaults.standard.bool(forKey: AppModel.localKey)
        let token = Keychain.get()
        guard local || token != nil else { throw Failure(message: "Nicht angemeldet – bitte finanzbear öffnen und anmelden.") }
        let server = UserDefaults.standard.string(forKey: "finanzbear.server") ?? AppGroup.server ?? API.defaultServer
        guard let planId = UserDefaults.standard.string(forKey: "finanzbear.plan") ?? AppGroup.planId else {
            throw Failure(message: "Kein Plan ausgewählt – bitte finanzbear einmal öffnen.")
        }
        let api = API(server: server, token: token, local: local)

        // App already running with this plan: use its store (the engine keeps one state per plan).
        let live = AppModel.live?.store
        let own: PlanStore?
        let store: PlanStore
        if let live, live.planId == planId, live.project != nil {
            store = live
            own = nil
        } else {
            let me: User
            if local {
                me = AppModel.localUser
            } else if let cached: User = Cache.load("me") {
                me = cached
            } else {
                do { me = try await api.get("/api/me") } catch { throw Failure(message: "Server nicht erreichbar und noch keine Daten auf diesem Gerät.") }
            }
            store = PlanStore(planId: planId, api: api, myUserId: me.id, local: local)
            own = store
            await store.start()
            // Wait for the server (hello → catch-up), so the entry goes out right away and
            // "Ich bin" is current. Offline: continue with the local copy.
            await wait(seconds: 8) { store.status != .connecting }
        }

        if store.status == .unauthorized {
            await own?.shutdown()
            throw Failure(message: "Sitzung abgelaufen – bitte finanzbear öffnen und neu anmelden.")
        }
        guard let project = store.project else {
            await own?.shutdown()
            throw Failure(message: "Plan noch nicht auf diesem Gerät – bitte finanzbear einmal öffnen.")
        }

        let name = merchant.trimmingCharacters(in: .whitespacesAndNewlines)
        let guess: Guess = try await Engine.shared.call("native.learnFromMerchant", [project, name.isEmpty ? "Apple Pay" : name, store.myPersonId])
        let cardNote = card?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let cost = Entry(
            account: nil, amount: amount, category: guess.category, contract: nil, documents: nil,
            endDate: nil, id: UUID().uuidString.lowercased(), interval: .once,
            name: guess.name.isEmpty ? "Apple Pay" : guess.name,
            note: cardNote.isEmpty ? "Apple Pay" : "Apple Pay · \(cardNote)",
            owner: guess.owner, startDate: todayISO()
        )
        var next = project
        next.costs.append(cost)
        await store.update(next)

        if let own {
            await own.flush()
            await wait(seconds: 6) { own.pending == 0 || own.status != .online }
            await own.shutdown()
        }
        return Captured(costId: cost.id, name: cost.name, amount: amount, category: cost.category, queued: store.pending > 0)
    }

    @MainActor
    private static func wait(seconds: Double, until done: @MainActor () -> Bool) async {
        let end = Date().addingTimeInterval(seconds)
        while !done(), Date() < end { try? await Task.sleep(for: .milliseconds(100)) }
    }
}

// ---------- notification ----------

enum ApplePayNotification {
    static let category = "finanzbear.applepay"
    static let editAction = "finanzbear.applepay.edit"

    /// Registered at launch (AppDelegate), so "Ändern" shows on the notification.
    static func registerCategory() {
        let edit = UNNotificationAction(identifier: editAction, title: "Ändern", options: [.foreground], icon: UNNotificationActionIcon(systemImageName: "pencil"))
        let cat = UNNotificationCategory(identifier: category, actions: [edit], intentIdentifiers: [], options: [])
        // The only category finanzbear uses (reminders have none).
        UNUserNotificationCenter.current().setNotificationCategories([cat])
    }

    static func captured(_ r: ApplePayCapture.Captured) async {
        let c = UNMutableNotificationContent()
        c.title = r.message
        var lines = [r.category.isEmpty ? "Ohne Kategorie" : r.category]
        if r.queued { lines.append("wird gesendet, sobald finanzbear online ist") }
        c.body = lines.joined(separator: " · ")
        c.sound = .default
        c.categoryIdentifier = category
        c.userInfo = ["costId": r.costId, "url": "finanzbear://cost/\(r.costId)"]
        c.threadIdentifier = category
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "applepay-\(r.costId)", content: c, trigger: nil))
    }

    static func failed(merchant: String, amount: Double, error: String) async {
        let c = UNMutableNotificationContent()
        c.title = "Apple-Pay-Zahlung nicht erfasst"
        c.body = "\(merchant): \(Fmt.money(abs(amount))) – \(error)"
        c.sound = .default
        c.threadIdentifier = category
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "applepay-failed-\(UUID().uuidString)", content: c, trigger: nil))
    }
}
