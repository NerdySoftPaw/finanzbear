import SwiftUI

// Bank access via FinTS (PIN/TAN) straight from the device – TS: packages/client/src/bank/fints.ts
// in the engine, HTTP through Engine's bridge. Fetched bookings go through the same import as
// statement files (statement.applyStatement: no duplicates, balance, rules).
// Only offered when the build carries a FinTS product seed (Config/Local.xcconfig).

enum Fints {
    // The DK registration number must not be openly readable in the app, so Info.plist holds it
    // XOR-masked and hex-encoded (scripts/fints-seed.sh). Obfuscation only, not a secret.
    private static let mask: [UInt8] = Array("finanzbear/fints/hkvvb".utf8)

    static let productId: String = {
        let seed = (Bundle.main.object(forInfoDictionaryKey: "FBBankSeed") as? String ?? "")
            .trimmingCharacters(in: .whitespaces)
        guard !seed.isEmpty, seed.count % 2 == 0 else { return "" }
        var bytes: [UInt8] = []
        var idx = seed.startIndex
        while idx < seed.endIndex {
            let next = seed.index(idx, offsetBy: 2)
            guard let b = UInt8(seed[idx..<next], radix: 16) else { return "" }
            bytes.append(b ^ mask[bytes.count % mask.count])
            idx = next
        }
        return String(decoding: bytes, as: UTF8.self)
    }()
    static var available: Bool { !productId.isEmpty }
    static var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1" }
}

// ---------- engine types ----------

struct FintsMethod: Decodable, Hashable, Sendable, Identifiable {
    let id: Int
    let name: String
    let decoupled: Bool
}

struct FintsAccountInfo: Codable, Hashable, Sendable {
    let iban: String?
    let accountNumber: String
    let subAccountId: String?
    let name: String
    let type: String
    let holder: String
    let canFetch: Bool
}

struct FintsStep: Decodable, Sendable {
    let state: String
    let methods: [FintsMethod]?
    /// chooseTan: the entries are TAN devices, not methods.
    var device: Bool?
    let reference: String?
    let challenge: String?
    let decoupled: Bool?
    let media: String?
    let photo: String?
    let bankName: String?
    let accounts: [FintsAccountInfo]?
    let saved: JSON?
    let account: String?
    let statements: [JSON]?
    let message: String?

    static func failure(_ message: String) -> FintsStep {
        FintsStep(state: "error", methods: nil, reference: nil, challenge: nil, decoupled: nil, media: nil, photo: nil, bankName: nil, accounts: nil, saved: nil, account: nil, statements: nil, message: message)
    }
}

// ---------- stored connections (no PIN; the PIN only in the keychain, if wanted) ----------

struct FintsConnection: Codable, Identifiable, Hashable, Sendable {
    struct Link: Codable, Hashable, Sendable {
        var iban: String?
        var accountNumber: String
        var name: String
        /// Account of the plan the bookings go to; nil = not fetched.
        var planAccount: String?
    }

    var id: String
    var planId: String
    var bankName: String
    var blz: String
    var url: String
    var userId: String
    var customerId: String?
    var saved: JSON
    var links: [Link]
    var lastSync: String?
    var savePin: Bool
    /// Handed to the server ("Auf Server-Abruf umstellen"): the server fetches, this device not.
    var onServer: Bool? = nil

    var pinKey: String { "fints.\(id)" }
}

@MainActor
enum FintsConnections {
    private static var file: URL { URL.applicationSupportDirectory.appending(path: "fints.json") }

    static func load() -> [FintsConnection] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([FintsConnection].self, from: data)) ?? []
    }

    static func save(_ list: [FintsConnection]) {
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(list) { try? data.write(to: file, options: [.atomic, .completeFileProtection]) }
    }

    static func upsert(_ c: FintsConnection) {
        var list = load()
        list.removeAll { $0.id == c.id }
        list.append(c)
        save(list)
    }

    static func remove(_ c: FintsConnection) {
        save(load().filter { $0.id != c.id })
        Keychain.delete(c.pinKey)
    }
}

