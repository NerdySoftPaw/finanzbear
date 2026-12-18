import AuthenticationServices
import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

/// Einstellungen: "Ich bin", persons of the household, reminders (local notifications), access
/// (members, invites, display name), connections (calendar, Home Assistant), session and app.
/// Counterpart of web/src/components/Hubs.tsx (Settings), Persons.tsx, Members.tsx,
/// NotificationSettings.tsx, Connections.tsx and Session.tsx.
struct EinstellungenView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            if let store = model.store, let plan = model.currentPlan, let me = model.me, let project = store.project {
                SettingsList(store: store, plan: plan, me: me, project: project)
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Einstellungen")
        .navigationBarTitleDisplayMode(.inline)
    }
}

// ---------- the list ----------

private struct SettingsList: View {
    @Environment(AppModel.self) private var model
    let store: PlanStore
    let plan: PlanInfo
    let me: User
    let project: Project

    @State private var loggingOut = false
    @State private var deleting = false
    @State private var deletingBusy = false
    @State private var error: String?

    private var planning: Bool { store.scenarioId != nil }
    /// What the server offers for signing in (nil: offline or an older server).
    @State private var authMethods: AuthMethods?

    var body: some View {
        List {
            if planning {
                Section {
                    Label("Planspiel aktiv – Änderungen an Personen landen nur im Planspiel.", systemImage: "flask")
                        .font(.footnote).foregroundStyle(Theme.plan)
                }
                .listRowBackground(Theme.plan.opacity(0.10))
            }
            if !planning { WhoAmISection(store: store, plan: plan, me: me, project: project) }
            PersonsSection(store: store, project: project)
            if !planning {
                RemindersSection(store: store, plan: plan, project: project)
                // Sharing, connections and logins need the sync server.
                if !model.local {
                    MembersSection(plan: plan, me: me)
                    ConnectionsSection(plan: plan)
                    if let authMethods { SignInSection(methods: authMethods) }
                    LoginMethodsSection()
                }
                StatementFolderSection()
                ApplePaySection()
            }
            if model.local { localSection } else { sessionSection }
            appSection
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .task { if !model.local { authMethods = try? await model.api.get("/api/auth/methods") } }
        .confirmationDialog("Auf diesem Gerät abmelden?", isPresented: $loggingOut, titleVisibility: .visible) {
            Button("Abmelden", role: .destructive) { Task { await model.logout() } }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Noch nicht synchronisierte Änderungen gehen verloren.")
        }
        .confirmationDialog("Konto endgültig löschen?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Konto löschen", role: .destructive) { deleteAccount() }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Pläne, in denen nur du bist, werden gelöscht. Geteilte Pläne bleiben für die anderen Mitglieder erhalten – wer übrig ist, wird Besitzer. Das lässt sich nicht rückgängig machen.")
        }
        .confirmationDialog("Alle Daten auf diesem Gerät löschen?", isPresented: $resetting, titleVisibility: .visible) {
            Button("Alles löschen", role: .destructive) { model.resetLocal() }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Alle Pläne auf diesem Gerät werden gelöscht. Exportiere vorher eine Sicherung (Mehr → Plan exportieren), wenn du sie behalten willst. Das lässt sich nicht rückgängig machen.")
        }
        .alert("Fehler", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) { error = nil }
        } message: {
            Text(error ?? "")
        }
    }

    private func deleteAccount() {
        deletingBusy = true
        Task {
            defer { deletingBusy = false }
            do { try await model.deleteAccount() } catch { self.error = error.localizedDescription }
        }
    }

    @State private var resetting = false

    /// Local mode: no account – data only on this device.
    private var localSection: some View {
        Section {
            LabeledContent("Speicherort", value: "Nur auf diesem Gerät")
            Button(role: .destructive) { resetting = true } label: {
                Label("Alle Daten löschen …", systemImage: "trash").foregroundStyle(Theme.neg)
            }
        } header: {
            Text("Daten")
        } footer: {
            Text("finanzbear läuft ohne Konto. Mit einem eigenen Sync-Server kannst du später einen Haushalt teilen und Geräte abgleichen.")
        }
        .listRowBackground(Theme.surface)
    }

    private var sessionSection: some View {
        Section("Anmeldung") {
            LabeledContent("Angemeldet als") {
                VStack(alignment: .trailing, spacing: 2) {
                    Text(me.name)
                    Text(me.email).font(.caption).foregroundStyle(Theme.muted)
                }
            }
            LabeledContent("Server", value: model.server.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: ""))
            if model.offline { LabeledContent("Status") { Text("Offline").foregroundStyle(Theme.warn) } }
            Button(role: .destructive) { loggingOut = true } label: {
                Label("Abmelden (\(me.email))", systemImage: "rectangle.portrait.and.arrow.right").foregroundStyle(Theme.neg)
            }
            Button(role: .destructive) { deleting = true } label: {
                HStack {
                    Label("Konto löschen …", systemImage: "person.crop.circle.badge.xmark").foregroundStyle(Theme.neg)
                    if deletingBusy { Spacer(); ProgressView() }
                }
            }
            .disabled(deletingBusy || model.offline)
        }
        .listRowBackground(Theme.surface)
    }

    private var appSection: some View {
        Section {
            LabeledContent("Version", value: appVersion)
            Link(destination: model.api.url("/datenschutz")) {
                Label("Datenschutz", systemImage: "hand.raised")
            }
        } header: {
            Text("App")
        } footer: {
            HStack {
                Spacer()
                Taler(pose: .piggy, size: 72).opacity(0.9)
                Spacer()
            }
            .padding(.top, 12)
        }
        .listRowBackground(Theme.surface)
    }

    private var appVersion: String {
        let info = Bundle.main.infoDictionary
        let v = info?["CFBundleShortVersionString"] as? String ?? "?"
        let b = info?["CFBundleVersion"] as? String ?? "?"
        return "finanzbear \(v) (\(b))"
    }
}

