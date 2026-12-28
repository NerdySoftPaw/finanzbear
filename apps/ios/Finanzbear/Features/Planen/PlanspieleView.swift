import SwiftUI

/// Planspiele: what-if scenarios – list, create (empty or as a copy), switch on/off, rename,
/// delete, apply selected changes to the real data, clean up stale entries.
/// Counterpart of web/src/components/Scenarios.tsx (menu, banner, apply dialog).
struct PlanspieleView: View {
    @Environment(AppModel.self) private var model

    @State private var changes: [ScenarioChange] = []
    @State private var picked: Set<String> = []
    @State private var prompt: Prompt?
    @State private var name = ""
    @State private var deleting: ScenarioInfo?
    @State private var confirming = false
    @State private var toast: String?

    private enum Prompt: Identifiable {
        case new, copy(ScenarioInfo), rename(ScenarioInfo)
        var id: String {
            switch self {
            case .new: "new"
            case .copy(let s): "copy:\(s.id)"
            case .rename(let s): "rename:\(s.id)"
            }
        }
        var title: String {
            switch self {
            case .new: String(localized: "Neues Planspiel")
            case .copy: String(localized: "Planspiel kopieren")
            case .rename: String(localized: "Planspiel umbenennen")
            }
        }
    }

    var body: some View {
        Group {
            if let store = model.store {
                content(store)
                    .task(id: "\(store.revision):\(store.scenarioId ?? "")") { await load(store) }
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground(.plan)
        .navigationTitle("Planspiele")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .barTrailing) {
                Button { name = ""; prompt = .new } label: { Image(systemName: "plus") }
                    .accessibilityLabel("Neues Planspiel")
            }
        }
        .alert(prompt?.title ?? "", isPresented: Binding(get: { prompt != nil }, set: { if !$0 { prompt = nil } }), presenting: prompt) { p in
            TextField("Name", text: $name)
            Button("Abbrechen", role: .cancel) {}
            Button({ if case .rename = p { String(localized: "Umbenennen") } else { String(localized: "Anlegen") } }()) { submit(p) }
        }
        .alert("Planspiel löschen?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { sc in
            Button("Abbrechen", role: .cancel) {}
            Button("Löschen", role: .destructive) {
                Task { await model.store?.mutate("deleteScenario", [sc.id]) }
            }
        } message: { sc in
            Text("„\(sc.name)“ wird für alle gelöscht. Die echten Daten bleiben unverändert.")
        }
        .alert("In die echten Daten übernehmen?", isPresented: $confirming) {
            Button("Zurück", role: .cancel) {}
            Button("Übernehmen") { apply() }
        } message: {
            let n = picked.count
            Text("\(n) Änderungen werden aus „\(activeName)“ in deinen echten Plan geschrieben und sind dann für alle sichtbar. Im Planspiel bleiben nur die übrigen Änderungen.")
        }
        .overlay(alignment: .bottom) {
            if let toast {
                Text(toast).font(.footnote).padding(12)
                    .glassEffect(.regular, in: .rect(cornerRadius: 14))
                    .padding()
                    .task(id: toast) {
                        try? await Task.sleep(for: .seconds(3))
                        self.toast = nil
                    }
            }
        }
    }

    private var activeName: String {
        model.store?.scenarios.first { $0.id == model.store?.scenarioId }?.name ?? ""
    }

    // ---------- layout ----------