// ---------- the interactive part of a FinTS dialog ----------

/// Drives a FinTS step until it needs nobody anymore: asks for the TAN method, shows the TAN
/// challenge (or waits for the approval in the banking app, polling), cancels on request.
@MainActor
@Observable
final class FintsRunner {
    enum Phase {
        case idle
        case working(String)
        case chooseTan([FintsMethod], device: Bool)
        case tan(challenge: String, decoupled: Bool, photo: String?)
    }

    var phase: Phase = .idle
    private var methodWait: CheckedContinuation<Int?, Never>?
    private var tanWait: CheckedContinuation<String?, Never>?
    private var cancelled = false

    func choose(_ id: Int?) { methodWait?.resume(returning: id); methodWait = nil }
    func submit(_ tan: String?) { tanWait?.resume(returning: tan); tanWait = nil }
    func cancel() {
        cancelled = true
        choose(nil)
        submit(nil)
    }

    func drive(_ session: String, _ first: FintsStep) async -> FintsStep {
        var step = first
        let e = Engine.shared
        while !cancelled {
            switch step.state {
            case "chooseTan":
                let id: Int? = await withCheckedContinuation { cont in
                    methodWait = cont
                    phase = .chooseTan(step.methods ?? [], device: step.device == true)
                }
                guard let id else { return .failure(String(localized: "Abgebrochen.")) }
                phase = .working(String(localized: "Verbinde mit der Bank …"))
                step = (try? await e.callAsync("fints.selectTanMethod", [session, id])) ?? .failure(String(localized: "Keine Antwort vom Rechenkern."))
            case "tan":
                let ref = step.reference ?? ""
                if step.decoupled == true {
                    // Approve in the banking app; ask the bank every few seconds (at most ~5 minutes).
                    phase = .tan(challenge: step.challenge ?? String(localized: "Bitte in deiner Banking-App freigeben."), decoupled: true, photo: nil)
                    for _ in 0..<100 where !cancelled {
                        try? await Task.sleep(for: .seconds(3))
                        if cancelled { break }
                        let next: FintsStep = (try? await e.callAsync("fints.sendTan", [session, ref, JSON.null])) ?? .failure(String(localized: "Keine Antwort vom Rechenkern."))
                        if next.state != "tan" { step = next; break }
                    }
                    if step.state == "tan" { return .failure(cancelled ? String(localized: "Abgebrochen.") : String(localized: "Die Freigabe kam nicht rechtzeitig.")) }
                } else {
                    let tan: String? = await withCheckedContinuation { cont in
                        tanWait = cont
                        phase = .tan(challenge: step.challenge ?? String(localized: "Bitte TAN eingeben."), decoupled: false, photo: step.photo)
                    }
                    guard let tan, !tan.isEmpty else { return .failure(String(localized: "Abgebrochen.")) }
                    phase = .working(String(localized: "Sende TAN …"))
                    step = (try? await e.callAsync("fints.sendTan", [session, ref, tan])) ?? .failure(String(localized: "Keine Antwort vom Rechenkern."))
                }
            default:
                phase = .idle
                return step
            }
        }
        return .failure(String(localized: "Abgebrochen."))
    }
}

/// Renders the runner's questions (TAN method, TAN, waiting for the approval).
struct FintsRunnerView: View {
    @Bindable var runner: FintsRunner
    @State private var tan = ""

