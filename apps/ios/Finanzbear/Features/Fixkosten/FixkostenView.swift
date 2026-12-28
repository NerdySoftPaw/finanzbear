import SwiftUI

/// Fixkosten: costs and incomes in one area – balance on top, switch Kosten | Einkommen,
/// list grouped by category (costs) or person (incomes). Counterpart of
/// web/src/components/Fixed.tsx + EntryTable.tsx (list view), EntryDialog.tsx,
/// ContractSection.tsx and Documents.tsx.
struct FixkostenView: View {
    @Environment(AppModel.self) private var model
    var open: (Area) -> Void = { _ in }

    @State private var kind: FixKind = .costs
    @State private var perYear = false
    @State private var filter = FixKind.all
    @State private var onceOnly = false
    @State private var search = ""
    @State private var editing: FixEditing?
    @State private var deleting: Entry?
    @State private var derived = FixDerived()
    @State private var band = FixBand()

    var body: some View {
        Group {
            if let store = model.store, let project = store.project, let summary = store.summary {
                content(store, project, summary)
                    .task(id: store.revision) { await derive(project) }
                    // finanzbear://cost/<id> (Apple-Pay notification "Ändern"); waits for the cost to sync in.
                    .task(id: "\(model.pendingOpenCostId ?? "")|\(store.revision)") {
                        guard let id = model.pendingOpenCostId, let e = project.costs.first(where: { $0.id == id }) else { return }
                        model.pendingOpenCostId = nil
                        kind = .costs
                        editing = FixEditing(entry: e, isNew: false, kind: .costs)
                    }
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background { FixBandView(band: band) }
        .pageBackground((model.store?.summary?.balance ?? 0) < 0 ? .overdraft : .positive)
        .navigationTitle("Fixkosten")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button { add(once: false) } label: {
                        Label(kind == .costs ? "Laufende Kosten" : "Laufendes Einkommen" as LocalizedStringKey, systemImage: "arrow.triangle.2.circlepath")
                    }
                    Button { add(once: true) } label: {
                        Label(kind == .costs ? "Einmalige Ausgabe" : "Einmaliges Einkommen" as LocalizedStringKey, systemImage: "calendar")
                    }
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("Hinzufügen")
                .disabled(model.store?.project == nil)
            }
        }
        .paperlessPreload()
        .sheet(item: $editing) { ed in
            if let store = model.store, let project = store.project {
                NavigationStack {
                    FixEntryEditor(
                        initial: ed.entry,
                        isNew: ed.isNew,
                        isCost: ed.kind == .costs,
                        project: project,
                        categories: categories(project),
                        budgets: store.summary?.budgets ?? [],
                        owners: derived.owners(project),
                        accounts: derived.accounts,
                        furtherAccounts: derived.further,
                        planId: store.planId,
                        api: model.api,
                        onSave: { e in Task { await save(e, ed.kind) } },
                        onDelete: { Task { await delete(ed.entry) } }
                    )
                }
                .sheetGlass()
                .presentationSizing(.form)
            }
        }
        .confirmationDialog(
            "„\(deleting?.name ?? "")“ löschen?",
            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
            titleVisibility: .visible,
            presenting: deleting
        ) { e in
            Button("Löschen", role: .destructive) { Task { await delete(e) } }
            Button("Abbrechen", role: .cancel) {}
        }
    }

    // ---------- layout ----------

