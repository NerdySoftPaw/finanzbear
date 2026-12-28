import Foundation
import Observation

/// Session and plan selection: server, token (Keychain), user, plans – cached for offline starts.
/// Local mode (no account): user and plans live only on this device, no server at all.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable { case loading, login(String?), ready }

    private(set) var phase: Phase = .loading
    private(set) var me: User?
    private(set) var plans: [PlanInfo] = []
    private(set) var offline = false
    private(set) var store: PlanStore?
    /// State of the Girokonten: the ambient light of the pages and the curve on the start page.
    private(set) var mood: AccountMood?

    /// Local mode: no account, no server – everything stays on this device.
    private(set) var local: Bool = UserDefaults.standard.bool(forKey: AppModel.localKey) {
        didSet {
            UserDefaults.standard.set(local, forKey: Self.localKey)
            AppGroup.local = local
        }
    }
    static let localKey = "finanzbear.local"
    /// The user in local mode (plans are not shared, so it never leaves the device).
    static let localUser = User(email: "", id: "local", name: String(localized: "Ich"))

    var server: String {
        didSet {
            UserDefaults.standard.set(server, forKey: "finanzbear.server")
            AppGroup.server = server
        }
    }
    private var token: String? = Keychain.get()

    var api: API { API(server: server, token: token, local: local) }

    var selectedPlanId: String? {
        didSet {
            UserDefaults.standard.set(selectedPlanId, forKey: "finanzbear.plan")
            AppGroup.planId = selectedPlanId
            openStore()
        }
    }

    init() {
        server = UserDefaults.standard.string(forKey: "finanzbear.server").map(AppGroup.migrated) ?? API.defaultServer
        selectedPlanId = UserDefaults.standard.string(forKey: "finanzbear.plan")
        // Share extension and App Intents read server and plan from the App Group.
        UserDefaults.standard.set(server, forKey: "finanzbear.server")
        AppGroup.server = server
        AppGroup.planId = selectedPlanId
        AppGroup.local = local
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

    /// Called whenever the plan changed (MainView).
    func refreshMood() async {
        guard let store, let project = store.project else { mood = nil; return }
        let new: AccountMood? = try? await Engine.shared.call("mood.accountMood", [project, todayISO()])
        if !Task.isCancelled { mood = new }
    }

    // ---------- deep links ----------

    /// The running model (notification actions and App Intents reach it through this).
    static weak var live: AppModel?
    /// A cost to open that arrived before the model existed.
    static var launchCostId: String?

    /// `finanzbear://cost/<id>` (Apple-Pay notification "Ändern"): the cost the UI should open.
    var pendingOpenCostId: String?

    /// Handles finanzbear:// links and opened statement files ("Öffnen in finanzbear");
    /// false for links that are not for us (e.g. the login callback).
    @discardableResult
    func open(_ url: URL) -> Bool {
        if url.isFileURL {
            guard StatementImport.extensions.contains(url.pathExtension.lowercased()) else { return false }
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { return false }
            pendingStatements.append((name: url.lastPathComponent, data: data))
            Task { await importPendingStatements() }
            return true
        }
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

    // ---------- statements (automatic import) ----------

    /// Opened files waiting for the plan to be loaded.
    private var pendingStatements: [(name: String, data: Data)] = []

    /// The current plan once it is loaded (a few seconds at most), else nil.
    private func loadedStore() async -> PlanStore? {
        for _ in 0..<100 {
            if let s = store, s.project != nil { return s }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return nil
    }

    private func importPendingStatements() async {
        guard let s = await loadedStore(), !pendingStatements.isEmpty else { return }
        let files = pendingStatements
        pendingStatements = []
        do {
            s.notice(StatementImport.summary(try await StatementImport.run(files, store: s)))
        } catch {
            s.notice(String(localized: "Kontoauszug: \(error.localizedDescription)"))
        }
    }

    /// New files in the statements folder (on start and whenever the app becomes active).
    func checkStatementFolder() async {
        guard phase == .ready, StatementFolder.url != nil, let s = await loadedStore() else { return }
        if let message = await StatementFolder.scan(store: s) { s.notice(message) }
    }

    // ---------- session ----------

    /// The display name changed (PATCH /api/me answered with the new user).
    func setMe(_ user: User) {
        me = user
        Cache.save(user, "me")
    }

    func boot() async {
        if local {
            me = Self.localUser
            plans = Cache.load("local-plans") ?? []
            offline = false
            return ready()
        }
        guard token != nil else { return phase = .login(nil) }
        do {
            async let me: User = api.get("/api/me")
            async let plans: [PlanInfo] = api.get("/api/plans")
            self.me = try await me
            self.plans = try await plans
            offline = false
            // The server sends push notifications and reminders in the app's language.
            Task { [api] in
                struct Lang: Encodable, Sendable { let lang: String }
                let _: JSON? = try? await api.send("/api/me", method: "PATCH", body: Lang(lang: AppLanguage.current))
            }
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
                phase = .login(String(localized: "Server nicht erreichbar und noch keine Daten auf diesem Gerät."))
            }
        }
    }

    private func ready() {
        if selectedPlanId == nil || !plans.contains(where: { $0.id == selectedPlanId }) { selectedPlanId = plans.first?.id }
        openStore()
        phase = .ready
        Task { await checkStatementFolder() }
        // New login or app start: tell the server this device's push token again.
        if !local { Task { await Push.shared.sync() } }
    }

    /// "Ohne Konto starten": the app works on its own, data only on this device.
    func startLocal() async {
        local = true
        phase = .loading
        await boot()
    }

    /// Local mode: deletes every plan on this device and goes back to the start screen.
    func resetLocal() {
        store?.dispose()
        store = nil
        plans = []
        selectedPlanId = nil
        Cache.wipe()
        WidgetSnapshot.clear()
        local = false
        phase = .login(nil)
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
        phase = .login(String(localized: "Dein Konto wurde gelöscht."))
    }

    func logout() async {
        if local {
            // Back to the start screen; the plans stay on the device for the next local start.
            store?.dispose()
            store = nil
            WidgetSnapshot.clear()
            local = false
            phase = .login(nil)
            return
        }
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
        let s = PlanStore(planId: id, api: api, myUserId: me.id, local: local)
        store = s
        let seed = pendingSeed
        pendingSeed = nil
        Task {
            await s.start()
            if let seed { await s.seed(seed) }
        }
    }

    /// Local mode: project for a plan that is about to be opened for the first time.
    private var pendingSeed: Project?

    func reloadPlans() async {
        if local {
            plans = Cache.load("local-plans") ?? plans
            return
        }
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
        if local {
            let parsed: Project = try await Engine.shared.call("core.parseProject", [project])
            let plan = PlanInfo(id: UUID().uuidString.lowercased(), name: name, role: .owner, seq: 0)
            plans.append(plan)
            Cache.save(plans, "local-plans")
            pendingSeed = parsed
            selectedPlanId = plan.id
            if phase != .ready { ready() }
            return
        }
        let plan: PlanInfo = try await api.send("/api/plans/import", body: ImportBody(name: name, project: project))
        await reloadPlans()
        if !plans.contains(where: { $0.id == plan.id }) { plans.append(plan) }
        selectedPlanId = plan.id
        if phase != .ready { ready() }
    }

    func renamePlan(_ id: String, name: String) async throws {
        if local {
            if let i = plans.firstIndex(where: { $0.id == id }) { plans[i].name = name }
            Cache.save(plans, "local-plans")
            AppGroup.planName = currentPlan?.name
            return
        }
        struct NameBody: Encodable, Sendable { let name: String }
        let _: JSON = try await api.send("/api/plans/\(id)", method: "PATCH", body: NameBody(name: name))
        await reloadPlans()
    }

    func deletePlan(_ id: String) async throws {
        if local {
            if store?.planId == id { store?.dispose(); store = nil }
            plans.removeAll { $0.id == id }
            Cache.save(plans, "local-plans")
            try? FileManager.default.removeItem(at: URL.applicationSupportDirectory.appending(path: "plans/\(id).json"))
        } else {
            let _: JSON = try await api.send("/api/plans/\(id)", method: "DELETE")
            await reloadPlans()
        }
        if selectedPlanId == id || !plans.contains(where: { $0.id == selectedPlanId }) { selectedPlanId = plans.first?.id }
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
            throw API.Failure.network(String(localized: "Datei konnte nicht gelesen werden: \(error.localizedDescription)"))
        }
        let name = url.deletingPathExtension().lastPathComponent
        try await createPlan(name: name.isEmpty ? String(localized: "Importierter Plan") : name, project: json)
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
        for name in ["me.json", "plans.json", "local-plans.json", "plans"] { try? FileManager.default.removeItem(at: dir.appending(path: name)) }
    }
    static func load<T: Decodable>(_ name: String) -> T? {
        guard let data = try? Data(contentsOf: url(name)) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}
