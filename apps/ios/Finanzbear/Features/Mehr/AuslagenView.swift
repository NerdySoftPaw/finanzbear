import SwiftUI

/// Auslagen: who paid what for whom, the open balance per person and the settling transfers.
/// Counterpart of web/src/components/Expenses.tsx – all numbers come from the engine
/// (`summary.ledger`, `core.expenseWeights`, `core.settle`).
struct AuslagenView: View {
    @Environment(AppModel.self) private var model

    @State private var editing: AXEditing?
    @State private var showSettled = false
    @State private var confirmSettle = false
    @State private var deleting: Expense?

    var body: some View {
        Group {
            if let store = model.store, let project = store.project {
                if project.persons.count < 2 {
                    ContentUnavailableView("Auslagen", systemImage: "person.2", description: Text("Auslagen brauchen mindestens zwei Personen."))
                } else {
                    content(store, project, store.summary)
                }
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Auslagen")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let store = model.store, let project = store.project, project.persons.count >= 2 {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        editing = AXEditing(expense: newExpense(project, store.myPersonId), isNew: true)
                    } label: {
                        Label("Auslage erfassen", systemImage: "plus")
                    }
                }
            }
        }
        .sheet(item: $editing) { e in
            if let store = model.store, let project = store.project {
                AXExpenseSheet(project: project, initial: e.expense, isNew: e.isNew) { saved in
                    Task { await save(store, saved) }
                } onDelete: { removed in
                    Task { await delete(store, removed) }
                }
                .formSheet()
            }
        }
    }

    // ---------- layout ----------

    @ViewBuilder
    private func content(_ store: PlanStore, _ project: Project, _ summary: Summary?) -> some View {
        let open = project.expenses.filter { $0.settledOn == nil }.sorted { $0.date > $1.date }
        let settled = project.expenses.filter { $0.settledOn != nil }.sorted { $0.date > $1.date }
        let settledDates = Array(Set(settled.compactMap(\.settledOn))).sorted(by: >)
        List {
            Section {
                Text("Wer hat was für wen ausgelegt? Wird nicht als Kosten gezählt – nur für den Ausgleich untereinander.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
                if let summary {
                    hero(summary.ledger)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }
            }

            if let summary, summary.ledger.openCount > 0, summary.ledger.balances.count > 0 {
                Section {
                    ForEach(summary.ledger.balances, id: \.person) { b in
                        HStack(spacing: 12) {
                            avatar(project, b.person, b.name)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(b.name).font(.subheadline.weight(.semibold))
                                Text("bezahlt \(Fmt.money(b.paid)) · Anteil \(Fmt.money(b.share))").font(.caption).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            VStack(alignment: .trailing, spacing: 2) {
                                Money(value: b.net, colored: abs(b.net) >= 0.005, font: .subheadline.monospacedDigit().weight(.semibold))
                                Text(b.net > 0.005 ? String(localized: "bekommt") : b.net < -0.005 ? String(localized: "schuldet") : String(localized: "ausgeglichen")).font(.caption).foregroundStyle(Theme.muted)
                            }
                        }
                        .listRowBackground(Theme.surface)
                    }
                } header: {
                    groupHead("Saldo pro Person", trailing: nil)
                }
            }

            if !open.isEmpty {
                Section {
                    ForEach(open, id: \.id) { e in
                        Button { editing = AXEditing(expense: e, isNew: false) } label: { openRow(project, summary, e) }
                            .buttonStyle(.plain)
                            .listRowBackground(Theme.surface)
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) { deleting = e } label: { Label("Löschen", systemImage: "trash") }
                            }
                            .swipeActions(edge: .leading) {
                                Button {
                                    var x = e
                                    x.settledOn = todayISO()
                                    Task { await save(store, x) }
                                } label: { Label("Ausgeglichen", systemImage: "checkmark") }
                                    .tint(Theme.pos)
                            }
                    }
                } header: {
                    groupHead("Offen", trailing: Fmt.money(open.reduce(0) { $0 + $1.amount }))
                }
            } else if summary == nil || summary!.ledger.openCount == 0 {
                Section {
                    Button {
                        editing = AXEditing(expense: newExpense(project, store.myPersonId), isNew: true)
                    } label: {
                        Label("Auslage erfassen", systemImage: "plus.circle.fill").font(.subheadline.weight(.semibold))
                    }
                    .listRowBackground(Theme.surface)
                }
            }

            if !settled.isEmpty {
                Section {
                    Button {
                        withAnimation(.snappy) { showSettled.toggle() }
                    } label: {
                        HStack {
                            Text("Bereits ausgeglichen (\(settled.count))").font(.subheadline.weight(.semibold))
                            Spacer()
                            Image(systemName: "chevron.right").rotationEffect(.degrees(showSettled ? 90 : 0)).foregroundStyle(Theme.muted)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.accent)
                    .listRowBackground(Theme.surface)
                }
                if showSettled {
                    ForEach(settledDates, id: \.self) { date in
                        Section {
                            ForEach(settled.filter { $0.settledOn == date }, id: \.id) { e in
                                Button { editing = AXEditing(expense: e, isNew: false) } label: { settledRow(project, e) }
                                    .buttonStyle(.plain)
                                    .listRowBackground(Theme.surface)
                                    .swipeActions(edge: .trailing) {
                                        Button(role: .destructive) { deleting = e } label: { Label("Löschen", systemImage: "trash") }
                                    }
                                    .swipeActions(edge: .leading) {
                                        Button {
                                            var x = e
                                            x.settledOn = nil
                                            Task { await save(store, x) }
                                        } label: { Label("Wieder öffnen", systemImage: "arrow.uturn.backward") }
                                            .tint(Theme.accent)
                                    }
                            }
                        } header: {
                            groupHead("Ausgeglichen am \(Fmt.date(date))", trailing: nil)
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .alert("Als ausgeglichen markieren?", isPresented: $confirmSettle) {
            Button("Abbrechen", role: .cancel) {}
            Button("Ausgeglichen") { Task { await settleAll(store) } }
        } message: {
            Text(summary?.ledger.transfers.map { "\($0.fromName) → \($0.toName): \(Fmt.money($0.amount))" }.joined(separator: "\n") ?? "")
        }
        .alert(deleteTitle, isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            Button("Abbrechen", role: .cancel) { deleting = nil }
            Button("Löschen", role: .destructive) {
                if let e = deleting { Task { await delete(store, e) } }
                deleting = nil
            }
        }
    }

    private var deleteTitle: String {
        guard let e = deleting else { return "" }
        return String(localized: "Auslage „\(e.description.isEmpty ? Fmt.money(e.amount) : e.description)“ löschen?")
    }

    private func groupHead(_ title: LocalizedStringKey, trailing: String?) -> some View {
        HStack {
            Text(title).textCase(.uppercase).font(.caption.weight(.bold)).tracking(1.1).foregroundStyle(Theme.muted)
            Spacer()
            if let trailing { Text(trailing).font(.subheadline.monospacedDigit().weight(.semibold)).foregroundStyle(Theme.text) }
        }
    }

    // ---------- hero: open balance ----------

    @ViewBuilder
    private func hero(_ l: LedgerSummary) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("OFFENER AUSGLEICH").font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(Theme.accent)
            if l.openCount == 0 {
                HStack(spacing: 14) {
                    Taler(pose: .celebrate, size: 64)
                    Text("Alles ausgeglichen – keine offenen Auslagen.").font(.subheadline).foregroundStyle(Theme.muted)
                }
            } else {
                if l.transfers.isEmpty {
                    Text("Die offenen Auslagen gleichen sich bereits aus.").font(.subheadline)
                } else {
                    ForEach(l.transfers, id: \.self) { t in
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text("\(Text(t.fromName).bold()) \(Text("schuldet").foregroundStyle(Theme.muted)) \(Text(t.toName).bold())")
                                .font(.title3)
                            Spacer(minLength: 4)
                            Text(Fmt.money(t.amount)).font(.title3.monospacedDigit().weight(.heavy))
                        }
                    }
                }
                let n = Int(l.openCount)
                Text("\(n) offene Auslagen · zusammen \(Fmt.money(l.openTotal))")
                    .font(.footnote).foregroundStyle(Theme.muted)
                Button {
                    confirmSettle = true
                } label: {
                    Label("Ausgeglichen", systemImage: "checkmark").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(.black)
                .padding(.top, 2)
            }
        }
        .card(padding: 20)
        .background(
            LinearGradient(colors: [Theme.accent.opacity(0.10), Theme.red.opacity(0.06)], startPoint: .topLeading, endPoint: .bottomTrailing)
                .clipShape(.rect(cornerRadius: 18))
        )
    }

    // ---------- rows ----------

    private func personColor(_ project: Project, _ id: String) -> Color {
        switch project.persons.firstIndex(where: { $0.id == id }) {
        case 0: Theme.accent
        case 1: Theme.warn
        default: Theme.pos
        }
    }

    private func name(_ project: Project, _ id: String) -> String {
        project.persons.first { $0.id == id }?.name ?? "?"
    }

    private func avatar(_ project: Project, _ id: String, _ name: String) -> some View {
        let color = personColor(project, id)
        return Text(String(name.prefix(1)))
            .font(.headline)
            .foregroundStyle(color)
            .frame(width: 40, height: 40)
            .background(color.opacity(0.15), in: .circle)
    }

    private func openRow(_ project: Project, _ summary: Summary?, _ e: Expense) -> some View {
        HStack(spacing: 12) {
            avatar(project, e.paidBy, name(project, e.paidBy))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Text(e.description.isEmpty ? "–" : e.description).font(.subheadline.weight(.semibold)).lineLimit(2)
                    DocCount(docs: e.documents)
                }
                Text("\(name(project, e.paidBy)) · \(AXSplit.label(e.split)) · \(Fmt.date(e.date))").font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 3) {
                Text(Fmt.money(e.amount)).font(.subheadline.monospacedDigit().weight(.bold))
                if let shares = summary?.ledger.shares[e.id] {
                    Text(project.persons.map { "\($0.name.prefix(1)) \(Fmt.money(shares[$0.id] ?? 0))" }.joined(separator: " · "))
                        .font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted)
                }
            }
        }
        .padding(.vertical, 2)
        .contentShape(.rect)
    }

    private func settledRow(_ project: Project, _ e: Expense) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(e.description.isEmpty ? "–" : e.description).font(.subheadline)
                    DocCount(docs: e.documents)
                }
                Text("\(Fmt.date(e.date)) · \(name(project, e.paidBy))").font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer()
            Text(Fmt.money(e.amount)).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
        }
        .contentShape(.rect)
    }

    // ---------- edits ----------

    private func newExpense(_ project: Project, _ me: String?) -> Expense {
        let payer = me.flatMap { id in project.persons.contains { $0.id == id } ? id : nil } ?? project.persons.first?.id ?? ""
        return Expense(amount: 0, date: todayISO(), description: "", id: UUID().uuidString.lowercased(), paidBy: payer, settledOn: nil, shares: [:], split: .income)
    }

    private func save(_ store: PlanStore, _ e: Expense) async {
        guard var p = store.project else { return }
        if let i = p.expenses.firstIndex(where: { $0.id == e.id }) { p.expenses[i] = e } else { p.expenses.append(e) }
        await store.update(p)
    }

    private func delete(_ store: PlanStore, _ e: Expense) async {
        guard var p = store.project else { return }
        p.expenses.removeAll { $0.id == e.id }
        await store.update(p)
    }

    private func settleAll(_ store: PlanStore) async {
        guard let p = store.project else { return }
        if let next: Project = try? await Engine.shared.call("core.settle", [p, todayISO()]) {
            await store.update(next)
        }
    }
}