    @ViewBuilder
    private func content(_ store: PlanStore, _ p: Project, _ s: Summary) -> some View {
        let owners = derived.owners(p)
        let visible = visibleEntries(p, owners)
        let groups = grouped(visible, owners, s)
        let factor = perYear ? 12.0 : 1.0
        List {
            Section {
                FixHero(summary: s, perYear: perYear, band: band) { open(.planen) }.bareRow(bottom: 8)
                PillSwitch(items: [(id: false, label: String(localized: "Monat")), (id: true, label: String(localized: "Jahr"))], selection: $perYear).bareRow(bottom: 8)
                PillSwitch(items: [(id: FixKind.costs, label: String(localized: "Kosten · \(p.costs.count)")), (id: FixKind.incomes, label: String(localized: "Einkommen · \(p.incomes.count)"))], selection: $kind).bareRow(bottom: 8)
                GlassSearch(prompt: kind == .costs ? "Kosten durchsuchen" : "Einkommen durchsuchen", text: $search).bareRow(bottom: 8)
                chips(owners).bareRow()
            }
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)

            if visible.isEmpty {
                Section {
                    empty(p)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }
            } else {
                ForEach(groups) { g in
                    Section {
                        ForEach(g.list, id: \.id) { e in
                            row(e, s, owners, factor: factor)
                        }
                    } header: {
                        ListHead(g.name, Fmt.money(g.total * factor))
                    }
                    .listRowBackground(Theme.glass)
                }
                Section {
                    HStack {
                        Text(perYear ? "Summe / Jahr" : "Summe / Monat").font(.callout.weight(.semibold))
                        Spacer()
                        Text(Fmt.money(visible.reduce(0) { $0 + (s.entryMonthly[$1.id] ?? 0) } * factor))
                            .font(.callout.weight(.semibold).monospacedDigit())
                    }
                }
                .listRowBackground(Theme.glass)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }

    private func chips(_ owners: [FixOption]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip(String(localized: "Alle"), active: filter == FixKind.all) { filter = FixKind.all }
                ForEach(owners, id: \.value) { o in
                    chip(o.label, active: filter == o.value) { filter = o.value }
                }
                Rectangle().fill(.white.opacity(0.12)).frame(width: 1, height: 20)
                chip(String(localized: "Nur einmalige"), active: onceOnly) { onceOnly.toggle() }
            }
            .padding(.vertical, 2)
        }
    }

    private func chip(_ label: String, active: Bool, action: @escaping () -> Void) -> some View { GlassChip(label: label, active: active, action: action) }

    @ViewBuilder
    private func empty(_ p: Project) -> some View {
        let filtered = !search.isEmpty || onceOnly || filter != FixKind.all
        VStack(spacing: 12) {
            Taler(pose: filtered ? .think : .wave, size: 84)
            Text(filtered
                ? "Nichts gefunden."
                : kind == .costs
                    ? "Noch keine Kosten. Laufende Kosten wie Miete, Strom, Versicherungen, Abos – oder einmalige wie Einkauf, Feiern, Bargeld …"
                    : "Noch kein Einkommen. Gehalt, Nebenjob, Kindergeld (→ Gemeinsam) …" as LocalizedStringKey)
                .font(.callout).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
            if !filtered {
                Button(kind == .costs ? "+ Laufende Kosten" : "+ Laufendes Einkommen" as LocalizedStringKey) { add(once: false) }
                    .buttonStyle(.primary)
            }
        }
        .frame(maxWidth: .infinity)
        .card(padding: 24)
    }

    private func row(_ e: Entry, _ s: Summary, _ owners: [FixOption], factor: Double) -> some View {
        let isCost = kind == .costs
        let m = s.entryMonthly[e.id]
        let once = e.interval == .once
        let inactive = m == 0
        let ended = !once && (e.endDate.map { $0 < todayISO() } ?? false)
        let details = [ownerLabel(e.owner, owners), once ? Fmt.date(e.startDate) : fixIntervalLabel(e.interval), !isCost && !e.category.isEmpty ? e.category : nil].compactMap { $0 }
        let docs = e.documents?.count ?? 0
        return Button {
            editing = FixEditing(entry: e, isNew: false, kind: kind)
        } label: {
            AdaptiveRow(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 5) {
                        Text(verbatim: e.name.isEmpty ? String(localized: "(ohne Bezeichnung)") : e.name).font(.callout.weight(.semibold)).lineLimit(1)
                        if docs > 0 {
                            Label(docs > 1 ? "\(docs)" : "" as String, systemImage: "paperclip").labelStyle(.titleAndIcon).font(.caption2).foregroundStyle(Theme.muted)
                        }
                        if s.contracts[e.id]?.noticeBy != nil {
                            Image(systemName: "bell").font(.caption2).foregroundStyle(Theme.warn)
                        }
                    }
                    HStack(spacing: 6) {
                        Text(details.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
                        if ended {
                            Text("beendet").font(.caption2.weight(.semibold)).foregroundStyle(Theme.warn)
                                .padding(.horizontal, 6).padding(.vertical, 1)
                                .background(Theme.warn.opacity(0.15), in: .capsule)
                        }
                    }
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 3) {
                    Text(once ? Fmt.money(e.amount) : m.map { Fmt.money($0 * factor) } ?? "…")
                        .font(.callout.monospacedDigit().weight(.bold)).lineLimit(1).minimumScaleFactor(0.6)
                        .foregroundStyle(inactive ? Theme.muted : isCost ? Theme.text : Theme.pos)
                    if once || inactive || e.interval != .monthly || perYear {
                        Text(verbatim: once ? String(localized: "einmalig") : inactive ? String(localized: "nicht aktiv") : "\(Fmt.money(e.amount)) \(fixIntervalLabel(e.interval))")
                            .font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
                    }
                }
            }
            .opacity(inactive ? 0.6 : 1)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .swipeActions(edge: .trailing) {
            Button { deleting = e } label: { Label("Löschen", systemImage: "trash") }
                .tint(Theme.neg)
        }
        .contextMenu {
            Button { editing = FixEditing(entry: e, isNew: false, kind: kind) } label: { Label("Bearbeiten", systemImage: "pencil") }
            Button(role: .destructive) { deleting = e } label: { Label("Löschen", systemImage: "trash") }
        }
    }

    // ---------- data ----------

    private func ownerLabel(_ owner: String, _ owners: [FixOption]) -> String {
        owners.first { $0.value == owner }?.label ?? owner
    }

    private func visibleEntries(_ p: Project, _ owners: [FixOption]) -> [Entry] {
        let entries = kind == .costs ? p.costs : p.incomes
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        func rank(_ owner: String) -> Int { owners.firstIndex { $0.value == owner } ?? owners.count - 1 }
        return entries
            .filter { (filter == FixKind.all || $0.owner == filter) && (!onceOnly || $0.interval == .once) }
            .filter { q.isEmpty || $0.name.lowercased().contains(q) || $0.category.lowercased().contains(q) || $0.note.lowercased().contains(q) }
            .enumerated()
            .sorted { a, b in
                let (ra, rb) = (rank(a.element.owner), rank(b.element.owner))
                if ra != rb { return ra < rb }
                if a.element.interval == .once && b.element.interval == .once && a.element.startDate != b.element.startDate { return a.element.startDate > b.element.startDate }
                return a.offset < b.offset
            }
            .map(\.element)
    }

    private func grouped(_ visible: [Entry], _ owners: [FixOption], _ s: Summary) -> [FixGroup] {
        var order: [String] = []
        var map: [String: [Entry]] = [:]
        for e in visible {
            let cat = e.category.trimmingCharacters(in: .whitespaces)
            let key = e.interval == .once ? Self.onceGroup : kind == .costs ? (cat.isEmpty ? String(localized: "Ohne Kategorie") : cat) : ownerLabel(e.owner, owners)
            if map[key] == nil { order.append(key) }
            map[key, default: []].append(e)
        }
        return order
            .map { k in FixGroup(name: k, list: map[k]!, total: map[k]!.reduce(0) { $0 + (s.entryMonthly[$1.id] ?? 0) }) }
            .sorted { a, b in
                if a.name == Self.onceGroup { return false }
                if b.name == Self.onceGroup { return true }
                return a.total > b.total
            }
    }

    private static var onceGroup: String { String(localized: "Einmalig") }

    private func categories(_ p: Project) -> [String] {
        Array(Set(p.costs.map { $0.category.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } + FIX_CATEGORY_SUGGESTIONS))
            .sorted { $0.localizedCompare($1) == .orderedAscending }
    }

    private func add(once: Bool) {
        guard let p = model.store?.project else { return }
        let today = todayISO()
        let isCost = kind == .costs
        let owner = filter != FixKind.all ? filter : isCost && !once ? FixKind.joint : (p.persons.first?.id ?? FixKind.joint)
        let entry = Entry(
            account: nil, amount: 0, category: "", contract: nil, documents: nil, endDate: nil,
            id: UUID().uuidString.lowercased(), interval: once ? .once : .monthly,
            name: "", note: "", owner: owner, startDate: once ? today : String(today.prefix(8)) + "01"
        )
        editing = FixEditing(entry: entry, isNew: true, kind: kind)
    }

    private func save(_ e: Entry, _ kind: FixKind) async {
        guard let store = model.store, var p = store.project else { return }
        var list = kind == .costs ? p.costs : p.incomes
        if let i = list.firstIndex(where: { $0.id == e.id }) { list[i] = e } else { list.append(e) }
        if kind == .costs { p.costs = list } else { p.incomes = list }
        await store.update(p)
    }

    private func delete(_ e: Entry) async {
        deleting = nil
        guard let store = model.store, var p = store.project else { return }
        p.costs.removeAll { $0.id == e.id }
        p.incomes.removeAll { $0.id == e.id }
        await store.update(p)
    }

    private func derive(_ p: Project) async {
        let engine = Engine.shared
        var d = FixDerived()
        d.ownerOptions = (try? await engine.call("util.ownerOptions", [p])) ?? []
        d.accounts = (try? await engine.call("util.accountOptions", [p])) ?? []
        let further: [JSON] = (try? await engine.call("util.furtherAccounts", [p])) ?? []
        d.further = further.count
        derived = d
    }
}