/// Shared error/feedback footer text.
private struct ErrorText: View {
    let text: String?
    var body: some View {
        if let text { Text(text).font(.footnote).foregroundStyle(Theme.neg) }
    }
}

// ---------- "Ich bin" ----------

private struct WhoAmISection: View {
    @Environment(AppModel.self) private var model
    let store: PlanStore
    let plan: PlanInfo
    let me: User
    let project: Project

    /// `nil` = not loaded yet; `.some(nil)` = "keiner".
    @State private var personId: String??

    private struct MeBody: Encodable, Sendable {
        let personId: String?
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(personId, forKey: .personId) // explicit null for "keiner"
        }
        enum CodingKeys: String, CodingKey { case personId }
    }

    var body: some View {
        Section {
            Group {
                if project.persons.count <= 3 {
                    picker.pickerStyle(.segmented)
                } else {
                    picker.pickerStyle(.menu)
                }
            }
            .disabled(personId == nil)
        } header: {
            Text("Ich bin")
        } footer: {
            Text("Bestimmt deine Startansicht, „ich“ in Listen und welche Erinnerungen du bekommst – für deinen Login auf allen Geräten.")
        }
        .listRowBackground(Theme.surface)
        .task(id: plan.id) { await load() }
    }

    private var picker: some View {
        Picker("Ich bin", selection: Binding(get: { personId ?? store.myPersonId }, set: { pick($0) })) {
            ForEach(project.persons, id: \.id) { p in Text(p.name).tag(Optional(p.id)) }
            Text("keiner").tag(String?.none)
        }
    }

    private struct Members: Decodable { let members: [Member] }

    private func load() async {
        if let r: Members = try? await model.api.get("/api/plans/\(plan.id)/members") {
            personId = .some(r.members.first { $0.userId == me.id }?.personId)
        } else {
            personId = .some(store.myPersonId)
        }
    }

    private func pick(_ v: String?) {
        personId = .some(v)
        Task {
            let _: JSON? = try? await model.api.send("/api/plans/\(plan.id)/me", method: "PATCH", body: MeBody(personId: v))
            store.setMyPersonId(v)
            await LocalReminders.reschedule(project: project, planId: plan.id, planName: plan.name, myPersonId: v)
        }
    }
}

// ---------- statements folder ----------

/// A folder whose new account statements (CAMT, MT940, CSV) are imported automatically.
private struct StatementFolderSection: View {
    @Environment(AppModel.self) private var model
    @State private var name = StatementFolder.name
    @State private var picking = false
    @State private var busy = false
    @State private var message: String?

    var body: some View {
        Section {
            if let name {
                LabeledContent("Ordner", value: name)
                Button {
                    busy = true
                    Task {
                        if let s = model.store { message = await StatementFolder.scan(store: s) ?? "Keine neuen Auszüge." }
                        busy = false
                    }
                } label: {
                    HStack { Label("Jetzt prüfen", systemImage: "arrow.clockwise"); if busy { Spacer(); ProgressView() } }
                }
                .disabled(busy)
                Button("Ordner entfernen", role: .destructive) {
                    StatementFolder.clear()
                    self.name = nil
                    message = nil
                }
            } else {
                Button { picking = true } label: { Label("Ordner wählen …", systemImage: "folder.badge.plus") }
            }
        } header: {
            Text("Kontoauszüge automatisch")
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                Text("Neue Auszüge (CAMT, MT940 oder CSV) in diesem Ordner liest finanzbear beim Öffnen selbst ein – zugeordnet über die IBAN des Kontos, ohne doppelte Buchungen. Auch: Datei mit „Öffnen in finanzbear“ teilen oder der Kurzbefehl „Kontoauszug importieren“.")
                if let message { Text(message).foregroundStyle(Theme.pos) }
            }
        }
        .listRowBackground(Theme.surface)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { result in
            guard case .success(let url) = result else { return }
            do {
                try StatementFolder.set(url)
                name = StatementFolder.name
                message = "Ab jetzt werden neue Auszüge aus „\(url.lastPathComponent)“ importiert."
            } catch {
                message = error.localizedDescription
            }
        }
    }
}

// ---------- persons ----------

private struct PersonsSection: View {
    let store: PlanStore
    let project: Project

    @State private var newName = ""
    @State private var removing: Person?

    private static let joint = "joint"
    private static let jointName = "Gemeinsam"

    var body: some View {
        Section {
            ForEach(project.persons, id: \.id) { p in
                PersonRow(person: p, entries: count(p.id), info: shareInfo(p.id), error: { nameError($0, selfId: p.id) }) { name in
                    var next = project
                    next.persons = project.persons.map { $0.id == p.id ? Person(id: $0.id, name: name) : $0 }
                    Task { await store.update(next) }
                }
                .swipeActions {
                    Button("Entfernen", systemImage: "trash", role: .destructive) { removing = p }
                }
            }
            HStack {
                TextField("Neue Person", text: $newName)
                    .submitLabel(.done)
                    .onSubmit(add)
                Button("Hinzufügen", action: add)
                    .buttonStyle(.borderedProminent).tint(Theme.accent).controlSize(.small)
                    .disabled(nameError(newName) != nil)
            }
        } header: {
            Text("Personen im Haushalt")
        } footer: {
            Text("„\(Self.jointName)“ gibt es immer – dafür zahlen alle anteilig nach Einkommen. Zum Entfernen nach links wischen.")
        }
        .listRowBackground(Theme.surface)
        .confirmationDialog(removing.map { removeQuestion($0) } ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Entfernen", role: .destructive) { if let p = removing { remove(p.id) } }
            Button("Abbrechen", role: .cancel) { removing = nil }
        }
    }