    var body: some View {
        switch runner.phase {
        case .idle:
            EmptyView()
        case .working(let text):
            HStack { ProgressView(); Text(text).foregroundStyle(Theme.muted) }
        case .chooseTan(let methods, let device):
            VStack(alignment: .leading, spacing: 8) {
                Text(device ? "Gerät für die Freigabe wählen" : "TAN-Verfahren wählen" as LocalizedStringKey).font(.callout.weight(.semibold))
                ForEach(methods) { m in
                    Button { runner.choose(m.id) } label: {
                        HStack {
                            Text(m.name)
                            Spacer()
                            if m.decoupled { Text("Freigabe in der App").font(.footnote).foregroundStyle(Theme.muted) }
                        }
                    }
                    .buttonStyle(.soft)
                }
            }
        case .tan(let challenge, let decoupled, let photo):
            VStack(alignment: .leading, spacing: 10) {
                Text(challenge)
                if let photo, let data = Data(base64Encoded: String(photo.split(separator: ",").last ?? "")), let img = PlatformImage(data: data) {
                    Image(platformImage: img).resizable().scaledToFit().frame(maxHeight: 200)
                }
                if decoupled {
                    HStack { ProgressView(); Text("Warte auf die Freigabe …").foregroundStyle(Theme.muted) }
                } else {
                    TextField("TAN", text: $tan).textContentType(.oneTimeCode).monospacedDigit()
                    Button("TAN senden") { runner.submit(tan.trimmingCharacters(in: .whitespaces)); tan = "" }
                        .buttonStyle(.primary)
                        .disabled(tan.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                Button("Abbrechen", role: .cancel) { runner.cancel() }
            }
        }
    }
}

// ---------- fetching ----------

@MainActor
enum FintsSync {
    private struct Applied: Decodable { let project: Project; let added: Int; let skipped: Int; let balanceSet: Bool }

    static func login(_ c: FintsConnection, pin: String) -> JSON {
        .object([
            "productId": .string(Fints.productId), "productVersion": .string(Fints.version),
            "url": .string(c.url), "blz": .string(c.blz), "userId": .string(c.userId),
            "customerId": c.customerId.map { .string($0) } ?? .null, "pin": .string(pin), "saved": c.saved,
        ])
    }

    /// Fetches the linked accounts and stores their bookings; returns a summary.
    static func fetch(_ connection: FintsConnection, pin: String, store: PlanStore, runner: FintsRunner) async -> String {
        await report(connection, pin: pin, store: store, runner: runner).summary
    }

    /// Like fetch; `ok`: every linked account was fetched.
    static func report(_ connection: FintsConnection, pin: String, store: PlanStore, runner: FintsRunner) async -> (summary: String, ok: Bool) {
        var c = connection
        let session = UUID().uuidString
        let e = Engine.shared
        defer { Task { _ = try? await e.call("fints.close", [session], as: Bool.self) } }
        runner.phase = .working(String(localized: "Verbinde mit \(c.bankName) …"))
        let first: FintsStep = (try? await e.callAsync("fints.connect", [session, login(c, pin: pin)])) ?? .failure(String(localized: "Keine Antwort vom Rechenkern."))
        let ready = await runner.drive(session, first)
        guard ready.state == "ready" else { runner.phase = .idle; return (ready.message ?? String(localized: "Verbindung fehlgeschlagen."), false) }
        if let saved = ready.saved { c.saved = saved }

        let today = todayISO()
        let since = c.lastSync.map { KT.addDays($0, -10) } ?? KT.addDays(today, -90)
        var parts: [String] = []
        var failed = false
        for link in c.links {
            guard let target = link.planAccount, var project = store.project else { continue }
            runner.phase = .working(String(localized: "Rufe \(link.name) ab …"))
            let s0: FintsStep = (try? await e.callAsync("fints.fetchStatements", [session, link.iban ?? link.accountNumber, since])) ?? .failure(String(localized: "Keine Antwort vom Rechenkern."))
            let s = await runner.drive(session, s0)
            guard s.state == "statements" else { parts.append("\(link.name): \(s.message ?? String(localized: "Abruf fehlgeschlagen"))"); failed = true; continue }
            var added = 0
            var balance = false
            for st in s.statements ?? [] {
                if let r: Applied = try? await e.call("statement.applyStatement", [project, target, st, today]) {
                    project = r.project
                    added += r.added
                    balance = balance || r.balanceSet
                }
            }
            if added > 0 || balance { await store.update(project) }
            parts.append("\(link.name): \(String(localized: "\(added) neue Buchungen"))\(balance ? String(localized: ", Kontostand aktualisiert") : "")")
        }
        c.lastSync = today
        // Handed to the server (or back) while this fetch was running: that choice stays.
        if let stored = FintsConnections.load().first(where: { $0.id == c.id }) { c.onServer = stored.onServer }
        FintsConnections.upsert(c)
        runner.phase = .idle
        return (parts.isEmpty ? String(localized: "Keine Konten zum Abrufen verknüpft.") : parts.joined(separator: " · "), !failed && !parts.isEmpty)
    }
}

// ---------- screens ----------

struct FintsView: View {
    @Environment(AppModel.self) private var model
    @State private var connections: [FintsConnection] = []
    @State private var adding = false
    @State private var runner = FintsRunner()
    @State private var busy: String?
    @State private var message: String?
    @State private var askPin: (FintsConnection, PinUse)?
    @State private var pin = ""
    /// Server mode: the server can fetch FinTS (own product registration of the operator).
    @State private var serverOn = false
    @State private var remote: [FintsServer.Remote] = []

    enum PinUse { case fetch, upload }

    var body: some View {
        List {
            Section {
                ForEach(connections) { c in
                    connectionRow(c)
                }
                Button { adding = true } label: { Label("Bank hinzufügen …", systemImage: "plus") }
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    Text(serverOn
                         ? String(localized: "finanzbear spricht per FinTS direkt mit deiner Bank. Die PIN bleibt auf diesem Gerät – außer du stellst eine Verbindung auf Server-Abruf um: dann liegt sie verschlüsselt auf deinem Server, und er ruft stündlich (6–23 Uhr) ab.")
                         : String(localized: "finanzbear spricht per FinTS direkt mit deiner Bank – ohne Umweg über einen Dienstleister. Die PIN bleibt auf diesem Gerät (auf Wunsch im Schlüsselbund)."))
                    if let message { Text(message).foregroundStyle(Theme.pos) }
                }
            }
            .listRowBackground(Theme.glass)
            let others = remote.filter { r in !connections.contains { $0.id == r.id } }
            if !others.isEmpty {
                Section {
                    ForEach(others, id: \.id) { r in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(r.bankName).font(.callout.weight(.semibold))
                            Text(r.links.compactMap { $0.planAccount == nil ? nil : $0.name }.joined(separator: ", ")).font(.footnote).foregroundStyle(Theme.muted)
                            serverStatus(r)
                            Button { Task { await syncRemote(r.id) } } label: { Label("Jetzt abrufen", systemImage: "arrow.clockwise") }
                        }
                        .swipeActions {
                            Button("Entfernen", systemImage: "trash", role: .destructive) { Task { await removeRemote(r.id) } }
                        }
                    }
                } header: {
                    Text("Vom Server abgerufen")
                } footer: {
                    Text("Auf einem anderen Gerät eingerichtet. Neu einrichten oder ändern geht dort oder per „Bank hinzufügen“.")
                }
                .listRowBackground(Theme.glass)
            }
            if case .idle = runner.phase {} else {
                Section { FintsRunnerView(runner: runner) }.listRowBackground(Theme.glass)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .pageBackground()
        .navigationTitle("Bankzugang (FinTS)")
        .onAppear(perform: reload)
        .task { await loadServer() }
        .refreshable { await loadServer() }
        .sheet(isPresented: $adding, onDismiss: reload) { FintsConnectSheet().formSheet() }
        .alert("PIN für \(askPin?.0.bankName ?? String(localized: "die Bank"))", isPresented: Binding(get: { askPin != nil }, set: { if !$0 { askPin = nil } })) {
            SecureField("PIN", text: $pin)
            Button(askPin?.1 == .upload ? String(localized: "Umstellen") : String(localized: "Abrufen")) {
                // Taken now: the task only starts after the field is cleared.
                let entered = pin
                if let (c, use) = askPin {
                    if use == .upload { Task { await upload(c, pin: entered) } } else { run(c, pin: entered) }
                }
                pin = ""
            }
            Button("Abbrechen", role: .cancel) { pin = "" }
        } message: {
            if askPin?.1 == .upload { Text("Die PIN wird verschlüsselt auf deinem Server gespeichert, damit er abrufen kann.") }
        }
    }

    @ViewBuilder
    private func connectionRow(_ c: FintsConnection) -> some View {
        let r = remote.first { $0.id == c.id }
        VStack(alignment: .leading, spacing: 4) {
            Text(c.bankName).font(.callout.weight(.semibold))
            Text(c.links.filter { $0.planAccount != nil }.map(\.name).joined(separator: ", ")).font(.footnote).foregroundStyle(Theme.muted)
            if c.onServer == true {
                if let r { serverStatus(r) } else { Text("Server ruft ab").font(.footnote).foregroundStyle(Theme.muted) }
                Button { Task { await syncRemote(c.id) } } label: {
                    HStack { Label("Jetzt abrufen (Server)", systemImage: "arrow.clockwise"); if busy == c.id { Spacer(); ProgressView() } }
                }
                .disabled(busy != nil)
                Button { Task { await backToDevice(c) } } label: { Label("Zurück auf dieses Gerät", systemImage: "iphone") }
                    .disabled(busy != nil)
            } else {
                Text(c.lastSync.map { String(localized: "zuletzt abgerufen \(Fmt.date($0))") } ?? String(localized: "noch nie abgerufen")).font(.footnote).foregroundStyle(Theme.muted)
                Button {
                    if c.savePin, let saved = Keychain.get(c.pinKey) { run(c, pin: saved) } else { askPin = (c, .fetch) }
                } label: {
                    HStack { Label("Jetzt abrufen", systemImage: "arrow.clockwise"); if busy == c.id { Spacer(); ProgressView() } }
                }
                .disabled(busy != nil)
                if serverOn {
                    Button {
                        if c.savePin, let saved = Keychain.get(c.pinKey) { Task { await upload(c, pin: saved) } } else { askPin = (c, .upload) }
                    } label: { Label("Auf Server-Abruf umstellen", systemImage: "server.rack") }
                        .disabled(busy != nil)
                }
            }
        }
        // Several buttons in one list row: with the default style a tap would trigger all of them.
        .buttonStyle(FintsRowButton())
        .swipeActions {
            Button("Entfernen", systemImage: "trash", role: .destructive) {
                if c.onServer == true { Task { await FintsServer.remove(model.api, planId: c.planId, id: c.id) } }
                FintsConnections.remove(c)
                reload()
            }
        }
    }

    @ViewBuilder
    private func serverStatus(_ r: FintsServer.Remote) -> some View {
        Text("Server ruft stündlich ab · zuletzt \(KT.ago(r.lastSync))").font(.footnote).foregroundStyle(Theme.muted)
        if let e = r.lastError { Text(e).font(.footnote).foregroundStyle(r.needsTan ? Theme.neg : Theme.warn) }
    }

    private func reload() {
        connections = FintsConnections.load().filter { $0.planId == model.selectedPlanId }
    }

    private func loadServer() async {
        guard !model.local, let planId = model.selectedPlanId else { return }
        serverOn = await FintsServer.available(model.api)
        guard serverOn, let list = try? await FintsServer.list(model.api, planId: planId) else { return }
        remote = list
        // The server already fetches it: this device must not fetch it as well.
        var healed = false
        for var c in connections where busy != c.id && c.onServer != true && list.contains(where: { $0.id == c.id && $0.mine }) {
            c.onServer = true
            FintsConnections.upsert(c)
            healed = true
        }
        if healed { reload() }
    }

    private func run(_ c: FintsConnection, pin: String) {
        guard let store = model.store else { return }
        busy = c.id
        message = nil
        Task {
            message = await FintsSync.fetch(c, pin: pin, store: store, runner: runner)
            busy = nil
            reload()
        }
    }

    private func upload(_ c: FintsConnection, pin: String) async {
        busy = c.id
        defer { busy = nil }
        do {
            try await FintsServer.upload(model.api, c, pin: pin)
            var x = c
            x.onServer = true
            FintsConnections.upsert(x)
            message = String(localized: "\(c.bankName): Der Server ruft ab jetzt ab – der erste Abruf läuft.")
            reload()
            try? await Task.sleep(for: .seconds(3))
            await loadServer()
        } catch {
            message = error.localizedDescription
        }
    }

    private func backToDevice(_ c: FintsConnection) async {
        busy = c.id
        defer { busy = nil }
        await FintsServer.remove(model.api, planId: c.planId, id: c.id)
        var x = c
        x.onServer = false
        FintsConnections.upsert(x)
        message = String(localized: "\(c.bankName): wieder auf diesem Gerät – die PIN ist vom Server gelöscht.")
        reload()
        await loadServer()
    }

    private func syncRemote(_ id: String) async {
        guard let planId = model.selectedPlanId else { return }
        busy = id
        defer { busy = nil }
        let started = await FintsServer.sync(model.api, planId: planId, id: id)
        message = started ? String(localized: "Abruf gestartet – Buchungen kommen gleich per Sync.") : String(localized: "Gerade erst abgerufen – in ein paar Minuten noch einmal.")
        try? await Task.sleep(for: .seconds(4))
        await loadServer()
    }

    private func removeRemote(_ id: String) async {
        guard let planId = model.selectedPlanId else { return }
        await FintsServer.remove(model.api, planId: planId, id: id)
        await loadServer()
    }
}

/// A line of its own to tap within a list row.
private struct FintsRowButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(Theme.accent)
            .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
            .contentShape(.rect)
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.6 : 1)
    }
}

