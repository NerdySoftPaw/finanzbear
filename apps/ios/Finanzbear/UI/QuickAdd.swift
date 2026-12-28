import PhotosUI
import SwiftUI

// The "+" button (web: quick/QuickActions.tsx + components/QuickAdd.tsx): a menu of quick
// actions; long press repeats the last used one. Everything is saved via store.update.

enum QuickAction: String, CaseIterable, Identifiable {
    case ausgabe, tanken, auslage, einnahme, sparen, ueberweisung, beleg, kontoauszug
    var id: String { rawValue }
    var label: String {
        switch self {
        case .ausgabe: String(localized: "Ausgabe")
        case .tanken: String(localized: "Getankt")
        case .auslage: String(localized: "Auslage")
        case .einnahme: String(localized: "Einnahme")
        case .sparen: String(localized: "Sparen")
        case .ueberweisung: String(localized: "Überweisung erledigt")
        case .beleg: String(localized: "Beleg fotografieren")
        case .kontoauszug: String(localized: "Kontoauszug abgleichen")
        }
    }
    var hint: String {
        switch self {
        case .ausgabe: String(localized: "Einkauf, Bargeld, Ausgehen")
        case .tanken: String(localized: "Mit der Tankkarte")
        case .auslage: String(localized: "Ich hab für uns bezahlt")
        case .einnahme: String(localized: "Bonus, Erstattung, Verkauf")
        case .sparen: String(localized: "Ein- oder Auszahlung")
        case .ueberweisung: String(localized: "Ans Gemeinschaftskonto")
        case .beleg: String(localized: "Taler liest ihn aus")
        case .kontoauszug: String(localized: "CSV der Bank")
        }
    }
    var symbol: String {
        switch self {
        case .ausgabe: "cart"
        case .tanken: "fuelpump"
        case .auslage: "person.2"
        case .einnahme: "arrow.up"
        case .sparen: "banknote"
        case .ueberweisung: "arrow.right"
        case .beleg: "camera"
        case .kontoauszug: "doc.text"
        }
    }
    var tone: Tone {
        switch self {
        case .tanken, .ueberweisung: .warn
        case .einnahme, .sparen: .pos
        default: .accent
        }
    }

    /// The actions offered for a plan ("Getankt" only with fuel cards).
    static func available(in project: Project?) -> [QuickAction] {
        allCases.filter { $0 != .tanken || !(project?.fuelCards.isEmpty ?? true) }
    }
}

/// What a receipt (or a shortcut) pre-fills in the expense form.
private struct QuickPrefill: Equatable {
    var amount: Double?
    var category: String?
    var name: String?
    var date: String?
    var documents: [String: DocRef]?
    var hint: String?
}

private enum QuickSheet: Identifiable {
    case menu
    case entry(cost: Bool, prefill: QuickPrefill)
    case auslage, tanken, sparen, ueberweisung
    var id: String {
        switch self {
        case .menu: "menu"
        case .entry(let cost, _): cost ? "cost" : "income"
        case .auslage: "auslage"
        case .tanken: "tanken"
        case .sparen: "sparen"
        case .ueberweisung: "ueberweisung"
        }
    }
}

private let LAST_KEY = "finanzbear.quick.last"

