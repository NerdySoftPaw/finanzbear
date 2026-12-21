import Charts
import SwiftUI

/// Kredite & Raten: debts per owner with progress, payment plan (paid / shift / note),
/// extra repayments, add/edit/delete, payoff strategies and rescheduling.
/// Counterpart of web DebtList, DebtDialog, PaymentPlan, Payoff, Refinance, ContractSection.
struct KrediteView: View {
    @Environment(AppModel.self) private var model

    @State private var ownerFilter = "all"
    @State private var providerFilter = "all"
    @State private var editing: DebtDraft?
    @State private var refinancing = false
    @State private var deleting: Debt?

    var body: some View {
        Group {
            if let store = model.store, let project = store.project, let summary = store.summary {
                content(store, project, summary)
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Kredite & Raten")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let project = model.store?.project {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        Button("Kredit / Rate anlegen", systemImage: "plus") {
                            create(project, owner: ownerFilter == "all" ? nil : ownerFilter)
                        }
                        if !project.debts.isEmpty {
                            Button("Umschulden …", systemImage: "arrow.triangle.2.circlepath") { refinancing = true }
                        }
                    } label: {
                        Image(systemName: "plus")
                    } primaryAction: {
                        create(project, owner: ownerFilter == "all" ? nil : ownerFilter)
                    }
                }
            }
        }
        .sheet(item: $editing) { e in DebtEditor(initial: e.debt, isNew: e.isNew).presentationSizing(.form) }
        .sheet(isPresented: $refinancing) { RefinanceSheet().formSheet() }
        .confirmationDialog(deleting.map { String(localized: "„\($0.name)“ mit Zahlungsplan löschen?") } ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { d in
            Button("Löschen", role: .destructive) { Task { await deleteDebt(model.store, d.id) } }
        }
    }

    // ---------- list ----------

    private struct Group_: Identifiable {
        let id: String
        let label: String
        let debts: [Debt]
    }

    private func create(_ project: Project, owner: String?) {
        Task {
            if let d = await newDebt(project, owner: owner) { editing = DebtDraft(debt: d, isNew: true) }
        }
    }

    @ViewBuilder
    private func content(_ store: PlanStore, _ project: Project, _ summary: Summary) -> some View {
        let plans = Dictionary(summary.debts.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let providers = Array(Set(project.debts.map { prov($0) })).sorted()
        let groups: [Group_] = KS.owners(project).compactMap { o in
            let ds = project.debts.filter { d in
                (plans[d.id]?.owner ?? d.owner) == o.id && (ownerFilter == "all" || ownerFilter == o.id) && (providerFilter == "all" || prov(d) == providerFilter)
            }
            return ds.isEmpty ? nil : Group_(id: o.id, label: o.label, debts: ds)
        }
        List {
            if !project.debts.isEmpty {
                Section { hero(summary).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) }
            }
            Section {
                VStack(spacing: 10) {
                    PillSwitch(items: [(id: "all", label: String(localized: "Alle"))] + KS.owners(project), selection: $ownerFilter)
                    if providers.count > 1 {
                        HStack {
                            Text("Anbieter").font(.subheadline).foregroundStyle(Theme.muted)
                            Spacer()
                            Picker("Anbieter", selection: $providerFilter) {
                                Text("Alle Anbieter").tag("all")
                                ForEach(providers, id: \.self) { Text($0).tag($0) }
                            }
                            .pickerStyle(.menu).tint(Theme.accent)
                            .labelsHidden()
                        }
                        .padding(.horizontal, 4)
                    }
                }
                .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            }
            if groups.isEmpty {
                Section {
                    VStack(spacing: 12) {
                        Taler(pose: .think, size: 90)
                        Text("Keine Kredite oder Raten. Hier kommen Bankkredite, PayPal-/Klarna-Raten, „später bezahlen“ usw. rein.")
                            .font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                        Button("+ Kredit / Rate") { create(project, owner: nil) }
                            .buttonStyle(.borderedProminent).tint(Theme.accent)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 12)
                    .listRowBackground(Theme.surface)
                }
            }
            ForEach(groups) { g in
                let due = g.debts.reduce(0) { $0 + (plans[$1.id]?.refMonthPayment ?? 0) }
                let left = g.debts.reduce(0) { $0 + (plans[$1.id]?.plan.remaining ?? 0) }
                Section {
                    ForEach(g.debts, id: \.id) { d in
                        NavigationLink {
                            DebtDetailView(debtId: d.id)
                        } label: {
                            DebtRow(debt: d, s: plans[d.id])
                        }
                        .listRowBackground(Theme.surface)
                        .swipeActions(edge: .trailing) {
                            Button("Löschen", systemImage: "trash", role: .destructive) { deleting = d }
                        }
                        .swipeActions(edge: .leading) {
                            Button("Bearbeiten", systemImage: "pencil") { editing = DebtDraft(debt: d, isNew: false) }.tint(Theme.accent)
                        }
                        .contextMenu {
                            Button("Bearbeiten", systemImage: "pencil") { editing = DebtDraft(debt: d, isNew: false) }
                            Button("Löschen", systemImage: "trash", role: .destructive) { deleting = d }
                        }
                    }
                } header: {
                    HStack {
                        Text(g.label.uppercased()).font(.caption.weight(.bold)).tracking(1).foregroundStyle(Theme.accent)
                        Spacer()
                        Text("\(Fmt.money(due)) im Stichmonat · \(Fmt.money(left)) offen").font(.caption).foregroundStyle(Theme.muted).textCase(nil)
                    }
                }
            }
            if !project.debts.isEmpty {
                Section {
                    NavigationLink {
                        PayoffView()
                    } label: {
                        Label("Abbauplan: schneller schuldenfrei", systemImage: "flag.checkered")
                    }
                    Button {
                        refinancing = true
                    } label: {
                        Label("Umschuldung prüfen …", systemImage: "arrow.triangle.2.circlepath")
                    }
                }
                .listRowBackground(Theme.surface)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }

    private func prov(_ d: Debt) -> String {
        let p = d.provider.trimmingCharacters(in: .whitespaces)
        return p.isEmpty ? String(localized: "Sonstiges") : p
    }

    @ViewBuilder
    private func hero(_ s: Summary) -> some View {
        let all = s.debts
        let totalLeft = all.reduce(0) { $0 + $1.plan.remaining }
        let interestLeft = all.reduce(0) { $0 + max(0, $1.plan.remainingPayable - $1.plan.remaining) }
        let lastEnd = all.compactMap { $0.plan.endDate }.max()
        let sub = [String(localized: "\(Fmt.money(s.totalDebt)) pro Monat"), lastEnd.map { String(localized: "schuldenfrei \(Fmt.date($0))") }, interestLeft >= 0.01 ? String(localized: "noch \(Fmt.money(interestLeft)) Zinsen") : nil].compactMap { $0 }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: 8) {
            Text("RESTSCHULD GESAMT").font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(Theme.warn)
            Money(value: totalLeft, font: .system(size: 40, weight: .heavy).monospacedDigit()).minimumScaleFactor(0.6).lineLimit(1)
            Text(sub).font(.subheadline).foregroundStyle(Theme.muted)
        }
        .card(padding: 20)
        .background(LinearGradient(colors: [Theme.warn.opacity(0.12), Theme.red.opacity(0.05)], startPoint: .topLeading, endPoint: .bottomTrailing).clipShape(.rect(cornerRadius: 18)))
    }
}

// MARK: - shared helpers (Kredite & Sparen)