    private func nameError(_ name: String, selfId: String? = nil) -> String? {
        let n = name.trimmingCharacters(in: .whitespaces)
        if n.isEmpty { return "Name fehlt" }
        if n.lowercased() == Self.jointName.lowercased() { return "„\(Self.jointName)“ ist reserviert" }
        if project.persons.contains(where: { $0.id != selfId && $0.name.trimmingCharacters(in: .whitespaces).lowercased() == n.lowercased() }) { return "Name gibt es schon" }
        return nil
    }

    private func count(_ id: String) -> Int {
        project.costs.filter { $0.owner == id }.count + project.incomes.filter { $0.owner == id }.count + project.debts.filter { $0.owner == id }.count
    }

    private func shareInfo(_ id: String) -> String? {
        guard let p = store.summary?.persons.first(where: { $0.id == id }) else { return nil }
        return "Einkommen \(Fmt.money(p.income)) · Anteil Gemeinschaftskonto \(percent(p.share))"
    }

    private func removeQuestion(_ p: Person) -> String {
        let n = count(p.id)
        return n > 0 ? "\(p.name) entfernen? \(n) Einträge werden „\(Self.jointName)“ zugeordnet." : "\(p.name) entfernen?"
    }

    private func add() {
        guard nameError(newName) == nil else { return }
        var next = project
        next.persons.append(Person(id: UUID().uuidString.lowercased(), name: newName.trimmingCharacters(in: .whitespaces)))
        newName = ""
        Task { await store.update(next) }
    }

    private func remove(_ id: String) {
        removing = nil
        let j = Self.joint
        var next = project
        next.persons.removeAll { $0.id == id }
        for i in next.costs.indices where next.costs[i].owner == id { next.costs[i].owner = j }
        for i in next.incomes.indices where next.incomes[i].owner == id { next.incomes[i].owner = j }
        for i in next.debts.indices where next.debts[i].owner == id { next.debts[i].owner = j }
        for i in next.savings.indices where next.savings[i].owner == id { next.savings[i].owner = j }
        for i in next.fuelCards.indices where next.fuelCards[i].owner == id { next.fuelCards[i].owner = j }
        // Further accounts of the person become joint ones (their bookings stay).
        for i in next.accounts.indices where next.accounts[i].owner == id { next.accounts[i].owner = j }
        Task { await store.update(next) }
    }
}

private struct PersonRow: View {
    let person: Person
    let entries: Int
    let info: String?
    let error: (String) -> String?
    let commit: (String) -> Void

    @State private var name = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                TextField("Name", text: $name)
                    .font(.body.weight(.semibold))
                    .focused($focused)
                    .submitLabel(.done)
                    .onSubmit(save)
                Spacer()
                Text("\(entries) \(entries == 1 ? "Eintrag" : "Einträge")").font(.caption).foregroundStyle(Theme.muted)
            }
            if let e = error(name) {
                Text(e).font(.caption).foregroundStyle(Theme.neg)
            } else if let info {
                Text(info).font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .onAppear { name = person.name }
        .onChange(of: person.name) { _, v in if !focused { name = v } }
        .onChange(of: focused) { _, f in if !f { save() } }
    }

    private func save() {
        let n = name.trimmingCharacters(in: .whitespaces)
        if n == person.name { return }
        if error(n) != nil { name = person.name; return }
        commit(n)
    }
}

// ---------- reminders ----------

private struct RemindersSection: View {
    @Environment(AppModel.self) private var model
    let store: PlanStore
    let plan: PlanInfo
    let project: Project

    @State private var enabled = LocalReminders.enabled
    @State private var lead = LocalReminders.leadDays
    @State private var status: UNAuthorizationStatus?
    @State private var scheduled: Int?
    @State private var message: String?