/// Floating "+" over all tabs.
struct QuickFab: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass
    var open: (Area) -> Void
    /// iPhone: the area bar left of the + (nil: only the floating +).
    var bar: AreaBar?
    @State private var sheet: QuickSheet?
    @State private var picking = false
    @State private var photo: PhotosPickerItem?
    @State private var reading = false
    @State private var toast: String?

    var body: some View {
        Group {
            if let bar {
                HStack(spacing: 8) {
                    bar
                    if model.store?.project != nil { plus }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .background(alignment: .bottom) {
                    // Rows fade out behind the bar.
                    LinearGradient(colors: [.clear, Theme.bg.opacity(0.9)], startPoint: .top, endPoint: .bottom)
                        .frame(height: 128).allowsHitTesting(false)
                }
                .ignoresSafeArea(.container, edges: .bottom)
            } else if !Platform.isMac, model.store?.project != nil {
                // iPad and Duo. Mac: the toolbar "+" menu and the menu bar send `model.command`.
                plus.padding(.horizontal, 24).padding(.bottom, sizeClass == .regular ? 24 : 0).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            } else {
                Color.clear.allowsHitTesting(false)
            }
        }
        .ignoresSafeArea(.keyboard)
        .sheet(item: $sheet) { s in
            sheetView(s).environment(model).formSheet()
        }
        // Toolbar "+" menu and menu bar (Mac): a quick action, or the menu of all (nil).
        .onChange(of: model.command) { _, command in
            guard case .quick(let action) = command else { return }
            model.command = nil
            guard model.store?.project != nil else { return }
            if let action { start(action) } else { present(.menu) }
        }
        .photosPicker(isPresented: $picking, selection: $photo, matching: .images)
        .onChange(of: photo) { _, item in
            guard let item else { return }
            photo = nil
            Task { await readReceipt(item) }
        }
        .overlay {
            if reading { ReadingOverlay() }
        }
        .overlay(alignment: .bottom) {
            if let toast {
                Text(toast)
                    .font(.callout.weight(.medium))
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .glassEffect(.regular, in: .capsule)
                    .padding(.bottom, 150)
                    .frame(maxWidth: .infinity)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .task(id: toast) {
                        try? await Task.sleep(for: .seconds(3))
                        withAnimation { self.toast = nil }
                    }
            }
        }
    }

    private var plus: some View {
        Image(systemName: "plus")
            .font(.system(size: 24, weight: .medium))
            .foregroundStyle(Theme.onAccent)
            .frame(width: 64, height: 64)
            .background(Theme.accent, in: .circle)
            .overlay(Circle().strokeBorder(LinearGradient(colors: [.white.opacity(0.5), .clear], startPoint: .top, endPoint: .center)))
            .shadow(color: Theme.accent.opacity(0.35), radius: 16, y: 8)
            .contentShape(.circle)
            .onLongPressGesture(minimumDuration: 0.45) {
                Haptics.impact(.medium)
                start(last)
            }
            .onTapGesture { sheet = .menu }
            .accessibilityLabel("Schnell erfassen")
            .accessibilityHint("Lang drücken: zuletzt genutzt")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { sheet = .menu }
    }

    private var last: QuickAction {
        QuickAction(rawValue: UserDefaults.standard.string(forKey: LAST_KEY) ?? "") ?? .ausgabe
    }

    private func start(_ a: QuickAction) {
        UserDefaults.standard.set(a.rawValue, forKey: LAST_KEY)
        switch a {
        case .ausgabe: present(.entry(cost: true, prefill: QuickPrefill()))
        case .einnahme: present(.entry(cost: false, prefill: QuickPrefill()))
        case .auslage: present(.auslage)
        case .tanken: present(.tanken)
        case .sparen: present(.sparen)
        case .ueberweisung: present(.ueberweisung)
        case .beleg:
            sheet = nil
            Task { try? await Task.sleep(for: .milliseconds(350)); picking = true }
        case .kontoauszug:
            sheet = nil
            open(.konten)
        }
    }

    /// From the menu sheet the next sheet must wait until the menu is gone.
    private func present(_ s: QuickSheet) {
        if sheet == nil { sheet = s; return }
        sheet = nil
        Task { try? await Task.sleep(for: .milliseconds(350)); sheet = s }
    }

    private func done(_ msg: String) {
        sheet = nil
        withAnimation { toast = msg }
    }

    @ViewBuilder private func sheetView(_ s: QuickSheet) -> some View {
        switch s {
        case .menu:
            QuickMenu(actions: actions, pick: start)
        case .entry(let cost, let prefill):
            EntrySheet(cost: cost, prefill: prefill, done: done)
        case .auslage: AuslageSheet(done: done)
        case .tanken: TankenSheet(done: done)
        case .sparen: SparenSheet(done: done)
        case .ueberweisung: TransferSheet(done: done)
        }
    }

    private var actions: [QuickAction] { QuickAction.available(in: model.store?.project) }

    // ---------- receipt ----------

    private struct ReceiptResult: Decodable {
        struct Values: Decodable {
            let merchant, date, category, description: String?
            let total: Double?
        }
        struct Doc: Decodable {
            let id: Int
            let title: String
        }
        let values: Values?
        let doc: Doc?
        let warnings: [String]
    }

    private func readReceipt(_ item: PhotosPickerItem) async {
        guard let store = model.store, let project = store.project else { return }
        reading = true
        defer { reading = false }
        do {
            guard let raw = try await item.loadTransferable(type: Data.self) else { throw API.Failure.network(String(localized: "Foto nicht lesbar")) }
            let jpeg = shrink(raw)
            let cats = Array(Set(project.costs.map { $0.category.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })).sorted()
            var q = URLComponents()
            q.queryItems = [URLQueryItem(name: "filename", value: "beleg.jpg"), URLQueryItem(name: "categories", value: cats.joined(separator: ",")), URLQueryItem(name: "kind", value: "receipt")]
            let data = try await model.api.data("/api/plans/\(store.planId)/receipt?\(q.percentEncodedQuery ?? "")", method: "POST", rawBody: jpeg, contentType: "image/jpeg")
            let r = try JSONDecoder().decode(ReceiptResult.self, from: data)
            present(.entry(cost: true, prefill: prefill(r)))
        } catch {
            withAnimation { toast = String(localized: "Beleg: \(error.localizedDescription)") }
        }
    }

    private func prefill(_ r: ReceiptResult) -> QuickPrefill {
        let v = r.values
        let today = todayISO()
        let date = v?.date.flatMap { $0.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil && $0 <= today ? $0 : nil }
        var missing: [String] = []
        if v != nil {
            if v?.total == nil { missing.append(String(localized: "Betrag")) }
            if date == nil { missing.append(String(localized: "Datum")) }
        }
        // "Betrag und Datum" in the app's language.
        let fields = ListFormatter.localizedString(byJoining: missing)
        let hint = (r.warnings + (missing.isEmpty ? [] : [String(localized: "\(fields) konnte ich nicht lesen – bitte ergänzen.")])).joined(separator: " ")
        var name = v?.description
        if let m = v?.merchant { name = v?.description.map { "\(m) – \($0)" } ?? m }
        return QuickPrefill(
            amount: (v?.total ?? 0) > 0 ? v?.total : nil,
            category: v?.category,
            name: name,
            date: date,
            documents: r.doc.map { [String($0.id): DocRef(added: today, title: $0.title)] },
            hint: hint.isEmpty ? nil : hint
        )
    }

    /// Phones deliver 4–12 MB: max 2000 px JPEG is enough for reading and archiving.
    private func shrink(_ data: Data) -> Data {
        ImageData.jpeg(data) ?? data
    }
}