// ---------- types ----------

private enum FixKind: Hashable {
    case costs, incomes
    static let all = "all"
    static let joint = "joint"
}

private struct FixEditing: Identifiable {
    let entry: Entry
    let isNew: Bool
    let kind: FixKind
    var id: String { entry.id }
}

private struct FixGroup: Identifiable {
    let name: String
    let list: [Entry]
    let total: Double
    var id: String { name }
}

/// `{ value, label }` from util.ownerOptions / util.accountOptions.
private struct FixOption: Codable, Hashable, Sendable {
    let value: String
    let label: String
}

private struct FixDerived {
    var ownerOptions: [FixOption] = []
    var accounts: [FixOption] = []
    var further = 0

    /// Owner options; until the engine answered: persons + Gemeinsam.
    func owners(_ p: Project) -> [FixOption] {
        ownerOptions.isEmpty ? p.persons.map { FixOption(value: $0.id, label: $0.name) } + [FixOption(value: FixKind.joint, label: String(localized: "Gemeinsam"))] : ownerOptions
    }
}

private let FIX_CATEGORY_SUGGESTIONS = ["Wohnen", "Versicherungen", "Mobilität", "Lebensmittel", "Kommunikation", "Abos", "Freizeit", "Kinder", "Gesundheit", "Sparen", "Einkauf", "Ausgehen", "Bargeld"]