    var body: some View {
        Section {
            Toggle("Erinnerungen auf diesem Gerät", isOn: Binding(get: { enabled }, set: { toggle($0) }))
                .tint(Theme.accent)
            if enabled {
                Picker("Vorlauf", selection: Binding(get: { lead }, set: { setLead($0) })) {
                    ForEach([0, 1, 2, 3, 5, 7], id: \.self) { n in
                        Text(n == 0 ? "am Tag selbst" : n == 1 ? "1 Tag vorher" : "\(n) Tage vorher").tag(n)
                    }
                }
                LabeledContent("Status auf diesem Gerät") {
                    Text(statusText).foregroundStyle(status == .denied ? Theme.neg : enabled ? Theme.pos : Theme.muted)
                }
                Button("Test senden") {
                    Task { message = Push.shared.active ? await Push.shared.test() : await LocalReminders.test(name: model.me?.name ?? "") }
                }
            }
            if status == .denied {
                Button("Systemeinstellungen öffnen") {
                    Platform.openSettings()
                }
            }
        } header: {
            Text("Erinnerungen")
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                Text("Du bekommst Erinnerungen zu deinen eigenen Raten, Kosten, Sparzielen und deiner Monatsüberweisung – und zu allem Gemeinsamen.")
                if Push.shared.active {
                    Text("Sie kommen als Push vom finanzbear-Server – auch wenn die App länger nicht offen war.")
                } else {
                    Text("Die App plant sie lokal für die nächsten zwei Wochen, jeweils um \(LocalReminders.hour) Uhr. Ab und zu öffnen hält sie aktuell.")
                }
                if status == .denied { Text("Benachrichtigungen sind in den Systemeinstellungen blockiert.").foregroundStyle(Theme.neg) }
                if let message { Text(message) }
            }
        }
        .listRowBackground(Theme.surface)
        .task(id: "\(plan.id)|\(store.revision)|\(store.myPersonId ?? "-")") { await refresh() }
    }

    private var statusText: String {
        switch status {
        case .denied: "blockiert"
        case .none, .notDetermined: "aus"
        default: !enabled ? "aus" : Push.shared.active ? "aktiv · Push" : (scheduled.map { "aktiv · \($0) geplant" } ?? "aktiv")
        }
    }

    private func refresh() async {
        status = await LocalReminders.authorization()
        scheduled = await LocalReminders.reschedule(project: project, planId: plan.id, planName: store.renamedTo ?? plan.name, myPersonId: store.myPersonId)
    }

    private func toggle(_ on: Bool) {
        message = nil
        Task {
            if on {
                let granted = await LocalReminders.requestPermission()
                status = await LocalReminders.authorization()
                guard granted else {
                    enabled = false
                    LocalReminders.enabled = false
                    message = "Benachrichtigungen wurden nicht erlaubt."
                    return
                }
            }
            enabled = on
            LocalReminders.enabled = on
            if on { Push.shared.start() } else { await Push.shared.unregister() }
            await refresh()
        }
    }

    private func setLead(_ n: Int) {
        lead = n
        LocalReminders.leadDays = n
        Task {
            await Push.shared.sync()
            await refresh()
            message = "Gespeichert."
        }
    }
}

/// Local notifications instead of web push (no APNs): reminders from `core.upcoming`, filtered to
/// "Ich bin" and joint ones – like the server's reminder job (one notification per reminder key).
@MainActor
enum LocalReminders {
    static let hour = 8
    private static let prefix = "fb.reminder."
    private static let horizon = 14
    private static let maxPending = 60
    private static let defaults = UserDefaults.standard

    static var enabled: Bool {
        get { defaults.bool(forKey: "finanzbear.reminders.enabled") }
        set { defaults.set(newValue, forKey: "finanzbear.reminders.enabled") }
    }

    static var leadDays: Int {
        get { defaults.object(forKey: "finanzbear.reminders.lead") as? Int ?? 1 }
        set { defaults.set(newValue, forKey: "finanzbear.reminders.lead") }
    }

    static func authorization() async -> UNAuthorizationStatus {
        await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
    }

    static func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }

    static func test(name: String) async -> String {
        var allowed = await authorization() == .authorized
        if !allowed { allowed = await requestPermission() }
        guard allowed else { return "Benachrichtigungen sind nicht erlaubt." }
        let c = UNMutableNotificationContent()
        c.title = "finanzbear"
        c.body = "Benachrichtigungen funktionieren\(name.isEmpty ? "" : ", \(name)")! 🐻"
        c.sound = .default
        let req = UNNotificationRequest(identifier: "fb.test", content: c, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 3, repeats: false))
        do {
            try await UNUserNotificationCenter.current().add(req)
            return "Test kommt in wenigen Sekunden."
        } catch {
            return error.localizedDescription
        }
    }

    /// Replaces all pending reminder notifications with the ones of this plan. Returns how many are scheduled.
    @discardableResult
    static func reschedule(project: Project, planId: String, planName: String, myPersonId: String?) async -> Int {
        let center = UNUserNotificationCenter.current()
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
        center.removePendingNotificationRequests(withIdentifiers: pending)
        // With real push the server sends the reminders – never twice.
        guard enabled, !Push.shared.active, await authorization() == .authorized else { return 0 }

        // Keys already fired (trigger time passed) – never twice, like reminders_sent on the server.
        let sentKey = "finanzbear.reminders.sent.\(planId)"
        let now = Date()
        var sent = (defaults.dictionary(forKey: sentKey) as? [String: Double]) ?? [:]
        sent = sent.filter { now.timeIntervalSince1970 - $0.value < 90 * 86400 }

        let cal = Calendar.current
        let lead = leadDays
        var seen = Set<String>()
        var plans: [(date: Date, reminder: Reminder)] = []
        for offset in 0...horizon {
            guard let day = cal.date(byAdding: .day, value: offset, to: cal.startOfDay(for: now)) else { continue }
            let iso = todayISO(day)
            guard let due: [Reminder] = try? await Engine.shared.call("core.upcoming", [project, iso, lead]) else { continue }
            for r in due where r.owner == "joint" || (myPersonId != nil && r.owner == myPersonId) {
                guard !seen.contains(r.key) else { continue }
                seen.insert(r.key)
                if let at = sent[r.key], at <= now.timeIntervalSince1970 { continue }
                var fire = cal.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? day
                if fire <= now { fire = now.addingTimeInterval(10) }
                plans.append((fire, r))
            }
        }
        plans.sort { $0.date < $1.date }
        var count = 0
        for (date, r) in plans.prefix(maxPending) {
            let c = UNMutableNotificationContent()
            c.title = r.title
            c.body = "\(r.body) · \(planName)"
            c.sound = .default
            c.threadIdentifier = planId
            let comps = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
            let req = UNNotificationRequest(identifier: prefix + r.key, content: c, trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false))
            if (try? await center.add(req)) != nil {
                sent[r.key] = date.timeIntervalSince1970
                count += 1
            }
        }
        defaults.set(sent, forKey: sentKey)
        return count
    }
}