/// Mac toolbar "+": the quick actions as a menu (instead of the floating button).
struct QuickAddMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            ForEach(QuickAction.available(in: model.store?.project)) { a in
                Button { model.command = .quick(a) } label: { Label(a.label, systemImage: a.symbol) }
            }
        } label: {
            // Not "plus": pages like Fixkosten have their own "+" next to it.
            Label("Schnell erfassen", systemImage: "bolt")
        }
        .help("Schnell erfassen (⌘N)")
        .disabled(model.store?.project == nil)
    }
}

private struct ReadingOverlay: View {
    var body: some View {
        ZStack {
            Color.black.opacity(0.45).ignoresSafeArea()
            VStack(spacing: 10) {
                Taler(pose: .think, size: 110)
                Text("Taler liest den Beleg …").font(.callout.weight(.semibold))
                Text("und legt ihn in Paperless ab. Das dauert ein paar Sekunden.")
                    .font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                ProgressView().padding(.top, 4)
            }
            .padding(24)
            .frame(maxWidth: 300)
            .card()
        }
    }
}

// ---------- menu ----------

private struct QuickMenu: View {
    let actions: [QuickAction]
    let pick: (QuickAction) -> Void

    var body: some View {
        NavigationStack {
            List(actions) { a in
                Button { pick(a) } label: {
                    HStack(spacing: 14) {
                        ToneTile(symbol: a.symbol, tone: a.tone)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(a.label).font(.callout.weight(.semibold)).foregroundStyle(Theme.text)
                            Text(a.hint).font(.footnote).foregroundStyle(Theme.muted)
                        }
                    }
                }
                .listRowBackground(Theme.glass)
            }
            .formGlass()
            .navigationTitle("Schnell erfassen")
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
        .sheetGlass()
    }
}

// ---------- helpers ----------

/// "12,50" / "1.234,5" / "12.5" → number (in the device region's notation, see `Fmt.parseAmount`).
private func parseAmount(_ text: String) -> Double? { Fmt.parseAmount(text) }

private func newId() -> String { UUID().uuidString.lowercased() }
private func round2(_ v: Double) -> Double { (v * 100).rounded() / 100 }

private func isoDate(_ d: Date) -> String {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f.string(from: d)
}

private func dateFrom(_ iso: String) -> Date {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f.date(from: iso) ?? Date()
}

