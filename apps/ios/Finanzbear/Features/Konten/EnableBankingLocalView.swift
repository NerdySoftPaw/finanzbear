import AuthenticationServices
import SwiftUI
import UniformTypeIdentifiers

// Bank connections in the local mode (no server): the user's own Enable Banking application
// (BYOK, key in the keychain – Net/EnableBankingKey.swift), requests from the device through
// the engine (packages/client/src/bank/enablebanking.ts). The bank sends the user back to
// https://finanzbear.de/bank/return, which forwards to finanzbear://bank-local. Bookings go
// through statement.applyStatement like FinTS and statement files.
// Server mode: KontenBank/KontenBankView (the server fetches with the key stored there).

struct EbConnection: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var planId: String
    var bankName: String
    var country: String
    var sessionId: String
    /// Unix seconds: the bank's consent ends.
    var validUntil: Double
    var accountUid: String
    /// IBAN or the bank's other account id (PayPal, cards).
    var accountId: String
    var isIban: Bool
    var accountName: String
    /// Account of the plan the bookings go to.
    var planAccount: String
    var lastSyncDay: String?
    var lastSyncAt: Double?
    var lastError: String?

    var expired: Bool { validUntil < Date().timeIntervalSince1970 }
}

@MainActor
enum EbConnections {
    private static var file: URL { URL.applicationSupportDirectory.appending(path: "enablebanking.json") }

    static func load() -> [EbConnection] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([EbConnection].self, from: data)) ?? []
    }

    static func save(_ list: [EbConnection]) {
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(list) { try? data.write(to: file, options: [.atomic, .completeFileProtection]) }
    }

    static func upsert(_ c: EbConnection) {
        var list = load()
        list.removeAll { $0.id == c.id }
        list.append(c)
        save(list)
    }

    static func remove(_ c: EbConnection) { save(load().filter { $0.id != c.id }) }
}

@MainActor
enum EbSync {
    private struct Applied: Decodable { let project: Project; let added: Int; let skipped: Int; let balanceSet: Bool }

    /// Unattended fetches: PSD2 allows four a day per account; we stay below.
    static let autoEvery: Double = 6 * 3600

    /// Fetches the plan's connections (`force`: also the recently fetched); returns a summary.
    @discardableResult
    static func run(store: PlanStore, force: Bool) async -> String {
        guard EnableBankingKey.stored else { return String(localized: "Kein Enable-Banking-Schlüssel hinterlegt.") }
        let now = Date().timeIntervalSince1970
        let due = EbConnections.load().filter {
            $0.planId == store.planId && !$0.expired && (force ? now - ($0.lastSyncAt ?? 0) > 60 : now - ($0.lastSyncAt ?? 0) > autoEvery)
        }
        var parts: [String] = []
        for var c in due {
            guard var project = store.project else { break }
            let today = todayISO()
            let from = c.lastSyncDay.map { KT.addDays($0, -7) } ?? KT.addDays(today, -89)
            do {
                let st: JSON = try await Engine.shared.callAsync("enablebanking.fetchAccount", [c.accountUid, from, today, c.isIban ? c.accountId : nil])
                let r: Applied = try await Engine.shared.call("statement.applyStatement", [project, c.planAccount, st, today])
                project = r.project
                if r.added > 0 || r.balanceSet { await store.update(project) }
                c.lastSyncDay = today
                c.lastError = nil
                parts.append("\(c.bankName): \(String(localized: "\(r.added) neue Buchungen"))")
            } catch {
                c.lastError = error.localizedDescription
                parts.append("\(c.bankName): \(error.localizedDescription)")
            }
            c.lastSyncAt = Date().timeIntervalSince1970
            EbConnections.upsert(c)
        }
        return parts.isEmpty ? String(localized: "Alles aktuell.") : parts.joined(separator: " · ")
    }
}

struct EnableBankingLocalView: View {
    @Environment(AppModel.self) private var model
    @State private var connections: [EbConnection] = []
    @State private var hasKey = EnableBankingKey.stored
    @State private var connectFor: KontenConnectTarget?
    @State private var disconnecting: EbConnection?
    @State private var toFints: (EbConnection, FintsBank)?
    @State private var busy = false
    @State private var message: String?

