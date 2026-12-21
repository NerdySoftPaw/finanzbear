import Foundation

/// The current plan for App Intents that run without the app on screen (Apple Pay capture,
/// statement import): the running app's store if it has the plan, else an own one that is
/// flushed to the server (or just saved in local mode) and shut down afterwards.
@MainActor
enum HeadlessStore {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// Runs `body` with the plan; returns its result and the changes still pending afterwards
    /// (not yet on the server – they go out on the next app start).
    static func with<T>(_ body: (PlanStore, Project) async throws -> T) async throws -> (T, pending: Int) {
        let local = UserDefaults.standard.bool(forKey: AppModel.localKey)
        let token = Keychain.get()
        guard local || token != nil else { throw Failure(message: String(localized: "Nicht angemeldet – bitte finanzbear öffnen und anmelden.")) }
        let server = (UserDefaults.standard.string(forKey: "finanzbear.server") ?? AppGroup.server).map(AppGroup.migrated) ?? API.defaultServer
        guard let planId = UserDefaults.standard.string(forKey: "finanzbear.plan") ?? AppGroup.planId else {
            throw Failure(message: String(localized: "Kein Plan ausgewählt – bitte finanzbear einmal öffnen."))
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
                do { me = try await api.get("/api/me") } catch { throw Failure(message: String(localized: "Server nicht erreichbar und noch keine Daten auf diesem Gerät.")) }
            }
            store = PlanStore(planId: planId, api: api, myUserId: me.id, local: local)
            own = store
            await store.start()
            // Wait for the server (hello → catch-up), so changes go out right away and
            // "Ich bin" is current. Offline: continue with the local copy.
            await wait(seconds: 8) { store.status != .connecting }
        }

        if store.status == .unauthorized {
            await own?.shutdown()
            throw Failure(message: String(localized: "Sitzung abgelaufen – bitte finanzbear öffnen und neu anmelden."))
        }
        guard let project = store.project else {
            await own?.shutdown()
            throw Failure(message: String(localized: "Plan noch nicht auf diesem Gerät – bitte finanzbear einmal öffnen."))
        }
        do {
            let result = try await body(store, project)
            if let own {
                await own.flush()
                await wait(seconds: 6) { own.pending == 0 || own.status != .online }
            }
            let pending = store.pending
            await own?.shutdown()
            return (result, pending)
        } catch {
            await own?.shutdown()
            throw error
        }
    }

    static func wait(seconds: Double, until done: @MainActor () -> Bool) async {
        let end = Date().addingTimeInterval(seconds)
        while !done(), Date() < end { try? await Task.sleep(for: .milliseconds(100)) }
    }
}