/// The amount on top of the quick forms, focused right away.
private struct AmountField: View {
    @Binding var text: String
    var body: some View { BigAmountField(text: $text, autofocus: true) }
}

/// Wrapping row of chips.
private struct Flow: Layout {
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(proposal.width ?? .infinity, subviews)
        return CGSize(width: proposal.width ?? rows.width, height: rows.height)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > bounds.maxX, x > bounds.minX { x = bounds.minX; y += line + spacing; line = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            line = max(line, s.height)
        }
    }
    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> (width: CGFloat, height: CGFloat) {
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, maxX: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > width, x > 0 { x = 0; y += line + spacing; line = 0 }
            x += s.width + spacing
            maxX = max(maxX, x)
            line = max(line, s.height)
        }
        return (maxX, y + line)
    }
}

private struct Chip: View {
    let label: String
    let active: Bool
    let tap: () -> Void
    var body: some View {
        Button(action: tap) {
            Text(label)
                .font(.callout.weight(.medium))
                .padding(.horizontal, 14).padding(.vertical, 8)
                .foregroundStyle(active ? Theme.accent : Theme.text)
                .background(active ? Theme.accent.opacity(0.16) : Theme.inset, in: .capsule)
        }
        .buttonStyle(.plain)
    }
}

/// Sheet frame: form + cancel/save in the toolbar.
private struct QuickForm<Content: View>: View {
    let title: LocalizedStringKey
    let submit: LocalizedStringKey
    let valid: Bool
    let onSubmit: () -> Void
    @ViewBuilder let content: Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form { content }
                .formGlass()
                .navigationTitle(title)
                .sheetTitle()
                .toolbar {
                    CancelItem { Button("Abbrechen") { dismiss() } }
                    SaveItem {
                        Button(submit, action: onSubmit).disabled(!valid).buttonStyle(.glassProminent)
                    }
                }
        }
        .presentationDetents([.large])
        .sheetGlass()
        .paperlessPreload()
    }
}

private struct OwnerPicker: View {
    let project: Project
    @Binding var owner: String
    var label: LocalizedStringKey = "Wer"
    var joint = true
    var body: some View {
        Picker(label, selection: $owner) {
            ForEach(project.persons, id: \.id) { Text(verbatim: $0.name).tag($0.id) }
            if joint && project.persons.count > 1 { Text("Gemeinsam").tag("joint") }
        }
    }
}

private func ownerName(_ p: Project, _ id: String) -> String { p.persons.first { $0.id == id }?.name ?? String(localized: "Gemeinsam") }

// ---------- expense / income ----------

private struct EntrySheet: View {
    @Environment(AppModel.self) private var model
    let cost: Bool
    let prefill: QuickPrefill
    let done: (String) -> Void
    @State private var text = ""
    @State private var category = ""
    @State private var name = ""
    @State private var owner = ""
    @State private var chips: [String] = []
    @State private var documents: [String: DocRef]?

    private static let costDefaults = ["Einkauf", "Ausgehen", "Bargeld", "Mobilität", "Freizeit"]
    private static let incomeDefaults = ["Bonus", "Erstattung", "Verkauf", "Geschenk", "Zinsen"]

    var body: some View {
        if let store = model.store, let project = store.project {
            let amount = parseAmount(text) ?? 0
            QuickForm(
                title: cost ? "Ausgabe" : "Einnahme",
                submit: amount > 0 ? "\(Fmt.money(amount)) speichern" : "Speichern",
                valid: amount > 0
            ) {
                save(project, amount)
            } content: {
                if let hint = prefill.hint {
                    Section { Label(hint, systemImage: "info.circle").font(.footnote).foregroundStyle(Theme.warn) }
                }
                Section {
                    AmountField(text: $text).listRowBackground(Color.clear)
                }
                Section("Kategorie") {
                    Flow {
                        ForEach(chips, id: \.self) { c in
                            Chip(label: c, active: category == c) { category = category == c ? "" : c }
                        }
                    }
                    .padding(.vertical, 4)
                    if cost, let hint = budgetHint(store.summary?.budgets, category) {
                        Text(verbatim: hint).font(.footnote).foregroundStyle(Theme.warn)
                    }
                }
                .listRowBackground(Theme.glass)
                Section {
                    TextField(text: $name) {
                        if category.isEmpty { Text(cost ? "z. B. Wochenmarkt" : "z. B. Steuererstattung" as LocalizedStringKey) } else { Text(verbatim: category) }
                    }
                    OwnerPicker(project: project, owner: $owner)
                } header: { Text("Wofür (optional)") }
                .listRowBackground(Theme.glass)
                let other = prefill.date.map { $0 != todayISO() } ?? false
                DocumentsSection(
                    documents: $documents,
                    suggest: name.trimmingCharacters(in: .whitespaces).isEmpty ? category : name,
                    header: String(localized: "Beleg"),
                    footer: other && !(documents ?? [:]).isEmpty ? String(localized: "Beleg vom \(Fmt.date(prefill.date!))") : nil
                )
            }
            .onAppear { setup(project, store.myPersonId) }
        }
    }