private func fixIntervalLabel(_ i: Interval) -> String { EngineLabels.interval(i) }

/// ISO dates (YYYY-MM-DD) ↔ Date in the Gregorian calendar.
private enum FixISO {
    static var cal: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = .current
        return c
    }
    static func date(_ iso: String) -> Date {
        let p = iso.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return Date() }
        return cal.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12)) ?? Date()
    }
    static func iso(_ d: Date) -> String {
        let c = cal.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 2000, c.month ?? 1, c.day ?? 1)
    }
}

/// Number input like the web's AmountInput, in the device region's notation:
/// "1.234,56", "1234,56", "3.000", "1234.56" in Germany; "1,234.56", "1234.56" in the US.
private enum FixAmount {
    static func parse(_ s: String) -> Double? {
        let t = s.trimmingCharacters(in: .whitespaces)
        if t.isEmpty || t == "€" { return nil }
        return Fmt.parseAmount(t)
    }
    static func format(_ v: Double?) -> String {
        guard let v else { return "" }
        return Fmt.number(v)
    }
}

// ---------- hero ----------

/// Rows of a list are clipped to its margins; the band therefore lives behind the list and
/// follows the place the hero reports.
@MainActor @Observable
private final class FixBand {
    struct Part: Identifiable, Equatable {
        let id: String
        let label: String
        let amount: Double
        let color: Color
    }
    var parts: [Part] = []
    var y: CGFloat = 0
    var shown = false
}

/// Full bleed: the widths are the shares of the income.
private struct FixBandView: View {
    let band: FixBand
    var body: some View {
        GeometryReader { g in
            let total = max(band.parts.reduce(0) { $0 + $1.amount }, 0.01)
            HStack(spacing: 2) {
                ForEach(band.parts) { p in
                    Rectangle().fill(p.color.opacity(0.72))
                        .frame(width: max(2, (g.size.width - CGFloat(band.parts.count - 1) * 2) * p.amount / total))
                }
            }
            .frame(height: 136)
            .mask(LinearGradient(colors: [.black, .black.opacity(0.75), .clear], startPoint: .top, endPoint: .bottom))
            .offset(y: band.y - g.frame(in: .global).minY)
            .opacity(band.shown ? 1 : 0)
        }
        .ignoresSafeArea(edges: .horizontal)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// What stays per month/year, and below it full bleed how the income is split up.
private struct FixHero: View {
    let summary: Summary
    let perYear: Bool
    let band: FixBand
    var onDebts: () -> Void

    typealias Part = FixBand.Part

    var body: some View {
        let s = summary
        let k = perYear ? 12.0 : 1.0
        let parts = [
            Part(id: "costs", label: String(localized: "Kosten"), amount: s.totalCosts, color: Theme.yellow),
            Part(id: "debt", label: String(localized: "Raten"), amount: s.totalDebt, color: Theme.orange),
            Part(id: "savings", label: String(localized: "Sparen"), amount: s.totalSavings, color: Theme.ice),
            Part(id: "rest", label: s.balance < 0 ? String(localized: "Fehlt") : String(localized: "Bleibt"), amount: abs(s.balance), color: s.balance < 0 ? Theme.neg : Theme.green),
        ].filter { $0.amount >= 0.005 }
        VStack(alignment: .leading, spacing: 0) {
            HeroHead(label: perYear ? String(localized: "Bleibt pro Jahr") : String(localized: "Bleibt pro Monat"), value: s.balance * k, color: s.balance < 0 ? Theme.neg : Theme.posText,
                     sub: String(localized: "von \(Fmt.money(s.totalIncome * k)) Einkommen"))
            if !parts.isEmpty {
                legend(parts, k)
                    .padding(.top, 40)
                    .padding(.top, 8)
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY + 8 } action: { band.y = $0 }
                    .onChange(of: parts, initial: true) { band.parts = parts }
                    .onAppear { band.shown = true }
                    .onDisappear { band.shown = false }
            }
        }
    }

    private func legend(_ parts: [Part], _ k: Double) -> some View {
        AdaptiveColumns(count: 4) {
            ForEach(parts) { p in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 4) {
                        Circle().fill(p.color).frame(width: 8, height: 8)
                        Text(p.label).font(.footnote).foregroundStyle(Theme.text.opacity(0.85)).lineLimit(1)
                    }
                    Text(Fmt.money(p.amount * k)).font(.footnote.weight(.semibold).monospacedDigit()).lineLimit(1)
                }
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
                .onTapGesture { if p.id == "debt" { onDebts() } }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(p.id == "debt" ? .isButton : [])
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(.ultraThinMaterial.opacity(0.85), in: .rect(cornerRadius: 24))
        .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(.white.opacity(0.18)))
    }
}