private struct AXEditing: Identifiable {
    let expense: Expense
    let isNew: Bool
    var id: String { expense.id }
}

private enum AXSplit {
    static var all: [(Split, String)] {
        [(.income, String(localized: "nach Einkommen")), (.equal, String(localized: "zu gleichen Teilen")), (.custom, String(localized: "individuell (%)"))]
    }
    static func label(_ s: Split) -> String { all.first { $0.0 == s }?.1 ?? s.rawValue }
}

// ---------- dialog ----------

private struct AXExpenseSheet: View {
    let project: Project
    let isNew: Bool
    let onSave: (Expense) -> Void
    let onDelete: (Expense) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var e: Expense
    @State private var amountText: String
    @State private var shareTexts: [String: String]
    @State private var preview: [String: Double] = [:]
    @State private var confirmDelete = false
    @FocusState private var focus: Bool

    init(project: Project, initial: Expense, isNew: Bool, onSave: @escaping (Expense) -> Void, onDelete: @escaping (Expense) -> Void) {
        self.project = project
        self.isNew = isNew
        self.onSave = onSave
        self.onDelete = onDelete
        _e = State(initialValue: initial)
        _amountText = State(initialValue: initial.amount > 0 ? AXNum.format(initial.amount) : "")
        _shareTexts = State(initialValue: initial.shares.mapValues { AXNum.plain($0) })
    }