/// Small helpers shared by KrediteView and SparenView (UI only – finance logic stays in the engine).
enum KS {
    static let cal: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = .current
        return c
    }()

    static func date(_ iso: String) -> Date {
        let p = iso.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return Date() }
        return cal.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12)) ?? Date()
    }

    static func iso(_ d: Date) -> String {
        let c = cal.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 2000, c.month ?? 1, c.day ?? 1)
    }

    static func addDays(_ iso: String, _ n: Int) -> String { Self.iso(cal.date(byAdding: .day, value: n, to: date(iso)) ?? date(iso)) }

    static func nextMonthFirst(_ iso: String) -> String {
        let y = Int(iso.prefix(4)) ?? 2000, m = Int(iso.dropFirst(5).prefix(2)) ?? 1
        return m == 12 ? String(format: "%04d-01-01", y + 1) : String(format: "%04d-%02d-01", y, m + 1)
    }

    static func newId() -> String { UUID().uuidString.lowercased() }

    static func owners(_ p: Project) -> [(id: String, label: String)] {
        p.persons.map { (id: $0.id, label: $0.name) } + [(id: "joint", label: String(localized: "Gemeinsam"))]
    }

    static func ownerName(_ p: Project, _ id: String) -> String { p.persons.first { $0.id == id }?.name ?? String(localized: "Gemeinsam") }

    static var intervals: [EngineLabels.Item<Interval>] { EngineLabels.intervals }

    static func intervalLabel(_ i: Interval) -> String { EngineLabels.interval(i) }

    /// Number in the device's region without grouping ("3,875" / "3.875").
    static func number(_ v: Double, digits: Int = 4) -> String {
        let f = NumberFormatter()
        f.locale = .current
        f.usesGroupingSeparator = false
        f.minimumFractionDigits = 0
        f.maximumFractionDigits = digits
        return f.string(from: NSNumber(value: v)) ?? "\(v)"
    }

    /// "1.234,56" / "1234.56" / "12,5" → Double; with a "." decimal region also "1,234.56".
    static func parse(_ s: String) -> Double? {
        var t = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "€", with: "").replacingOccurrences(of: " ", with: "")
            .replacingOccurrences(of: "\u{00A0}", with: "").replacingOccurrences(of: "\u{202F}", with: "")
        if t.isEmpty { return nil }
        if Locale.current.decimalSeparator == "." {
            // "1,234.56" → grouping comma; "12,5" (single comma, not three digits after it) → decimal comma.
            if t.contains(".") {
                if let c = t.lastIndex(of: ","), let d = t.lastIndex(of: "."), c > d {
                    t = t.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
                } else {
                    t = t.replacingOccurrences(of: ",", with: "")
                }
            } else if t.contains(",") {
                let parts = t.split(separator: ",", omittingEmptySubsequences: false)
                t = parts.count == 2 && parts[1].count != 3 ? t.replacingOccurrences(of: ",", with: ".") : t.replacingOccurrences(of: ",", with: "")
            }
        } else if t.contains(",") {
            t = t.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
        }
        return Double(t)
    }

    static func round2(_ v: Double) -> Double { (v * 100).rounded() / 100 }

    /// "MM/YYYY".
    static func monthYear(_ iso: String?) -> String {
        guard let iso, iso.count >= 7 else { return "–" }
        return "\(iso.dropFirst(5).prefix(2))/\(iso.prefix(4))"
    }

    /// "YYYY-MM" → "März 2027" (device region).
    static func monthName(_ ym: String?) -> String {
        guard let ym, ym.count >= 7, let m = Int(ym.dropFirst(5).prefix(2)), (1...12).contains(m) else { return String(localized: "nie") }
        let f = DateFormatter()
        f.locale = .current
        f.setLocalizedDateFormatFromTemplate("MMMMyyyy")
        return f.string(from: date("\(ym.prefix(7))-01"))
    }

    /// "YYYY-MM" → "Mär. 2027" (device region, short month).
    static func monthShort(_ ym: String?) -> String {
        guard let ym, ym.count >= 7 else { return String(localized: "über 50 Jahre") }
        let f = DateFormatter()
        f.locale = .current
        f.setLocalizedDateFormatFromTemplate("MMMyyyy")
        return f.string(from: date("\(ym.prefix(7))-01"))
    }

    /// Money for chart axes: whole amounts without the ",00" / ".00" fraction.
    static func axisMoney(_ v: Double) -> String {
        Fmt.money(v).replacingOccurrences(of: "\(Locale.current.decimalSeparator ?? ",")00", with: "")
    }

    static func monthsBetween(_ a: String?, _ b: String?) -> Int {
        guard let a, let b, let ya = Int(a.prefix(4)), let ma = Int(a.dropFirst(5).prefix(2)), let yb = Int(b.prefix(4)), let mb = Int(b.dropFirst(5).prefix(2)) else { return 0 }
        return (yb - ya) * 12 + (mb - ma)
    }
}

/// Small colored status badge.
struct KSBadge: View {
    let text: String
    var color: Color = Theme.muted
    var body: some View {
        Text(text).font(.caption2.weight(.bold)).foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(color.opacity(0.15), in: .capsule)
    }
}

/// Thin progress bar.
struct KSProgress: View {
    let value: Double
    var color: Color = Theme.accent
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.surface3)
                Capsule().fill(color).frame(width: max(0, min(1, value)) * g.size.width)
            }
        }
        .frame(height: 6)
    }
}

/// Key/value tile.
struct KSKeyValue: View {
    let label: LocalizedStringKey
    let value: String
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Theme.surface2, in: .rect(cornerRadius: 12))
    }
}

/// Money / number input in the device's number format (form row).
struct KSAmountField: View {
    let label: LocalizedStringKey
    @Binding var value: Double?
    var placeholder = ""
    var integer = false
    @State private var text = ""
    @FocusState private var focused: Bool

    init(_ label: LocalizedStringKey, value: Binding<Double?>, placeholder: String = "", integer: Bool = false) {
        self.label = label
        _value = value
        self.placeholder = placeholder
        self.integer = integer
    }

    /// Non-optional amount (empty = 0).
    init(_ label: LocalizedStringKey, amount: Binding<Double>, placeholder: String = "0", integer: Bool = false) {
        self.init(label, value: Binding(get: { amount.wrappedValue == 0 ? nil : amount.wrappedValue }, set: { amount.wrappedValue = $0 ?? 0 }), placeholder: placeholder, integer: integer)
    }

    var body: some View {
        LabeledContent {
            TextField(placeholder, text: $text)
                .multilineTextAlignment(.trailing)
                .keyboardType(integer ? .numberPad : .decimalPad)
                .monospacedDigit()
                .focused($focused)
        } label: {
            Text(label)
        }
        .onAppear { text = format(value) }
        .onChange(of: text) { _, t in
            let v = KS.parse(t).map { integer ? $0.rounded() : $0 }
            if v != value { value = v }
        }
        .onChange(of: value) { _, v in
            if !focused, KS.parse(text) != v { text = format(v) }
        }
    }

    private func format(_ v: Double?) -> String {
        guard let v else { return "" }
        return integer ? String(Int(v)) : KS.number(v)
    }
}

/// Date row; optional dates can be cleared.
struct KSDateField: View {
    let label: LocalizedStringKey
    @Binding var iso: String?
    var optional = false

    init(_ label: LocalizedStringKey, iso: Binding<String?>, optional: Bool = true) {
        self.label = label
        _iso = iso
        self.optional = optional
    }

    init(_ label: LocalizedStringKey, required: Binding<String>) {
        self.init(label, iso: Binding(get: { required.wrappedValue }, set: { if let v = $0 { required.wrappedValue = v } }), optional: false)
    }

    var body: some View {
        if let iso {
            HStack {
                DatePicker(label, selection: Binding(get: { KS.date(iso) }, set: { self.iso = KS.iso($0) }), displayedComponents: .date)
                if optional {
                    Button {
                        self.iso = nil
                    } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.faint)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Datum entfernen")
                }
            }
        } else {
            LabeledContent(label) {
                Button("Datum wählen") { self.iso = todayISO() }.buttonStyle(.borderless)
            }
        }
    }
}

/// Owner picker (persons + Gemeinsam).
struct KSOwnerPicker: View {
    let project: Project
    @Binding var owner: String
    var body: some View {
        Picker("Zuordnung", selection: $owner) {
            ForEach(KS.owners(project), id: \.id) { Text($0.label).tag($0.id) }
        }
    }
}

/// Account options from the engine (util.accountOptions / accountOf).
struct KSAccounts: Equatable {
    struct Option: Decodable, Hashable {
        let value: String
        let label: String
    }
    var options: [Option] = []
    var main = ""
    var hasFurther = false

    static func load(_ p: Project, owner: String) async -> KSAccounts {
        let e = Engine.shared
        var out = KSAccounts()
        out.options = (try? await e.call("util.accountOptions", [p])) ?? []
        out.main = (try? await e.call("util.accountOf", [p, owner, String?.none], as: String.self)) ?? owner
        let further: [JSON] = (try? await e.call("util.furtherAccounts", [p])) ?? []
        out.hasFurther = !further.isEmpty
        return out
    }

    var mainLabel: String { options.first { $0.value == main }?.label ?? String(localized: "Hauptkonto") }
}

/// "Läuft über Konto" – only when there are further accounts (like the web's AccountField).
struct KSAccountPicker: View {
    let accounts: KSAccounts
    @Binding var account: String?
    var label: LocalizedStringKey = "Läuft über Konto"
    var body: some View {
        if accounts.hasFurther || account != nil {
            Picker(label, selection: Binding(get: { (account != nil && account != accounts.main) ? account! : "" }, set: { account = $0.isEmpty ? nil : $0 })) {
                Text("Hauptkonto (\(accounts.mainLabel))").tag("")
                ForEach(accounts.options.filter { $0.value != accounts.main }, id: \.value) { Text($0.label).tag($0.value) }
            }
        }
    }
}

/// "Vertrag & Fristen" as form section (kind: debt or saving).
struct KSContractSection: View {
    enum Kind { case debt, saving }
    @Binding var contract: Contract?
    let kind: Kind
    let status: ContractStatus?
    @State private var open: Bool

    init(contract: Binding<Contract?>, kind: Kind, status: ContractStatus?) {
        _contract = contract
        self.kind = kind
        self.status = status
        _open = State(initialValue: KSContractSection.has(contract.wrappedValue))
    }

    static func has(_ c: Contract?) -> Bool {
        guard let c else { return false }
        let strings = [c.creditorId, c.endDate, c.extraConditions, c.fees, c.fixedRateUntil, c.iban, c.mandateRef, c.number, c.payee, c.prepaymentPenalty, c.startDate, c.summary]
        let numbers = [c.effectiveRate, c.extraFreeAmount, c.extraFreePercent, c.minTermMonths, c.noticeValue, c.renewalMonths]
        return strings.contains { ($0 ?? "") != "" } || numbers.contains { $0 != nil }
    }

