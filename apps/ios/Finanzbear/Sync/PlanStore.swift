import Foundation
import Observation

/// Live state of one plan: the engine's PlanState (server state, outbox, what-if overlay)
/// plus network – REST change feed, ops, WebSocket push – and the local file cache.
/// Local mode (no account): no network at all, every change is committed on the device.
/// Counterpart of web/src/sync/store.ts.
@MainActor
@Observable
final class PlanStore {
    enum Status: String { case connecting, online, offline, unauthorized, gone, local }

    let planId: String
    /// Local mode: the plan lives only on this device.
    let local: Bool
    private(set) var project: Project?
    private(set) var summary: Summary?
    private(set) var status: Status = .connecting
    private(set) var pending = 0
    private(set) var presence: [Presence] = []
    private(set) var notices: [String] = []
    private(set) var scenarios: [ScenarioInfo] = []
    private(set) var scenarioId: String?
    private(set) var renamedTo: String?
    /// The person of the plan this user is ("Ich bin …"), from the members list.
    private(set) var myPersonId: String?
    /// Increments on every change (views can react to it).
    private(set) var revision = 0

    private let engine = Engine.shared
    private var api: API
    private let myUserId: String
    private var ws: URLSessionWebSocketTask?
    private var retry = 0
    private var flushing = false
    private var saveTask: Task<Void, Never>?
    private var flushTask: Task<Void, Never>?
    private var disposed = false

    private var key: String { planId }
    private var file: URL {
        let dir = URL.applicationSupportDirectory.appending(path: "plans", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: "\(planId).json")
    }

    init(planId: String, api: API, myUserId: String, local: Bool = false) {
        self.planId = planId
        self.local = local
        self.api = api
        self.myUserId = myUserId
        scenarioId = UserDefaults.standard.string(forKey: "finanzbear.scenario.\(planId)")
    }

    // ---------- lifecycle ----------

    func start() async {
        if local { status = .local }
        let today = todayISO()
        do {
            try await engine.run("plan.new", [key, Int(today.prefix(4))!, String(today.prefix(7))])
            if let data = try? Data(contentsOf: file), let persisted = try? JSONDecoder().decode(JSON.self, from: data) {
                try await engine.run("plan.load", [key, persisted])
            }
            try await engine.run("plan.setScenario", [key, scenarioId])
            myPersonId = UserDefaults.standard.string(forKey: "finanzbear.me.\(planId)")
            if local {
                // Left over from before (e.g. a plan that once synced): it's ours now.
                try await engine.run("plan.commitLocal", [key])
            }
            await refresh()
        } catch {
            notices.append(error.localizedDescription)
        }
        connect()
    }

    /// Local mode: a new plan starts with the project of the wizard / an imported file.
    func seed(_ project: Project) async {
        await update(project)
        await persistNow()
    }

    func dispose() {
        disposed = true
        ws?.cancel(with: .goingAway, reason: nil)
        Task { await persistNow() }
    }

    /// Like dispose, but waits until the plan file is written (headless App Intents).
    func shutdown() async {
        disposed = true
        ws?.cancel(with: .goingAway, reason: nil)
        saveTask?.cancel()
        flushTask?.cancel()
        await persistNow()
    }

    // ---------- derived state ----------

    func refresh() async {
        do {
            let p: Project = try await engine.call("plan.project", [key])
            let s: Summary = try await engine.call("core.compute", [p, todayISO()])
            let st: JSON = try await engine.call("plan.status", [key])
            scenarios = try await engine.call("plan.scenarios", [key])
            project = p
            summary = s
            pending = Int(st["pending"]?.number ?? 0)
            scenarioId = st["scenarioId"]?.string
            revision += 1
        } catch {
            notices.append(String(localized: "Plan konnte nicht berechnet werden: \(error.localizedDescription)"))
        }
    }

    // ---------- local changes ----------

    /// Saves an edited project (in what-if mode: facts real, plan changes into the scenario).
    func update(_ next: Project) async {
        do {
            let error: String? = try await engine.call("plan.update", [key, next])
            if let error { notices.append(error) }
            await changed()
        } catch {
            notices.append(error.localizedDescription)
        }
    }

    func setScenario(_ id: String?) async {
        scenarioId = id
        UserDefaults.standard.set(id, forKey: "finanzbear.scenario.\(planId)")
        try? await engine.run("plan.setScenario", [key, id])
        await refresh()
    }

    /// Any other PlanState mutation (scenarios …), then save and send.
    func mutate(_ method: String, _ args: [any Encodable & Sendable]) async {
        do {
            try await engine.run("plan.\(method)", [key] + args)
            await changed()
        } catch {
            notices.append(error.localizedDescription)
        }
    }

    func dismissNotice() { if !notices.isEmpty { notices.removeFirst() } }

    /// A message for the user (shown like the other notices), e.g. the result of an import.
    func notice(_ text: String) { notices.append(text) }

