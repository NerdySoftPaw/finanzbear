import Charts
import SwiftUI

/// Sparen: savings accounts per owner with balance today, saving rate, interest and goal,
/// deposits/withdrawals, balance updates, add/edit/delete. Counterpart of web SavingsList.tsx.
struct SparenView: View {
    @Environment(AppModel.self) private var model

    @State private var filter = "all"
    @State private var dialog: SavingsDialog?
    @State private var deleting: Savings?

    var body: some View {
        Group {
            if let store = model.store, let project = store.project, let summary = store.summary {
                content(project, summary)
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Sparen")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let project = model.store?.project {
                ToolbarItem(placement: .primaryAction) {
                    Button("Sparkonto anlegen", systemImage: "plus") {
                        create(project)
                    }
                }
            }
        }
        .savingsDialogs($dialog)
        .confirmationDialog(deleting.map { String(localized: "Sparkonto „\($0.name)“ mit Verlauf löschen?") } ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { s in
            Button("Löschen", role: .destructive) { Task { await deleteSavings(model.store, s.id) } }
        }
    }

    private struct OwnerGroup: Identifiable {
        let id: String
        let label: String
        let accounts: [Savings]
    }

    private func create(_ project: Project) {
        let owner = filter == "all" ? nil : filter
        Task {
            if let s = await newSavings(project, owner: owner) { dialog = .edit(s, isNew: true) }
        }
    }

    @ViewBuilder
    private func content(_ project: Project, _ summary: Summary) -> some View {
        let byId = Dictionary(summary.savings.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let groups: [OwnerGroup] = KS.owners(project).compactMap { o in
            let accs = project.savings.filter { (byId[$0.id]?.owner ?? $0.owner) == o.id && (filter == "all" || filter == o.id) }
            return accs.isEmpty ? nil : OwnerGroup(id: o.id, label: o.label, accounts: accs)
        }
        List {
            if !project.savings.isEmpty {
                Section { hero(project, summary).bareRow() }
            }
            Section {
                PillSwitch(items: [(id: "all", label: String(localized: "Alle"))] + KS.owners(project), selection: $filter)
                    .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            }
            if groups.isEmpty {
                Section {
                    VStack(spacing: 12) {
                        Taler(pose: .piggy, size: 90)
                        Text("Noch keine Sparkonten. Zum Beispiel Notgroschen, Urlaub, Auto – pro Person oder gemeinsam, mit Sparrate und Ziel.")
                            .font(.callout).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                        Button("+ Sparkonto anlegen") { create(project) }
                            .buttonStyle(.primary)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 12)
                    .listRowBackground(Theme.glass)
                }
            }
            ForEach(groups) { g in
                let total = g.accounts.reduce(0) { $0 + (byId[$1.id]?.balanceNow ?? 0) }
                Section {
                    ForEach(g.accounts, id: \.id) { acc in
                        NavigationLink {
                            SavingsDetailView(savingsId: acc.id)
                        } label: {
                            SavingsRow(acc: acc, s: byId[acc.id])
                        }
                        .listRowBackground(Theme.glass)
                        .swipeActions(edge: .leading) {
                            Button("Einzahlen", systemImage: "plus") { dialog = .tx(acc, sign: 1) }.tint(Theme.pos)
                            Button("Auszahlen", systemImage: "minus") { dialog = .tx(acc, sign: -1) }.tint(Theme.warn)
                        }
                        .swipeActions(edge: .trailing) {
                            Button("Löschen", systemImage: "trash", role: .destructive) { deleting = acc }
                            Button("Bearbeiten", systemImage: "pencil") { dialog = .edit(acc, isNew: false) }.tint(Theme.accent)
                        }
                        .contextMenu {
                            Button("Einzahlen", systemImage: "plus") { dialog = .tx(acc, sign: 1) }
                            Button("Auszahlen", systemImage: "minus") { dialog = .tx(acc, sign: -1) }
                            Button("Stand aktualisieren", systemImage: "equal") { dialog = .balance(acc, current: byId[acc.id]?.balanceNow ?? acc.balance) }
                            Button("Bearbeiten", systemImage: "pencil") { dialog = .edit(acc, isNew: false) }
                            Button("Löschen", systemImage: "trash", role: .destructive) { deleting = acc }
                        }
                    }
                } header: {
                    ListHead(g.label, Fmt.money(total))
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }

    private func hero(_ project: Project, _ s: Summary) -> some View {
        let total = s.savings.reduce(0) { $0 + $1.balanceNow }
        let n = project.savings.count
        return HeroHead(label: String(localized: "Erspartes gesamt"), value: total, sub: String(localized: "\(Fmt.money(s.totalSavings)) pro Monat auf \(n) Sparkonten"))
    }
}

private enum SavingsColor {
    static let tone = Color(hex: 0x80E5F7)
}

// MARK: - helpers

@MainActor
private func saveSavings(_ store: PlanStore?, _ s: Savings) async {
    guard let store, var p = store.project else { return }
    if let i = p.savings.firstIndex(where: { $0.id == s.id }) { p.savings[i] = s } else { p.savings.append(s) }
    await store.update(p)
}

@MainActor
private func deleteSavings(_ store: PlanStore?, _ id: String) async {
    guard let store, var p = store.project else { return }
    p.savings.removeAll { $0.id == id }
    await store.update(p)
}

/// A new savings account with the defaults of native.newSavings.
private func newSavings(_ p: Project, owner: String?) async -> Savings? {
    try? await Engine.shared.call("native.newSavings", [p, owner, todayISO()])
}

private func rateLine(_ acc: Savings) -> String {
    var t = acc.rate > 0 ? "\(Fmt.money(acc.rate)) \(acc.interval == .once ? String(localized: "einmalig") : KS.intervalLabel(acc.interval))" : String(localized: "keine Sparrate")
    if let e = acc.endDate { t += " " + String(localized: "bis \(Fmt.date(e))") }
    if let i = acc.interestRate, i > 0 { t += " · " + String(localized: "\(KS.number(i)) % Zinsen") }
    return t
}

private enum SavingsDialog: Identifiable {
    case edit(Savings, isNew: Bool)
    case tx(Savings, sign: Double)
    case balance(Savings, current: Double)

    var id: String {
        switch self {
        case .edit(let s, _): "edit:\(s.id)"
        case .tx(let s, let sign): "tx:\(s.id):\(sign)"
        case .balance(let s, _): "balance:\(s.id)"
        }
    }
}

private extension View {
    func savingsDialogs(_ dialog: Binding<SavingsDialog?>) -> some View {
        sheet(item: dialog) { d in
            switch d {
            case .edit(let s, let isNew): SavingsEditor(initial: s, isNew: isNew)
            case .tx(let s, let sign): TxSheet(savingsId: s.id, name: s.name, sign: sign)
            case .balance(let s, let current): BalanceSheet(savingsId: s.id, name: s.name, current: current)
            }
        }
    }
}

// MARK: - row

private struct SavingsRow: View {
    let acc: Savings
    let s: SavingsSummary?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(acc.name).font(.callout.weight(.semibold)).lineLimit(1)
                        DocCount(docs: acc.documents)
                    }
                    Text(rateLine(acc)).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Money(value: s?.balanceNow ?? acc.balance, font: .callout.weight(.semibold).monospacedDigit())
                    Text("Stand heute").font(.caption2).foregroundStyle(Theme.muted)
                }
            }
            if let g = s?.goal { GoalView(g: g, compact: true) }
        }
        .padding(.vertical, 4)
    }
}