    private var c: Contract { contract ?? Contract() }
    private func str(_ k: WritableKeyPath<Contract, String?>) -> Binding<String> {
        Binding(get: { c[keyPath: k] ?? "" }, set: { var n = c; n[keyPath: k] = $0; contract = n })
    }
    private func opt(_ k: WritableKeyPath<Contract, String?>) -> Binding<String?> {
        Binding(get: { c[keyPath: k] }, set: { var n = c; n[keyPath: k] = $0; contract = n })
    }
    private func num(_ k: WritableKeyPath<Contract, Double?>, positiveInt: Bool = false) -> Binding<Double?> {
        Binding(get: { c[keyPath: k] }, set: { v in
            var n = c
            n[keyPath: k] = positiveInt ? (v.map { $0.rounded() }.flatMap { $0 > 0 ? $0 : nil }) : v
            contract = n
        })
    }

    var body: some View {
        Section {
            DisclosureGroup(isExpanded: $open) {
                if let s = c.summary, !s.isEmpty { Text(s).font(.footnote).foregroundStyle(Theme.muted) }
                TextField("Vertragsnummer", text: str(\.number)).textContentType(.none).autocorrectionDisabled()
                KSDateField("Vertragsbeginn", iso: opt(\.startDate))
                KSDateField("Vertragsende", iso: opt(\.endDate))
                KSAmountField("Mindestlaufzeit (Monate)", value: num(\.minTermMonths, positiveInt: true), integer: true)
                KSAmountField("Kündigungsfrist", value: num(\.noticeValue, positiveInt: true), integer: true)
                Picker("Einheit", selection: Binding(get: { c.noticeUnit ?? .months }, set: { var n = c; n.noticeUnit = $0; contract = n })) {
                    Text("Tage").tag(NoticeUnit.days)
                    Text("Wochen").tag(NoticeUnit.weeks)
                    Text("Monate").tag(NoticeUnit.months)
                }
                KSAmountField("Verlängert sich um (Monate)", value: num(\.renewalMonths, positiveInt: true), placeholder: String(localized: "endet"), integer: true)
                if kind == .debt {
                    KSDateField("Zinsbindung bis", iso: opt(\.fixedRateUntil))
                    KSAmountField("Effektivzins %", value: num(\.effectiveRate))
                    KSAmountField("Sondertilgung frei (% p. a.)", value: num(\.extraFreePercent))
                    KSAmountField("oder (€ p. a.)", value: num(\.extraFreeAmount))
                    if let a = status?.extraAllowance { Text("Kostenlos pro Kalenderjahr: \(Fmt.money(a))").font(.footnote).foregroundStyle(Theme.muted) }
                    TextField("Sondertilgung darüber hinaus", text: str(\.extraConditions))
                    TextField("Vorfälligkeitsentschädigung", text: str(\.prepaymentPenalty))
                }
                TextField("Gebühren", text: str(\.fees))
                Text("Für den Bankabgleich").font(.caption.weight(.bold)).foregroundStyle(Theme.muted)
                TextField("Name auf dem Kontoauszug", text: str(\.payee)).autocorrectionDisabled()
                TextField("Mandatsreferenz", text: str(\.mandateRef)).autocorrectionDisabled()
                TextField("Gläubiger-ID", text: str(\.creditorId)).autocorrectionDisabled()
                TextField("IBAN Empfänger", text: str(\.iban)).autocorrectionDisabled().textInputAutocapitalization(.characters)
                TextField("Zusammenfassung", text: str(\.summary), axis: .vertical).lineLimit(3...6)
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Vertrag & Fristen")
                    let notes = [status?.noticeBy.map { String(localized: "kündbar bis \(Fmt.date($0))") }, kind == .debt ? status?.fixedRateUntil.map { String(localized: "Zinsbindung bis \(Fmt.date($0))") } : nil].compactMap { $0 }
                    if !notes.isEmpty { Text(notes.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted) }
                }
            }
        }
        .listRowBackground(Theme.surface)
    }
}

/// Read-only contract facts (detail pages).
struct KSContractFacts: View {
    let contract: Contract?
    let status: ContractStatus?
    var body: some View {
        let c = contract ?? Contract()
        let notice: String? = c.noticeValue.map { v in
            let n = Int(v)
            return switch c.noticeUnit ?? .months {
            case .days: String(localized: "\(n) Tage")
            case .weeks: String(localized: "\(n) Wochen")
            case .months: String(localized: "\(n) Monate")
            }
        }
        let rows: [(String, String?)] = [
            (String(localized: "Vertragsnummer"), c.number),
            (String(localized: "Vertragsbeginn"), c.startDate.map { Fmt.date($0) }),
            (String(localized: "Vertragsende"), c.endDate.map { Fmt.date($0) }),
            (String(localized: "Mindestlaufzeit"), c.minTermMonths.map { String(localized: "\(Int($0)) Monate") }),
            (String(localized: "Kündigungsfrist"), notice),
            (String(localized: "Verlängert sich um"), c.renewalMonths.map { String(localized: "\(Int($0)) Monate") }),
            (String(localized: "Kündbar bis"), status?.noticeBy.map { Fmt.date($0) }),
            (String(localized: "Nächstes Vertragsende"), status?.nextEnd.map { Fmt.date($0) }),
            (String(localized: "Zinsbindung bis"), (c.fixedRateUntil ?? status?.fixedRateUntil).map { Fmt.date($0) }),
            (String(localized: "Effektivzins"), c.effectiveRate.map { "\(KS.number($0)) %" }),
            (String(localized: "Sondertilgung frei"), c.extraFreePercent.map { String(localized: "\(KS.number($0)) % p. a.") } ?? c.extraFreeAmount.map { String(localized: "\(Fmt.money($0)) p. a.") }),
            (String(localized: "Kostenlos pro Kalenderjahr"), status?.extraAllowance.map { Fmt.money($0) }),
            (String(localized: "Sondertilgung darüber hinaus"), c.extraConditions),
            (String(localized: "Vorfälligkeitsentschädigung"), c.prepaymentPenalty),
            (String(localized: "Gebühren"), c.fees),
            (String(localized: "Name auf dem Kontoauszug"), c.payee),
            (String(localized: "Mandatsreferenz"), c.mandateRef),
            (String(localized: "Gläubiger-ID"), c.creditorId),
            (String(localized: "IBAN Empfänger"), c.iban),
        ]
        let shown = rows.filter { ($0.1 ?? "") != "" }
        if !shown.isEmpty || (c.summary ?? "") != "" {
            Section("Vertrag & Fristen") {
                if let s = c.summary, !s.isEmpty { Text(s).font(.footnote).foregroundStyle(Theme.muted) }
                ForEach(shown, id: \.0) { r in
                    LabeledContent(r.0) { Text(r.1 ?? "").multilineTextAlignment(.trailing) }
                }
            }
            .listRowBackground(Theme.surface)
        }
    }
}

/// Form look for sheets (dark PACE).
extension View {
    func ksForm() -> some View {
        scrollContentBackground(.hidden)
            .background(Theme.bg.ignoresSafeArea())
    }
}

// MARK: - store helpers

@MainActor
private func saveDebt(_ store: PlanStore?, _ d: Debt) async {
    guard let store, var p = store.project else { return }
    if let i = p.debts.firstIndex(where: { $0.id == d.id }) { p.debts[i] = d } else { p.debts.append(d) }
    await store.update(p)
}

@MainActor
private func deleteDebt(_ store: PlanStore?, _ id: String) async {
    guard let store, var p = store.project else { return }
    p.debts.removeAll { $0.id == id }
    await store.update(p)
}

/// "Als Planspiel anlegen": a new scenario from a computed project, then switch to it.
@MainActor
private func createScenario(_ model: AppModel, name: String, project: Project) async -> Bool {
    guard let store = model.store, let me = model.me else { return false }
    let id = KS.newId()
    await store.mutate("createScenarioFrom", [id, name, me.id, project])
    await store.setScenario(id)
    return true
}


/// Quick-fill suggestions for the free-text provider field (the chosen text is stored as typed).
private var PROVIDERS: [String] { ["PayPal", "Klarna", "Bank", String(localized: "Händler"), String(localized: "Sonstiges")] }

/// A new debt with the defaults of native.newDebt.
private func newDebt(_ p: Project, owner: String?) async -> Debt? {
    try? await Engine.shared.call("native.newDebt", [p, owner, todayISO()])
}

private struct DebtDraft: Identifiable {
    let debt: Debt
    let isNew: Bool
    var id: String { debt.id }
}

// MARK: - row

private struct DebtRow: View {
    let debt: Debt
    let s: DebtSummary?