    private func setup(_ p: Project, _ me: String?) {
        guard chips.isEmpty else { return }
        if let a = prefill.amount { text = Fmt.number(a) }
        documents = prefill.documents
        category = prefill.category ?? ""
        name = prefill.name ?? ""
        owner = me ?? p.persons.first?.id ?? "joint"
        // Most used categories (one-offs count triple) first, then the defaults.
        var count: [String: Int] = [:]
        var order: [String] = []
        for e in cost ? p.costs : p.incomes {
            let k = e.category.trimmingCharacters(in: .whitespaces)
            guard !k.isEmpty else { continue }
            if count[k] == nil { order.append(k) }
            count[k, default: 0] += e.interval == .once ? 3 : 1
        }
        for d in cost ? Self.costDefaults : Self.incomeDefaults where count[d] == nil { count[d] = 0; order.append(d) }
        if let c = prefill.category, count[c] == nil { count[c] = 99; order.append(c) }
        chips = Array(order.enumerated().sorted { (count[$0.element]!, -$0.offset) > (count[$1.element]!, -$1.offset) }.map(\.element).prefix(10))
    }

    private func save(_ p: Project, _ amount: Double) {
        let n = name.trimmingCharacters(in: .whitespaces)
        let e = Entry(
            account: nil, amount: round2(amount), category: category, contract: nil,
            documents: (documents?.isEmpty ?? true) ? nil : documents,
            endDate: nil, id: newId(), interval: .once,
            name: n.isEmpty ? (category.isEmpty ? (cost ? "Ausgabe" : "Einnahme") : category) : n,
            note: "", owner: owner, startDate: prefill.date ?? todayISO()
        )
        var next = p
        if cost { next.costs.append(e) } else { next.incomes.append(e) }
        Task { await model.store?.update(next) }
        done(String(localized: "\(e.name): \(Fmt.money(e.amount)) erfasst"))
    }
}

/// Hint in the cost form: how much of the category's budget is left.
private func budgetHint(_ budgets: [BudgetStatus]?, _ category: String) -> String? {
    let c = category.trimmingCharacters(in: .whitespaces).lowercased()
    guard !c.isEmpty, let b = budgets?.first(where: { $0.category.trimmingCharacters(in: .whitespaces).lowercased() == c }) else { return nil }
    return b.remaining >= 0
        ? String(localized: "Budget „\(b.category)“: noch \(Fmt.money(b.remaining)) von \(Fmt.money(b.budget)) übrig im Stichmonat")
        : String(localized: "Budget „\(b.category)“ ist um \(Fmt.money(-b.remaining)) überschritten")
}

// ---------- shared expense (Auslage) ----------

private struct AuslageSheet: View {
    @Environment(AppModel.self) private var model
    let done: (String) -> Void
    @State private var text = ""
    @State private var description = ""
    @State private var paidBy = ""
    @State private var split: Split = .income
    @State private var date = Date()
    @State private var documents: [String: DocRef]?

    var body: some View {
        if let store = model.store, let project = store.project {
            let amount = parseAmount(text) ?? 0
            if project.persons.count < 2 {
                Message(title: "Auslage erfassen", text: "Auslagen brauchen mindestens zwei Personen im Plan.")
            } else {
                QuickForm(title: "Auslage", submit: "Speichern", valid: amount > 0 && !paidBy.isEmpty) {
                    let e = Expense(amount: round2(amount), date: isoDate(date), description: description.trimmingCharacters(in: .whitespaces), documents: (documents?.isEmpty ?? true) ? nil : documents, id: newId(), paidBy: paidBy, settledOn: nil, shares: [:], split: split)
                    var next = project
                    next.expenses.append(e)
                    Task { await store.update(next) }
                    done(String(localized: "Auslage \(Fmt.money(e.amount)) erfasst"))
                } content: {
                    Section { AmountField(text: $text).listRowBackground(Color.clear) }
                    Section {
                        TextField("Wofür, z. B. Wocheneinkauf", text: $description)
                        OwnerPicker(project: project, owner: $paidBy, label: "Bezahlt von", joint: false)
                        Picker("Aufteilung", selection: $split) {
                            Text("Nach Einkommen").tag(Split.income)
                            Text("Gleich").tag(Split.equal)
                        }
                        DatePicker("Datum", selection: $date, displayedComponents: .date)
                    }
                    .listRowBackground(Theme.glass)
                    DocumentsSection(documents: $documents, suggest: description.isEmpty ? String(localized: "Auslage") : description, header: String(localized: "Beleg"))
                }
                .onAppear { if paidBy.isEmpty { paidBy = store.myPersonId ?? project.persons.first?.id ?? "" } }
            }
        }
    }
}