private struct GoalView: View {
    let g: GoalInfo
    var compact = false

    var body: some View {
        let status = g.reached ? String(localized: "Ziel erreicht!") : g.reachedOn.map { String(localized: "voraussichtlich erreicht am \(Fmt.date($0))") } ?? String(localized: "mit der aktuellen Sparrate nicht erreichbar")
        let color: Color = g.onTrack == false ? Theme.warn : g.reached ? Theme.pos : SavingsColor.tone
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(g.goalDate.map { String(localized: "Ziel \(Fmt.money(g.target)) bis \(Fmt.date($0))") } ?? String(localized: "Ziel \(Fmt.money(g.target))")).font(.footnote)
                Spacer()
                if g.reached && !compact { Taler(pose: .celebrate, size: 32) }
                Text("\(Int((g.progress * 100).rounded())) %").font(.footnote.monospacedDigit().weight(.semibold))
            }
            KSProgress(value: g.progress, color: color)
            Text("\(status)\(g.onTrack == false ? g.neededPerMonth.map { " – " + String(localized: "nötig: \(Fmt.money($0)) pro Monat") } ?? "" : "")")
                .font(.footnote).foregroundStyle(g.onTrack == false ? Theme.neg : Theme.muted)
        }
    }
}

// MARK: - detail