    var body: some View {
        let plan = s?.plan
        let done = plan.map { $0.openCount == 0 } ?? false
        let progress = plan.map { $0.totalPayable > 0 ? min(1, $0.paidAmount / $0.totalPayable) : 0 } ?? 0
        let provider = debt.provider.isEmpty ? String(localized: "Sonstiges") : debt.provider
        let meta = [provider, "\(Fmt.money(debt.rate)) \(KS.intervalLabel(debt.interval))", debt.interestRate > 0 ? "\(KS.number(debt.interestRate)) %" : s?.kindLabel].compactMap { $0 }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: 7) {
            HStack(alignment: .firstTextBaseline) {
                Text(debt.name).font(.headline).lineLimit(1)
                DocCount(docs: debt.documents)
                Spacer()
                Money(value: plan?.remaining ?? 0, font: .headline.monospacedDigit())
            }
            KSProgress(value: progress, color: done ? Theme.pos : Theme.warn)
            HStack {
                Text(meta).lineLimit(1)
                Spacer()
                Text("bis \(KS.monthYear(plan?.endDate))")
            }
            .font(.caption).foregroundStyle(Theme.muted)
            if let plan {
                HStack(spacing: 8) {
                    if done {
                        KSBadge(text: String(localized: "abbezahlt"), color: Theme.pos)
                    } else if let w = plan.warning {
                        KSBadge(text: w, color: Theme.neg).lineLimit(1)
                    } else if plan.openCount <= 3 {
                        KSBadge(text: String(localized: "bald abbezahlt"), color: Theme.pos)
                    }
                    if let n = plan.nextDue { Text("nächste Rate \(Fmt.date(n))").font(.caption).foregroundStyle(Theme.muted) }
                }
            }
        }
        .padding(.vertical, 4)
        .opacity(done ? 0.7 : 1)
    }
}

// MARK: - detail

private struct PaymentRef: Identifiable {
    let payment: Payment
    var id: String { payment.originalDate + (payment.extra ? "x" : "") }
}

private struct DebtDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let debtId: String

    @State private var editing: DebtDraft?
    @State private var confirmDelete = false
    @State private var extraOpen = false
    @State private var selected: PaymentRef?
    @State private var removeExtra: Payment?

    var body: some View {
        Group {
            if let store = model.store, let project = store.project, let debt = project.debts.first(where: { $0.id == debtId }), let s = store.summary?.debts.first(where: { $0.id == debtId }) {
                content(store, project, debt, s)
            } else if model.store?.project == nil {
                ProgressView()
            } else {
                ContentUnavailableView("Nicht mehr vorhanden", systemImage: "creditcard.trianglebadge.exclamationmark")
            }
        }
        .pageBackground()
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder
    private func content(_ store: PlanStore, _ project: Project, _ debt: Debt, _ s: DebtSummary) -> some View {
        let plan = s.plan
        let isLoan = debt.kind == .loan
        let today = todayISO()
        let matched = Set(project.matches.filter { $0.id.hasPrefix("debt:\(debt.id):") }.compactMap { $0.id.split(separator: ":").dropFirst(2).first.map(String.init) })
        let allowance = store.summary?.contracts[debt.id]?.extraAllowance
        let hasShifts = plan.payments.contains { $0.shifted }
        List {
            Section {
                header(debt, s).listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            }
            if let w = plan.warning {
                Section { Label(w, systemImage: "exclamationmark.triangle.fill").foregroundStyle(Theme.neg).font(.subheadline) }
                    .listRowBackground(Theme.surface)
            }
            if plan.payments.count > 2 {
                Section("Restschuld") {
                    Chart(plan.payments, id: \.self) { p in
                        AreaMark(x: .value("Datum", KS.date(p.date)), y: .value("Rest", p.balanceAfter))
                            .foregroundStyle(LinearGradient(colors: [Theme.warn.opacity(0.35), Theme.warn.opacity(0.02)], startPoint: .top, endPoint: .bottom))
                        LineMark(x: .value("Datum", KS.date(p.date)), y: .value("Rest", p.balanceAfter))
                            .foregroundStyle(Theme.warn)
                        if p.extra {
                            PointMark(x: .value("Datum", KS.date(p.date)), y: .value("Rest", p.balanceAfter)).foregroundStyle(Theme.accent)
                        }
                    }
                    .chartXScale(domain: KS.date(plan.payments.first!.date)...KS.date(plan.payments.last!.date))
                    .chartYAxis { AxisMarks { v in AxisGridLine(); AxisValueLabel { if let d = v.as(Double.self) { Text(KS.axisMoney(d)) } } } }
                    .frame(height: 160)
                    .padding(.vertical, 6)
                }
                .listRowBackground(Theme.surface)
            }
            if plan.remaining > 0 {
                Section {
                    Button {
                        extraOpen = true
                    } label: {
                        Label("Sondertilgung simulieren…", systemImage: "bolt.fill")
                    }
                } footer: {
                    if let allowance { Text("Laut Vertrag kostenlos \(Fmt.money(allowance)) pro Jahr.") }
                }
                .listRowBackground(Theme.surface)
            }
            Section {
                ForEach(plan.payments, id: \.self) { p in
                    Button {
                        if !p.extra { selected = PaymentRef(payment: p) }
                    } label: {
                        PaymentRow(p: p, isLoan: isLoan, today: today, matched: matched.contains(p.originalDate), note: debt.overrides[p.originalDate]?.note)
                    }
                    .buttonStyle(.plain)
                    .swipeActions(edge: .leading) {
                        if !p.extra {
                            if p.paid {
                                Button("Offen", systemImage: "circle") { Task { await patch(debt.id, p.originalDate, ["paid": p.date < today ? .bool(false) : .null]) } }.tint(Theme.warn)
                            } else {
                                Button("Bezahlt", systemImage: "checkmark") { Task { await patch(debt.id, p.originalDate, ["paid": .bool(true)]) } }.tint(Theme.pos)
                            }
                        }
                    }
                    .swipeActions(edge: .trailing) {
                        if p.extra {
                            Button("Entfernen", systemImage: "trash", role: .destructive) { removeExtra = p }
                        } else if !p.paid {
                            Button("Schieben", systemImage: "calendar.badge.clock") { selected = PaymentRef(payment: p) }.tint(Theme.accent)
                        }
                    }
                }
            } header: {
                HStack {
                    Text("Zahlungsplan")
                    Spacer()
                    if hasShifts {
                        Button("Alle Verschiebungen zurücksetzen") {
                            Task {
                                guard let d = currentDebt() else { return }
                                if let nd: Debt = try? await Engine.shared.call("debt.resetShifts", [d]) { await saveDebt(model.store, nd) }
                            }
                        }
                        .font(.caption).textCase(nil)
                    }
                }
            } footer: {
                Text("Tippen = Zahlung bearbeiten oder verschieben · Wischen = bezahlt/offen · Status „automatisch“ = bezahlt, sobald das Datum vorbei ist")
            }
            .listRowBackground(Theme.surface)
            KSContractFacts(contract: debt.contract, status: store.summary?.contracts[debt.id])
            if !debt.note.isEmpty {
                Section("Notiz") { Text(debt.note).font(.subheadline) }.listRowBackground(Theme.surface)
            }
            Section {
                Button("Bearbeiten", systemImage: "pencil") { editing = DebtDraft(debt: debt, isNew: false) }
                Button("Löschen", systemImage: "trash", role: .destructive) { confirmDelete = true }
            }
            .listRowBackground(Theme.surface)
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .navigationTitle(debt.name)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("Bearbeiten", systemImage: "pencil") { editing = DebtDraft(debt: debt, isNew: false) }
                    Button("Löschen", systemImage: "trash", role: .destructive) { confirmDelete = true }
                } label: {
                    Image(systemName: "ellipsis")
                }
            }
        }
        .sheet(item: $editing) { e in DebtEditor(initial: e.debt, isNew: e.isNew).presentationSizing(.form) }
        .sheet(isPresented: $extraOpen) { ExtraPaymentSheet(debtId: debt.id, allowance: allowance).formSheet() }
        .sheet(item: $selected) { r in PaymentSheet(debtId: debt.id, payment: r.payment).formSheet() }
        .confirmationDialog("„\(debt.name)“ mit Zahlungsplan löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Löschen", role: .destructive) {
                Task {
                    await deleteDebt(model.store, debt.id)
                    dismiss()
                }
            }
        }
        .confirmationDialog("Sondertilgung entfernen?", isPresented: Binding(get: { removeExtra != nil }, set: { if !$0 { removeExtra = nil } }), titleVisibility: .visible, presenting: removeExtra) { p in
            Button("Entfernen", role: .destructive) {
                guard var d = currentDebt() else { return }
                var ep = d.extraPayments ?? [:]
                ep.removeValue(forKey: p.originalDate)
                d.extraPayments = ep
                Task { await saveDebt(model.store, d) }
            }
        }
    }

    private func currentDebt() -> Debt? { model.store?.project?.debts.first { $0.id == debtId } }

    private func patch(_ id: String, _ originalDate: String, _ patch: [String: JSON]) async {
        guard let d = currentDebt() else { return }
        if let nd: Debt = try? await Engine.shared.call("debt.setOverride", [d, originalDate, JSON.object(patch)]) { await saveDebt(model.store, nd) }
    }

    @ViewBuilder
    private func header(_ debt: Debt, _ s: DebtSummary) -> some View {
        let plan = s.plan
        let progress = plan.totalPayable > 0 ? min(1, plan.paidAmount / plan.totalPayable) : 0
        let done = plan.openCount == 0
        VStack(alignment: .leading, spacing: 12) {
            Text([debt.provider.isEmpty ? String(localized: "Sonstiges") : debt.provider, s.kindLabel, s.ownerName].joined(separator: " · ").uppercased())
                .font(.caption.weight(.bold)).tracking(1.1).foregroundStyle(Theme.warn)
            HStack(alignment: .firstTextBaseline) {
                Money(value: plan.remaining, font: .system(size: 34, weight: .heavy).monospacedDigit())
                Text("offen").font(.subheadline).foregroundStyle(Theme.muted)
                Spacer()
                if done { KSBadge(text: String(localized: "abbezahlt"), color: Theme.pos) }
            }
            KSProgress(value: progress, color: done ? Theme.pos : Theme.warn)
            Text("\(Fmt.money(plan.paidAmount)) von \(Fmt.money(plan.totalPayable)) bezahlt").font(.caption).foregroundStyle(Theme.muted)
            Grid(horizontalSpacing: 8, verticalSpacing: 8) {
                GridRow {
                    KSKeyValue(label: "Im Stichmonat", value: Fmt.money(s.refMonthPayment))
                    KSKeyValue(label: "Offene Raten", value: "\(Int(plan.openCount)) / \(plan.payments.count)")
                }
                GridRow {
                    KSKeyValue(label: "Ende", value: Fmt.date(plan.endDate))
                    if debt.kind == .loan {
                        KSKeyValue(label: "Zinsen gesamt", value: Fmt.money(plan.totalInterest))
                    } else {
                        KSKeyValue(label: "Nächste Rate", value: Fmt.date(plan.nextDue))
                    }
                }
            }
        }
        .card(padding: 18)
    }
}