/// FinTS fetched by the server (apps/server/src/fints.ts): hand-over, status, removal.
@MainActor
enum FintsServer {
    struct Link: Codable, Hashable, Sendable {
        let iban: String?
        let accountNumber: String
        let name: String
        let planAccount: String?
    }
    struct Remote: Decodable, Hashable, Sendable {
        let id: String
        let bankName: String
        let blz: String
        let links: [Link]
        let lastSync: Double?
        let lastError: String?
        let needsTan: Bool
        let mine: Bool
    }

    static func available(_ api: API) async -> Bool {
        struct Config: Decodable, Sendable { let fints: Bool? }
        return ((try? await api.get("/api/bank/config", as: Config.self))?.fints) ?? false
    }

    static func list(_ api: API, planId: String) async throws -> [Remote] {
        try await api.get("/api/plans/\(planId)/fints")
    }

    static func upload(_ api: API, _ c: FintsConnection, pin: String) async throws {
        let links: [JSON] = c.links.map { l in
            .object(["iban": l.iban.map { .string($0) } ?? .null, "accountNumber": .string(l.accountNumber), "name": .string(l.name), "planAccount": l.planAccount.map { .string($0) } ?? .null])
        }
        let body: JSON = .object([
            "bankName": .string(c.bankName), "blz": .string(c.blz), "url": .string(c.url), "userId": .string(c.userId),
            "customerId": c.customerId.map { .string($0) } ?? .null, "pin": .string(pin), "saved": c.saved, "links": .array(links),
        ])
        let _: JSON = try await api.send("/api/plans/\(c.planId)/fints/\(c.id)", method: "PUT", body: body)
    }