    var body: some View {
        Group {
            if let p = model.store?.project { list(p) } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .pageBackground()
        .navigationTitle("Bankverbindungen")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    Task { await sync() }
                } label: {
                    if busy { ProgressView() } else { Label("Jetzt abrufen", systemImage: "arrow.clockwise") }
                }
                .disabled(busy || connections.isEmpty || !hasKey)
            }
        }
        .sheet(item: $connectFor, onDismiss: reload) { t in
            EbConnectSheet(planAccount: t.id).presentationBackground(Theme.bg).formSheet()
        }
        .sheet(isPresented: Binding(get: { toFints != nil }, set: { if !$0 { toFints = nil } }), onDismiss: reload) {
            if let (c, fb) = toFints {
                FintsConnectSheet(preset: fb, replaces: EbReplace(account: c.planAccount, iban: c.accountId) { await disconnect(c) }).formSheet()
            }
        }
        .confirmationDialog("Verbindung zur Bank trennen? Bereits abgerufene Buchungen bleiben erhalten.", isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } }), titleVisibility: .visible, presenting: disconnecting) { c in
            Button("Trennen", role: .destructive) { Task { await disconnect(c) } }
        }
        .onAppear(perform: reload)
    }

    @ViewBuilder
    private func list(_ p: Project) -> some View {
        let linked = Set(connections.map(\.planAccount))
        List {
            EbKeySection(hasKey: $hasKey)
            if let message {
                Section { Text(message).font(.footnote).foregroundStyle(Theme.muted) }.listRowBackground(Theme.surface)
            }
            if !connections.isEmpty {
                Section("Verbunden") {
                    ForEach(connections) { c in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(KT.accountName(p, c.planAccount)).font(.subheadline.weight(.semibold))
                            Text([c.bankName, c.accountName, c.isIban ? KT.maskIban(c.accountId) : ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted)
                            Text(c.expired ? String(localized: "Bankfreigabe abgelaufen – neu verbinden") : String(localized: "Abgerufen \(KT.ago(c.lastSyncAt)) · Freigabe bis \(KT.day(c.validUntil))"))
                                .font(.caption).foregroundStyle(c.expired || c.validUntil - Date().timeIntervalSince1970 < 14 * 86400 ? Theme.warn : Theme.muted)
                            if let e = c.lastError { Text(e).font(.caption).foregroundStyle(Theme.warn) }
                        }
                        .swipeActions(edge: .trailing) {
                            Button("Trennen", systemImage: "xmark", role: .destructive) { disconnecting = c }
                        }
                        .swipeActions(edge: .leading) {
                            if hasKey {
                                Button("Neu verbinden", systemImage: "arrow.triangle.2.circlepath") { connectFor = KontenConnectTarget(id: c.planAccount) }.tint(Theme.accent)
                            }
                            if Fints.available, c.isIban, let fb = FintsBanks.forIban(c.accountId) {
                                Button("Auf FinTS", systemImage: "building.columns.circle") { toFints = (c, fb) }.tint(Theme.pos)
                            }
                        }
                        .contextMenu {
                            if hasKey { Button("Neu verbinden", systemImage: "arrow.triangle.2.circlepath") { connectFor = KontenConnectTarget(id: c.planAccount) } }
                            if Fints.available, c.isIban, let fb = FintsBanks.forIban(c.accountId) {
                                Button("Auf FinTS umstellen", systemImage: "building.columns.circle") { toFints = (c, fb) }
                            }
                            Button("Trennen", systemImage: "xmark", role: .destructive) { disconnecting = c }
                        }
                    }
                }
                .listRowBackground(Theme.surface)
            }
            let free = KT.accountOptions(p).filter { !linked.contains($0.id) }
            if hasKey && !free.isEmpty {
                Section {
                    ForEach(free, id: \.id) { o in
                        Button { connectFor = KontenConnectTarget(id: o.id) } label: {
                            HStack {
                                Text(o.name).foregroundStyle(Theme.text)
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.faint)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                } header: {
                    Text("Mit Bank verbinden")
                } footer: {
                    Text("Nur Konten, die du in deiner Enable-Banking-Anwendung verknüpft hast, lassen sich abrufen. Abgerufen wird beim Öffnen der App, höchstens alle 6 Stunden.")
                }
                .listRowBackground(Theme.surface)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .refreshable { await sync() }
    }

    private func reload() {
        let planId = model.store?.planId
        connections = EbConnections.load().filter { $0.planId == planId }.sorted { $0.bankName < $1.bankName }
        hasKey = EnableBankingKey.stored
    }

    private func sync() async {
        guard let store = model.store else { return }
        busy = true
        defer { busy = false }
        message = await EbSync.run(store: store, force: true)
        reload()
    }

    private func disconnect(_ c: EbConnection) async {
        // Other accounts may share the session (same bank login).
        if !EbConnections.load().contains(where: { $0.id != c.id && $0.sessionId == c.sessionId }) {
            _ = try? await Engine.shared.callAsync("enablebanking.end", [c.sessionId], as: Bool.self)
        }
        EbConnections.remove(c)
        reload()
    }
}

/// Own Enable Banking application on this device: import the .pem, check it, keep it in the keychain.
private struct EbKeySection: View {
    @Binding var hasKey: Bool
    @State private var editing = false
    @State private var appId = ""
    @State private var pem = ""
    @State private var importing = false
    @State private var busy = false
    @State private var error: String?
    @State private var confirmRemove = false

    var body: some View {
        Section {
            if hasKey && !editing {
                VStack(alignment: .leading, spacing: 3) {
                    Label("Eigene Enable-Banking-Anwendung hinterlegt", systemImage: "checkmark.circle.fill").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.pos)
                    if let id = EnableBankingKey.appId { Text("App-ID \(id)").font(.caption.monospaced()).foregroundStyle(Theme.muted) }
                }
                Button("Ersetzen") { editing = true }
                Button("Entfernen", role: .destructive) { confirmRemove = true }.foregroundStyle(Theme.neg)
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Für den automatischen Abruf (z. B. PayPal, Revolut, Volkswagen Bank, N26) brauchst du eine eigene, kostenlose Enable-Banking-Anwendung. Sie darf nur deine eigenen Konten abrufen; der Schlüssel bleibt in der Schlüsselbund auf diesem Gerät.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                    Link("Anleitung (ca. 10 Min.)", destination: BankKeySection.guide).font(.footnote)
                    Text("Redirect-URL für deine Anwendung").font(.caption).foregroundStyle(Theme.muted)
                    Text(verbatim: "https://finanzbear.de/bank/return").font(.footnote.monospaced()).textSelection(.enabled)
                }
                .padding(.vertical, 4)
                TextField("App-ID (Application ID)", text: $appId).autocorrectionDisabled().font(.footnote.monospaced())
                Button(pem.isEmpty ? String(localized: "Schlüsseldatei (.pem) wählen") : String(localized: "Schlüssel geladen – andere Datei wählen"), systemImage: "key") { importing = true }
                Button {
                    Task { await save() }
                } label: {
                    if busy { ProgressView() } else { Text("Prüfen & speichern") }
                }
                .disabled(busy || appId.trimmingCharacters(in: .whitespaces).isEmpty || !pem.contains("PRIVATE KEY"))
                if hasKey { Button("Abbrechen") { editing = false; pem = ""; appId = "" } }
            }
            if let error { Text(error).font(.footnote).foregroundStyle(Theme.neg) }
        } header: {
            Text("Enable Banking")
        }
        .listRowBackground(Theme.surface)
        .fileImporter(isPresented: $importing, allowedContentTypes: [UTType(filenameExtension: "pem"), UTType(filenameExtension: "key"), .plainText, .data].compactMap { $0 }) { result in
            if case .success(let url) = result { read(url) }
        }
        .confirmationDialog("Enable-Banking-Schlüssel von diesem Gerät entfernen?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Entfernen", role: .destructive) {
                EnableBankingKey.remove()
                hasKey = false
                editing = false
            }
        } message: {
            Text("Deine Bankverbindungen rufen danach nichts mehr ab, bis du wieder einen Schlüssel hinterlegst.")
        }
    }

    private func read(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let s = try? String(contentsOf: url, encoding: .utf8), s.contains("PRIVATE KEY") else {
            error = String(localized: "Die Datei enthält keinen privaten Schlüssel (-----BEGIN PRIVATE KEY-----).")
            return
        }
        error = nil
        pem = s
        let name = url.deletingPathExtension().lastPathComponent
        if appId.isEmpty, UUID(uuidString: name) != nil { appId = name }
    }

    /// Checks the key with one real request (bank list) before keeping it.
    private func save() async {
        busy = true
        error = nil
        defer { busy = false; EnableBankingKey.endTrying() }
        let id = appId.trimmingCharacters(in: .whitespaces)
        do {
            try EnableBankingKey.trying(appId: id, pem: pem)
            let _: JSON = try await Engine.shared.callAsync("enablebanking.aspsps", ["DE"])
            EnableBankingKey.save(appId: id, pem: pem)
            pem = ""
            appId = ""
            editing = false
            hasKey = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Picks the bank, opens the consent, and links one of the released accounts to `planAccount`.
struct EbConnectSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var model
    let planAccount: String
    /// Chosen in "Bank verbinden" already: straight to the bank.
    var preset: (name: String, country: String)? = nil

    private struct Bank: Decodable, Hashable, Sendable { let name: String; let country: String }
    private struct Started: Decodable, Sendable { let url: String }
    private struct Account: Decodable, Hashable, Sendable { let uid: String; let id: String; let isIban: Bool; let name: String; let type: String }
    private struct Session: Decodable, Sendable { let sessionId: String; let validUntil: Double; let accounts: [Account] }

    @State private var country = "DE"
    @State private var banks: [Bank]?
    @State private var query = ""
    @State private var busy = false
    @State private var error: String?
    @State private var choose: (bank: Bank, session: Session)?

    var body: some View {
        NavigationStack {
            List {
                if let choose {
                    Section {
                        ForEach(choose.session.accounts, id: \.uid) { a in
                            Button { Task { await link(choose.bank, choose.session, a) } } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(a.name).foregroundStyle(Theme.text)
                                    Text([a.isIban ? KT.maskIban(a.id) : a.id, a.type].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    } header: {
                        Text("Welches Konto?")
                    }
                    .listRowBackground(Theme.surface)
                } else {
                    Section {
                        Picker("Land der Bank", selection: $country) {
                            ForEach(KontenBank.countries, id: \.code) { c in Text(c.label).tag(c.code) }
                        }
                    } footer: {
                        Text("Du meldest dich bei deiner Bank an; danach geht es automatisch zurück zu finanzbear.")
                    }
                    .listRowBackground(Theme.surface)
                    Section {
                        if banks == nil && error == nil { ProgressView("Lade Banken …") }
                        ForEach(shown, id: \.self) { b in
                            Button { Task { await connect(b) } } label: {
                                HStack {
                                    Text(b.name).foregroundStyle(Theme.text)
                                    Spacer()
                                    if busy { ProgressView() }
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .disabled(busy)
                        }
                        if banks != nil && shown.isEmpty { Text("Keine Bank gefunden.").foregroundStyle(Theme.muted) }
                    }
                    .listRowBackground(Theme.surface)
                }
                if let error { Section { Text(error).font(.footnote).foregroundStyle(Theme.neg) }.listRowBackground(Theme.surface) }
            }
            .kontenForm()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Bank suchen, z. B. Volkswagen Bank")
            .navigationTitle("Mit Bank verbinden")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } } }
            .task {
                if let preset { await connect(Bank(name: preset.name, country: preset.country)) }
            }
            .task(id: country) {
                banks = nil
                error = nil
                do { banks = try await Engine.shared.callAsync("enablebanking.aspsps", [country]) } catch { self.error = error.localizedDescription }
            }
        }
    }

    private var shown: [Bank] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return Array((banks ?? []).filter { q.isEmpty || $0.name.lowercased().contains(q) }.prefix(40))
    }

    private func connect(_ b: Bank) async {
        busy = true
        error = nil
        defer { busy = false }
        let state = UUID().uuidString
        do {
            let s: Started = try await Engine.shared.callAsync("enablebanking.start", [JSON.object(["name": .string(b.name), "country": .string(b.country)]), state])
            guard let url = URL(string: s.url) else { throw API.Failure.network(String(localized: "Ungültige Adresse der Bank")) }
            let back: URL
            do {
                back = try await Login.shared.open(url)
            } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
                return
            }
            let items = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let value = { (n: String) in items.first { $0.name == n }?.value }
            guard value("state") == state else { throw API.Failure.network(String(localized: "Anmeldung abgelaufen – bitte noch einmal verbinden.")) }
            if let e = value("error") { throw API.Failure.network(value("error_description") ?? e) }
            guard let code = value("code") else { throw API.Failure.network(String(localized: "Die Bank hat keine Freigabe geschickt.")) }
            let session: Session = try await Engine.shared.callAsync("enablebanking.session", [code])
            if let only = autoPick(session.accounts) {
                await link(b, session, only)
            } else {
                choose = (b, session)
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// One account, or the one with the plan account's IBAN; otherwise the user picks.
    private func autoPick(_ accounts: [Account]) -> Account? {
        if accounts.count == 1 { return accounts[0] }
        let acc = model.store?.project?.accounts.first { $0.id == planAccount }
        let wanted = (acc?.iban ?? "").replacingOccurrences(of: " ", with: "").uppercased()
        return wanted.isEmpty ? nil : accounts.first { $0.id == wanted }
    }

    private func link(_ b: Bank, _ s: Session, _ a: Account) async {
        guard let store = model.store else { return }
        busy = true
        defer { busy = false }
        // A new consent for the same plan account replaces the old connection (fetched period kept).
        let old = EbConnections.load().first { $0.planId == store.planId && $0.planAccount == planAccount }
        let c = EbConnection(id: old?.id ?? UUID().uuidString.lowercased(), planId: store.planId, bankName: b.name, country: b.country, sessionId: s.sessionId,
                             validUntil: s.validUntil, accountUid: a.uid, accountId: a.id, isIban: a.isIban, accountName: a.name, planAccount: planAccount,
                             lastSyncDay: old?.lastSyncDay, lastSyncAt: nil, lastError: nil)
        EbConnections.upsert(c)
        await EbSync.run(store: store, force: true)
        dismiss()
    }
}