private struct PaymentRow: View {
    let p: Payment
    let isLoan: Bool
    let today: String
    let matched: Bool
    let note: String?

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(Int(p.index))").font(.caption.monospacedDigit().weight(.semibold)).foregroundStyle(Theme.muted)
                .frame(width: 26, height: 26).background(Theme.surface2, in: .circle)
            VStack(alignment: .leading, spacing: 3) {
                Text(Fmt.date(p.date)).font(.subheadline.weight(.semibold).monospacedDigit())
                if p.shifted {
                    Text("↷ verschoben (war \(Fmt.date(p.originalDate)))").font(.caption).foregroundStyle(Theme.accent)
                }
                if isLoan {
                    Text("Zins \(Fmt.money(p.interest)) · Tilgung \(Fmt.money(p.principal))").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                }
                Text("Rest danach \(Fmt.money(p.balanceAfter))").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                if let note, !note.isEmpty { Text(note).font(.caption).foregroundStyle(Theme.text.opacity(0.8)).lineLimit(2) }
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 5) {
                Money(value: p.amount, font: .subheadline.monospacedDigit().weight(.semibold))
                status
            }
        }
        .padding(.vertical, 2)
        .opacity(p.paid && !p.extra ? 0.6 : 1)
        .contentShape(.rect)
    }

    @ViewBuilder private var status: some View {
        if p.extra {
            KSBadge(text: p.paid ? String(localized: "Sondertilgung ✓") : String(localized: "Sondertilgung"), color: Theme.accent)
        } else if matched {
            KSBadge(text: String(localized: "✓ Konto"), color: Theme.pos)
        } else if p.paid {
            KSBadge(text: String(localized: "bezahlt"), color: Theme.pos)
        } else if p.date < today {
            KSBadge(text: String(localized: "überfällig"), color: Theme.neg)
        } else {
            KSBadge(text: String(localized: "offen"))
        }
    }
}

// MARK: - payment sheet (date / paid / note / shift)

private struct PaymentSheet: View {
    enum PaidState: String, CaseIterable { case auto, paid, open }
    enum Unit: String { case days, months }

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let debtId: String
    let payment: Payment

    @State private var date = ""
    @State private var state: PaidState = .auto
    @State private var note = ""
    @State private var shiftAmount = 1
    @State private var unit: Unit = .months
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Betrag", value: Fmt.money(payment.amount))
                    if payment.interest > 0 || payment.principal > 0, model.store?.project?.debts.first(where: { $0.id == debtId })?.kind == .loan {
                        LabeledContent("Zins", value: Fmt.money(payment.interest))
                        LabeledContent("Tilgung", value: Fmt.money(payment.principal))
                    }
                    LabeledContent("Rest danach", value: Fmt.money(payment.balanceAfter))
                    if payment.shifted { LabeledContent("Ursprünglich fällig", value: Fmt.date(payment.originalDate)) }
                }
                .listRowBackground(Theme.surface)
                Section {
                    KSDateField("Fällig", required: $date)
                    Picker("Bezahlt?", selection: $state) {
                        Text("automatisch").tag(PaidState.auto)
                        Text("bezahlt").tag(PaidState.paid)
                        Text("offen").tag(PaidState.open)
                    }
                    TextField("Notiz", text: $note)
                } footer: {
                    Text("Datum ändern = einzelne Zahlung verschieben · Status „automatisch“ = bezahlt, sobald das Datum vorbei ist")
                }
                .listRowBackground(Theme.surface)
                if !payment.paid {
                    Section {
                        Stepper(value: $shiftAmount, in: -36...36) {
                            Text(unit == .days ? "\(shiftAmount) Tage" : "\(shiftAmount) Monate" as LocalizedStringKey).monospacedDigit()
                        }
                        Picker("Einheit", selection: $unit) {
                            Text("Tage").tag(Unit.days)
                            Text("Monate").tag(Unit.months)
                        }
                        .pickerStyle(.segmented)
                        Button("Ab hier schieben", systemImage: "calendar.badge.clock") { Task { await shift() } }
                            .disabled(shiftAmount == 0)
                    } header: {
                        Text("Ab hier schieben")
                    } footer: {
                        Text("Diese und alle folgenden Zahlungen verschieben.")
                    }
                    .listRowBackground(Theme.surface)
                }
            }
            .ksForm()
            .navigationTitle("Rate \(Int(payment.index)) · \(Fmt.date(payment.date))")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Übernehmen") { Task { await apply() } } }
            }
            .onAppear {
                guard !loaded else { return }
                loaded = true
                date = payment.date
                state = !payment.paidManual ? .auto : payment.paid ? .paid : .open
                note = model.store?.project?.debts.first { $0.id == debtId }?.overrides[payment.originalDate]?.note ?? ""
            }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Theme.bg)
    }

    private var debt: Debt? { model.store?.project?.debts.first { $0.id == debtId } }

    private func apply() async {
        let initialState: PaidState = !payment.paidManual ? .auto : payment.paid ? .paid : .open
        let initialNote = debt?.overrides[payment.originalDate]?.note ?? ""
        var patch: [String: JSON] = [:]
        if date != payment.date { patch["newDate"] = .string(date) }
        if state != initialState { patch["paid"] = state == .auto ? .null : .bool(state == .paid) }
        if note != initialNote { patch["note"] = .string(note) }
        if !patch.isEmpty, let d = debt, let nd: Debt = try? await Engine.shared.call("debt.setOverride", [d, payment.originalDate, JSON.object(patch)]) {
            await saveDebt(model.store, nd)
        }
        dismiss()
    }

    private func shift() async {
        guard let d = debt, let plan = model.store?.summary?.debts.first(where: { $0.id == debtId })?.plan else { return }
        if let nd: Debt = try? await Engine.shared.call("debt.shiftFollowing", [d, plan.payments, payment.index, Double(shiftAmount), unit.rawValue]) {
            await saveDebt(model.store, nd)
        }
        dismiss()
    }
}

// MARK: - extra repayment

