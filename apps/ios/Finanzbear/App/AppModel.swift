import Foundation
import Observation

/// Session and plan selection: server, token (Keychain), user, plans – cached for offline starts.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable { case loading, login(String?), ready }

    private(set) var phase: Phase = .loading
    private(set) var me: User?
    private(set) var plans: [PlanInfo] = []
    private(set) var offline = false
    private(set) var store: PlanStore?

    var server: String {
        didSet {
            UserDefaults.standard.set(server, forKey: "finanzbear.server")
            AppGroup.server = server
        }
    }
    private var token: String? = Keychain.get()

    var api: API { API(server: server, token: token) }

    var selectedPlanId: String? {
        didSet {
            UserDefaults.standard.set(selectedPlanId, forKey: "finanzbear.plan")
            AppGroup.planId = selectedPlanId
            openStore()
        }
    }

    init() {
        server = UserDefaults.standard.string(forKey: "finanzbear.server") ?? API.defaultServer
        selectedPlanId = UserDefaults.standard.string(forKey: "finanzbear.plan")
        // Share extension and App Intents read server and plan from the App Group.
        AppGroup.server = server
        AppGroup.planId = selectedPlanId
        #if DEBUG
        // Simulator automation (screenshots): a session token preset via
        // `simctl spawn booted defaults write de.finanzbear.app finanzbear.devToken …`, local servers only.
        if let dev = UserDefaults.standard.string(forKey: "finanzbear.devToken"), server.hasPrefix("http://127.0.0.1") {
            Keychain.set(dev)
            token = dev
            UserDefaults.standard.removeObject(forKey: "finanzbear.devToken")
        }
        #endif
        if let id = Self.launchCostId {
            pendingOpenCostId = id
            Self.launchCostId = nil
        }
        Self.live = self
    }

    // ---------- deep links ----------

    /// The running model (notification actions and App Intents reach it through this).
    static weak var live: AppModel?
    /// A cost to open that arrived before the model existed.
    static var launchCostId: String?

    /// `finanzbear://cost/<id>` (Apple-Pay notification "Ändern"): the cost the UI should open.
    var pendingOpenCostId: String?

    /// Handles finanzbear:// links; false for links that are not for us (e.g. the login callback).
    @discardableResult
    func open(_ url: URL) -> Bool {
        guard url.scheme == "finanzbear", url.host() == "cost" else { return false }
        let id = url.pathComponents.dropFirst().first ?? ""
        guard !id.isEmpty else { return false }
        pendingOpenCostId = id
        return true
    }

    /// Routes a cost link to the live model, or keeps it for the model still to come.
    static func openCost(_ id: String) {
        if let live { live.pendingOpenCostId = id } else { launchCostId = id }
    }

    // ---------- session ----------

    /// The display name changed (PATCH /api/me answered with the new user).
    func setMe(_ user: User) {
        me = user
        Cache.save(user, "me")
    }

    func boot() async {
        guard token != nil else { return phase = .login(nil) }
        do {
            async let me: User = api.get("/api/me")
            async let plans: [PlanInfo] = api.get("/api/plans")
            self.me = try await me
            self.plans = try await plans
            offline = false
            Cache.save(self.me, "me")
            Cache.save(self.plans, "plans")
            ready()
        } catch let e as API.Failure where e.status == 401 {
            phase = .login(nil)
        } catch {
            // Offline: continue with the cached state.
            if let me: User = Cache.load("me"), let plans: [PlanInfo] = Cache.load("plans") {
                self.me = me
                self.plans = plans
                offline = true
                ready()
            } else {
                phase = .login("Server nicht erreichbar und noch keine Daten auf diesem Gerät.")
            }
        }
    }

    private func ready() {
        if selectedPlanId == nil || !plans.contains(where: { $0.id == selectedPlanId }) { selectedPlanId = plans.first?.id }
        openStore()
        phase = .ready
        // New login or app start: tell the server this device's push token again.
        Task { await Push.shared.sync() }
    }

    func login() async {
        do {
            let t = try await Login.shared.start(server: server)
            Keychain.set(t)
            token = t
            phase = .loading
            await boot()
        } catch {
            if (error as NSError).code == 1 { return } // cancelled by the user
            phase = .login(error.localizedDescription)
        }
    }

    /// Deletes the account on the server (plans only this user is in, too) and everything
    /// this device kept for it.
    func deleteAccount() async throws {
        let _: JSON = try await api.send("/api/me", method: "DELETE")
        Keychain.delete()
        token = nil
        store?.dispose()
        store = nil
        me = nil
        plans = []
        selectedPlanId = nil
        Cache.wipe()
        WidgetSnapshot.clear()
        phase = .login("Dein Konto wurde gelöscht.")
    }

    func logout() async {
        await Push.shared.unregister()
        _ = try? await api.data("/api/auth/logout", method: "POST", body: EmptyBody())
        Keychain.delete()
        token = nil
        store?.dispose()
        store = nil
        WidgetSnapshot.clear()
        phase = .login(nil)
    }

    // ---------- plans ----------

    private func openStore() {
        AppGroup.planName = currentPlan?.name
        guard let id = selectedPlanId, let me, store?.planId != id else { return }
        store?.dispose()
        let s = PlanStore(planId: id, api: api, myUserId: me.id)
        store = s
        Task { await s.start() }
    }

    func reloadPlans() async {
        if let p: [PlanInfo] = try? await api.get("/api/plans") {
            plans = p
            Cache.save(p, "plans")
        }
    }

    /// "Neuer Plan …" from the plan menu in the navigation bar.
    var showWizard = false

    // ---------- commands (Mac menu bar, toolbar "+") ----------

    /// Something the main window should do; the view that owns the action consumes it (sets nil).
    enum Command: Equatable {
        /// Quick capture: one action, or the menu of all of them (nil).
        case quick(QuickAction?)
        case page(Page)
        case importPlan, exportPlan, exportXlsx
    }

    var command: Command?

    /// Menu commands work only with the main window on screen (logged in, at least one plan).
    var acceptsCommands: Bool { phase == .ready && !plans.isEmpty }

    var currentPlan: PlanInfo? { plans.first { $0.id == selectedPlanId } }

    // ---------- new plans ----------

    private struct ImportBody: Encodable, Sendable {
        let name: String
        let project: JSON
    }

    /// Creates a plan from a complete project (wizard or .kostenplan file) and switches to it.
    func createPlan(name: String, project: JSON) async throws {
        let plan: PlanInfo = try await api.send("/api/plans/import", body: ImportBody(name: name, project: project))
        await reloadPlans()
        if !plans.contains(where: { $0.id == plan.id }) { plans.append(plan) }
        selectedPlanId = plan.id
        if phase != .ready { ready() }
    }

    /// A .kostenplan file: checked with the shared parser (same as the server), then created.
    func importPlan(from url: URL) async throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let json: JSON
        do {
            json = try JSONDecoder().decode(JSON.self, from: try Data(contentsOf: url))
            let _: JSON = try await Engine.shared.call("core.parseProject", [json])
        } catch {
            throw API.Failure.network("Datei konnte nicht gelesen werden: \(error.localizedDescription)")
        }
        let name = url.deletingPathExtension().lastPathComponent
        try await createPlan(name: name.isEmpty ? "Importierter Plan" : name, project: json)
    }
}

/// Small JSON cache in Application Support (user, plans).
enum Cache {
    private static func url(_ name: String) -> URL {
        let dir = URL.applicationSupportDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: "\(name).json")
    }
    static func save<T: Encodable>(_ value: T?, _ name: String) {
        guard let value, let data = try? JSONEncoder().encode(value) else { return }
        try? data.write(to: url(name), options: .atomic)
    }
    /// Cached user/plans and the plan files (account deleted).
    static func wipe() {
        let dir = URL.applicationSupportDirectory
        for name in ["me.json", "plans.json", "plans"] { try? FileManager.default.removeItem(at: dir.appending(path: name)) }
    }
    static func load<T: Decodable>(_ name: String) -> T? {
        guard let data = try? Data(contentsOf: url(name)) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}