    @ViewBuilder
    private func content(_ store: PlanStore) -> some View {
        let active = store.scenarios.first { $0.id == store.scenarioId }
        List {
            Section { TitleHead(title: String(localized: "Was wäre, wenn …"), sub: String(localized: "Änderungen ausprobieren, ohne die echten Daten anzufassen.")).bareRow() }
            if let active {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Planspiel: \(active.name)").font(.callout.weight(.semibold)).foregroundStyle(Theme.plan)
                        let n = applicable.count
                        Text(n > 0 ? "Echte Daten bleiben unverändert · \(n) Änderungen" : "Echte Daten bleiben unverändert" as LocalizedStringKey)
                            .font(.footnote).foregroundStyle(Theme.muted)
                        Button("Planmodus beenden (echte Daten)") { Task { await store.setScenario(nil) } }
                            .buttonStyle(.soft(Theme.plan)).controlSize(.small)
                    }
                    .padding(.vertical, 4)
                }
                .listRowBackground(Theme.plan.opacity(0.10))
            } else if store.scenarioId != nil {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Planspiel wird geladen … Änderungen sind so lange gesperrt.").font(.footnote)
                        Button("Planmodus beenden") { Task { await store.setScenario(nil) } }.controlSize(.small)
                    }
                }
                .listRowBackground(Theme.glass)
            }

            Section {
                if store.scenarios.isEmpty {
                    HStack(spacing: 14) {
                        Taler(pose: .think, size: 64)
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Noch kein Planspiel").font(.callout.weight(.semibold))
                            Text("Probiere Änderungen aus, ohne die echten Daten anzufassen.").font(.footnote).foregroundStyle(Theme.muted)
                            Button("Neues Planspiel …") { name = ""; prompt = .new }.font(.callout.weight(.semibold)).tint(Theme.plan)
                        }
                    }
                    .padding(.vertical, 6)
                }
                ForEach(store.scenarios, id: \.id) { sc in
                    row(store, sc)
                }
            } header: {
                Text("Planspiele")
            } footer: {
                Text("Antippen schaltet das Planspiel ein oder aus. Planspiele gelten für alle im Plan, der Planmodus nur auf diesem Gerät.")
            }
            .listRowBackground(Theme.glass)

            if active != nil {
                changesSection(store)
            }
        }
        .scrollContentBackground(.hidden)
    }

    private func row(_ store: PlanStore, _ sc: ScenarioInfo) -> some View {
        let on = sc.id == store.scenarioId
        return Button {
            Task { await store.setScenario(on ? nil : sc.id) }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.title3).foregroundStyle(on ? Theme.plan : Theme.faint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(sc.name).font(.callout.weight(.semibold)).foregroundStyle(on ? Theme.plan : Theme.text)
                    Text(sc.changes == 0 ? "keine Änderungen" : "\(Int(sc.changes)) Änderungen" as LocalizedStringKey)
                        .font(.footnote).foregroundStyle(Theme.muted)
                    if !sc.note.isEmpty { Text(sc.note).font(.footnote).foregroundStyle(Theme.faint).lineLimit(2) }
                }
                Spacer()
                if on { Text("aktiv").font(.footnote.weight(.bold)).foregroundStyle(.black).padding(.horizontal, 8).padding(.vertical, 2).background(Theme.plan, in: .capsule) }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .swipeActions(edge: .trailing) {
            Button("Löschen", systemImage: "trash", role: .destructive) { deleting = sc }
            Button("Umbenennen", systemImage: "pencil") { name = sc.name; prompt = .rename(sc) }.tint(Theme.accent)
        }
        .swipeActions(edge: .leading) {
            Button("Kopie", systemImage: "doc.on.doc") { name = String(localized: "\(sc.name) (Kopie)"); prompt = .copy(sc) }.tint(Theme.plan)
        }
        .contextMenu {
            Button(on ? "Planmodus beenden (echte Daten)" : "Einschalten" as LocalizedStringKey, systemImage: on ? "xmark.circle" : "play.circle") {
                Task { await store.setScenario(on ? nil : sc.id) }
            }
            Button("Kopie dieses Planspiels …", systemImage: "doc.on.doc") { name = String(localized: "\(sc.name) (Kopie)"); prompt = .copy(sc) }
            Button("Umbenennen …", systemImage: "pencil") { name = sc.name; prompt = .rename(sc) }
            Button("Planspiel löschen …", systemImage: "trash", role: .destructive) { deleting = sc }
        }
    }

    private var applicable: [ScenarioChange] { changes.filter { $0.type != .stale } }
    private var stale: [ScenarioChange] { changes.filter { $0.type == .stale } }

    @ViewBuilder
    private func changesSection(_ store: PlanStore) -> some View {
        Section {
            if changes.isEmpty {
                Text("Noch keine Änderungen. Ändere Kosten, Kredite oder Sparen – im Planmodus landet alles im Planspiel.")
                    .font(.footnote).foregroundStyle(Theme.muted)
            } else {
                HStack {
                    Button("Alle auswählen") { picked = Set(applicable.map(\.key)) }
                    Spacer()
                    Button("Keine") { picked = [] }
                }
                .buttonStyle(.borderless).font(.callout)
                ForEach(changes, id: \.key) { c in changeRow(c) }
                Button {
                    confirming = true
                } label: {
                    Text(picked.isEmpty ? "Übernehmen …" : "\(picked.count) übernehmen …" as LocalizedStringKey).frame(maxWidth: .infinity).fontWeight(.semibold)
                }
                .buttonStyle(.primary(Theme.plan))
                .disabled(picked.isEmpty)
            }
            if !stale.isEmpty {
                Button("Veraltete Einträge entfernen (\(stale.count))", systemImage: "trash") {
                    let n = stale.count
                    Task {
                        await store.mutate("dropStale", [])
                        toast = String(localized: "\(n) veraltete Einträge aus dem Planspiel entfernt")
                    }
                }
                .foregroundStyle(Theme.warn)
            }
        } header: {
            Text("Änderungen übernehmen")
        } footer: {
            if !changes.isEmpty { Text("Wähle aus, was aus „\(activeName)“ in die echten Daten soll.") }
        }
        .listRowBackground(Theme.glass)
    }

    private func changeRow(_ c: ScenarioChange) -> some View {
        let isStale = c.type == .stale
        let on = picked.contains(c.key)
        return Button {
            if on { picked.remove(c.key) } else { picked.insert(c.key) }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: on ? "checkmark.square.fill" : "square")
                    .font(.title3).foregroundStyle(isStale ? Theme.faint : on ? Theme.plan : Theme.muted)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(c.label).font(.callout.weight(.semibold)).foregroundStyle(isStale ? Theme.muted : Theme.text)
                        Text(Self.kindLabel(c.kind)).font(.footnote).foregroundStyle(Theme.muted)
                        Badge(type: c.type)
                    }
                    if c.type == .changed {
                        ForEach(c.fields, id: \.field) { f in
                            Text("\(Self.fieldLabel(f.field)): \(Text(Self.fmtValue(f.field, f.before)).foregroundStyle(Theme.muted)) → \(Self.fmtValue(f.field, f.after))")
                                .font(.footnote)
                        }
                    }
                    if isStale { Text("Gibt es in den echten Daten nicht mehr.").font(.footnote) }
                }
                Spacer(minLength: 0)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(isStale)
    }

    // ---------- actions ----------

    private func load(_ store: PlanStore) async {
        guard store.scenarioId != nil else { changes = []; picked = []; return }
        changes = (try? await Engine.shared.call("plan.scenarioChanges", [store.planId])) ?? []
        let keys = Set(applicable.map(\.key))
        picked = picked.intersection(keys)
    }

    private func submit(_ p: Prompt) {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty, let store = model.store else { return }
        switch p {
        case .rename(let sc):
            Task { await store.mutate("renameScenario", [sc.id, n]) }
        case .new, .copy:
            guard let me = model.me else { return }
            let id = UUID().uuidString.lowercased()
            var copyOf: String?
            if case .copy(let sc) = p { copyOf = sc.id }
            Task {
                await store.mutate("createScenario", [id, n, me.id, copyOf])
                await store.setScenario(id)
            }
        }
    }

    private func apply() {
        guard let store = model.store else { return }
        let keys = Array(picked)
        picked = []
        Task {
            await store.mutate("applyScenarioChanges", [keys])
            toast = String(localized: "\(keys.count) Änderungen übernommen")
        }
    }

    // ---------- labels (web/src/components/Scenarios.tsx) ----------

    private static let kindLabels: [EntityKind: String] = [
        .person: String(localized: "Person"), .cost: String(localized: "Kosten"), .income: String(localized: "Einkommen"),
        .debt: String(localized: "Kredit / Rate"), .saving: String(localized: "Sparen"), .transfer: String(localized: "Überweisung"),
        .budget: String(localized: "Budget"), .expense: String(localized: "Auslage"), .match: String(localized: "Zuordnung"),
        .fuelcard: String(localized: "Tankkarte"), .vehicle: String(localized: "Fahrzeug"), .fuelup: String(localized: "Tankfüllung"),
        .account: String(localized: "Konto"), .booking: String(localized: "Buchung"), .rule: String(localized: "Zuordnungsregel"),
    ]
    static func kindLabel(_ k: EntityKind) -> String { kindLabels[k] ?? k.rawValue }

    private static let fieldLabels: [String: String] = [
        "name": String(localized: "Bezeichnung"), "amount": String(localized: "Betrag"), "rate": String(localized: "Rate"),
        "interval": String(localized: "Intervall"), "startDate": String(localized: "Beginn"), "endDate": String(localized: "Ende"),
        "owner": String(localized: "Zuordnung"), "category": String(localized: "Kategorie"), "note": String(localized: "Notiz"),
        "interestRate": String(localized: "Zinssatz"), "count": String(localized: "Anzahl Raten"), "firstDueDate": String(localized: "Erste Rate"),
        "currentBalance": String(localized: "Restschuld"), "balance": String(localized: "Kontostand"), "goalAmount": String(localized: "Sparziel"),
        "goalDate": String(localized: "Zieldatum"), "provider": String(localized: "Anbieter"), "kind": String(localized: "Art"),
    ]
    private static let moneyFields: Set<String> = ["amount", "rate", "currentBalance", "balance", "goalAmount"]

    static func fieldLabel(_ f: String) -> String {
        if f.hasPrefix("extra.") { return String(localized: "Sondertilgung \(Fmt.date(String(f.dropFirst(6))))") }
        if f.hasPrefix("overrides.") { return String(localized: "Rate vom \(Fmt.date(String(f.dropFirst(10))))") }
        if f.hasPrefix("tx.") { return String(localized: "Ein-/Auszahlung") }
        if f.hasPrefix("doc.") { return String(localized: "Dokument") }
        return fieldLabels[f] ?? f
    }

    static func fmtValue(_ field: String, _ v: JSON) -> String {
        switch v {
        case .null: return "–"
        case .string(let s):
            if s.isEmpty { return "–" }
            return s.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil ? Fmt.date(s) : s
        case .number(let n):
            if moneyFields.contains(field) || field.hasPrefix("extra.") { return Fmt.money(n) }
            return n.formatted(.number.grouping(.never))
        case .bool(let b): return b ? String(localized: "ja") : String(localized: "nein")
        default: return String(localized: "geändert")
        }
    }
}

private struct Badge: View {
    let type: ChangeType
    var body: some View {
        let (label, color): (LocalizedStringKey, Color) = switch type {
        case .new: ("neu", Theme.pos)
        case .del: ("gelöscht", Theme.neg)
        case .changed: ("geändert", Theme.plan)
        case .stale: ("veraltet", Theme.faint)
        }
        Text(label).font(.caption2.weight(.bold)).foregroundStyle(color)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(color.opacity(0.15), in: .capsule)
    }
}