    private func changed() async {
        await refresh()
        if local {
            // Nobody acknowledges the ops: commit them on the device and save.
            try? await engine.run("plan.commitLocal", [key])
            pending = 0
            schedulePersist()
            return
        }
        schedulePersist()
        flushTask?.cancel()
        flushTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            await self?.flush()
        }
    }

    // ---------- persistence ----------

    private func schedulePersist() {
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            await self?.persistNow()
        }
    }

    private func persistNow() async {
        guard let data = try? await engine.raw("plan.persisted", [key]) else { return }
        try? data.write(to: file, options: .atomic)
    }

    // ---------- server sync ----------

    private func catchUp() async throws {
        let st: JSON = try await engine.call("plan.status", [key])
        let since = Int(st["seq"]?.number ?? 0)
        let r: JSON = try await api.get("/api/plans/\(planId)/changes?since=\(since)")
        let changed: Bool = try await engine.call("plan.applyServer", [key, r["entities"] ?? .array([]), r["seq"] ?? .null])
        _ = changed
        // Fetched bank bookings: rules, transfers and sure matches (like the web app).
        _ = try? await engine.call("plan.autoAssign", [key, todayISO()], as: Bool.self)
        await refresh()
        schedulePersist()
    }

    func flush() async {
        guard !local, !flushing, !disposed, status == .online else { return }
        flushing = true
        defer { flushing = false }
        while status == .online {
            guard let batch: JSON = try? await engine.call("plan.takeBatch", [key]), !batch.array.isEmpty else { break }
            struct Ops: Encodable, Sendable { let ops: JSON }
            do {
                let result: JSON = try await api.send("/api/plans/\(planId)/ops", body: Ops(ops: batch))
                let notes: [String] = try await engine.call("plan.ackBatch", [key, batch, result])
                notices.append(contentsOf: notes)
                await refresh()
                schedulePersist()
            } catch {
                try? await engine.run("plan.releaseBatch", [key, batch])
                handle(error)
                break
            }
        }
    }

    private func handle(_ error: Error) {
        if let e = error as? API.Failure, e.status == 401 { status = .unauthorized; return }
        if let e = error as? API.Failure, e.status == 404 { status = .gone; return }
        ws?.cancel(with: .goingAway, reason: nil)
        ws = nil
        status = .offline
        presence = []
        scheduleReconnect()
    }

    func connect() {
        guard !local, !disposed else { return }
        if status != .online { status = .connecting }
        let task = URLSession.shared.webSocketTask(with: api.wsURL("/api/plans/\(planId)/ws"))
        ws = task
        task.resume()
        receive(task)
        ping(task)
    }

    /// Back in the foreground / network back: reconnect right away.
    /// "Ich bin" changed on this device (the server learns it via PATCH /me).
    func setMyPersonId(_ id: String?) {
        myPersonId = id
        UserDefaults.standard.set(id, forKey: "finanzbear.me.\(planId)")
        revision += 1
    }

    func reconnect() {
        guard !local else { return }
        retry = 0
        ws?.cancel(with: .goingAway, reason: nil)
        ws = nil
        connect()
    }

    private func receive(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self, self.ws === task else { return }
                switch result {
                case .success(let message):
                    if case .string(let text) = message, let msg = try? JSONDecoder().decode(JSON.self, from: Data(text.utf8)) {
                        await self.onMessage(msg)
                    }
                    self.receive(task)
                case .failure:
                    self.ws = nil
                    // The upgrade fails without a valid session: check why before retrying.
                    do {
                        _ = try await self.api.data("/api/me")
                        self.status = .offline
                        self.presence = []
                        self.scheduleReconnect()
                    } catch {
                        self.handle(error)
                    }
                }
            }
        }
    }

    /// Cloudflare closes idle connections after 100 s.
    private func ping(_ task: URLSessionWebSocketTask) {
        Task { [weak self] in
            while true {
                try? await Task.sleep(for: .seconds(25))
                guard let self, self.ws === task else { return }
                task.sendPing { _ in }
            }
        }
    }

    private func onMessage(_ msg: JSON) async {
        switch msg["type"]?.string {
        case "hello":
            retry = 0
            status = .online
            Task { await self.loadMe() }
            do {
                try await catchUp()
                await flush()
            } catch {
                handle(error)
            }
        case "changes":
            if (try? await engine.call("plan.applyServer", [key, msg["entities"] ?? .array([]), msg["seq"] ?? .null], as: Bool.self)) == true {
                await refresh()
                schedulePersist()
            }
        case "resync":
            do { try await catchUp() } catch { handle(error) }
        case "presence":
            let users = (try? JSONDecoder().decode([Presence].self, from: JSONEncoder().encode(msg["users"] ?? .array([])))) ?? []
            presence = users.filter { $0.userId != myUserId }
        case "plan":
            renamedTo = msg["name"]?.string
        case "deleted":
            status = .gone
        default:
            break
        }
    }

    private func loadMe() async {
        struct Members: Decodable { let members: [Member] }
        guard let m: Members = try? await api.get("/api/plans/\(planId)/members") else { return }
        myPersonId = m.members.first { $0.userId == myUserId }?.personId
        UserDefaults.standard.set(myPersonId, forKey: "finanzbear.me.\(planId)")
    }

    private func scheduleReconnect() {
        guard !disposed else { return }
        let delay = min(30.0, pow(2, Double(retry)))
        retry += 1
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard let self, self.ws == nil else { return }
            self.connect()
        }
    }
}