private struct SavingsDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let savingsId: String

    @State private var dialog: SavingsDialog?
    @State private var confirmDelete = false
    @State private var forecast: [ForecastPoint_] = []

    struct ForecastPoint_: Hashable {
        let date: Date
        let balance: Double
    }

    var body: some View {
        Group {
            if let store = model.store, let project = store.project, let acc = project.savings.first(where: { $0.id == savingsId }) {
                content(store, acc, store.summary?.savings.first { $0.id == savingsId }, store.summary?.planYear)
                    .task(id: "\(store.revision)") { await loadForecast(acc) }
            } else if model.store?.project == nil {
                ProgressView()
            } else {
                ContentUnavailableView("Nicht mehr vorhanden", systemImage: "banknote")
            }
        }
        .pageBackground()
        .navigationBarTitleDisplayMode(.inline)
        .savingsDialogs($dialog)
    }

    @ViewBuilder
    private func content(_ store: PlanStore, _ acc: Savings, _ s: SavingsSummary?, _ planYear: Double?) -> some View {
        let txs = acc.transactions.sorted { $0.value.date > $1.value.date }
        let now = s?.balanceNow ?? acc.balance
        List {
            Section {
                VStack(alignment: .leading, spacing: 12) {
                    HeroHead(label: String(localized: "Stand heute"), value: now, sub: rateLine(acc))
                    Grid(horizontalSpacing: 8, verticalSpacing: 8) {
                        GridRow {
                            KSKeyValue(label: "Im Stichmonat", value: Fmt.money(s?.refMonthSaving ?? 0))
                            KSKeyValue(label: "Ende \(planYear.map { String(Int($0)) } ?? "")", value: Fmt.money(s?.balanceYearEnd ?? 0))
                        }
                    }
                    if let g = s?.goal { GoalView(g: g) }
                    HStack(spacing: 8) {
                        Button { dialog = .tx(acc, sign: 1) } label: { Text("Einzahlen").lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity) }
                            .buttonStyle(.soft)
                        Button { dialog = .tx(acc, sign: -1) } label: { Text("Auszahlen").lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity) }
                            .buttonStyle(.soft)
                        Button { dialog = .balance(acc, current: now) } label: { Text("Stand").frame(maxWidth: .infinity) }
                            .buttonStyle(.soft)
                    }
                }
                .bareRow()
            }
            if forecast.count > 1 {
                Section("Entwicklung (Prognose)") {
                    Chart {
                        ForEach(forecast, id: \.self) { p in
                            AreaMark(x: .value("Monat", p.date), y: .value("Stand", p.balance))
                                .foregroundStyle(LinearGradient(colors: [SavingsColor.tone.opacity(0.35), SavingsColor.tone.opacity(0.02)], startPoint: .top, endPoint: .bottom))
                            LineMark(x: .value("Monat", p.date), y: .value("Stand", p.balance)).foregroundStyle(SavingsColor.tone)
                        }
                        if let goal = acc.goalAmount {
                            RuleMark(y: .value("Ziel", goal)).foregroundStyle(Theme.pos).lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
                                .annotation(position: .top, alignment: .leading) { Text("Ziel").font(.caption2).foregroundStyle(Theme.pos) }
                        }
                    }
                    .chartYAxis { AxisMarks { v in AxisGridLine(); AxisValueLabel { if let d = v.as(Double.self) { Text(KS.axisMoney(d)) } } } }
                    .frame(height: 170)
                    .padding(.vertical, 6)
                }
                .listRowBackground(Theme.glass)
            }
            Section {
                HStack {
                    Text(Fmt.date(acc.balanceDate)).font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted)
                    Text("Stand eingetragen").font(.callout).foregroundStyle(Theme.muted)
                    Spacer()
                    Money(value: acc.balance, font: .callout.monospacedDigit())
                }
                if txs.isEmpty {
                    Text("Noch keine Ein- oder Auszahlungen.").font(.footnote).foregroundStyle(Theme.muted)
                }
                ForEach(txs, id: \.key) { id, t in
                    let before = t.date < acc.balanceDate
                    HStack {
                        Text(Fmt.date(t.date)).font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted)
                        Text(t.note.isEmpty ? (t.amount >= 0 ? String(localized: "Einzahlung") : String(localized: "Auszahlung")) : t.note).font(.callout).lineLimit(1)
                        Spacer()
                        Text("\(t.amount > 0 ? "+" : "")\(t.amount < 0 ? "−\(Fmt.money(-t.amount))" : Fmt.money(t.amount))")
                            .font(.callout.monospacedDigit()).foregroundStyle(t.amount < 0 ? Theme.neg : Theme.pos)
                    }
                    .opacity(before ? 0.5 : 1)
                    .accessibilityHint(before ? "Vor dem eingetragenen Stand – schon enthalten" : "" as LocalizedStringKey)
                    .swipeActions(edge: .trailing) {
                        Button("Buchung löschen", systemImage: "trash", role: .destructive) {
                            var a = acc
                            a.transactions.removeValue(forKey: id)
                            Task { await saveSavings(model.store, a) }
                        }
                    }
                }
            } header: {
                Text("Verlauf (\(txs.count))")
            } footer: {
                if txs.contains(where: { $0.value.date < acc.balanceDate }) {
                    Text("Ausgegraut: vor dem eingetragenen Stand – schon enthalten.")
                }
            }
            .listRowBackground(Theme.glass)
            KSContractFacts(contract: acc.contract, status: store.summary?.contracts[acc.id])
            if !acc.note.isEmpty {
                Section("Notiz") { Text(acc.note).font(.callout) }.listRowBackground(Theme.glass)
            }
            Section {
                Button("Bearbeiten", systemImage: "pencil") { dialog = .edit(acc, isNew: false) }
                Button("Löschen", systemImage: "trash", role: .destructive) { confirmDelete = true }
            }
            .listRowBackground(Theme.glass)
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .navigationTitle(acc.name)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("Einzahlen", systemImage: "plus") { dialog = .tx(acc, sign: 1) }
                    Button("Auszahlen", systemImage: "minus") { dialog = .tx(acc, sign: -1) }
                    Button("Stand aktualisieren", systemImage: "equal") { dialog = .balance(acc, current: now) }
                    Divider()
                    Button("Bearbeiten", systemImage: "pencil") { dialog = .edit(acc, isNew: false) }
                    Button("Löschen", systemImage: "trash", role: .destructive) { confirmDelete = true }
                } label: {
                    Image(systemName: "ellipsis")
                }
            }
        }
        .confirmationDialog("Sparkonto „\(acc.name)“ mit Verlauf löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Löschen", role: .destructive) {
                Task {
                    await deleteSavings(model.store, acc.id)
                    dismiss()
                }
            }
        }
    }

    /// Balance at the first of the next 24 months (or until the goal date) via core.balanceAt.
    private func loadForecast(_ acc: Savings) async {
        let today = todayISO()
        var months = 24
        if let g = acc.goalDate, g > today {
            months = max(12, min(120, KS.monthsBetween(today, g) + 2))
        }
        var out: [ForecastPoint_] = []
        var d = today
        for i in 0...months {
            if i > 0 { d = KS.nextMonthFirst(d) }
            if let b: Double = try? await Engine.shared.call("core.balanceAt", [acc, d]) { out.append(.init(date: KS.date(d), balance: b)) }
        }
        forecast = out
    }
}