// ---------- members ----------

private struct MembersSection: View {
    @Environment(AppModel.self) private var model
    let plan: PlanInfo
    let me: User

    private struct Response: Decodable, Sendable {
        let members: [Member]
        let invites: [String]
        /// Passkey servers: the sign-up link for a newly invited person (to pass on).
        let link: String?
    }
    private struct EmailBody: Encodable, Sendable { let email: String }
    private struct NameBody: Encodable, Sendable { let name: String }

    @State private var data: Response?
    @State private var methods: AuthMethods?
    /// The last invite with its sign-up link (passkey servers).
    @State private var sent: (email: String, link: String)?
    @State private var email = ""
    @State private var myName = ""
    @State private var error: String?
    @State private var removing: Member?
    @State private var leaving = false

    private var isOwner: Bool { plan.role == .owner }
    private var base: String { "/api/plans/\(plan.id)" }

    var body: some View {
        Section {
            if let data {
                ForEach(data.members, id: \.userId) { m in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(Text(m.name).font(.body.weight(.semibold)))\(Text(m.userId == me.id ? " (du)" : "").foregroundStyle(Theme.muted))")
                            Text(m.email).font(.caption).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Text(m.role == .owner ? "Besitzer" : "Mitglied").font(.caption).foregroundStyle(Theme.muted)
                    }
                    .swipeActions {
                        if isOwner && m.userId != me.id {
                            Button("Entfernen", systemImage: "person.badge.minus", role: .destructive) { removing = m }
                        }
                    }
                }
                ForEach(data.invites, id: \.self) { e in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(e)
                            Text("eingeladen – wird beim ersten Login hinzugefügt").font(.caption).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Text("Einladung").font(.caption).foregroundStyle(Theme.warn)
                    }
                    .swipeActions {
                        if isOwner && methods?.mode == "local" {
                            Button("Neuer Link", systemImage: "link") { invite(e) }.tint(Theme.accent)
                        }
                        if isOwner {
                            Button("Zurückziehen", systemImage: "xmark", role: .destructive) {
                                let path = e.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? e
                                run { try await model.api.send("\(base)/invites/\(path)", method: "DELETE") }
                            }
                        }
                    }
                }
            } else {
                Text("Lade … (nur online verfügbar)").foregroundStyle(Theme.muted)
            }
            if isOwner {
                HStack {
                    TextField("E-Mail-Adresse einladen", text: $email)
                        .keyboardType(.emailAddress).textContentType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .onSubmit { invite(email) }
                    Button("Einladen") { invite(email) }
                        .buttonStyle(.borderedProminent).tint(Theme.accent).controlSize(.small)
                        .disabled(!email.contains("@"))
                }
            }
            if let sent {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Schick diesen Link an \(Text(sent.email).bold()) – er ist 7 Tage gültig und nur einmal nutzbar:").font(.footnote)
                    Text(sent.link).font(.caption.monospaced()).foregroundStyle(Theme.muted).textSelection(.enabled).lineLimit(2)
                    ShareLink(item: sent.link, message: Text("Du bist zu „\(plan.name)“ in finanzbear eingeladen. Leg hier deinen Zugang an:")) {
                        Label("Einladungslink teilen", systemImage: "square.and.arrow.up")
                    }
                }
                .padding(.vertical, 4)
            }
            Button("Plan verlassen", role: .destructive) { leaving = true }.foregroundStyle(Theme.neg)
        } header: {
            Text("Zugriff auf diesen Plan")
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                Text(methods?.mode == "access"
                    ? "Wer hier eingetragen ist, sieht und bearbeitet den Plan in Echtzeit. Neue Leute müssen zusätzlich in der Cloudflare-Access-Regel für finanzbear freigegeben sein."
                    : "Wer hier eingetragen ist, sieht und bearbeitet den Plan in Echtzeit. Neue Leute bekommen einen Einladungslink, mit dem sie ihren Zugang anlegen.")
                ErrorText(text: error)
            }
        }
        .listRowBackground(Theme.surface)
        .task(id: plan.id) {
            myName = me.name
            run { try await model.api.get("\(base)/members") }
            methods = try? await model.api.get("/api/auth/methods")
        }
        .confirmationDialog(removing.map { "\($0.name) den Zugriff entziehen?" } ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Zugriff entziehen", role: .destructive) {
                if let m = removing { run { try await model.api.send("\(base)/members/\(m.userId)", method: "DELETE") } }
                removing = nil
            }
            Button("Abbrechen", role: .cancel) { removing = nil }
        }
        .confirmationDialog("„\(plan.name)“ verlassen?", isPresented: $leaving, titleVisibility: .visible) {
            Button("Plan verlassen", role: .destructive) { leave() }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Du verlierst den Zugriff auf diesen Plan.")
        }

        Section {
            HStack {
                TextField("Anzeigename", text: $myName).onSubmit(saveName)
                Button("Speichern", action: saveName)
                    .buttonStyle(.bordered).tint(Theme.accent).controlSize(.small)
                    .disabled(myName.trimmingCharacters(in: .whitespaces).isEmpty || myName.trimmingCharacters(in: .whitespaces) == (model.me?.name ?? me.name))
            }
        } header: {
            Text("Dein Anzeigename")
        } footer: {
            Text("So sehen dich die anderen, wenn du gerade im Plan bist.")
        }
        .listRowBackground(Theme.surface)
    }

    /// Invites (again): on passkey servers this also yields a fresh sign-up link.
    private func invite(_ address: String) {
        let e = address.trimmingCharacters(in: .whitespaces)
        guard e.contains("@") else { return }
        run {
            let r: Response = try await model.api.send("\(base)/invites", body: EmailBody(email: e))
            if e == email.trimmingCharacters(in: .whitespaces) { email = "" }
            sent = r.link.map { (email: e, link: $0) }
            return r
        }
    }

    private func run(_ f: @escaping @MainActor () async throws -> Response) {
        error = nil
        Task {
            do { data = try await f() } catch { self.error = error.localizedDescription }
        }
    }

    private func saveName() {
        let n = myName.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        error = nil
        Task {
            do {
                let user: User = try await model.api.send("/api/me", method: "PATCH", body: NameBody(name: n))
                model.setMe(user)
                data = try? await model.api.get("\(base)/members")
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func leave() {
        error = nil
        Task {
            do {
                let _: JSON = try await model.api.send("\(base)/members/\(me.id)", method: "DELETE")
                await model.reloadPlans()
                model.selectedPlanId = model.plans.first { $0.id != plan.id }?.id
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

// ---------- connections ----------

private struct ConnectionsSection: View {
    @Environment(AppModel.self) private var model
    let plan: PlanInfo

    private struct TokenInfo: Decodable, Sendable {
        let id: String
        let kind: String
        let createdAt: Double
        let lastUsed: Double?
    }
    private struct KindBody: Encodable, Sendable { let kind: String }
    private struct TokenResponse: Decodable, Sendable { let token: String }
    struct Shown: Identifiable {
        let kind: String
        let value: String
        var id: String { value }
    }

    @State private var tokens: [TokenInfo] = []
    @State private var shown: Shown?
    @State private var error: String?

    private var base: String { "/api/plans/\(plan.id)/tokens" }

    var body: some View {
        let ical = tokens.first { $0.kind == "ical" }
        let ha = tokens.filter { $0.kind == "ha" }
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Label("Kalender-Abo", systemImage: "calendar").font(.body.weight(.semibold))
                Text("Alle anstehenden Raten, Abbuchungen, Einnahmen und Kündigungsfristen (deine und die gemeinsamen) als Kalender, z. B. in Apple- oder Google-Kalender abonnieren. Wer den Link kennt, sieht Termine und Beträge – bei Bedarf neu erzeugen, dann gilt der alte nicht mehr.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                if let ical {
                    Text("Aktiver Link seit \(when(ical.createdAt)) · zuletzt abgerufen \(when(ical.lastUsed))").font(.footnote)
                }
            }
            .padding(.vertical, 4)
            Button(ical == nil ? "Kalender-Link erzeugen" : "Neuen Link erzeugen") { create("ical") }
            if let ical {
                Button("Link löschen", role: .destructive) { revoke(ical.id) }.foregroundStyle(Theme.neg)
            }
        } header: {
            Text("Verbindungen")
        }
        .listRowBackground(Theme.surface)

        Section {
            VStack(alignment: .leading, spacing: 6) {
                Label("Home Assistant", systemImage: "house").font(.body.weight(.semibold))
                Text("Lese-Token für Sensoren wie „Rest diesen Monat“, „nächste Abbuchung“, „Kontostände“ und „schuldenfrei am“: Abruf über `GET /api/public/ha` mit `Authorization: Bearer <Token>`.")
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
            .padding(.vertical, 4)
            ForEach(ha, id: \.id) { t in
                VStack(alignment: .leading, spacing: 2) {
                    Text("Token \(t.id)…").font(.footnote.monospaced())
                    Text("erstellt \(when(t.createdAt)) · zuletzt genutzt \(when(t.lastUsed))").font(.caption).foregroundStyle(Theme.muted)
                }
                .swipeActions {
                    Button("Widerrufen", systemImage: "xmark", role: .destructive) { revoke(t.id) }
                }
            }
            Button("Token erzeugen") { create("ha") }
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                if !ha.isEmpty { Text("Zum Widerrufen nach links wischen.") }
                ErrorText(text: error)
            }
        }
        .listRowBackground(Theme.surface)
        .task(id: plan.id) { await load() }
        .sheet(item: $shown) { s in TokenSheet(shown: s).formSheet() }
    }

    private func when(_ ts: Double?) -> String {
        guard let ts else { return "nie" }
        return Fmt.date(todayISO(Date(timeIntervalSince1970: ts)))
    }

    private func load() async {
        do {
            tokens = try await model.api.get(base)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func create(_ kind: String) {
        Task {
            do {
                let r: TokenResponse = try await model.api.send(base, body: KindBody(kind: kind))
                let server = model.server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                shown = Shown(kind: kind, value: kind == "ical" ? "\(server)/api/public/calendar/\(r.token).ics" : r.token)
                await load()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func revoke(_ id: String) {
        Task {
            do {
                let _: JSON = try await model.api.send("\(base)/\(id)", method: "DELETE")
                await load()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// Further login methods (Apple, Google) linked to the own account in Auth0.
/// Counterpart of web/src/components/Logins.tsx; server: apps/server/src/link.ts.
/// What the server offers for signing in (`GET /api/auth/methods`; missing on old servers).
struct AuthMethods: Decodable, Sendable {
    struct Oidc: Decodable, Sendable { let name: String }
    let mode: String
    let passkeys: Bool
    let oidc: Oidc?
}

// ---------- passkeys & provider accounts ----------

/// Own passkeys and linked accounts at the server's OIDC provider. New passkeys are made on
/// the server's web page (an app can only create passkeys for domains it is associated with);
/// through the iCloud Keychain they are then available here too.
private struct SignInSection: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL

    private struct Passkey: Decodable, Sendable, Identifiable {
        let id: String
        let name: String
        let createdAt: Int
        let lastUsedAt: Int?
    }
    private struct Linked: Decodable, Sendable, Identifiable {
        let id: String
        let name: String
        let email: String
    }
    private struct Ok: Decodable, Sendable { let ok: Bool }
    private struct NameBody: Encodable, Sendable { let name: String }

    let methods: AuthMethods
    @State private var keys: [Passkey] = []
    @State private var links: [Linked] = []
    @State private var error: String?
    @State private var renaming: Passkey?
    @State private var newName = ""
    @State private var deleting: Passkey?

    var body: some View {
        Group {
                Section {
                    ForEach(keys) { k in
                        VStack(alignment: .leading, spacing: 2) {
                            Label(k.name, systemImage: "person.badge.key")
                            Text("angelegt \(day(k.createdAt)) · zuletzt benutzt \(k.lastUsedAt.map(day) ?? "noch nie")")
                                .font(.caption).foregroundStyle(Theme.muted)
                        }
                        .swipeActions {
                            Button("Löschen", systemImage: "trash", role: .destructive) { deleting = k }
                            Button("Umbenennen", systemImage: "pencil") {
                                newName = k.name
                                renaming = k
                            }
                        }
                    }
                    ForEach(links) { l in
                        VStack(alignment: .leading, spacing: 2) {
                            Label(l.name, systemImage: "person.crop.circle.badge.checkmark")
                            Text(l.email).font(.caption).foregroundStyle(Theme.muted)
                        }
                        .swipeActions {
                            Button("Lösen", systemImage: "xmark", role: .destructive) { run { try await model.api.send("/api/me/oidc/\(l.id)", method: "DELETE") as Ok } }
                        }
                    }
                    if keys.isEmpty && links.isEmpty {
                        Text("Noch kein Passkey für dieses Konto.").foregroundStyle(Theme.muted)
                    }
                    Button("Passkey im Browser hinzufügen", systemImage: "safari") {
                        if let url = URL(string: model.server) { openURL(url) }
                    }
                } header: {
                    Text("Passkeys & Anmeldung")
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Mit einem Passkey meldest du dich per Face ID oder Touch ID an – ohne Passwort. Weitere legst du auf der Webseite deines Servers unter Einstellungen an; über den iCloud-Schlüsselbund stehen sie dann auch hier bereit.")
                        ErrorText(text: error)
                    }
                }
                .listRowBackground(Theme.surface)
        }
        .task { await load() }
        .alert("Passkey umbenennen", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $newName)
            Button("Speichern") {
                if let k = renaming {
                    let name = newName.trimmingCharacters(in: .whitespaces)
                    run { try await model.api.send("/api/me/passkeys/\(k.id)", method: "PATCH", body: NameBody(name: name)) as Ok }
                }
                renaming = nil
            }
            Button("Abbrechen", role: .cancel) { renaming = nil }
        }
        .confirmationDialog(deleting.map { "Passkey „\($0.name)“ löschen?" } ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Löschen", role: .destructive) {
                if let k = deleting { run { try await model.api.send("/api/me/passkeys/\(k.id)", method: "DELETE") as Ok } }
                deleting = nil
            }
            Button("Abbrechen", role: .cancel) { deleting = nil }
        } message: {
            Text("Auf dem Gerät, auf dem er liegt, kannst du dich damit nicht mehr anmelden.")
        }
    }

    private func day(_ secs: Int) -> String {
        Date(timeIntervalSince1970: TimeInterval(secs)).formatted(date: .numeric, time: .omitted)
    }

    private func load() async {
        do {
            keys = try await model.api.get("/api/me/passkeys")
            links = methods.oidc != nil ? try await model.api.get("/api/me/oidc") : []
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func run<T: Sendable>(_ f: @escaping @MainActor () async throws -> T) {
        error = nil
        Task {
            do { _ = try await f() } catch { self.error = error.localizedDescription }
            await load()
        }
    }
}

private struct LoginMethodsSection: View {
    @Environment(AppModel.self) private var model

    struct Method: Decodable, Sendable, Identifiable {
        let provider: String
        let userId: String
        let label: String
        let email: String?
        let primary: Bool
        var id: String { "\(provider)|\(userId)" }
    }
    struct Linkable: Decodable, Sendable {
        let connection: String
        let label: String
        let linked: Bool
    }
    private struct Logins: Decodable, Sendable {
        let enabled: Bool
        let logins: [Method]
        let linkable: [Linkable]
    }
    private struct Start: Encodable, Sendable { let connection: String; let app: Bool }
    private struct URLResponse: Decodable, Sendable { let url: String }
    private struct Complete: Encodable, Sendable { let token: String }
    private struct Done: Decodable, Sendable { let already: Bool; let logins: [Method] }
    private struct Removed: Decodable, Sendable { let logins: [Method] }

    @State private var data: Logins?
    @State private var busy = false
    @State private var error: String?
    @State private var info: String?
    @State private var removing: Method?

    var body: some View {
        Group {
            if let data, data.enabled {
                Section {
                    ForEach(data.logins) { l in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(l.label)
                            Text(l.primary ? "Hauptanmeldung · \(l.email ?? "")" : (l.email ?? "verknüpft"))
                                .font(.caption).foregroundStyle(Theme.muted)
                        }
                        .swipeActions {
                            if !l.primary {
                                Button("Entfernen", systemImage: "xmark", role: .destructive) { removing = l }
                            }
                        }
                    }
                    ForEach(data.linkable.filter { !$0.linked }, id: \.connection) { x in
                        Button {
                            Task { await link(x.connection) }
                        } label: {
                            HStack {
                                Label("Mit \(x.label) verknüpfen", systemImage: x.connection == "apple" ? "apple.logo" : "link")
                                if busy { Spacer(); ProgressView() }
                            }
                        }
                        .disabled(busy || model.offline)
                    }
                } header: {
                    Text("Anmeldemethoden")
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Verknüpfte Anmeldungen öffnen dasselbe Konto – auch mit „E-Mail verbergen“ bei Apple. Zum Entfernen nach links wischen.")
                        if let info { Text(info).foregroundStyle(Theme.pos) }
                        ErrorText(text: error)
                    }
                }
                .listRowBackground(Theme.surface)
            }
        }
        .task { await load() }
        .confirmationDialog("Anmeldung entfernen?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { l in
            Button("\(l.label) entfernen", role: .destructive) { Task { await remove(l) } }
            Button("Abbrechen", role: .cancel) {}
        } message: { l in
            Text("Danach kannst du dich nicht mehr mit \(l.label)\(l.email.map { " (\($0))" } ?? "") anmelden.")
        }
    }

    private func load() async {
        do {
            data = try await model.api.get("/api/me/logins")
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func link(_ connection: String) async {
        busy = true
        error = nil
        info = nil
        defer { busy = false }
        do {
            let start: URLResponse = try await model.api.send("/api/me/logins/link", body: Start(connection: connection, app: true))
            guard let url = URL(string: start.url) else { return }
            // Not ephemeral: Sign in with Apple / Google may use the device's existing session.
            let back: URL
            do {
                back = try await Login.shared.open(url)
            } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
                return
            }
            let items = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
            if let token = items.first(where: { $0.name == "link" })?.value {
                let done: Done = try await model.api.send("/api/me/logins/complete", body: Complete(token: token))
                info = done.already ? "Diese Anmeldung gehört schon zu deinem Konto." : "\(done.logins.last?.label ?? "Anmeldung") verknüpft."
            } else {
                error = items.first(where: { $0.name == "link_error" })?.value ?? "Nicht verknüpft."
            }
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remove(_ l: Method) async {
        busy = true
        defer { busy = false }
        do {
            let path = "/api/me/logins/\(l.provider)/\(l.userId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? l.userId)"
            let _: Removed = try await model.api.send(path, method: "DELETE")
            info = nil
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Shows a new token / calendar link once, with copy (and subscribe for the calendar).
private struct TokenSheet: View {
    let shown: ConnectionsSection.Shown
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var copied = false

    private var isCalendar: Bool { shown.kind == "ical" }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(shown.value)
                        .font(.footnote.monospaced())
                        .textSelection(.enabled)
                        .padding(.vertical, 4)
                } footer: {
                    Text("Wird nur jetzt angezeigt – kopieren und sicher aufbewahren.")
                }
                .listRowBackground(Theme.surface)
                Section {
                    Button(copied ? "Kopiert" : "Kopieren", systemImage: copied ? "checkmark" : "doc.on.doc") {
                        Platform.copy(shown.value)
                        copied = true
                    }
                    if isCalendar, let url = URL(string: shown.value.replacingOccurrences(of: "https://", with: "webcal://").replacingOccurrences(of: "http://", with: "webcal://")) {
                        Button("Im Kalender abonnieren", systemImage: "calendar.badge.plus") { openURL(url) }
                    }
                    ShareLink(item: shown.value) { Label("Teilen", systemImage: "square.and.arrow.up") }
                }
                .listRowBackground(Theme.surface)
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Theme.bg.ignoresSafeArea())
            .navigationTitle(isCalendar ? "Kalender-Link" : "Home-Assistant-Token")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// Apple Pay → finanzbear via a Shortcuts automation (FinanceKit has no German cards).
private struct ApplePaySection: View {
    @Environment(\.openURL) private var openURL

    private static let steps = [
        "Kurzbefehle öffnen → Tab „Automation“ → „+“ (Neue Automation).",
        "„Transaktion“ wählen und die Karten (Wallet) auswählen, die erfasst werden sollen.",
        "„Sofort ausführen“ einstellen (und „Bei Ausführung mitteilen“ aus), dann „Weiter“.",
        "Aktion „Apple-Pay-Zahlung erfassen“ (finanzbear) hinzufügen.",
        "Betrag, Händler und Karte mit den Werten der „Transaktion“ füllen – fertig.",
    ]

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Label("Apple Pay automatisch erfassen", systemImage: "wave.3.right.circle").font(.body.weight(.semibold))
                Text("Jede Apple-Pay-Zahlung landet als einmalige Ausgabe von heute im Plan. Kategorie und Person übernimmt finanzbear von früheren Einträgen desselben Händlers; die Mitteilung „REWE: 23,40 € erfasst“ hat „Ändern“.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                ForEach(Array(Self.steps.enumerated()), id: \.offset) { i, step in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("\(i + 1).").font(.footnote.monospacedDigit().weight(.semibold)).foregroundStyle(Theme.accent)
                        Text(step).font(.footnote)
                    }
                }
            }
            .padding(.vertical, 4)
            Button("Kurzbefehle öffnen", systemImage: "arrow.up.forward.app") {
                Task {
                    // The capture's notification needs permission – ask now, while the app is open.
                    _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
                    if let url = URL(string: "shortcuts://") { openURL(url) }
                }
            }
        } header: {
            Text("Apple Pay")
        }
        .listRowBackground(Theme.surface)
    }
}