// ---------- edit sheet ----------

/// Edit form for one cost/income (EntryDialog.tsx) with documents and contract terms.
private struct FixEntryEditor: View {
    let isNew: Bool
    let isCost: Bool
    let project: Project
    let categories: [String]
    let budgets: [BudgetStatus]
    let owners: [FixOption]
    let accounts: [FixOption]
    let furtherAccounts: Int
    let planId: String
    let api: API
    let onSave: (Entry) -> Void
    let onDelete: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var e: Entry
    @State private var amountText: String
    @State private var mainAccount: String?
    @State private var monthly: Double?
    @State private var contractStatus: ContractStatus?
    @State private var contractOpen: Bool
    @State private var confirmDelete = false
    @State private var confirmDiscard = false
    // contract extraction ("Auslesen")
    @State private var review: FixExtractReview?
    @State private var applyError: String?
    @FocusState private var amountFocused: Bool

    init(initial: Entry, isNew: Bool, isCost: Bool, project: Project, categories: [String], budgets: [BudgetStatus], owners: [FixOption], accounts: [FixOption], furtherAccounts: Int, planId: String, api: API, onSave: @escaping (Entry) -> Void, onDelete: @escaping () -> Void) {
        self.isNew = isNew
        self.isCost = isCost
        self.project = project
        self.categories = categories
        self.budgets = budgets
        self.owners = owners
        self.accounts = accounts
        self.furtherAccounts = furtherAccounts
        self.planId = planId
        self.api = api
        self.onSave = onSave
        self.onDelete = onDelete
        _e = State(initialValue: initial)
        _amountText = State(initialValue: initial.amount == 0 ? "" : FixAmount.format(initial.amount))
        _contractOpen = State(initialValue: Self.hasContract(initial.contract))
        self.initial = initial
    }

    private let initial: Entry

    private var once: Bool { e.interval == .once }
    private var valid: Bool { !e.name.trimmingCharacters(in: .whitespaces).isEmpty && e.amount > 0 }
    private var what: String { isCost ? (once ? String(localized: "Ausgabe") : String(localized: "Kosten")) : String(localized: "Einkommen") }