// MARK: - sheets

private struct SavingsEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let isNew: Bool
    @State private var s: Savings
    @State private var accounts = KSAccounts()

    init(initial: Savings, isNew: Bool) {
        self.isNew = isNew
        _s = State(initialValue: initial)
    }

    var body: some View {
        NavigationStack {
            if let project = model.store?.project {
                Form {
                    Section {
                        TextField("Name (z. B. Notgroschen, Urlaub, Auto)", text: $s.name)
                        KSOwnerPicker(project: project, owner: $s.owner)
                        KSAccountPicker(accounts: accounts, account: $s.account, label: "Sparrate geht ab von")
                        KSAmountField("Aktueller Stand", amount: $s.balance)
                        KSDateField("Stand am (morgens)", required: $s.balanceDate)
                        KSAmountField("Zinsen % p. a. (optional)", value: Binding(get: { (s.interestRate ?? 0) > 0 ? s.interestRate : nil }, set: { s.interestRate = ($0 ?? 0) > 0 ? $0 : 0 }))
                    }
                    .listRowBackground(Theme.glass)
                    Section("Sparrate") {
                        KSAmountField("Betrag (leer = keine)", amount: $s.rate, placeholder: "")
                        Picker("Intervall", selection: $s.interval) {
                            ForEach(KS.intervals, id: \.value) { Text($0.label).tag($0.value) }
                        }
                        KSDateField(s.interval == .once ? "Am" : "Erste Buchung", required: $s.startDate)
                        if s.interval != .once {
                            KSDateField("Ende (optional)", iso: $s.endDate)
                        }
                    }
                    .listRowBackground(Theme.glass)
                    Section("Sparziel (optional)") {
                        KSAmountField("Zielbetrag", value: Binding(get: { s.goalAmount }, set: { s.goalAmount = ($0 ?? 0) > 0 ? $0 : nil }))
                        KSDateField("Bis wann", iso: $s.goalDate)
                    }
                    .listRowBackground(Theme.glass)
                    Section {
                        TextField("Notiz", text: $s.note, axis: .vertical)
                    }
                    .listRowBackground(Theme.glass)
                    DocumentsSection(documents: $s.documents, suggest: s.name)
                    KSContractSection(contract: $s.contract, kind: .saving, status: model.store?.summary?.contracts[s.id])
                }
                .ksForm()
                .paperlessPreload()
                .navigationTitle(isNew ? "Sparkonto anlegen" : "Sparkonto bearbeiten" as LocalizedStringKey)
                .sheetTitle()
                .toolbar {
                    CancelItem { Button("Abbrechen") { dismiss() } }
                    SaveItem {
                        Button(isNew ? "Anlegen" : "Speichern" as LocalizedStringKey) {
                            var out = s
                            out.name = s.name.trimmingCharacters(in: .whitespaces)
                            Task {
                                await saveSavings(model.store, out)
                                dismiss()
                            }
                        }
                        .disabled(s.name.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
                .task(id: s.owner) { accounts = await KSAccounts.load(project, owner: s.owner) }
            }
        }
        .sheetGlass()
    }
}

private struct TxSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let savingsId: String
    let name: String
    let sign: Double

    @State private var amount: Double = 0
    @State private var date = todayISO()
    @State private var note = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    KSAmountField("Betrag", amount: $amount, big: true)
                }
                Section {
                    KSDateField("Datum", required: $date)
                    TextField(sign > 0 ? "Notiz, z. B. Bonus, Rückzahlung" : "Notiz, z. B. Reparatur, Urlaub" as LocalizedStringKey, text: $note)
                } footer: {
                    Text(sign > 0 ? "Zählt im Monat der Buchung wie eine Ausgabe im Budget." : "Zählt im Monat der Buchung wie eine Einnahme im Budget." as LocalizedStringKey)
                }
                .listRowBackground(Theme.glass)
            }
            .ksForm()
            .navigationTitle(sign > 0 ? "Einzahlen" : "Auszahlen" as LocalizedStringKey)
            .sheetTitle()
            .toolbar {
                CancelItem { Button("Abbrechen") { dismiss() } }
                SaveItem {
                    Button(sign > 0 ? "Einzahlen" : "Auszahlen" as LocalizedStringKey) {
                        guard var acc = model.store?.project?.savings.first(where: { $0.id == savingsId }) else { return }
                        acc.transactions[KS.newId()] = SavingsTx(amount: sign * amount, date: date, note: note.trimmingCharacters(in: .whitespaces))
                        Task {
                            await saveSavings(model.store, acc)
                            dismiss()
                        }
                    }
                    .disabled(amount <= 0)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .sheetGlass()
    }
}

private struct BalanceSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let savingsId: String
    let name: String
    @State private var balance: Double
    @State private var date = todayISO()

    init(savingsId: String, name: String, current: Double) {
        self.savingsId = savingsId
        self.name = name
        _balance = State(initialValue: current)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    KSAmountField("Kontostand", amount: $balance, big: true)
                }
                Section {
                    KSDateField("am", required: $date)
                } footer: {
                    Text("Trag den Stand laut Bank ein – so wie er am Morgen des Datums war. Ältere Buchungen gelten damit als enthalten, alles ab diesem Tag (auch Sparrate und Zinsen) kommt dazu.")
                }
                .listRowBackground(Theme.glass)
            }
            .ksForm()
            .navigationTitle("Kontostand")
            .sheetTitle()
            .toolbar {
                CancelItem { Button("Abbrechen") { dismiss() } }
                SaveItem {
                    Button("Übernehmen") {
                        guard var acc = model.store?.project?.savings.first(where: { $0.id == savingsId }) else { return }
                        acc.balance = balance
                        acc.balanceDate = date
                        Task {
                            await saveSavings(model.store, acc)
                            dismiss()
                        }
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .sheetGlass()
    }
}