private struct ExtraPaymentSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let debtId: String
    let allowance: Double?

    @State private var amount: Double?
    @State private var date = todayISO()
    @State private var effect: ExtraEffect?

    private var debt: Debt? { model.store?.project?.debts.first { $0.id == debtId } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    KSAmountField("Sondertilgung", value: $amount, placeholder: String(localized: "Betrag"))
                    KSDateField("am", required: $date)
                } footer: {
                    if let allowance, let d = debt {
                        let year = String(date.prefix(4))
                        let used = (d.extraPayments ?? [:]).filter { $0.key.hasPrefix(year) }.reduce(0) { $0 + $1.value }
                        let left = max(0, allowance - used)
                        let over = (amount ?? 0) > left + 0.005
                        Text(over
                             ? "Laut Vertrag kostenlos \(Fmt.money(allowance)) pro Jahr · \(year) noch frei: \(Fmt.money(left)) – darüber können Kosten anfallen (siehe Vertrag & Fristen)."
                             : "Laut Vertrag kostenlos \(Fmt.money(allowance)) pro Jahr · \(year) noch frei: \(Fmt.money(left))" as LocalizedStringKey)
                            .foregroundStyle(over ? Theme.neg : Theme.muted)
                    }
                }
                .listRowBackground(Theme.surface)
                if let e = effect {
                    Section("Wirkung") {
                        if debt?.kind == .loan {
                            LabeledContent("Spart Zinsen") { Text(Fmt.money(e.interestSaved)).foregroundStyle(Theme.pos).monospacedDigit() }
                        }
                        if e.paymentsSaved > 0 {
                            LabeledContent("Raten weniger", value: "\(Int(e.paymentsSaved))")
                            LabeledContent("Fertig am") {
                                VStack(alignment: .trailing) {
                                    Text(Fmt.date(e.endAfter)).foregroundStyle(Theme.pos)
                                    Text("statt \(Fmt.date(e.endBefore))").font(.caption).foregroundStyle(Theme.muted)
                                }
                            }
                        } else {
                            Text("Ende bleibt \(Fmt.date(e.endAfter)) – die letzte Rate wird kleiner.").font(.subheadline)
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            }
            .ksForm()
            .navigationTitle("Sondertilgung simulieren")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Schließen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Verbindlich eintragen") {
                        guard var d = debt, let a = amount, a > 0 else { return }
                        var ep = d.extraPayments ?? [:]
                        ep[date] = (ep[date] ?? 0) + a
                        d.extraPayments = ep
                        Task {
                            await saveDebt(model.store, d)
                            dismiss()
                        }
                    }
                    .disabled(effect == nil)
                }
            }
            .task(id: "\(amount ?? 0)|\(date)") {
                guard let d = debt, let a = amount, a > 0 else { effect = nil; return }
                effect = try? await Engine.shared.call("core.simulateExtra", [d, date, a, todayISO()])
            }
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Theme.bg)
    }
}

// MARK: - editor

private struct DebtEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let initial: Debt
    let isNew: Bool

    @State private var d: Debt
    @State private var tried = false
    @State private var accounts = KSAccounts()

    init(initial: Debt, isNew: Bool) {
        self.initial = initial
        self.isNew = isNew
        _d = State(initialValue: initial)
    }

    private var running: Bool { d.currentBalance != nil }

    private var errors: [String] {
        var e: [String] = []
        if d.name.trimmingCharacters(in: .whitespaces).isEmpty { e.append(String(localized: "Bezeichnung fehlt")) }
        let run = (d.kind == .loan || d.kind == .installments) && running
        if run && (d.currentBalance ?? 0) <= 0 { e.append(String(localized: "Restbetrag fehlt")) }
        if !run && d.amount <= 0 { e.append(String(localized: "Betrag fehlt")) }
        if (d.kind == .loan || (d.kind == .installments && run)) && d.rate <= 0 { e.append(String(localized: "Rate fehlt")) }
        if d.kind == .installments && !run && d.count < 1 { e.append(String(localized: "Anzahl Raten fehlt")) }
        return e
    }

    var body: some View {
        NavigationStack {
            if let project = model.store?.project {
                form(project)
                    .task(id: d.owner) { accounts = await KSAccounts.load(project, owner: d.owner) }
            }
        }
        .presentationBackground(Theme.bg)
    }

    private func form(_ project: Project) -> some View {
        let today = todayISO()
        return Form {
            Section {
                Picker("Art", selection: Binding(get: { d.kind }, set: { setKind($0) })) {
                    ForEach(EngineLabels.debtKinds, id: \.value) { Text($0.label).tag($0.value) }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            } footer: {
                Text(EngineLabels.debtKinds.first { $0.value == d.kind }?.hint ?? "")
            }
            Section {
                TextField("Bezeichnung (z. B. Sofa, Autokredit, Zalando-Bestellung)", text: $d.name)
                KSOwnerPicker(project: project, owner: $d.owner)
                KSAccountPicker(accounts: accounts, account: $d.account)
                LabeledContent("Anbieter") {
                    HStack {
                        TextField("Anbieter", text: $d.provider).multilineTextAlignment(.trailing)
                        Menu {
                            ForEach(PROVIDERS, id: \.self) { p in Button(p) { d.provider = p } }
                        } label: {
                            Image(systemName: "chevron.up.chevron.down").font(.caption)
                        }
                    }
                }
            }
            .listRowBackground(Theme.surface)

            switch d.kind {
            case .loan: loanSection(today)
            case .installments: installmentsSection(today)
            case .later, .once: laterSection()
            }

            Section {
                TextField("Notiz", text: $d.note, axis: .vertical)
            }
            .listRowBackground(Theme.surface)

            DocumentsSection(documents: $d.documents, suggest: d.name)

            KSContractSection(contract: $d.contract, kind: .debt, status: model.store?.summary?.contracts[d.id])

            if !isNew && !d.overrides.isEmpty {
                Section {
                    Text("Verschiebungen und „bezahlt“-Markierungen bleiben erhalten (Zahlungsplan öffnen zum Ändern).").font(.footnote).foregroundStyle(Theme.muted)
                }
                .listRowBackground(Color.clear)
            }
            if !errors.isEmpty && (tried || !d.name.isEmpty) {
                Section {
                    Text(errors.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.neg)
                }
                .listRowBackground(Color.clear)
            }
        }
        .ksForm()
        .paperlessPreload()
        .navigationTitle(isNew ? "Neue Zahlung / neuer Kredit" : "Bearbeiten" as LocalizedStringKey)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Übernehmen") {
                    tried = true
                    guard errors.isEmpty else { return }
                    var out = d
                    out.name = d.name.trimmingCharacters(in: .whitespaces)
                    Task {
                        await saveDebt(model.store, out)
                        dismiss()
                    }
                }
            }
        }
    }

    private func setKind(_ kind: DebtKind) {
        d.kind = kind
        if kind == .loan && d.provider != "Bank" { d.provider = "Bank" }
        if kind == .later, let p = d.purchaseDate { d.firstDueDate = KS.addDays(p, 30) }
    }

    @ViewBuilder
    private func loanSection(_ today: String) -> some View {
        let loanInterest = ((d.currentBalance ?? d.amount) * d.interestRate) / 100 / 12
        Section {
            KSAmountField("Kreditsumme", amount: $d.amount)
            KSAmountField("Sollzins % p.a.", amount: $d.interestRate)
            KSAmountField("Rate", amount: $d.rate)
            intervalPicker(recurringOnly: true)
            KSDateField("Auszahlung / Vertragsdatum", iso: $d.purchaseDate)
            KSDateField(d.currentBalance != nil ? "Nächste Rate fällig am" : "Erste Rate fällig am", required: $d.firstDueDate)
            KSAmountField("Läuft schon? Aktuelle Restschuld", value: Binding(get: { d.currentBalance }, set: { d.currentBalance = ($0 ?? 0) > 0 ? $0 : nil }), placeholder: String(localized: "leer = startet neu"))
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                if !running && d.firstDueDate < today {
                    Text("Die erste Rate liegt in der Vergangenheit – Raten vor heute gelten als bezahlt. Läuft der Kredit schon? Dann oben die aktuelle Restschuld und die *nächste* Fälligkeit eintragen.")
                }
                if d.rate > 0 && d.rate <= loanInterest {
                    Text("Die Rate deckt nicht einmal die Zinsen (\(Fmt.money(loanInterest))).").foregroundStyle(Theme.neg)
                }
            }
        }
        .listRowBackground(Theme.surface)
    }

    @ViewBuilder
    private func installmentsSection(_ today: String) -> some View {
        Section {
            Picker("Status", selection: Binding(get: { running }, set: { d.currentBalance = $0 ? (d.currentBalance ?? 0) : nil })) {
                Text("Neu gekauft").tag(false)
                Text("Läuft schon").tag(true)
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
        }
        if running {
            let bal = d.currentBalance ?? 0
            Section {
                KSAmountField("Aktueller Restbetrag", amount: Binding(get: { d.currentBalance ?? 0 }, set: { d.currentBalance = $0 }))
                KSAmountField("Rate", amount: $d.rate)
                intervalPicker(recurringOnly: true)
                KSDateField("Nächste Rate fällig am", required: $d.firstDueDate)
                KSAmountField("Ursprünglicher Preis (optional)", amount: $d.amount)
                KSDateField("Kaufdatum (optional)", iso: $d.purchaseDate)
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if d.firstDueDate < today {
                        Text("„Nächste Rate“ liegt in der Vergangenheit – sie würde vom Restbetrag abgezogen, als wäre sie schon bezahlt.")
                    }
                    if bal > 0 && d.rate > 0 {
                        let n = Int((bal / d.rate - 1e-9).rounded(.up))
                        let last = bal.truncatingRemainder(dividingBy: d.rate)
                        Text(last > 0.005 ? "Noch \(n) Raten (letzte Rate \(Fmt.money(last)))" : "Noch \(n) Raten" as LocalizedStringKey)
                    }
                }
            }
            .listRowBackground(Theme.surface)
        } else {
            let autoRate = d.count > 0 ? d.amount / d.count : 0
            Section {
                KSAmountField("Kaufpreis", amount: $d.amount)
                KSAmountField("Anzahl Raten", amount: Binding(get: { d.count }, set: { d.count = max(0, $0.rounded()) }), integer: true)
                KSAmountField("Rate (leer = Kaufpreis ÷ Raten)", amount: $d.rate, placeholder: autoRate > 0 ? Fmt.money(autoRate) : "")
                intervalPicker(recurringOnly: true)
                KSDateField("Kaufdatum", iso: $d.purchaseDate)
                KSDateField("Erste Rate fällig am", required: $d.firstDueDate)
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if d.firstDueDate < today {
                        Text("Die erste Rate liegt in der Vergangenheit – Raten vor heute gelten automatisch als bezahlt. **Läuft die Zahlung schon?**")
                        Button("Auf „Läuft schon“ umstellen") { d.currentBalance = 0 }.font(.footnote.weight(.semibold))
                    }
                    if d.rate > 0 && d.count > 0 {
                        let total = d.rate * d.count
                        Text(total > d.amount + 0.005 ? "Gesamt: \(Fmt.money(total)) (davon \(Fmt.money(total - d.amount)) Zinsen/Gebühren)" : "Gesamt: \(Fmt.money(total))" as LocalizedStringKey)
                    }
                }
            }
            .listRowBackground(Theme.surface)
        }
    }

    @ViewBuilder
    private func laterSection() -> some View {
        Section {
            KSAmountField("Betrag", amount: $d.amount)
            KSDateField("Kaufdatum", iso: Binding(get: { d.purchaseDate }, set: { v in
                d.purchaseDate = v
                if d.kind == .later, let v { d.firstDueDate = KS.addDays(v, 30) }
            }))
            KSDateField("Fällig am", required: $d.firstDueDate)
            if d.kind == .later, let p = d.purchaseDate {
                LabeledContent("Schnell") {
                    HStack(spacing: 6) {
                        ForEach([14, 30, 60], id: \.self) { n in
                            Button("+\(n) Tage") { d.firstDueDate = KS.addDays(p, n) }
                                .buttonStyle(.bordered).controlSize(.small).tint(Theme.accent)
                        }
                    }
                }
            }
        }
        .listRowBackground(Theme.surface)
    }

    private func intervalPicker(recurringOnly: Bool) -> some View {
        Picker("Intervall", selection: $d.interval) {
            ForEach(KS.intervals.filter { !recurringOnly || $0.value != .once }, id: \.value) { Text($0.label).tag($0.value) }
        }
    }
}