    var body: some View {
        Form {
            amountHead
            basics
            assignment
            dates
            Section("Notiz") {
                TextField("Notiz", text: $e.note, axis: .vertical).lineLimit(1...4)
            }
            .listRowBackground(Theme.glass)
            DocumentsSection(documents: $e.documents, suggest: e.name, extract: { id in try await extract(id) })
            contract
            if contractOpen { bankRows }
            if !isNew {
                Section {
                    Button("Löschen", role: .destructive) { confirmDelete = true }
                        .frame(maxWidth: .infinity)
                }
                .listRowBackground(Theme.glass)
            }
        }
        .formGlass()
        .navigationTitle(isNew ? String(localized: "Neu: \(what)") : what)
        .sheetTitle()
        .interactiveDismissDisabled(e != initial)
        .toolbar {
            CancelItem {
                Button("Abbrechen") { if e != initial { confirmDiscard = true } else { dismiss() } }
            }
            SaveItem {
                Button(isNew ? "Hinzufügen" : "Speichern" as LocalizedStringKey) {
                    commitAmount()
                    guard valid else { return }
                    var out = e
                    out.name = e.name.trimmingCharacters(in: .whitespaces)
                    onSave(out)
                    dismiss()
                }
                .disabled(!valid)
            }
        }
        .confirmationDialog("„\(e.name)“ löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Löschen", role: .destructive) {
                onDelete()
                dismiss()
            }
        }
        .confirmationDialog("Änderungen verwerfen?", isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Verwerfen", role: .destructive) { dismiss() }
            Button("Weiter bearbeiten", role: .cancel) {}
        }
        .task(id: e) { await recompute() }
        .alert("Übernehmen fehlgeschlagen", isPresented: Binding(get: { applyError != nil }, set: { if !$0 { applyError = nil } })) {
            Button("OK", role: .cancel) { applyError = nil }
        } message: {
            Text(applyError ?? "")
        }
        .sheet(item: $review) { r in
            FixExtractSheet(review: r) { keys in Task { await applyExtract(r, keys) } }.formSheet()
        }
        .paperlessPreload()
    }

    // ---------- sections ----------

    private var amountHead: some View {
        Section {
            BigAmountField(text: $amountText, autofocus: isNew)
                .focused($amountFocused)
                .onChange(of: amountText) { commitAmount() }
                .onChange(of: amountFocused) { _, f in if !f { amountText = e.amount == 0 ? "" : FixAmount.format(e.amount) } }
                .bareRow()
        }
    }

    private var basics: some View {
        Section {
            TextField("Bezeichnung", text: $e.name, prompt: Text(once ? (isCost ? "z. B. Einkauf, Bargeld" : "z. B. Bonus") : isCost ? "z. B. Miete" : "z. B. Gehalt" as LocalizedStringKey))
                .font(.callout.weight(.semibold))
            Picker("Intervall", selection: $e.interval) {
                ForEach(EngineLabels.intervals, id: \.value) { i in Text(i.label).tag(i.value) }
            }
        } footer: {
            if let monthly {
                let month = MONTHS_LONG[(Int(project.referenceMonth.suffix(2)) ?? 1) - 1]
                Text(monthly == 0
                    ? (once ? "Datum liegt nicht im Stichmonat (\(month))." : "Im Stichmonat (\(month)) nicht aktiv.")
                    : once ? "Zählt im \(month) mit \(Fmt.money(monthly))." : "Entspricht \(Fmt.money(monthly)) pro Monat · \(Fmt.money(monthly * 12)) pro Jahr." as LocalizedStringKey)
                    .foregroundStyle(Theme.muted)
            }
        }
        .listRowBackground(Theme.glass)
    }

    private var assignment: some View {
        Section {
            Picker("Zuordnung", selection: $e.owner) {
                ForEach(owners, id: \.value) { o in Text(verbatim: o.label).tag(o.value) }
                if !owners.contains(where: { $0.value == e.owner }) { Text(verbatim: e.owner).tag(e.owner) }
            }
            if furtherAccounts > 0 || e.account != nil {
                Picker("Läuft über Konto", selection: Binding(
                    get: { e.account.flatMap { $0 == mainAccount ? nil : $0 } ?? "" },
                    set: { e.account = $0.isEmpty ? nil : $0 }
                )) {
                    Text("Hauptkonto (\(accounts.first { $0.value == mainAccount }?.label ?? "–"))").tag("")
                    ForEach(accounts.filter { $0.value != mainAccount }, id: \.value) { a in Text(verbatim: a.label).tag(a.value) }
                    if let acc = e.account, acc != mainAccount, !accounts.contains(where: { $0.value == acc }) { Text(verbatim: acc).tag(acc) }
                }
            }
            if isCost {
                LabeledContent("Kategorie") {
                    HStack(spacing: 8) {
                        TextField("Kategorie", text: $e.category).multilineTextAlignment(.trailing)
                        Menu {
                            ForEach(categories, id: \.self) { c in Button(c) { e.category = c } }
                        } label: {
                            Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(Theme.accent)
                        }
                    }
                }
            }
        } footer: {
            if isCost, let hint = budgetHint { Text(verbatim: hint).foregroundStyle(Theme.muted) }
        }
        .listRowBackground(Theme.glass)
    }

    private var dates: some View {
        Section {
            DatePicker(once ? "Datum" : "Erste Buchung" as LocalizedStringKey, selection: Binding(get: { FixISO.date(e.startDate) }, set: { e.startDate = FixISO.iso($0) }), displayedComponents: .date)
            if !once {
                FixOptionalDate(label: "Ende (optional)", value: $e.endDate, defaultValue: todayISO())
            }
        }
        .listRowBackground(Theme.glass)
    }

    private var budgetHint: String? {
        let cat = e.category.trimmingCharacters(in: .whitespaces).lowercased()
        guard !cat.isEmpty, let b = budgets.first(where: { $0.category.trimmingCharacters(in: .whitespaces).lowercased() == cat }) else { return nil }
        return b.remaining >= 0
            ? String(localized: "Budget „\(b.category)“: noch \(Fmt.money(b.remaining)) von \(Fmt.money(b.budget)) übrig im Stichmonat")
            : String(localized: "Budget „\(b.category)“ ist um \(Fmt.money(-b.remaining)) überschritten")
    }

    // ---------- contract extraction ----------

    private var extractTarget: String { isCost ? "cost" : "income" }

    /// Reads the contract terms of a document (server: OpenAI) and offers them for review;
    /// the mapping onto the entry is native.contractSuggestions / native.applyContract.
    private func extract(_ id: String) async throws {
        struct Body: Encodable, Sendable { let doc: Int; let target: String }
        struct Answer: Decodable, Sendable { let values: [String: JSON] }
        guard let doc = Int(id) else { return }
        let a: Answer = try await api.send("/api/plans/\(planId)/extract", body: Body(doc: doc, target: extractTarget))
        let rows: [FixExtractReview.Row] = try await Engine.shared.call("native.contractSuggestions", [extractTarget, e, a.values])
        review = FixExtractReview(doc: id, values: a.values, rows: rows)
    }

    private func applyExtract(_ r: FixExtractReview, _ keys: [String]) async {
        do {
            e = try await Engine.shared.call("native.applyContract", [extractTarget, e, r.values, keys, r.doc])
            if Self.hasContract(e.contract) { contractOpen = true }
        } catch {
            applyError = error.localizedDescription
        }
    }

    // ---------- contract ----------

    private var contract: some View {
        Section {
            Button {
                withAnimation(.snappy) { contractOpen.toggle() }
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Vertrag & Fristen").font(.callout.weight(.semibold)).foregroundStyle(Theme.text)
                        if let by = contractStatus?.noticeBy {
                            Text("kündbar bis \(Fmt.date(by))").font(.footnote).foregroundStyle(Theme.warn)
                        }
                    }
                    Spacer()
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted)
                        .rotationEffect(.degrees(contractOpen ? 90 : 0))
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            if contractOpen {
                if let status = contractStatus, status.nextEnd != nil || status.noticeBy != nil {
                    if let end = status.nextEnd { LabeledContent("Nächstes Vertragsende", value: Fmt.date(end)) }
                    if let by = status.noticeBy {
                        LabeledContent("Kündigen bis") { Text(Fmt.date(by)).foregroundStyle(Theme.warn).fontWeight(.semibold) }
                    }
                }
                if let summary = e.contract?.summary, !summary.isEmpty {
                    Text(summary).font(.footnote).foregroundStyle(Theme.muted)
                }
                textRow("Vertragsnummer", \.number)
                FixOptionalDate(label: "Vertragsbeginn", value: cDate(\.startDate), defaultValue: e.startDate)
                if isCost {
                    FixOptionalDate(label: "Vertragsende", value: cDate(\.endDate), defaultValue: todayISO())
                    intRow("Mindestlaufzeit (Monate)", \.minTermMonths)
                    LabeledContent("Kündigungsfrist") {
                        HStack(spacing: 6) {
                            TextField("–", text: cInt(\.noticeValue)).keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(maxWidth: 60)
                            Picker("", selection: Binding(
                                get: { e.contract?.noticeUnit ?? .months },
                                set: { u in var c = e.contract ?? Contract(); c.noticeUnit = u; e.contract = c }
                            )) {
                                Text("Tage").tag(NoticeUnit.days)
                                Text("Wochen").tag(NoticeUnit.weeks)
                                Text("Monate").tag(NoticeUnit.months)
                            }
                            .labelsHidden()
                            .fixedSize()
                        }
                    }
                    intRow("Verlängert sich um (Monate)", \.renewalMonths, placeholder: "endet")
                }
                textRow("Gebühren", \.fees)
            }
        } footer: {
            if !contractOpen && !Self.hasContract(e.contract) {
                Text("Laufzeit, Kündigungsfrist und Angaben für den Bankabgleich.").foregroundStyle(Theme.muted)
            }
        }
        .listRowBackground(Theme.glass)
    }

    @ViewBuilder
    private var bankRows: some View {
        Section("Für den Bankabgleich") {
            textRow("Name auf dem Kontoauszug", \.payee)
            textRow("Mandatsreferenz", \.mandateRef)
            textRow("Gläubiger-ID", \.creditorId)
            textRow("IBAN Empfänger", \.iban)
        }
        .listRowBackground(Theme.glass)
        Section("Zusammenfassung") {
            TextField("Zusammenfassung", text: cText(\.summary), axis: .vertical).lineLimit(2...6)
        }
        .listRowBackground(Theme.glass)
    }

    private func textRow(_ label: LocalizedStringKey, _ kp: WritableKeyPath<Contract, String?>) -> some View {
        LabeledContent(label) {
            TextField("–", text: cText(kp)).multilineTextAlignment(.trailing).autocorrectionDisabled().textInputAutocapitalization(.never)
        }
    }

    private func intRow(_ label: LocalizedStringKey, _ kp: WritableKeyPath<Contract, Double?>, placeholder: LocalizedStringKey = "–") -> some View {
        LabeledContent(label) {
            TextField(placeholder, text: cInt(kp)).keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(maxWidth: 90)
        }
    }

    private func cText(_ kp: WritableKeyPath<Contract, String?>) -> Binding<String> {
        Binding(
            get: { e.contract?[keyPath: kp] ?? "" },
            set: { v in
                var c = e.contract ?? Contract()
                c[keyPath: kp] = v.isEmpty ? nil : v
                e.contract = c
            }
        )
    }

    private func cInt(_ kp: WritableKeyPath<Contract, Double?>) -> Binding<String> {
        Binding(
            get: { e.contract?[keyPath: kp].map { String(Int($0)) } ?? "" },
            set: { v in
                var c = e.contract ?? Contract()
                let n = Int(v.filter(\.isNumber))
                c[keyPath: kp] = n.flatMap { $0 > 0 ? Double($0) : nil }
                e.contract = c
            }
        )
    }

    private func cDate(_ kp: WritableKeyPath<Contract, String?>) -> Binding<String?> {
        Binding(
            get: { e.contract?[keyPath: kp] ?? nil },
            set: { v in
                var c = e.contract ?? Contract()
                c[keyPath: kp] = v
                e.contract = c
            }
        )
    }

    /// Whether any contract term is filled in (like hasContract in web/src/contract.ts).
    static func hasContract(_ c: Contract?) -> Bool {
        guard let c else { return false }
        let texts: [String?] = [c.creditorId, c.endDate, c.extraConditions, c.fees, c.fixedRateUntil, c.iban, c.mandateRef, c.number, c.payee, c.prepaymentPenalty, c.startDate, c.summary]
        let nums: [Double?] = [c.effectiveRate, c.extraFreeAmount, c.extraFreePercent, c.minTermMonths, c.noticeValue, c.renewalMonths]
        return texts.contains { !($0 ?? "").isEmpty } || nums.contains { $0 != nil }
    }

    // ---------- engine ----------

    private func commitAmount() {
        if let v = FixAmount.parse(amountText) { e.amount = (v * 100).rounded() / 100 } else if amountText.isEmpty { e.amount = 0 }
    }

    private func recompute() async {
        let engine = Engine.shared
        let ref = project.referenceMonth
        let (y, m) = (Int(ref.prefix(4)) ?? 2026, Int(ref.suffix(2)) ?? 1)
        monthly = try? await engine.call("core.monthlyAmount", [e, y, m], as: Double.self)
        mainAccount = try? await engine.call("util.accountOf", [project, e.owner, String?.none], as: String.self)
        if let c = e.contract {
            contractStatus = try? await engine.call("core.contractStatus", [c, todayISO(), e.amount], as: ContractStatus.self)
        } else {
            contractStatus = nil
        }
    }
}