    private var customTotal: Double { project.persons.reduce(0) { $0 + (e.shares[$1.id] ?? 0) } }
    private var valid: Bool { e.amount > 0 && !e.paidBy.isEmpty && (e.split != .custom || customTotal > 0) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        Text("Betrag")
                        Spacer()
                        TextField(AXNum.format(0), text: $amountText)
                            .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                            .font(.body.monospacedDigit())
                            .focused($focus)
                            .onChange(of: amountText) { _, v in e.amount = AXNum.parse(v) ?? 0 }
                        Text("€").foregroundStyle(Theme.muted)
                    }
                    DatePicker("Datum", selection: AXNum.dateBinding($e.date), displayedComponents: .date)
                    TextField("Wofür – z. B. Wocheneinkauf", text: $e.description)
                }
                Section {
                    Picker("Bezahlt von", selection: $e.paidBy) {
                        ForEach(project.persons, id: \.id) { Text($0.name).tag($0.id) }
                    }
                    Picker("Aufteilen", selection: $e.split) {
                        ForEach(AXSplit.all, id: \.0) { Text($0.1).tag($0.0) }
                    }
                    if e.split == .custom {
                        ForEach(project.persons, id: \.id) { p in
                            HStack {
                                Text("\(p.name) (%)")
                                Spacer()
                                TextField("0", text: Binding(get: { shareTexts[p.id] ?? "" }, set: { v in
                                    shareTexts[p.id] = v
                                    let n = AXNum.parse(v) ?? 0
                                    e.shares[p.id] = n > 0 ? n : 0
                                }))
                                .keyboardType(.decimalPad).multilineTextAlignment(.trailing).frame(maxWidth: 100)
                            }
                        }
                    }
                } footer: {
                    VStack(alignment: .leading, spacing: 4) {
                        if e.split == .custom, customTotal > 0, abs(customTotal - 100) > 0.01 {
                            Text("Summe \(AXNum.plain(customTotal)) % – wird anteilig umgerechnet.")
                        }
                        if e.amount > 0, !preview.isEmpty {
                            Text(project.persons.map { "\($0.name) \(Fmt.money(preview[$0.id] ?? 0))" }.joined(separator: " · "))
                                .monospacedDigit()
                        }
                    }
                }
                DocumentsSection(documents: $e.documents, suggest: e.description.isEmpty ? String(localized: "Auslage") : e.description, header: String(localized: "Belege"))
                if !isNew, let settled = e.settledOn {
                    Section {
                        Text("Ausgeglichen am \(Fmt.date(settled)).").foregroundStyle(Theme.muted)
                        Button("wieder öffnen") { e.settledOn = nil }
                    }
                }
                if !isNew {
                    Section {
                        Button("Auslage löschen", role: .destructive) { confirmDelete = true }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(isNew ? String(localized: "Auslage erfassen") : String(localized: "Auslage bearbeiten"))
            .paperlessPreload()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Speichern") {
                        onSave(e)
                        dismiss()
                    }
                    .disabled(!valid)
                }
            }
            .task(id: e) { await computePreview() }
            .onAppear { if isNew { focus = true } }
            .alert("Auslage „\(e.description.isEmpty ? Fmt.money(e.amount) : e.description)“ löschen?", isPresented: $confirmDelete) {
                Button("Abbrechen", role: .cancel) {}
                Button("Löschen", role: .destructive) {
                    onDelete(e)
                    dismiss()
                }
            }
        }
        .presentationDetents([.large])
    }

    /// Who carries how much of this expense – `core.expenseWeights` (same rule as the ledger).
    private func computePreview() async {
        guard e.amount > 0 else { preview = [:]; return }
        guard let w: [[JSON]] = try? await Engine.shared.call("core.expenseWeights", [project, e]) else { return }
        var out: [String: Double] = [:]
        for pair in w {
            if pair.count == 2, let id = pair[0].string, let f = pair[1].number { out[id] = (f * e.amount * 100).rounded() / 100 }
        }
        preview = out
    }
}