// ---------- fuel ----------

private struct TankenSheet: View {
    @Environment(AppModel.self) private var model
    let done: (String) -> Void
    @State private var card = ""
    @State private var vehicle = ""
    @State private var liters = ""
    @State private var amount = ""
    @State private var odometer = ""
    @State private var station = ""
    @State private var date = Date()
    @State private var ready = false

    var body: some View {
        if let store = model.store, let project = store.project {
            if project.fuelCards.isEmpty {
                Message(title: "Getankt", text: "Noch keine Tankkarte – leg sie im Bereich „Tanken“ an.")
            } else {
                QuickForm(title: "Getankt", submit: "Speichern", valid: !card.isEmpty) {
                    save(project)
                } content: {
                    Section {
                        Picker("Tankkarte", selection: $card) {
                            ForEach(project.fuelCards, id: \.id) { Text(verbatim: $0.name).tag($0.id) }
                        }
                        if !project.vehicles.isEmpty {
                            Picker("Fahrzeug", selection: $vehicle) {
                                Text(verbatim: "–").tag("")
                                ForEach(project.vehicles, id: \.id) { Text(verbatim: $0.name).tag($0.id) }
                            }
                        }
                        DatePicker("Datum", selection: $date)
                    }
                    .listRowBackground(Theme.glass)
                    Section {
                        LabeledContent("Liter") { TextField(Fmt.number(0), text: $liters).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
                        LabeledContent("Betrag (€)") { TextField("optional", text: $amount).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
                        LabeledContent("Kilometerstand") { TextField("optional", text: $odometer).keyboardType(.numberPad).multilineTextAlignment(.trailing) }
                        TextField("Tankstelle (optional)", text: $station)
                    } footer: {
                        Text("Mehr Details (Tankstellensuche, Beleg) im Bereich „Tanken“.")
                    }
                    .listRowBackground(Theme.glass)
                }
                .onAppear { setup(project) }
            }
        }
    }

    private func setup(_ p: Project) {
        guard !ready else { return }
        ready = true
        let uses = { (id: String) in p.fuelUps.filter { $0.card == id }.count }
        let c = p.fuelCards.max { uses($0.id) < uses($1.id) }
        card = c?.id ?? ""
        if let d = c?.defaultVehicle, p.vehicles.contains(where: { $0.id == d }) { vehicle = d } else if p.vehicles.count == 1 { vehicle = p.vehicles[0].id }
    }

    private func save(_ p: Project) {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "HH:mm"
        let v = vehicle.isEmpty ? nil : vehicle
        let money = parseAmount(amount)
        let fu = FuelUp(
            amount: money.map(round2), card: card, date: isoDate(date), documents: [:],
            fuel: p.vehicles.first { $0.id == v }?.fuel, id: newId(),
            liters: parseAmount(liters), note: "", odometer: parseAmount(odometer),
            station: Station(address: "", geo: nil, id: "", lat: nil, lng: nil, name: station.trimmingCharacters(in: .whitespaces)),
            time: f.string(from: date), vehicle: v
        )
        var next = p
        next.fuelUps.append(fu)
        Task { await model.store?.update(next) }
        done(money.map { String(localized: "Getankt: \(Fmt.money($0)) – auf der Tankkarte gebucht") } ?? String(localized: "Getankt – auf der Tankkarte gebucht"))
    }
}

// ---------- savings ----------

private struct SparenSheet: View {
    @Environment(AppModel.self) private var model
    let done: (String) -> Void
    @State private var account = ""
    @State private var deposit = true
    @State private var text = ""
    @State private var date = Date()
    @State private var note = ""

    var body: some View {
        if let store = model.store, let project = store.project {
            let me = store.myPersonId
            let accounts = project.savings.sorted { ($0.owner == me ? 1 : 0) > ($1.owner == me ? 1 : 0) }
            let amount = parseAmount(text) ?? 0
            if accounts.isEmpty {
                Message(title: "Sparen", text: "Noch kein Sparkonto – leg eins im Bereich „Sparen“ an.")
            } else {
                QuickForm(title: deposit ? "Einzahlung" : "Auszahlung", submit: deposit ? "Einzahlen" : "Auszahlen", valid: amount > 0 && !account.isEmpty) {
                    guard let acc = project.savings.first(where: { $0.id == account }) else { return }
                    var next = project
                    next.savings = project.savings.map { s in
                        guard s.id == account else { return s }
                        var s = s
                        s.transactions[newId()] = SavingsTx(amount: (deposit ? 1 : -1) * round2(amount), date: isoDate(date), note: note.trimmingCharacters(in: .whitespaces))
                        return s
                    }
                    Task { await store.update(next) }
                    done(deposit ? String(localized: "\(Fmt.money(amount)) auf „\(acc.name)“ gebucht") : String(localized: "\(Fmt.money(amount)) von „\(acc.name)“ gebucht"))
                } content: {
                    Section {
                        Picker("", selection: $deposit) {
                            Text("Einzahlung").tag(true)
                            Text("Auszahlung").tag(false)
                        }
                        .pickerStyle(.segmented)
                        .listRowBackground(Color.clear)
                    }
                    Section { AmountField(text: $text).listRowBackground(Color.clear) }
                    Section {
                        Picker("Konto", selection: $account) {
                            ForEach(accounts, id: \.id) { Text(verbatim: "\($0.name) (\(ownerName(project, $0.owner)))").tag($0.id) }
                        }
                        DatePicker("Datum", selection: $date, displayedComponents: .date)
                        TextField(deposit ? "Notiz, z. B. Bonus" : "Notiz, z. B. Reparatur" as LocalizedStringKey, text: $note)
                    }
                    .listRowBackground(Theme.glass)
                }
                .onAppear { if account.isEmpty { account = accounts.first?.id ?? "" } }
            }
        }
    }
}

// ---------- transfer to the joint account ----------

private struct TransferSheet: View {
    @Environment(AppModel.self) private var model
    let done: (String) -> Void
    @State private var month = String(todayISO().prefix(7))
    @State private var person = ""
    @State private var due: Double = 0
    @State private var text = ""
    @State private var edited = false
    @State private var date = Date()

    var body: some View {
        if let store = model.store, let project = store.project {
            let value = edited ? (parseAmount(text) ?? 0) : due
            let current = String(todayISO().prefix(7))
            let months = Array(Set([-1, 0, 1].map { addMonths(current, $0) } + [project.referenceMonth])).sorted()
            let already = project.transfers.first { $0.id == "\(month):\(person)" }
            QuickForm(title: "Überweisung erledigt", submit: "Eintragen", valid: value > 0 && !person.isEmpty) {
                let t = ProjectTransfer(amount: round2(value), auto: false, date: isoDate(date), id: "\(month):\(person)", month: month, note: "", person: person)
                var next = project
                next.transfers = project.transfers.filter { $0.id != t.id } + [t]
                Task { await store.update(next) }
                done(String(localized: "Überweisung \(label(month)): \(Fmt.money(value)) eingetragen"))
            } content: {
                Section {
                    Picker("Für Monat", selection: $month) {
                        ForEach(months, id: \.self) { m in Text(verbatim: m == current ? String(localized: "\(label(m)) (aktuell)") : label(m)).tag(m) }
                    }
                    OwnerPicker(project: project, owner: $person, joint: false)
                } footer: {
                    Text(verbatim: [
                        String(localized: "Aufs Gemeinschaftskonto für \(label(month)). Fällig: \(Fmt.money(due))."),
                        already.map { String(localized: "Bereits eingetragen: \(Fmt.money($0.amount)) – wird ersetzt.") },
                        month != project.referenceMonth ? String(localized: "Hinweis: Die Übersicht zeigt gerade \(label(project.referenceMonth)).") : nil,
                    ].compactMap { $0 }.joined(separator: " "))
                }
                .listRowBackground(Theme.glass)
                Section {
                    LabeledContent("Betrag (€)") {
                        TextField(Fmt.number(due), text: Binding(get: { edited ? text : Fmt.number(due) }, set: { text = $0; edited = true }))
                            .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                    }
                    DatePicker("Datum", selection: $date, displayedComponents: .date)
                }
                .listRowBackground(Theme.glass)
            }
            .onAppear { if person.isEmpty { person = store.myPersonId ?? project.persons.first?.id ?? "" } }
            .task(id: "\(month)|\(person)") { await loadDue(project, store.summary) }
        }
    }

    private func label(_ m: String) -> String {
        guard let i = Int(m.suffix(2)), (1...12).contains(i) else { return m }
        return "\(MONTHS_LONG[i - 1]) \(m.prefix(4))"
    }

    private func addMonths(_ m: String, _ d: Int) -> String {
        let y = Int(m.prefix(4)) ?? 2026, mo = Int(m.suffix(2)) ?? 1
        let t = y * 12 + (mo - 1) + d
        return String(format: "%04d-%02d", t / 12, t % 12 + 1)
    }

    /// The calendar month by default; another month is computed on the fly.
    private func loadDue(_ p: Project, _ s: Summary?) async {
        if month == p.referenceMonth, let d = s?.persons.first(where: { $0.id == person })?.transferDue { due = d; return }
        var other = p
        other.referenceMonth = month
        if let sum: Summary = try? await Engine.shared.call("core.compute", [other]) {
            due = sum.persons.first { $0.id == person }?.transferDue ?? 0
        }
    }
}

private struct Message: View {
    let title: LocalizedStringKey
    let text: LocalizedStringKey
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                Taler(pose: .think, size: 100)
                Text(text).multilineTextAlignment(.center).foregroundStyle(Theme.muted)
                Button("OK") { dismiss() }.buttonStyle(.glassProminent)
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.bg)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium])
        .sheetGlass()
    }
}