/// Values read from a document and the rows to review (native.contractSuggestions).
private struct FixExtractReview: Identifiable {
    struct Row: Decodable, Hashable, Sendable {
        let key, label, current, next: String
        let changed: Bool
    }
    let doc: String
    let values: [String: JSON]
    let rows: [Row]
    var id: String { doc }
}

/// "Aus dem Vertrag gelesen": only checked rows are taken over (Review in Documents.tsx).
private struct FixExtractSheet: View {
    let review: FixExtractReview
    let onApply: ([String]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: Set<String>

    init(review: FixExtractReview, onApply: @escaping ([String]) -> Void) {
        self.review = review
        self.onApply = onApply
        _chosen = State(initialValue: Set(review.rows.filter(\.changed).map(\.key)))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if review.rows.isEmpty {
                        Text("Im Dokument wurden keine passenden Angaben gefunden.")
                    }
                    ForEach(review.rows, id: \.key) { r in
                        Toggle(isOn: Binding(get: { chosen.contains(r.key) }, set: { on in if on { chosen.insert(r.key) } else { chosen.remove(r.key) } })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.label).font(.footnote).foregroundStyle(Theme.muted)
                                Text(r.next).font(.callout).foregroundStyle(r.changed ? Theme.text : Theme.muted)
                                if r.changed && r.current != "–" {
                                    Text("bisher \(r.current)").font(.footnote).foregroundStyle(Theme.muted)
                                }
                            }
                        }
                    }
                } footer: {
                    Text("Bitte prüfen – übernommen wird nur, was angehakt ist. Gespeichert wird erst mit „Speichern“ im Eintrag.")
                }
                .listRowBackground(Theme.glass)
            }
            .formGlass()
            .navigationTitle("Aus dem Vertrag gelesen")
            .sheetTitle()
            .toolbar {
                CancelItem { Button("Verwerfen") { dismiss() } }
                SaveItem {
                    Button("\(chosen.count) übernehmen") {
                        onApply(review.rows.map(\.key).filter { chosen.contains($0) })
                        dismiss()
                    }
                    .disabled(chosen.isEmpty)
                }
            }
        }
        .sheetGlass()
    }
}

/// Optional date: "festlegen" until a date is chosen, then a date picker with a remove button
/// (DateInput optional in Fields.tsx).
private struct FixOptionalDate: View {
    let label: LocalizedStringKey
    @Binding var value: String?
    var defaultValue: String

    var body: some View {
        if let v = value {
            HStack {
                DatePicker(label, selection: Binding(get: { FixISO.date(v) }, set: { value = FixISO.iso($0) }), displayedComponents: .date)
                Button { value = nil } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Entfernen")
            }
        } else {
            LabeledContent(label) {
                Button("+ festlegen") { value = defaultValue }.font(.callout).foregroundStyle(Theme.accent).buttonStyle(.plain)
            }
        }
    }
}