// MARK: - payoff strategies

private struct PayoffView: View {
    @Environment(AppModel.self) private var model
    @State private var extra: Double? = 0
    @State private var results: [PayoffResult] = []
    @State private var created: String?

    private static let labels: [PayoffStrategy: (title: String, hint: String)] = [
        .plan: (String(localized: "Wie geplant"), String(localized: "nur die regulären Raten")),
        .avalanche: (String(localized: "Lawine"), String(localized: "höchster Zins zuerst – spart am meisten Zinsen")),
        .snowball: (String(localized: "Schneeball"), String(localized: "kleinste Restschuld zuerst – schnelle Erfolge")),
    ]

    var body: some View {
        List {
            Section {
                Text("Rechnet alle laufenden Kredite und Ratenzahlungen Monat für Monat durch. Bei Lawine und Schneeball fließt der Zusatzbetrag und jede frei gewordene Rate in die nächste Schuld.")
                    .font(.subheadline).foregroundStyle(Theme.muted)
                KSAmountField("Zusätzlich pro Monat", value: $extra, placeholder: "0")
            }
            .listRowBackground(Theme.surface)
            if let created {
                Section {
                    Label("Planspiel „\(created)“ angelegt – du planst jetzt darin.", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.plan).font(.subheadline)
                }
                .listRowBackground(Theme.surface)
            }
            if let base = results.first {
                if base.order.isEmpty {
                    Section { Text("Keine offenen Kredite oder Raten.").foregroundStyle(Theme.muted) }.listRowBackground(Theme.surface)
                } else {
                    if results.count == 3 { chart }
                    ForEach(results, id: \.strategy) { r in column(r, base) }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .pageBackground()
        .navigationTitle("Abbauplan")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(model.store?.revision ?? 0)|\(extra ?? 0)") { await compute() }
    }

    private func compute() async {
        guard let p = model.store?.project else { return }
        let today = todayISO()
        var out: [PayoffResult] = []
        for s in [PayoffStrategy.plan, .avalanche, .snowball] {
            if let r: PayoffResult = try? await Engine.shared.call("core.payoff", [p, s == .plan ? 0 : (extra ?? 0), s.rawValue, today]) { out.append(r) }
        }
        results = out
    }

    private var chart: some View {
        Section("Zinsen gesamt") {
            Chart(results, id: \.strategy) { r in
                BarMark(x: .value("Zinsen", r.totalInterest), y: .value("Strategie", Self.labels[r.strategy]?.title ?? ""))
                    .foregroundStyle(r.strategy == .plan ? Theme.faint : r.strategy == .avalanche ? Theme.accent : Theme.warn)
                    .annotation(position: .trailing) { Text(Fmt.money(r.totalInterest)).font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted) }
            }
            .chartXAxis(.hidden)
            .frame(height: 120)
            .padding(.vertical, 6)
        }
        .listRowBackground(Theme.surface)
    }

    private func column(_ r: PayoffResult, _ base: PayoffResult) -> some View {
        let faster = KS.monthsBetween(r.debtFree, base.debtFree)
        let saved = KS.round2(base.totalInterest - r.totalInterest)
        let label = Self.labels[r.strategy] ?? ("", "")
        return Section {
            LabeledContent("Schuldenfrei", value: KS.monthShort(r.debtFree))
            LabeledContent("Zinsen") { Text(Fmt.money(r.totalInterest)).monospacedDigit() }
            if r.strategy != .plan {
                Text([faster > 0 ? String(localized: "\(faster) Monate früher") : String(localized: "nicht früher"),
                      saved > 0 ? String(localized: "\(Fmt.money(saved)) Zinsen gespart") : nil].compactMap { $0 }.joined(separator: " · "))
                    .font(.subheadline.weight(.semibold)).foregroundStyle(faster > 0 || saved > 0 ? Theme.pos : Theme.muted)
            }
            DisclosureGroup("Reihenfolge") {
                ForEach(Array(r.order.enumerated()), id: \.offset) { i, o in
                    HStack {
                        Text("\(i + 1). \(o.name)").font(.subheadline)
                        Spacer()
                        Text(KS.monthShort(o.month)).font(.caption).foregroundStyle(Theme.muted)
                    }
                }
            }
            if r.strategy != .plan {
                Button("Als Planspiel anlegen", systemImage: "wand.and.stars") { Task { await asScenario(r.strategy, label.title) } }
                    .disabled(model.me == nil)
            }
        } header: {
            VStack(alignment: .leading, spacing: 2) {
                Text(label.title).font(.headline).foregroundStyle(Theme.text)
                Text(label.hint).font(.caption).foregroundStyle(Theme.muted)
            }
            .textCase(nil)
        }
        .listRowBackground(Theme.surface)
    }

    /// The strategy as a scenario: its extra repayments recorded on the debts.
    private func asScenario(_ strategy: PayoffStrategy, _ title: String) async {
        guard let p = model.store?.project else { return }
        let e = extra ?? 0
        guard let add: [ScheduledExtra] = try? await Engine.shared.call("core.payoffSchedule", [p, e, strategy.rawValue, todayISO()]) else { return }
        var next = p
        next.debts = p.debts.map { d in
            let mine = add.filter { $0.debt == d.id }
            if mine.isEmpty { return d }
            var d = d
            var ep = d.extraPayments ?? [:]
            for x in mine { ep[x.date] = KS.round2((ep[x.date] ?? 0) + x.amount) }
            d.extraPayments = ep
            return d
        }
        let name = e > 0 ? String(localized: "\(title) + \(Fmt.money(e))/Monat") : title
        if await createScenario(model, name: name, project: next) { created = name }
    }
}

// MARK: - refinance

private struct RefinanceSheet: View {
    enum Mode: String { case months, rate }

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var picked: Set<String> = []
    @State private var payout = KS.nextMonthFirst(todayISO())
    @State private var interest: Double? = 6.0
    @State private var mode: Mode = .months
    @State private var months: Double? = 48
    @State private var rate: Double?
    @State private var fee: Double? = 0
    @State private var feeFinanced = true
    @State private var penalties: [String: Double] = [:]
    @State private var name = String(localized: "Umschuldung")
    @State private var result: RefinanceResult?

    private struct Candidate: Identifiable {
        let debt: Debt
        let remaining: Double
        var id: String { debt.id }
    }

    private func candidates(_ p: Project, _ s: Summary) -> [Candidate] {
        let rem = Dictionary(s.debts.map { ($0.id, $0.plan.remaining) }, uniquingKeysWith: { a, _ in a })
        return p.debts.filter { ($0.kind == .loan || $0.kind == .installments) && (rem[$0.id] ?? 0) > 0.005 }.map { Candidate(debt: $0, remaining: rem[$0.id] ?? 0) }
    }

    private func input(_ cands: [Candidate]) -> RefinanceInput? {
        guard !picked.isEmpty, let interest, mode == .rate ? (rate ?? 0) != 0 : (months ?? 0) != 0 else { return nil }
        let ids = cands.map(\.id).filter { picked.contains($0) }
        return RefinanceInput(debts: ids, fee: fee ?? 0, feeFinanced: feeFinanced, firstDueDate: nil, interestRate: interest, months: mode == .months ? months : nil, name: name, owner: nil, payoutDate: payout, penalties: penalties.filter { picked.contains($0.key) && $0.value != 0 }, rate: mode == .rate ? rate : nil)
    }

    var body: some View {
        NavigationStack {
            if let store = model.store, let p = store.project, let s = store.summary {
                let cands = candidates(p, s)
                let inp = input(cands)
                Form {
                    Section {
                        Text("Ein neuer Kredit löst die gewählten Raten zum Stichtag ab. Nichts wird geändert, bis du es als Planspiel anlegst.")
                            .font(.footnote).foregroundStyle(Theme.muted)
                    }
                    .listRowBackground(Color.clear)
                    Section("Ablösen") {
                        if cands.isEmpty { Text("Keine laufenden Kredite oder Raten.").foregroundStyle(Theme.muted) }
                        ForEach(cands) { c in
                            Toggle(isOn: Binding(get: { picked.contains(c.id) }, set: { if $0 { picked.insert(c.id) } else { picked.remove(c.id) } })) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(c.debt.name)
                                    Text(c.debt.kind == .loan ? "\(c.debt.provider) · Rest \(Fmt.money(c.remaining)) · \(KS.number(c.debt.interestRate)) %" : "\(c.debt.provider) · Rest \(Fmt.money(c.remaining)) · Ratenkauf" as LocalizedStringKey)
                                        .font(.caption).foregroundStyle(Theme.muted)
                                }
                            }
                            .tint(Theme.accent)
                            if picked.contains(c.id) {
                                KSAmountField("Vorfälligkeit (falls bekannt)", value: Binding(get: { penalties[c.id] }, set: { penalties[c.id] = $0 }))
                                    .font(.subheadline)
                            }
                        }
                    }
                    .listRowBackground(Theme.surface)
                    Section("Neuer Kredit") {
                        LabeledContent("Bezeichnung") { TextField("Umschuldung", text: $name).multilineTextAlignment(.trailing) }
                        KSDateField("Auszahlung / Ablösung am", required: $payout)
                        KSAmountField("Sollzins % p. a.", value: $interest)
                        Picker("Vorgabe", selection: $mode) {
                            Text("Laufzeit (Monate)").tag(Mode.months)
                            Text("Monatsrate").tag(Mode.rate)
                        }
                        .pickerStyle(.segmented)
                        if mode == .months {
                            KSAmountField("Laufzeit (Monate)", value: $months, integer: true)
                        } else {
                            KSAmountField("Monatsrate", value: $rate)
                        }
                        KSAmountField("Gebühr", value: $fee)
                        Toggle("mitfinanzieren", isOn: $feeFinanced).tint(Theme.accent)
                    }
                    .listRowBackground(Theme.surface)
                    if let r = result, inp != nil { resultSections(r) }
                }
                .ksForm()
                .navigationTitle("Umschuldung prüfen")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Schließen") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Als Planspiel anlegen") { Task { await create(p) } }
                            .disabled(result == nil || inp == nil || model.me == nil)
                    }
                }
                .task(id: RefiKey(input: inp, revision: store.revision)) {
                    guard let inp else { result = nil; return }
                    result = try? await Engine.shared.call("core.refinance", [p, inp, todayISO()])
                }
            } else {
                ProgressView()
            }
        }
        .presentationBackground(Theme.bg)
    }

    private struct RefiKey: Hashable {
        let input: RefinanceInput?
        let revision: Int
    }

    @ViewBuilder
    private func resultSections(_ r: RefinanceResult) -> some View {
        Section("Vergleich") {
            stat("Monatlich", Fmt.money(r.monthlyNew), String(localized: "statt \(Fmt.money(r.monthlyOld))"), r.monthlyNew < r.monthlyOld ? Theme.pos : r.monthlyNew > r.monthlyOld ? Theme.neg : Theme.muted)
            stat("Noch zu zahlen", Fmt.money(r.newTotal), r.saving >= 0 ? String(localized: "\(Fmt.money(r.saving)) günstiger (statt \(Fmt.money(r.oldTotal)))") : String(localized: "\(Fmt.money(-r.saving)) teurer (statt \(Fmt.money(r.oldTotal)))"), r.saving > 0 ? Theme.pos : Theme.neg)
            VStack(alignment: .leading, spacing: 3) {
                Text(r.breakEven != nil ? "Lohnt sich ab" : "Lohnt sich" as LocalizedStringKey).font(.caption).foregroundStyle(Theme.muted)
                Text(r.breakEven.map { KS.monthName($0) } ?? String(localized: "insgesamt nicht")).font(.title3.weight(.bold))
                if r.breakEven == nil && r.monthlyNew < r.monthlyOld {
                    Text("dafür \(Fmt.money(r.monthlyOld - r.monthlyNew)) weniger im Monat").font(.caption).foregroundStyle(Theme.muted)
                }
                Text("neuer Kredit: \(Fmt.money(r.newDebt.amount)), fertig \(r.newPlanEnd.map { Fmt.date($0) } ?? "–")").font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .listRowBackground(Theme.surface)
        if !r.warnings.isEmpty {
            Section {
                ForEach(r.warnings, id: \.self) { Label($0, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(Theme.warn) }
            }
            .listRowBackground(Theme.surface)
        }
        Section("Abgelöst") {
            ForEach(r.old, id: \.id) { o in
                refiRow(o.name, balance: o.balance, payments: o.futurePayments, interest: o.futureInterest, end: o.endDate, bold: false)
            }
            refiRow(name.isEmpty ? String(localized: "Umschuldung") : name, balance: r.newDebt.amount, payments: r.newPayments, interest: r.newInterest, end: r.newPlanEnd, bold: true)
        }
        .listRowBackground(Theme.surface)
        if !r.months.isEmpty {
            let without = String(localized: "Ohne Umschuldung"), with = String(localized: "Mit Umschuldung")
            Section("Monatliche Raten mit und ohne Umschuldung") {
                Chart {
                    ForEach(r.months, id: \.month) { m in
                        LineMark(x: .value("Monat", KS.date("\(m.month)-01")), y: .value("Betrag", m.old), series: .value("Reihe", without))
                            .foregroundStyle(by: .value("Reihe", without))
                            .interpolationMethod(.stepEnd)
                        LineMark(x: .value("Monat", KS.date("\(m.month)-01")), y: .value("Betrag", m.new), series: .value("Reihe", with))
                            .foregroundStyle(by: .value("Reihe", with))
                            .interpolationMethod(.stepEnd)
                    }
                }
                .chartForegroundStyleScale([without: Theme.warn, with: Theme.accent])
                .chartLegend(position: .bottom)
                .frame(height: 200)
                .padding(.vertical, 6)
            }
            .listRowBackground(Theme.surface)
        }
    }

    private func stat(_ label: LocalizedStringKey, _ value: String, _ delta: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).font(.title3.weight(.bold).monospacedDigit())
            Text(delta).font(.caption).foregroundStyle(color)
        }
    }

    private func refiRow(_ title: String, balance: Double, payments: Double, interest: Double, end: String?, bold: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(title).font(bold ? .subheadline.weight(.bold) : .subheadline)
                Spacer()
                Text(Fmt.money(balance)).font(.subheadline.monospacedDigit())
            }
            let endText = end.map { Fmt.date($0) } ?? "–"
            Text(bold
                 ? "entfällt \(Fmt.money(payments)) · davon Zinsen \(Fmt.money(interest)) · fertig \(endText)"
                 : "entfällt \(Fmt.money(payments)) · davon Zinsen \(Fmt.money(interest)) · wäre fertig \(endText)" as LocalizedStringKey)
                .font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
        }
    }

    private func create(_ project: Project) async {
        guard let r = result else { return }
        let title = name.trimmingCharacters(in: .whitespaces).isEmpty ? String(localized: "Umschuldung") : name.trimmingCharacters(in: .whitespaces)
        var next = project
        next.debts = project.debts.map { d in
            guard let o = r.old.first(where: { $0.id == d.id }), o.balance > 0 else { return d }
            var d = d
            var ep = d.extraPayments ?? [:]
            ep[payout] = KS.round2((ep[payout] ?? 0) + o.balance)
            d.extraPayments = ep
            return d
        }
        var nd = r.newDebt
        nd.id = KS.newId()
        nd.name = title
        next.debts.append(nd)
        if r.cashFee > 0 {
            next.costs.append(Entry(account: nil, amount: r.cashFee, category: "Kredite & Raten", contract: nil, documents: nil, endDate: nil, id: KS.newId(), interval: .once, name: String(localized: "Gebühr \(title)"), note: "", owner: nd.owner, startDate: payout))
        }
        if await createScenario(model, name: title, project: next) { dismiss() }
    }
}