/// Number input helpers in the device's region (UI only).
private enum AXNum {
    private static let fmt: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale.current
        f.minimumFractionDigits = 2
        f.maximumFractionDigits = 2
        f.usesGroupingSeparator = false
        return f
    }()

    static func format(_ v: Double) -> String { fmt.string(from: NSNumber(value: v)) ?? "\(v)" }
    static func plain(_ v: Double) -> String {
        v == v.rounded() ? String(Int(v)) : String(v).replacingOccurrences(of: ".", with: Locale.current.decimalSeparator ?? ",")
    }

    /// Comma-decimal regions: "1.234,56", "1234,56", "3.000" and "1234.56" (like util.parseAmount).
    /// Point-decimal regions: "1,234.56", "1234.56", "3,000" and "1234,56".
    static func parse(_ s: String) -> Double? {
        let t = s.replacingOccurrences(of: " ", with: "").replacingOccurrences(of: "\u{00A0}", with: "")
            .replacingOccurrences(of: "\u{202F}", with: "").replacingOccurrences(of: "€", with: "")
        guard !t.isEmpty else { return nil }
        let normalized: String
        if (Locale.current.decimalSeparator ?? ",") == "," {
            if t.contains(",") {
                normalized = t.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
            } else if t.range(of: #"^-?\d{1,3}(\.\d{3})+$"#, options: .regularExpression) != nil {
                normalized = t.replacingOccurrences(of: ".", with: "")
            } else {
                normalized = t
            }
        } else {
            if t.contains(".") {
                normalized = t.replacingOccurrences(of: ",", with: "")
            } else if t.range(of: #"^-?\d{1,3}(,\d{3})+$"#, options: .regularExpression) != nil {
                normalized = t.replacingOccurrences(of: ",", with: "")
            } else {
                normalized = t.replacingOccurrences(of: ",", with: ".")
            }
        }
        return Double(normalized)
    }

    static func dateBinding(_ iso: Binding<String>) -> Binding<Date> {
        Binding(
            get: {
                let p = iso.wrappedValue.prefix(10).split(separator: "-").compactMap { Int($0) }
                guard p.count == 3 else { return Date() }
                return Calendar.current.date(from: DateComponents(year: p[0], month: p[1], day: p[2])) ?? Date()
            },
            set: { iso.wrappedValue = todayISO($0) }
        )
    }
}