// ---------- expense from a shared document (inbox) ----------

/// "Als Ausgabe erfassen" for a document already in Paperless (share sheet inbox): reads the
/// local copy with the receipt reader (`/receipt`, Paperless recognises the duplicate) when
/// that is set up, then the usual expense form with the document linked.
struct DocumentExpenseSheet: View {
    @Environment(AppModel.self) private var model
    let docId: Int
    let title: String
    /// Document date from Paperless.
    let date: String?
    let file: URL?
    let mime: String?
    let done: (String) -> Void
    @State private var prefill: QuickPrefill?

    private struct Config: Decodable { let extract: Bool }
    private struct Read: Decodable {
        struct Values: Decodable {
            let merchant, date, category, description: String?
            let total: Double?
        }
        let values: Values?
    }

    var body: some View {
        if let prefill {
            EntrySheet(cost: true, prefill: prefill, done: done)
        } else {
            ReadingOverlay()
                .presentationBackground(.clear)
                .task { prefill = await read() }
        }
    }

    private func read() async -> QuickPrefill {
        let today = todayISO()
        let valid = { (d: String?) in d.flatMap { $0.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil && $0 <= today ? $0 : nil } }
        var p = QuickPrefill(name: title.isEmpty ? nil : title, date: valid(date), documents: [String(docId): DocRef(added: today, title: title)])
        guard let file, let store = model.store, let project = store.project,
              let config: Config = try? await model.api.get("/api/paperless/config"), config.extract,
              let bytes = try? Data(contentsOf: file) else { return p }
        let cats = Array(Set(project.costs.map { $0.category.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })).sorted()
        var q = URLComponents()
        q.queryItems = [URLQueryItem(name: "filename", value: file.lastPathComponent), URLQueryItem(name: "categories", value: cats.joined(separator: ",")), URLQueryItem(name: "kind", value: "receipt")]
        guard let data = try? await model.api.data("/api/plans/\(store.planId)/receipt?\(q.percentEncodedQuery ?? "")", method: "POST", rawBody: bytes, contentType: mime ?? "application/pdf"),
              let v = (try? JSONDecoder().decode(Read.self, from: data))?.values else {
            p.hint = String(localized: "Taler konnte das Dokument nicht auslesen – bitte Betrag ergänzen.")
            return p
        }
        if let t = v.total, t > 0 { p.amount = t }
        p.category = v.category
        if let m = v.merchant { p.name = v.description.map { "\(m) – \($0)" } ?? m } else if let d = v.description { p.name = d }
        p.date = valid(v.date) ?? p.date
        if v.total == nil { p.hint = String(localized: "Den Betrag konnte ich nicht lesen – bitte ergänzen.") }
        return p
    }
}