    static func sync(_ api: API, planId: String, id: String) async -> Bool {
        struct Started: Decodable, Sendable { let started: Bool }
        return ((try? await api.send("/api/plans/\(planId)/fints/\(id)/sync", as: Started.self))?.started) ?? false
    }

    static func remove(_ api: API, planId: String, id: String) async {
        let _: JSON? = try? await api.send("/api/plans/\(planId)/fints/\(id)", method: "DELETE")
    }
}

/// An Enable Banking connection that FinTS replaces ("Auf FinTS umstellen").
struct EbReplace {
    /// Account of the plan.
    let account: String
    /// IBAN of the bank account (normalised).
    let iban: String
    /// Ends the Enable Banking connection (server or this device).
    let end: @MainActor () async -> Void
}

/// New connection: bank data, TAN method / approval, then which bank account goes to which
/// account of the plan; afterwards the first fetch.
struct FintsConnectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// Chosen in "Bank verbinden": BLZ and address are filled in.
    var preset: FintsBank? = nil
    /// "Auf FinTS umstellen": this Enable Banking connection is ended after the first FinTS fetch.
    var replaces: EbReplace? = nil
    @State private var blz = ""
    @State private var url = ""
    @State private var userId = ""
    @State private var customerId = ""
    @State private var pin = ""
    @State private var savePin = true
    @State private var runner = FintsRunner()
    @State private var busy = false
    @State private var error: String?
    @State private var ready: FintsStep?
    @State private var links: [FintsConnection.Link] = []

    var body: some View {
        NavigationStack {
            Form {
                if let ready {
                    Section {
                        ForEach($links, id: \.accountNumber) { $l in
                            Picker(selection: $l.planAccount) {
                                Text("nicht abrufen").tag(String?.none)
                                ForEach(KT.accountOptions(model.store?.project ?? emptyProject), id: \.id) { o in Text(o.name).tag(Optional(o.id)) }
                            } label: {
                                VStack(alignment: .leading) {
                                    Text(l.name)
                                    Text(l.iban ?? l.accountNumber).font(.footnote).foregroundStyle(Theme.muted)
                                }
                            }
                        }
                    } header: {
                        Text("Konten bei \(ready.bankName ?? String(localized: "der Bank"))")
                    } footer: {
                        Text("Konten mit passender IBAN sind schon zugeordnet. Trag die IBAN beim Konto ein, damit es auch beim Auszugs-Import erkannt wird.")
                    }
                    .listRowBackground(Theme.glass)
                } else {
                    Section {
                        TextField("Bankleitzahl", text: $blz).keyboardType(.numberPad)
                            .onChange(of: blz) { _, v in fill(FintsBanks.byBlz(v)) }
                        if let known = FintsBanks.byBlz(blz) {
                            Text(verbatim: "\(known.name) · \(known.city)").font(.footnote).foregroundStyle(Theme.muted)
                        }
                        TextField("FinTS-Adresse (https://…)", text: $url).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        TextField("Anmeldename / Legitimations-ID", text: $userId).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Kundennummer (falls abweichend)", text: $customerId).textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("PIN", text: $pin)
                        Toggle("PIN im Schlüsselbund speichern", isOn: $savePin)
                    } footer: {
                        Text(FintsBanks.available
                             ? String(localized: "Die FinTS-Adresse kommt aus der Bankenliste der Deutschen Kreditwirtschaft. Fehlt sie, nennt sie dir deine Bank (oft im Online-Banking unter „Software“ oder „HBCI/FinTS“).")
                             : String(localized: "Die FinTS-Adresse nennt dir deine Bank (oft im Online-Banking unter „Software“ oder „HBCI/FinTS“)."))
                    }
                    .listRowBackground(Theme.glass)
                }
                if case .idle = runner.phase {} else {
                    Section { FintsRunnerView(runner: runner) }.listRowBackground(Theme.glass)
                }
                if let error { Section { Text(error).foregroundStyle(Theme.neg) }.listRowBackground(Theme.glass) }
            }
            .scrollContentBackground(.hidden)
            .pageBackground()
            .navigationTitle(preset?.name ?? String(localized: "Bank hinzufügen"))
            .onAppear {
                if let preset, blz.isEmpty { blz = preset.blz; fill(preset) }
            }
            .sheetTitle()
            .toolbar {
                CancelItem { Button("Abbrechen") { runner.cancel(); dismiss() } }
                SaveItem {
                    if ready == nil {
                        Button("Verbinden") { Task { await connect() } }.disabled(busy || blz.count != 8 || !url.hasPrefix("https://") || userId.isEmpty || pin.isEmpty)
                    } else {
                        Button("Speichern") { Task { await save() } }.disabled(busy)
                    }
                }
            }
        }
    }

    /// Address from the bank list – unless the user typed another one.
    @State private var autoUrl = ""
    private func fill(_ b: FintsBank?) {
        guard let b, url.isEmpty || url == autoUrl else { return }
        url = b.url
        autoUrl = b.url
    }

    private var emptyProject: Project {
        // Only needed when no plan is loaded (the picker then offers nothing).
        try! JSONDecoder().decode(Project.self, from: Data(#"{"version":1,"year":2026,"referenceMonth":"2026-01","persons":[],"incomes":[],"costs":[],"debts":[],"savings":[],"transfers":[],"budgets":[],"expenses":[],"matches":[],"fuelCards":[],"vehicles":[],"fuelUps":[],"accounts":[],"bookings":[],"rules":[]}"#.utf8))
    }

    @State private var session = UUID().uuidString

    private func connect() async {
        busy = true
        error = nil
        defer { busy = false }
        let login: JSON = .object([
            "productId": .string(Fints.productId), "productVersion": .string(Fints.version), "url": .string(url.trimmingCharacters(in: .whitespaces)),
            "blz": .string(blz), "userId": .string(userId.trimmingCharacters(in: .whitespaces)),
            "customerId": customerId.isEmpty ? .null : .string(customerId), "pin": .string(pin), "saved": .null,
        ])
        runner.phase = .working(String(localized: "Verbinde mit der Bank …"))
        let first: FintsStep = (try? await Engine.shared.callAsync("fints.connect", [session, login])) ?? .failure(String(localized: "Keine Antwort vom Rechenkern."))
        let step = await runner.drive(session, first)
        guard step.state == "ready" else { error = step.message; return }
        let project = model.store?.project
        links = (step.accounts ?? []).filter(\.canFetch).map { a in
            let norm = a.iban?.replacingOccurrences(of: " ", with: "").uppercased()
            // Switching from Enable Banking: the same bank account goes to the same plan account.
            if let r = replaces, let norm, norm == r.iban { return .init(iban: a.iban, accountNumber: a.accountNumber, name: a.name, planAccount: r.account) }
            let byIban = project?.accounts.first { acc in norm.map { acc.iban.replacingOccurrences(of: " ", with: "").uppercased() == $0 } ?? false }?.id
            return .init(iban: a.iban, accountNumber: a.accountNumber, name: a.name, planAccount: byIban)
        }
        ready = step
    }

    private func save() async {
        guard let ready, let planId = model.selectedPlanId, let store = model.store else { return }
        busy = true
        defer { busy = false }
        let c = FintsConnection(id: UUID().uuidString.lowercased(), planId: planId, bankName: ready.bankName ?? "Bank", blz: blz, url: url, userId: userId,
                                customerId: customerId.isEmpty ? nil : customerId, saved: ready.saved ?? .null, links: links, lastSync: nil, savePin: savePin)
        FintsConnections.upsert(c)
        if savePin { Keychain.set(pin, c.pinKey) }
        _ = try? await Engine.shared.call("fints.close", [session], as: Bool.self)
        // First fetch right away (a new dialog: the bank may want another approval).
        let (summary, ok) = await FintsSync.report(c, pin: pin, store: store, runner: runner)
        var note = summary
        if let r = replaces {
            // Enable Banking ends only when FinTS really delivered (else both stay, nothing lost).
            if ok && c.links.contains(where: { $0.planAccount == r.account }) {
                await r.end()
                note += String(localized: " · Enable Banking für dieses Konto getrennt.")
            } else {
                note += String(localized: " · Enable Banking bleibt aktiv, bis der FinTS-Abruf klappt.")
            }
        }
        store.notice(note)
        dismiss()
    }
}
