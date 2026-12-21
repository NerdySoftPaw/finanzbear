import AuthenticationServices
import SwiftUI
import UniformTypeIdentifiers

// Konten: all accounts grouped by person (today's balance, month end, total), the bookings
// of a month per account, assigning bookings (by hand, Taler, by payee, rules), missing
// receipts, bank connections and statement import. Counterpart of
// web/src/components/Accounts.tsx (+ AccountList, TalerMatch, BulkAssign, Rules, Receipts,
// ImportDialog/ReconcilePanel, bank.ts). All finance logic runs in the engine.

// MARK: - Root

struct KontenView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    var open: (Area) -> Void

    @State private var derived = KontenDerived()
    @State private var bank = KontenBank()
    @State private var connectingBank = false
    @State private var sheet: KontenSheet?
    @State private var toast: String?

    init(open: @escaping (Area) -> Void = { _ in }) {
        self.open = open
    }

    struct KontenDerived {
        var accounts: [AccountStatus] = []
        var forecasts: [Forecast] = []
        var receipts = 0
        var openCount = 0
    }

    var body: some View {
        Group {
            if let store = model.store, let project = store.project {
                content(store, project)
                    .task(id: store.revision) { await derive(project) }
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Konten")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: KontenRoute.self) { route in
            switch route {
            case .ledger(let id): KontenLedgerView(accountId: id, bank: bank)
            case .open: KontenOpenView(bank: bank)
            case .rules: KontenRulesView()
            case .receipts: KontenReceiptsView()
            case .bank: KontenBankView(bank: bank)
            case .fints: FintsView()
            case .ebLocal: EnableBankingLocalView()
            }
        }
        .kontenSheets($sheet, bank: bank, toast: $toast)
        .sheet(isPresented: $connectingBank, onDismiss: { Task { await loadBank() } }) {
            BankConnectSheet(bank: bank).presentationBackground(Theme.bg).formSheet()
        }
        .kontenToast($toast)
        .task(id: model.store?.planId) { await loadBank() }
        .onChange(of: scenePhase) { _, phase in
            // Back in the app (e.g. after a bank consent elsewhere): show the current connections.
            if phase == .active { Task { await loadBank() } }
        }
    }

    private func loadBank() async {
        guard let store = model.store, store.scenarioId == nil else { return }
        // Local mode: the own Enable Banking connections, at most every 6 hours.
        if model.local {
            await EbSync.run(store: store, force: false)
            return
        }
        await bank.load(api: model.api, planId: store.planId)
    }

    @ViewBuilder
    private func content(_ store: PlanStore, _ p: Project) -> some View {
        let planning = store.scenarioId != nil
        let groups = KT.groups(p, derived.accounts, me: store.myPersonId)
        let known = derived.accounts.filter { $0.balance != nil }
        List {
            if !known.isEmpty {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("ALLE KONTEN · SUMME HEUTE").font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(Theme.accent)
                        KontenAmount(value: known.reduce(0) { $0 + ($1.balance ?? 0) }, font: .system(size: 36, weight: .heavy).monospacedDigit())
                            .minimumScaleFactor(0.6).lineLimit(1)
                    }
                    .padding(.vertical, 6)
                }
                .listRowBackground(Theme.surface)
            }
            Section {
                NavigationLink(value: KontenRoute.ledger(nil)) {
                    KontenNavRow(symbol: "list.bullet.rectangle", tone: .accent, title: String(localized: "Alle Buchungen"), sub: String(localized: "Monatsweise mit Status und Kontostand"))
                }
                if !planning {
                    NavigationLink(value: KontenRoute.open) {
                        KontenNavRow(symbol: "link", tone: derived.openCount > 0 ? .warn : .pos, title: String(localized: "Offene Buchungen"),
                                     sub: derived.openCount == 0 ? String(localized: "Alles zugeordnet") : String(localized: "Zuordnen – von Hand, mit Taler oder nach Empfänger"), count: derived.openCount)
                    }
                    if derived.receipts > 0 {
                        NavigationLink(value: KontenRoute.receipts) {
                            KontenNavRow(symbol: "doc.text.magnifyingglass", tone: .warn, title: String(localized: "Belege fehlen"), sub: String(localized: "\(derived.receipts) Käufe ab 100 € ohne Beleg (Garantie, Steuer)"), count: derived.receipts)
                        }
                    }
                    NavigationLink(value: KontenRoute.rules) {
                        KontenNavRow(symbol: "arrow.triangle.branch", tone: .accent, title: String(localized: "Zuordnungsregeln"), sub: p.rules.isEmpty ? String(localized: "noch keine") : String(localized: "\(p.rules.count) aktiv"))
                    }
                    if !planning && (Fints.available || bank.enabled || model.local) {
                        Button { connectingBank = true } label: {
                            KontenNavRow(symbol: "plus.circle", tone: .accent, title: String(localized: "Bank verbinden"), sub: String(localized: "Suchen – finanzbear wählt den Weg (FinTS oder Enable Banking)"))
                        }
                        .buttonStyle(.plain)
                    }
                    if Fints.available {
                        NavigationLink(value: KontenRoute.fints) {
                            KontenNavRow(symbol: "building.columns.circle", tone: .accent, title: String(localized: "Bankzugang (FinTS)"), sub: String(localized: "Umsätze und Kontostand direkt von deiner Bank"))
                        }
                    }
                    if model.local {
                        NavigationLink(value: KontenRoute.ebLocal) {
                            KontenNavRow(symbol: "building.columns", tone: .accent, title: String(localized: "Bankverbindungen (Enable Banking)"),
                                         sub: EnableBankingKey.stored ? String(localized: "PayPal, Revolut, Volkswagen Bank & Co. abrufen") : String(localized: "Eigene Enable-Banking-Anwendung hinterlegen"))
                        }
                    }
                    if bank.enabled {
                        NavigationLink(value: KontenRoute.bank) {
                            KontenNavRow(symbol: "building.columns", tone: bank.links.contains { $0.warn } ? .warn : .accent, title: String(localized: "Bankverbindungen"),
                                         sub: bank.links.isEmpty ? (bank.ownKey ? String(localized: "Kontostand und Buchungen automatisch abrufen") : String(localized: "Eigene Enable-Banking-Anwendung hinterlegen")) : String(localized: "\(bank.links.count) verbunden · \(KT.ago(bank.links.compactMap(\.lastSync).max()))"))
                        }
                    }
                }
            }
            .listRowBackground(Theme.surface)
            ForEach(groups) { g in
                Section {
                    ForEach(g.accounts, id: \.id) { a in
                        NavigationLink(value: KontenRoute.ledger(a.id)) {
                            KontenAccountRow(a: a, kind: KT.kind(p, a.id), parts: KT.detail(a, link: bank.link(a.id), forecast: derived.forecasts.first { $0.account == a.id }))
                        }
                        .swipeActions(edge: .trailing) {
                            Button("Bearbeiten", systemImage: "pencil") { sheet = .account(KT.stored(p, a.id), name: a.name) }.tint(Theme.accent)
                        }
                        .swipeActions(edge: .leading) {
                            Button("Kontostand", systemImage: "eurosign") { sheet = .balance(a.id) }.tint(Theme.pos)
                        }
                        .contextMenu {
                            Button("Kontostand eintragen", systemImage: "eurosign") { sheet = .balance(a.id) }
                            Button("Konto bearbeiten", systemImage: "pencil") { sheet = .account(KT.stored(p, a.id), name: a.name) }
                        }
                    }
                } header: {
                    HStack {
                        Text(g.name)
                        Spacer()
                        if let t = g.total { Text(Fmt.money(t)).monospacedDigit().foregroundStyle(t < 0 ? Theme.neg : Theme.text) }
                    }
                }
                .listRowBackground(Theme.surface)
            }
            if planning {
                Section {
                    Text("Buchungen, Zuordnungen und Kontostände sind Tatsachen: Sie werden auch im Planspiel in den echten Daten gespeichert.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
                .listRowBackground(Theme.surface)
            } else {
                Section {
                    Button { sheet = .account(KT.newAccount(p, me: store.myPersonId), name: "") } label: {
                        Label("Konto hinzufügen", systemImage: "plus.circle")
                    }
                } footer: {
                    Text("Weiteres Konto: Girokonto, Kreditkarte, PayPal, Tagesgeld, Depot, Bargeld")
                }
                .listRowBackground(Theme.surface)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .refreshable {
            if !planning && !bank.links.isEmpty { await bank.sync() } else { await store.refresh() }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("Buchung eintragen", systemImage: "plus") { sheet = .booking(KT.newBooking(p, account: nil), isNew: true) }
                    if !planning {
                        Button("Kontoauszug importieren", systemImage: "doc.text") { sheet = .importCSV }
                        Button("Konto hinzufügen", systemImage: "creditcard") { sheet = .account(KT.newAccount(p, me: store.myPersonId), name: "") }
                        if !bank.links.isEmpty {
                            Button(bank.busy ? "Abruf …" : "Jetzt abrufen" as LocalizedStringKey, systemImage: "arrow.clockwise") { Task { await bank.sync() } }
                                .disabled(bank.busy)
                        }
                    }
                } label: {
                    Image(systemName: "plus").accessibilityLabel("Hinzufügen")
                }
            }
        }
        .overlay(alignment: .top) {
            if let e = bank.error { KontenErrorBanner(text: e) { bank.error = nil } }
        }
    }

    private func derive(_ p: Project) async {
        let e = Engine.shared
        let today = todayISO()
        let (first, last) = KT.monthBounds(String(today.prefix(7)))
        var d = KontenDerived()
        if let l: AccountLedger = try? await e.call("core.accountLedger", [p, first, last, today]) { d.accounts = l.accounts }
        d.forecasts = (try? await e.call("core.balanceForecast", [p, today, 60])) ?? []
        let receipts: [OpenBooking] = (try? await e.call("core.missingReceipts", [p, today, 100])) ?? []
        d.receipts = receipts.count
        d.openCount = KT.openBookings(p).count
        derived = d
    }
}

// MARK: - Navigation, sheets, toast

enum KontenRoute: Hashable {
    case ledger(String?)
    case open, rules, receipts, bank, fints, ebLocal
}

enum KontenSheet: Identifiable {
    case booking(Booking, isNew: Bool)
    case account(Account, name: String)
    case balance(String)
    case taler([Booking])
    case bulk
    case importCSV
    case rule(Rule, isNew: Bool)

    var id: String {
        switch self {
        case .booking(let b, _): "booking:\(b.id)"
        case .account(let a, _): "account:\(a.id)"
        case .balance(let id): "balance:\(id)"
        case .taler: "taler"
        case .bulk: "bulk"
        case .importCSV: "import"
        case .rule(let r, _): "rule:\(r.id)"
        }
    }
}

struct KontenSheets: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var sheet: KontenSheet?
    let bank: KontenBank
    @Binding var toast: String?

    func body(content: Content) -> some View {
        content.sheet(item: $sheet) { s in
            Group {
                switch s {
                case .booking(let b, let isNew): KontenBookingSheet(initial: b, isNew: isNew, toast: $toast)
                case .account(let a, let name): KontenAccountSheet(initial: a, name: name, bank: bank)
                case .balance(let id): KontenBalanceSheet(accountId: id)
                case .taler(let list): KontenTalerSheet(bookings: list, toast: $toast)
                case .bulk: KontenBulkSheet()
                case .importCSV: KontenImportSheet(toast: $toast)
                case .rule(let r, let isNew): KontenRuleSheet(initial: r, isNew: isNew)
                }
            }
            .environment(model)
            .presentationBackground(Theme.bg)
            .presentationSizing(.form)
        }
    }
}

struct KontenToast: ViewModifier {
    @Binding var text: String?
    func body(content: Content) -> some View {
        content.overlay(alignment: .bottom) {
            if let t = text {
                Text(t)
                    .font(.footnote.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .glassEffect(.regular, in: .capsule)
                    .padding(.horizontal).padding(.bottom, 12)
                    .onTapGesture { text = nil }
                    .task(id: t) {
                        try? await Task.sleep(for: .seconds(4))
                        if text == t { text = nil }
                    }
            }
        }
        .animation(.snappy, value: text)
    }
}

extension View {
    func kontenSheets(_ sheet: Binding<KontenSheet?>, bank: KontenBank, toast: Binding<String?>) -> some View {
        modifier(KontenSheets(sheet: sheet, bank: bank, toast: toast))
    }
    func kontenToast(_ text: Binding<String?>) -> some View { modifier(KontenToast(text: text)) }
    /// Form/List inside a sheet in the PACE look.
    func kontenForm() -> some View { scrollContentBackground(.hidden).background(Theme.bg.ignoresSafeArea()) }
}

// MARK: - Small views

struct KontenAmount: View {
    let value: Double
    var font: Font = .subheadline.monospacedDigit().weight(.semibold)
    var body: some View {
        Text(Fmt.money(value)).font(font).foregroundStyle(value < 0 ? Theme.neg : Theme.text)
    }
}

struct KontenNavRow: View {
    let symbol: String
    let tone: Tone
    let title: String
    var sub: String?
    var count = 0
    var body: some View {
        HStack(spacing: 12) {
            ToneTile(symbol: symbol, tone: tone)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                if let sub { Text(sub).font(.caption).foregroundStyle(Theme.muted).lineLimit(2) }
            }
            Spacer(minLength: 4)
            if count > 0 { CountPill(count: count) }
        }
        .padding(.vertical, 2)
    }
}

struct KontenErrorBanner: View {
    let text: String
    let close: () -> Void
    var body: some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(Theme.neg)
            .padding(12)
            .glassEffect(.regular, in: .rect(cornerRadius: 14))
            .padding(.horizontal)
            .onTapGesture(perform: close)
    }
}

struct KontenAccountRow: View {
    let a: AccountStatus
    let kind: AccountKind
    let parts: [(text: String, warn: Bool)]

    var body: some View {
        let color = KT.kindColor(kind)
        HStack(spacing: 12) {
            Text(String(a.name.prefix(1)).uppercased())
                .font(.headline)
                .foregroundStyle(color)
                .frame(width: 42, height: 42)
                .background(color.opacity(0.15), in: .rect(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 2) {
                Text(a.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(line).font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 2) {
                if let b = a.balance {
                    KontenAmount(value: b)
                    if let m = a.monthEnd {
                        Text("Monatsende \(Fmt.money(m))").font(.caption.monospacedDigit()).foregroundStyle(m < 0 ? Theme.neg : Theme.muted)
                    }
                } else {
                    Text("Stand fehlt").font(.footnote).foregroundStyle(Theme.accent)
                }
            }
        }
        .padding(.vertical, 2)
    }

    private var line: AttributedString {
        var s = AttributedString([KT.kindLabel(kind), a.bank].filter { !$0.isEmpty }.joined(separator: " · "))
        for p in parts {
            var x = AttributedString(" · \(p.text)")
            if p.warn { x.foregroundColor = Theme.warn }
            s += x
        }
        return s
    }
}

struct KontenStatusBadge: View {
    let status: RowStatus
    var body: some View {
        let s = KT.status(status)
        Text(s.label)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(s.color)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(s.color.opacity(0.15), in: .capsule)
    }
}

struct KontenLedgerRowView: View {
    let r: LedgerRow
    let accountName: String?
    let showBalance: Bool
    var date: String?
    /// Documents of the booking behind the row (paperclip).
    var docs: [String: DocRef]?
    /// Debit and its return booking (Rücklastschrift): both are handled, the payment is open again.
    var returnPair = false

    var body: some View {
        HStack(spacing: 12) {
            if let date { DateTile(iso: date) }
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Text(r.name.isEmpty ? "–" : r.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                    DocCount(docs: docs)
                }
                Text(sub).font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 4) {
                Text(KT.signed(r.amount))
                    .font(.subheadline.monospacedDigit().weight(.semibold))
                    .foregroundStyle(r.amount >= 0 ? Theme.pos : Theme.neg)
                HStack(spacing: 6) {
                    if showBalance, let b = r.balance { Text(Fmt.money(b)).font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted) }
                    if returnPair {
                        Text("Rücklastschrift")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .foregroundStyle(Theme.neg)
                            .background(Theme.neg.opacity(0.15), in: .capsule)
                    } else {
                        KontenStatusBadge(status: r.status)
                    }
                }
            }
        }
        .opacity(r.status == .missing ? 0.55 : 1)
        .contentShape(Rectangle())
    }

    private var sub: String {
        var parts = [KT.rowKind(r.kind)]
        if let accountName { parts.append(accountName) }
        if !r.detail.isEmpty && r.detail != r.name { parts.append(r.detail) }
        return parts.joined(separator: " · ")
    }
}

struct KontenBookingRow: View {
    let b: Booking
    let accountName: String
    var body: some View {
        HStack(spacing: 12) {
            DateTile(iso: b.date)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Text(KT.title(b)).font(.subheadline.weight(.semibold)).lineLimit(1)
                    DocCount(docs: b.documents)
                }
                Text([accountName, b.payee.isEmpty ? "" : b.purpose].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 6)
            Text(KT.signed(b.amount)).font(.subheadline.monospacedDigit().weight(.semibold)).foregroundStyle(b.amount >= 0 ? Theme.pos : Theme.neg)
        }
        .contentShape(Rectangle())
    }
}

/// Radio-style choice row (booking dialog "Gehört zu").
struct KontenRadio: View {
    let on: Bool
    let title: String
    var sub: String?
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: on ? "largecircle.fill.circle" : "circle")
                    .font(.title3)
                    .foregroundStyle(on ? Theme.accent : Theme.faint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                    if let sub { Text(sub).font(.caption).foregroundStyle(Theme.muted) }
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Checkbox row (collective debit, statement reconciliation).
struct KontenCheck: View {
    let on: Bool
    let title: String
    var sub: String?
    var subColor: Color = Theme.muted
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(on ? Theme.accent : Theme.faint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline).foregroundStyle(Theme.text)
                    if let sub { Text(sub).font(.caption).foregroundStyle(subColor) }
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Ledger (bookings of a month)

struct KontenLedgerView: View {
    @Environment(AppModel.self) private var model
    let accountId: String?
    let bank: KontenBank

    @State private var month = String(todayISO().prefix(7))
    @State private var query = ""
    @State private var ledger: AccountLedger?
    @State private var forecast: Forecast?
    @State private var sheet: KontenSheet?
    @State private var toast: String?
    @State private var deleting: Booking?

    var body: some View {
        Group {
            if let store = model.store, let p = store.project {
                list(store, p)
                    .task(id: "\(store.revision)|\(month)") { await derive(p) }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "Suchen …")
        .kontenSheets($sheet, bank: bank, toast: $toast)
        .kontenToast($toast)
        .confirmationDialog(deleting.map { String(localized: "Buchung „\(KT.title($0))“ löschen?") } ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { b in
            Button("Löschen", role: .destructive) { Task { await delete(b) } }
        }
    }

    private var title: String {
        guard let accountId else { return String(localized: "Alle Buchungen") }
        return ledger?.accounts.first { $0.id == accountId }?.name ?? model.store?.project.map { KT.accountName($0, accountId) } ?? String(localized: "Konto")
    }

    private func derive(_ p: Project) async {
        let (first, last) = KT.monthBounds(month)
        let today = todayISO()
        ledger = try? await Engine.shared.call("core.accountLedger", [p, first, last, today])
        if let accountId {
            let all: [Forecast] = (try? await Engine.shared.call("core.balanceForecast", [p, today, 60])) ?? []
            forecast = all.first { $0.account == accountId }
        }
    }

    @ViewBuilder
    private func list(_ store: PlanStore, _ p: Project) -> some View {
        let planning = store.scenarioId != nil
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let rows = Array((ledger?.rows ?? [])
            .filter { accountId == nil || $0.account == accountId }
            .filter { q.isEmpty || "\($0.name) \($0.detail)".lowercased().contains(q) }
            .reversed())
        let upcoming = rows.filter { $0.status == .upcoming }
        let days = KT.byDay(rows.filter { $0.status != .upcoming })
        let shown = (ledger?.accounts ?? []).filter { accountId == nil || $0.id == accountId }
        let (first, last) = KT.monthBounds(month)
        let unmatched = KT.openBookings(p).filter { $0.date >= first && $0.date <= last && (accountId == nil || $0.account == accountId) }
        let today = todayISO()
        List {
            if let accountId, let status = shown.first {
                Section { header(p, accountId, status) }.listRowBackground(Theme.surface)
            }
            Section {
                monthNav
                HStack(spacing: 6) {
                    Text("Eingänge").foregroundStyle(Theme.muted)
                    Text(Fmt.money(shown.reduce(0) { $0 + $1.incoming })).monospacedDigit().foregroundStyle(Theme.pos)
                    Text("· Ausgänge").foregroundStyle(Theme.muted)
                    Text(Fmt.money(shown.reduce(0) { $0 + $1.outgoing })).monospacedDigit().foregroundStyle(Theme.neg)
                }
                .font(.footnote)
                if !planning && !unmatched.isEmpty {
                    Button { sheet = .taler(unmatched) } label: {
                        Label("Taler ordnet zu (\(unmatched.count) offen)", systemImage: "sparkles")
                    }
                }
            } footer: {
                if accountId == nil { Text("Überweisungen aufs Gemeinschaftskonto zählen auf beiden Seiten") }
            }
            .listRowBackground(Theme.surface)

            if !upcoming.isEmpty {
                Section("Anstehend in diesem Monat (\(upcoming.count))") {
                    ForEach(upcoming.reversed(), id: \.ktId) { r in rowView(p, r, date: r.date) }
                }
                .listRowBackground(Theme.surface)
            }
            if days.isEmpty && upcoming.isEmpty {
                Section {
                    HStack(spacing: 14) {
                        Taler(pose: .sleep, size: 64)
                        Text(q.isEmpty ? "In diesem Monat gibt es noch keine Buchungen." : "Keine Buchung gefunden." as LocalizedStringKey).foregroundStyle(Theme.muted)
                    }
                }
                .listRowBackground(Theme.surface)
            } else {
                ForEach(days, id: \.day) { d in
                    Section(d.day == today ? String(localized: "Heute") : Fmt.date(d.day)) {
                        ForEach(d.rows, id: \.ktId) { r in rowView(p, r, date: nil) }
                    }
                    .listRowBackground(Theme.surface)
                }
            }
            if planning {
                Section {
                    Text("Buchungen, Zuordnungen und Kontostände sind Tatsachen: Sie werden auch im Planspiel in den echten Daten gespeichert.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
                .listRowBackground(Theme.surface)
            }
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    legend(.planned, "gilt am Fälligkeitstag als gebucht, bis ein Kontoauszug es bestätigt")
                    legend(.confirmed, "im Kontoauszug gefunden")
                    legend(.bank, "nur im Kontoauszug")
                    legend(.missing, "nicht im Kontoauszug, zählt nicht mit")
                }
            }
            .listRowBackground(Color.clear)
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .refreshable {
            if !planning && !bank.links.isEmpty { await bank.sync() } else { await store.refresh() }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("Buchung eintragen", systemImage: "plus") { sheet = .booking(KT.newBooking(p, account: accountId), isNew: true) }
                    if let accountId {
                        Button("Kontostand eintragen", systemImage: "eurosign") { sheet = .balance(accountId) }
                        Button("Konto bearbeiten", systemImage: "pencil") { sheet = .account(KT.stored(p, accountId), name: title) }
                    }
                    if !planning {
                        if !unmatched.isEmpty { Button("Taler ordnet zu", systemImage: "sparkles") { sheet = .taler(unmatched) } }
                        if KT.openBookings(p).count > 1 { Button("Nach Empfänger zuordnen", systemImage: "person.2") { sheet = .bulk } }
                        Button("Kontoauszug importieren", systemImage: "doc.text") { sheet = .importCSV }
                        if !bank.links.isEmpty {
                            Button(bank.busy ? "Abruf …" : "Jetzt abrufen" as LocalizedStringKey, systemImage: "arrow.clockwise") { Task { await bank.sync() } }.disabled(bank.busy)
                        }
                    }
                } label: {
                    Image(systemName: "plus").accessibilityLabel("Hinzufügen")
                }
            }
        }
    }

    private func legend(_ s: RowStatus, _ text: LocalizedStringKey) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            KontenStatusBadge(status: s)
            Text(text).font(.caption).foregroundStyle(Theme.muted)
        }
    }

    private var monthNav: some View {
        HStack {
            Button { month = KT.shiftMonth(month, -1) } label: { Image(systemName: "chevron.left").frame(width: 36, height: 32) }
                .buttonStyle(.borderless).accessibilityLabel("Vormonat")
            Spacer()
            Button { month = String(todayISO().prefix(7)) } label: {
                Text(verbatim: KT.monthTitle(month)).font(.headline).foregroundStyle(Theme.text)
            }
            .buttonStyle(.borderless)
            Spacer()
            Button { month = KT.shiftMonth(month, 1) } label: { Image(systemName: "chevron.right").frame(width: 36, height: 32) }
                .buttonStyle(.borderless).accessibilityLabel("Nächster Monat")
        }
    }

    @ViewBuilder
    private func header(_ p: Project, _ id: String, _ a: AccountStatus) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("KONTOSTAND HEUTE").font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(Theme.accent)
            if let b = a.balance {
                KontenAmount(value: b, font: .system(size: 36, weight: .heavy).monospacedDigit()).minimumScaleFactor(0.6).lineLimit(1)
            } else {
                Text("Stand fehlt").font(.title2.weight(.bold)).foregroundStyle(Theme.accent)
                Text("Trag den Kontostand aus der Banking-App ein – ab dann rechnet finanzbear alle Buchungen mit.").font(.footnote).foregroundStyle(Theme.muted)
            }
            if let m = a.monthEnd, a.balance != nil {
                Text("Monatsende \(Fmt.money(m))").font(.subheadline.monospacedDigit()).foregroundStyle(m < 0 ? Theme.neg : Theme.muted)
            }
            let parts = KT.detail(a, link: bank.link(id), forecast: forecast)
            if !parts.isEmpty || a.balanceDate != nil {
                VStack(alignment: .leading, spacing: 2) {
                    if let d = a.balanceDate { Text("Stand eingetragen zum \(Fmt.date(d))").font(.caption).foregroundStyle(Theme.muted) }
                    ForEach(Array(parts.enumerated()), id: \.offset) { _, x in
                        Text(x.text).font(.caption).foregroundStyle(x.warn ? Theme.warn : Theme.muted)
                    }
                }
            }
            HStack(spacing: 10) {
                Button("Kontostand eintragen") { sheet = .balance(id) }.buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(.black)
                Button("Bearbeiten") { sheet = .account(KT.stored(p, id), name: a.name) }.buttonStyle(.bordered).tint(Theme.accent)
            }
            .controlSize(.small)
            .padding(.top, 4)
        }
        .padding(.vertical, 6)
    }

    @ViewBuilder
    private func rowView(_ p: Project, _ r: LedgerRow, date: String?) -> some View {
        let booking = r.booking.flatMap { id in p.bookings.first { $0.id == id } }
        let view = KontenLedgerRowView(r: r, accountName: accountId == nil ? KT.accountName(p, r.account) : nil, showBalance: accountId != nil, date: date, docs: booking?.documents, returnPair: KT.isReturnPair(booking?.matched))
        if let id = r.booking, let b = p.bookings.first(where: { $0.id == id }) {
            Button { sheet = .booking(b, isNew: false) } label: { view }
                .buttonStyle(.plain)
                .swipeActions(edge: .trailing) {
                    Button("Löschen", systemImage: "trash", role: .destructive) { deleting = b }
                }
                .swipeActions(edge: .leading) {
                    if b.matched == nil && model.store?.scenarioId == nil {
                        Button("Gehört zu nichts", systemImage: "xmark.circle") { Task { await KT.assignNothing(model.store, b.id) } }.tint(Theme.faint)
                    }
                }
        } else {
            view
        }
    }

    private func delete(_ b: Booking) async {
        guard let store = model.store, var p = store.project else { return }
        p.bookings.removeAll { $0.id == b.id }
        await store.update(p)
    }
}

// MARK: - Booking sheet

struct KontenBookingSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let initial: Booking
    let isNew: Bool
    @Binding var toast: String?

    @State private var b: Booking
    @State private var out: Bool
    @State private var amountText: String
    @State private var from: String
    @State private var split: [String]?
    @State private var always = false
    @State private var move = false
    @State private var options = PlanOptions()
    @State private var proposed: Rule?
    @State private var canRule = false
    @State private var entryOwner: String?
    @State private var confirmDelete = false
    @State private var busy = false

    /// native.planOptions
    struct PlanOptions: Decodable, Sendable {
        var fitting: [Expected] = []
        var other: [Expected] = []
        var all: [Expected] { fitting + other }
    }

    private static let taxes = ["Handwerker", "Haushaltsnahe Dienstleistung", "Spende", "Versicherung", "Arbeitsmittel", "Fortbildung", "Kinderbetreuung", "Gesundheit"]

    /// Display name of a stored tax category (the German value stays the stored data).
    static func taxLabel(_ t: String) -> String {
        switch t {
        case "Handwerker": String(localized: "Handwerker")
        case "Haushaltsnahe Dienstleistung": String(localized: "Haushaltsnahe Dienstleistung")
        case "Spende": String(localized: "Spende")
        case "Versicherung": String(localized: "Versicherung")
        case "Arbeitsmittel": String(localized: "Arbeitsmittel")
        case "Fortbildung": String(localized: "Fortbildung")
        case "Kinderbetreuung": String(localized: "Kinderbetreuung")
        case "Gesundheit": String(localized: "Gesundheit")
        default: t
        }
    }

    init(initial: Booking, isNew: Bool, toast: Binding<String?>) {
        self.initial = initial
        self.isNew = isNew
        _toast = toast
        _b = State(initialValue: initial)
        _out = State(initialValue: initial.amount <= 0)
        _amountText = State(initialValue: initial.amount == 0 ? "" : KT.formatAmount(abs(initial.amount)))
        _from = State(initialValue: Self.fromOf(initial))
        let also = KT.isReturnPair(initial.matched) ? [] : (initial.also ?? [])
        _split = State(initialValue: also.isEmpty ? nil : ([initial.matched].compactMap { $0 } + also))
    }

    /// Transfer person of a booking on the joint account ("" = automatic, "none" = no transfer).
    static func fromOf(_ b: Booking) -> String {
        if let m = b.matched, m.hasPrefix("transfer:") { return m.split(separator: ":").dropFirst().first.map(String.init) ?? "" }
        return b.matched == "none" ? "none" : ""
    }

    private var absAmount: Double { KT.parseAmount(amountText).map { abs($0) } ?? 0 }
    private var valid: Bool { absAmount > 0 && !b.date.isEmpty }
    private var transferable: Bool { b.account == KT.joint && !out }
    private var transferChosen: Bool { transferable && !from.isEmpty && from != "none" }
    private var matchedPlan: String {
        guard let m = b.matched else { return "" }
        if m == "none" { return "none" }
        return KT.parsePlan(m) != nil ? m : ""
    }

    var body: some View {
        NavigationStack {
            Group {
                if let store = model.store, let p = store.project {
                    form(p)
                        .task(id: "\(store.revision)|\(b.date)|\(out)|\(absAmount)") { await loadOptions(p) }
                        .task(id: "\(store.revision)|\(matchedPlan)|\(b.payee)|\(b.purpose)|\(b.account)|\(from)") { await loadRule(p) }
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(isNew ? "Buchung eintragen" : "Buchung" as LocalizedStringKey)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Speichern") { Task { await submit() } }.disabled(!valid || busy)
                }
            }
            .confirmationDialog("Buchung „\(KT.title(initial))“ löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Löschen", role: .destructive) { Task { await delete() } }
            }
        }
    }

    @ViewBuilder
    private func form(_ p: Project) -> some View {
        Form {
            Section {
                Picker("Richtung", selection: $out) {
                    Text("Ausgang").tag(true)
                    Text("Eingang").tag(false)
                }
                .pickerStyle(.segmented)
                LabeledContent("Betrag") {
                    TextField("0,00", text: $amountText)
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .monospacedDigit()
                }
                DatePicker("Datum", selection: KT.dateBinding($b.date), displayedComponents: .date)
                Picker("Konto", selection: $b.account) {
                    ForEach(KT.accountOptions(p, keep: b.account), id: \.id) { o in Text(o.name).tag(o.id) }
                }
                TextField(out ? "Empfänger" : "Von" as LocalizedStringKey, text: $b.payee)
                TextField("Verwendungszweck", text: $b.purpose, axis: .vertical)
            }
            .listRowBackground(Theme.surface)

            if KT.isReturnPair(initial.matched) {
                returnSection(p)
            } else if split != nil {
                splitSection(p)
            } else if !transferChosen {
                assignSection(p)
            }

            if transferable && !KT.isReturnPair(initial.matched) {
                Section {
                    Picker("Überweisung von", selection: $from) {
                        Text("– automatisch erkennen –").tag("")
                        ForEach(p.persons, id: \.id) { x in Text(x.name).tag(x.id) }
                        Text("keine Überweisung").tag("none")
                    }
                } footer: {
                    if transferChosen && from != Self.fromOf(initial) {
                        Text("finanzbear merkt sich den Absender – künftige Überweisungen von dort werden automatisch erkannt.")
                    }
                }
                .listRowBackground(Theme.surface)
            }

            if out {
                Section {
                    HStack {
                        TextField("Kategorie (aus dem Plan bzw. leer)", text: Binding(get: { b.category ?? "" }, set: { b.category = $0 }))
                        Menu {
                            ForEach(KT.categories(p) + ["Umbuchung"], id: \.self) { c in Button(c) { b.category = c } }
                        } label: {
                            Image(systemName: "list.bullet.circle")
                        }
                    }
                    Picker("Steuer", selection: Binding(get: { b.tax ?? "?" }, set: { b.tax = $0 == "?" ? nil : $0 })) {
                        Text("– noch nicht geprüft –").tag("?")
                        Text("nicht relevant").tag("")
                        ForEach(Self.taxes, id: \.self) { t in Text(Self.taxLabel(t)).tag(t) }
                    }
                }
                .listRowBackground(Theme.surface)
            }

            Section {
                TextField("Notiz", text: $b.note, axis: .vertical)
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if let day = KT.stored(p, b.account).balanceDate, b.date <= day, KT.stored(p, b.account).balance != nil {
                        Text("Liegt am oder vor dem eingetragenen Kontostand (\(Fmt.date(day))) – der aktuelle Kontostand ändert sich dadurch nicht.")
                    }
                    if b.source != .manual {
                        Text([b.source == .csv ? String(localized: "Aus einem Kontoauszug importiert.") : String(localized: "Von der Bank abgerufen."),
                              b.matched != nil ? String(localized: "Einer geplanten Zahlung zugeordnet.") : nil].compactMap { $0 }.joined(separator: " "))
                    }
                }
            }
            .listRowBackground(Theme.surface)

            DocumentsSection(documents: $b.documents, suggest: KT.title(b), header: String(localized: "Belege"))

            if !isNew {
                Section {
                    Button("Buchung löschen", role: .destructive) { confirmDelete = true }
                }
                .listRowBackground(Theme.surface)
            }
        }
        .kontenForm()
        .paperlessPreload()
    }

    private func label(_ p: Project, _ e: Expected) -> String {
        "\(Fmt.date(e.date)) · \(e.name) · \(Fmt.money(e.amount)) · \(KT.accountName(p, e.account))\(takenBy(p, e.ktKey) ? " " + String(localized: "(schon belegt)") : "")"
    }

    private func takenBy(_ p: Project, _ k: String) -> Bool {
        p.bookings.contains { $0.id != b.id && $0.matched == k }
    }

    /// Rücklastschrift: explanation (returns.pair) and "Zuordnung rückgängig" (returns.undo).
    private func returnSection(_ p: Project) -> some View {
        Section {
            KontenReturnInfo(project: p, bookingId: initial.id)
            Button(role: .destructive) {
                Task {
                    guard let store = model.store, let cur = store.project else { return }
                    busy = true
                    defer { busy = false }
                    if let next: Project = try? await Engine.shared.call("returns.undo", [cur, initial.id]) {
                        await store.update(next)
                        toast = String(localized: "Rücklastschrift-Zuordnung aufgehoben")
                        dismiss()
                    }
                }
            } label: {
                Label("Zuordnung rückgängig", systemImage: "arrow.uturn.backward")
            }
            .disabled(busy)
        } header: {
            Text("Rücklastschrift")
        }
        .listRowBackground(Theme.surface)
    }

    @ViewBuilder
    private func assignSection(_ p: Project) -> some View {
        let fitting = absAmount > 0 ? Array(options.fitting.prefix(3)) : []
        Section {
            ForEach(fitting, id: \.ktKey) { e in
                KontenRadio(on: matchedPlan == e.ktKey, title: e.name.isEmpty ? String(localized: "(ohne Bezeichnung)") : e.name,
                            sub: "\(Fmt.date(e.date)) · \(Fmt.money(e.amount)) · \(KT.accountName(p, e.account)) · \(takenBy(p, e.ktKey) ? String(localized: "schon belegt") : String(localized: "passt"))") {
                    b.matched = e.ktKey
                }
            }
            KontenRadio(on: matchedPlan == "none", title: String(localized: "Gehört zu nichts im Plan")) { b.matched = "none" }
            Picker("Andere Zahlung aus dem Plan", selection: Binding(get: { matchedPlan }, set: { b.matched = $0.isEmpty ? nil : $0 })) {
                Text("– nicht zugeordnet –").tag("")
                Text("gehört zu nichts im Plan").tag("none")
                if !matchedPlan.isEmpty && matchedPlan != "none" && !options.all.contains(where: { $0.ktKey == matchedPlan }) {
                    Text("aktuell zugeordnet").tag(matchedPlan)
                }
                if !options.fitting.isEmpty {
                    Section("Passend") { ForEach(options.fitting, id: \.ktKey) { e in Text(label(p, e)).tag(e.ktKey) } }
                }
                if !options.other.isEmpty {
                    Section("Weitere (±45 Tage)") { ForEach(options.other, id: \.ktKey) { e in Text(label(p, e)).tag(e.ktKey) } }
                }
            }
            .pickerStyle(.navigationLink)
            if out {
                Button("Mehrere Zahlungen (Sammelabbuchung) …") {
                    split = !matchedPlan.isEmpty && matchedPlan != "none" ? [matchedPlan] : []
                }
            }
            if canRule, let r = proposed {
                Toggle(r.iban.isEmpty ? String(localized: "Künftig immer so zuordnen („\(r.payee)“)") : String(localized: "Künftig immer so zuordnen (gleiche IBAN)"), isOn: $always)
            }
            if let o = entryOwner, o != b.account {
                Toggle("Planeintrag läuft über \(KT.accountName(p, o)) – im Plan auf \(KT.accountName(p, b.account)) umstellen", isOn: $move)
            }
        } header: {
            Text("Gehört zu")
        }
        .listRowBackground(Theme.surface)
    }

    @ViewBuilder
    private func splitSection(_ p: Project) -> some View {
        let chosen = split ?? []
        let sum = chosen.reduce(0.0) { acc, k in acc + (options.all.first { $0.ktKey == k }?.amount ?? 0) }
        Section {
            Button("Passende Kombination suchen", systemImage: "wand.and.stars") { Task { await suggestSplit(p) } }
            Button("nur eine Zahlung") { split = nil }
            ForEach(options.all, id: \.ktKey) { e in
                KontenCheck(on: chosen.contains(e.ktKey), title: "\(Fmt.date(e.date)) · \(e.name) · \(Fmt.money(e.amount))\(takenBy(p, e.ktKey) ? " " + String(localized: "(schon belegt)") : "")") {
                    var s = split ?? []
                    if let i = s.firstIndex(of: e.ktKey) { s.remove(at: i) } else { s.append(e.ktKey) }
                    split = s
                }
            }
        } header: {
            Text("Sammelabbuchung: deckt mehrere Zahlungen ab")
        } footer: {
            Text("Summe \(Fmt.money(sum)) von \(Fmt.money(absAmount))")
                .foregroundStyle(abs(sum - absAmount) < 0.01 ? Theme.muted : Theme.warn)
        }
        .listRowBackground(Theme.surface)
    }

    // ---------- engine ----------

    /// Which planned payment this booking is: fitting ones (amount and date, or the same
    /// payee / creditor) first, then everything ±45 days.
    private func loadOptions(_ p: Project) async {
        let tx = KontenTx(date: b.date, amount: (out ? -1.0 : 1.0) * absAmount, payee: b.payee, purpose: b.purpose)
        guard let o: PlanOptions = try? await Engine.shared.call("native.planOptions", [p, tx]) else { return }
        options = o
    }

    /// The rule "künftig immer so zuordnen" and the account the chosen plan entry runs on.
    private func loadRule(_ p: Project) async {
        let e = Engine.shared
        var rule: Rule?
        var can = false
        var owner: String?
        if !matchedPlan.isEmpty {
            var withMatch = b
            withMatch.matched = matchedPlan
            rule = await KT.suggestRule(withMatch)
            if let rule {
                let has = (try? await e.call("rules.hasRule", [p, rule], as: Bool.self)) ?? true
                can = !has && !transferChosen
            }
            if let (kind, entity) = KT.parsePlan(matchedPlan), !entity.hasPrefix("fuel:"), let entry = KT.entry(p, kind, entity) {
                owner = try? await e.call("core.accountOf", [p, entry.owner, entry.account], as: String.self)
            }
        }
        proposed = rule
        canRule = can
        entryOwner = owner
    }

    private func suggestSplit(_ p: Project) async {
        var x = b
        x.amount = (out ? -1 : 1) * absAmount
        x.also = []
        let s: [Expected] = (try? await Engine.shared.call("core.suggestSplit", [p, x])) ?? []
        split = s.map(\.ktKey)
        if s.isEmpty { toast = String(localized: "Keine passende Kombination gefunden") }
    }

    private func submit() async {
        guard let store = model.store, let p = store.project else { return }
        busy = true
        defer { busy = false }
        var next = b
        next.amount = (out ? -1 : 1) * absAmount
        do {
            if let split {
                next.matched = split.first
                next.also = Array(split.dropFirst())
                try await KT.saveBooking(store, p, next)
                return dismiss()
            }
            if transferable && from != Self.fromOf(initial) {
                if from == "none" {
                    next.matched = "none"
                } else if !from.isEmpty {
                    let month: String = try await Engine.shared.call("transfers.transferMonth", [p, from, next.date])
                    next.matched = "transfer:\(from):\(month)"
                } else {
                    next.matched = nil
                }
                if transferChosen {
                    let key: String = try await Engine.shared.call("transfers.senderKey", [next])
                    try await KT.saveBooking(store, p, next, sender: (from, key))
                    return dismiss()
                }
            }
            let rule = always && canRule ? await KT.suggestRule(next) : nil
            let shouldMove = move && entryOwner != nil && entryOwner != next.account
            try await KT.saveBooking(store, p, next, move: shouldMove, rule: rule)
            dismiss()
        } catch {
            toast = error.localizedDescription
        }
    }

    private func delete() async {
        guard let store = model.store, var p = store.project else { return }
        p.bookings.removeAll { $0.id == initial.id }
        await store.update(p)
        dismiss()
    }
}

// MARK: - Account settings

struct KontenAccountSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let initial: Account
    let name: String
    let bank: KontenBank

    @State private var a: Account
    @State private var balanceText: String
    @State private var identifiers: String
    @State private var patterns: String
    @State private var connecting = false
    @State private var confirmDisconnect = false
    @State private var confirmArchive = false

    init(initial: Account, name: String, bank: KontenBank) {
        self.initial = initial
        self.name = name
        self.bank = bank
        var x = initial
        if x.balanceDate == nil { x.balanceDate = todayISO() }
        _a = State(initialValue: x)
        _balanceText = State(initialValue: initial.balance.map(KT.formatAmount) ?? "")
        _identifiers = State(initialValue: (initial.identifiers ?? []).joined(separator: ", "))
        _patterns = State(initialValue: (initial.internalPatterns ?? []).joined(separator: ", "))
    }

    var body: some View {
        NavigationStack {
            Group {
                if let store = model.store, let p = store.project {
                    form(p, planning: store.scenarioId != nil)
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(isNew ? String(localized: "Neues Konto") : (name.isEmpty ? String(localized: "Konto") : name))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Speichern") { Task { await save(a) } } }
            }
            .sheet(isPresented: $connecting) {
                KontenConnectSheet(account: a.id, bank: bank).presentationBackground(Theme.bg).formSheet()
            }
        }
    }

    private var isNew: Bool {
        guard let p = model.store?.project else { return false }
        return !p.accounts.contains { $0.id == a.id } && !KT.isMain(p, a.id)
    }

    @ViewBuilder
    private func form(_ p: Project, planning: Bool) -> some View {
        let main = KT.isMain(p, a.id)
        let kind = a.kind ?? .giro
        Form {
            Section {
                LabeledContent("Kontostand") {
                    TextField("aus der Banking-App", text: $balanceText)
                        .keyboardType(.numbersAndPunctuation)
                        .multilineTextAlignment(.trailing)
                        .monospacedDigit()
                }
                DatePicker("am Ende von", selection: KT.dateBinding(Binding(get: { a.balanceDate ?? todayISO() }, set: { a.balanceDate = $0 })), displayedComponents: .date)
                if kind == .giro {
                    LabeledContent("Dispo") {
                        TextField("kein Dispo", value: Binding(get: { a.creditLimit }, set: { a.creditLimit = ($0 ?? 0) > 0 ? $0 : nil }), format: .number.locale(Locale.current))
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                            .monospacedDigit()
                    }
                }
            } footer: {
                Text("Ab diesem Stand rechnet finanzbear alle Buchungen mit: laut Plan fällige Zahlungen, Kontoauszüge und deine eigenen Buchungen.")
            }
            .listRowBackground(Theme.surface)

            Section {
                TextField(name.isEmpty ? String(localized: "Name, z. B. ING Girokonto, Visa, PayPal Kevin") : name, text: $a.name)
                if !main {
                    Picker("Art", selection: Binding(get: { kind }, set: { setKind(p, $0) })) {
                        ForEach(EngineLabels.accountKinds, id: \.value) { k in Text(k.label).tag(k.value) }
                    }
                    Picker("Gehört", selection: Binding(get: { (a.owner ?? "").isEmpty ? KT.joint : a.owner! }, set: { a.owner = $0 })) {
                        ForEach(KT.ownerOptions(p), id: \.id) { o in Text(o.name).tag(o.id) }
                    }
                }
                if kind == .paypal || kind == .credit {
                    Picker("Abgebucht von", selection: Binding(get: { a.fundedBy ?? "" }, set: { a.fundedBy = $0.isEmpty ? nil : $0 })) {
                        Text("– keinem Konto –").tag("")
                        ForEach(KT.accountOptions(p).filter { $0.id != a.id }, id: \.id) { o in Text(o.name).tag(o.id) }
                    }
                    if kind == .credit {
                        Picker("Abrechnung am", selection: Binding(get: { Int(a.settlementDay ?? 1) }, set: { a.settlementDay = Double($0) })) {
                            ForEach(1...28, id: \.self) { d in Text("\(d). des Monats").tag(d) }
                        }
                        LabeledContent("Kreditlimit") {
                            TextField("z. B. 2.000", value: Binding(get: { a.creditLimit }, set: { a.creditLimit = ($0 ?? 0) > 0 ? $0 : nil }), format: .number.locale(Locale.current))
                                .keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing)
                                .monospacedDigit()
                        }
                    }
                }
            }
            .listRowBackground(Theme.surface)

            Section {
                TextField("Bank, z. B. Sparkasse", text: $a.bank)
                TextField("IBAN (DE…)", text: Binding(get: { a.iban }, set: { a.iban = $0.uppercased() }))
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
            } footer: {
                Text("Mit der IBAN wird ein Kontoauszug beim Import automatisch diesem Konto zugeordnet.")
            }
            .listRowBackground(Theme.surface)

            Section {
                DisclosureGroup("Umbuchungen erkennen") {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Weitere Kennungen (Kartennummer, PayPal-Kennung …)").font(.caption).foregroundStyle(Theme.muted)
                        TextField("durch Komma getrennt", text: $identifiers).autocorrectionDisabled()
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Buchungen anderer Konten mit diesem Text sind Umbuchungen hierher").font(.caption).foregroundStyle(Theme.muted)
                        TextField("z. B. PayPal Europe, Kreditkartenabrechnung", text: $patterns).autocorrectionDisabled()
                    }
                }
            }
            .listRowBackground(Theme.surface)

            if main && a.id != KT.joint {
                Section {
                    Picker("Folgemonat ab dem", selection: Binding(get: { a.nextMonthFrom.map { Int($0) } ?? 0 }, set: { a.nextMonthFrom = $0 == 0 ? nil : Double($0) })) {
                        Text("– nie (Kalendermonat) –").tag(0)
                        ForEach([20, 22, 24, 25, 26, 27, 28], id: \.self) { d in Text("\(d). des Monats").tag(d) }
                    }
                } footer: {
                    Text("Überweisungen aufs Gemeinschaftskonto zählen für den Folgemonat ab diesem Tag.")
                }
                .listRowBackground(Theme.surface)
            }

            if bank.enabled && !planning { bankSection }

            let periods = a.statements.sorted { $0.key > $1.key }
            if !periods.isEmpty {
                Section("Importierte Kontoauszüge (\(periods.count))") {
                    ForEach(periods, id: \.key) { f, t in
                        HStack {
                            Text(verbatim: "\(Fmt.date(f)) – \(Fmt.date(t))").font(.subheadline.monospacedDigit())
                            Spacer()
                            Button("Zeitraum entfernen", systemImage: "xmark.circle.fill") { a.statements.removeValue(forKey: f) }
                                .labelStyle(.iconOnly).foregroundStyle(Theme.neg).buttonStyle(.borderless)
                        }
                    }
                }
                .listRowBackground(Theme.surface)
            }

            if !main && !isNew {
                Section {
                    Button("Konto archivieren (Buchungen bleiben erhalten)", role: .destructive) { confirmArchive = true }
                }
                .listRowBackground(Theme.surface)
                .confirmationDialog("Konto archivieren?", isPresented: $confirmArchive, titleVisibility: .visible) {
                    Button("Archivieren", role: .destructive) {
                        Task {
                            if bank.link(a.id) != nil { await bank.disconnect(a.id) }
                            var x = a
                            x.archived = true
                            await save(x)
                        }
                    }
                } message: {
                    Text("Buchungen bleiben erhalten.")
                }
            }
        }
        .kontenForm()
    }

    @ViewBuilder
    private var bankSection: some View {
        Section {
            if let link = bank.link(initial.id) {
                VStack(alignment: .leading, spacing: 3) {
                    Text([link.aspspName, link.iban.isEmpty ? "" : KT.maskIban(link.iban)].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline.weight(.semibold))
                    Text("Abgerufen \(KT.ago(link.lastSync)) · Freigabe bis \(KT.day(link.validUntil))").font(.caption).foregroundStyle(Theme.muted)
                    if let e = link.lastError { Text(e).font(.caption).foregroundStyle(Theme.warn) }
                }
                Button("Neu verbinden") { connecting = true }.disabled(!bank.ownKey)
                Button("Trennen", role: .destructive) { confirmDisconnect = true }
                    .confirmationDialog("Verbindung zur Bank trennen? Bereits abgerufene Buchungen bleiben erhalten.", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                        Button("Trennen", role: .destructive) { Task { await bank.disconnect(initial.id) } }
                    }
            } else if !bank.ownKey {
                KontenBankKeyHint()
            } else {
                Text("Kontostand und Buchungen automatisch von der Bank holen (mehrmals täglich). Du meldest dich dafür einmal bei deiner Bank an – finanzbear bekommt nur Lesezugriff, nie deine Zugangsdaten. Die Freigabe gilt rund 6 Monate.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                Button("Mit Bank verbinden", systemImage: "building.columns") { connecting = true }
            }
        } header: {
            Text("Bankverbindung")
        }
        .listRowBackground(Theme.surface)
    }

    private func setKind(_ p: Project, _ k: AccountKind) {
        a.kind = k
        // PayPal debits on the Girokonto read "PayPal Europe …": those are top-ups, not spending.
        if k == .paypal && (a.internalPatterns ?? []).isEmpty && patterns.trimmingCharacters(in: .whitespaces).isEmpty {
            patterns = "PayPal Europe, PayPal (Europe)"
        }
        a.fundedBy = k == .paypal || k == .credit ? (a.fundedBy ?? KT.owner(p, a.id)) : nil
    }

    private func save(_ x: Account) async {
        guard let store = model.store, var p = store.project else { return }
        var acc = x
        acc.balance = KT.parseAmount(balanceText)
        if acc.balance == nil { acc.balanceDate = nil }
        acc.identifiers = KT.list(identifiers)
        acc.internalPatterns = KT.list(patterns)
        p.accounts = p.accounts.filter { $0.id != acc.id } + [acc]
        await store.update(p)
        dismiss()
    }
}

/// Quick "Kontostand eintragen" for one account.
struct KontenBalanceSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let accountId: String
    @State private var text = ""
    @State private var date = todayISO()
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Kontostand") {
                        TextField("aus der Banking-App", text: $text)
                            .keyboardType(.numbersAndPunctuation)
                            .multilineTextAlignment(.trailing)
                            .monospacedDigit()
                    }
                    DatePicker("am Ende von", selection: KT.dateBinding($date), displayedComponents: .date)
                } footer: {
                    Text("Ab diesem Stand rechnet finanzbear alle Buchungen mit: laut Plan fällige Zahlungen, Kontoauszüge und deine eigenen Buchungen.")
                }
                .listRowBackground(Theme.surface)
            }
            .kontenForm()
            .navigationTitle(model.store?.project.map { KT.accountName($0, accountId) } ?? String(localized: "Kontostand"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Speichern") { Task { await save() } } }
            }
            .onAppear {
                guard !loaded, let p = model.store?.project else { return }
                loaded = true
                let a = KT.stored(p, accountId)
                text = a.balance.map(KT.formatAmount) ?? ""
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() async {
        guard let store = model.store, var p = store.project else { return }
        var a = KT.stored(p, accountId)
        a.balance = KT.parseAmount(text)
        a.balanceDate = a.balance == nil ? nil : date
        p.accounts = p.accounts.filter { $0.id != a.id } + [a]
        await store.update(p)
        dismiss()
    }
}

// MARK: - Open bookings

struct KontenOpenView: View {
    @Environment(AppModel.self) private var model
    let bank: KontenBank
    @State private var sheet: KontenSheet?
    @State private var toast: String?

    var body: some View {
        Group {
            if let store = model.store, let p = store.project {
                list(store, p)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Offene Buchungen")
        .navigationBarTitleDisplayMode(.inline)
        .kontenSheets($sheet, bank: bank, toast: $toast)
        .kontenToast($toast)
    }

    @ViewBuilder
    private func list(_ store: PlanStore, _ p: Project) -> some View {
        let open = KT.openBookings(p)
        let months = KT.byMonth(open)
        // Taler looks at the recent bookings (expected payments around them); older ones by hand.
        let since = KT.addDays(todayISO(), -92)
        let recent = open.filter { $0.date >= since }
        List {
            Section {
                Text("Bank- und Kontoauszugsbuchungen, die noch keiner geplanten Zahlung zugeordnet sind. Was du zuordnest, erkennt finanzbear künftig von selbst.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                if store.scenarioId == nil && !open.isEmpty {
                    Button { sheet = .taler(recent.isEmpty ? open : recent) } label: {
                        KontenNavRow(symbol: "sparkles", tone: .accent, title: String(localized: "Taler ordnet zu"), sub: String(localized: "Offene Buchungen den geplanten Zahlungen zuordnen"))
                    }
                    .buttonStyle(.plain)
                    if open.count > 1 {
                        Button { sheet = .bulk } label: {
                            KontenNavRow(symbol: "person.2", tone: .accent, title: String(localized: "Nach Empfänger zuordnen"), sub: String(localized: "Eine Entscheidung je Empfänger, optional als Regel"))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .listRowBackground(Theme.surface)
            if open.isEmpty {
                Section {
                    HStack(spacing: 14) {
                        Taler(pose: .celebrate, size: 64)
                        Text("Keine offenen Buchungen – alles zugeordnet.").foregroundStyle(Theme.muted)
                    }
                }
                .listRowBackground(Theme.surface)
            }
            ForEach(months, id: \.month) { m in
                Section("\(KT.monthTitle(m.month)) (\(m.list.count))") {
                    ForEach(m.list, id: \.id) { b in
                        Button { sheet = .booking(b, isNew: false) } label: { KontenBookingRow(b: b, accountName: KT.accountName(p, b.account)) }
                            .buttonStyle(.plain)
                            .swipeActions(edge: .leading) {
                                Button("Gehört zu nichts", systemImage: "xmark.circle") { Task { await KT.assignNothing(model.store, b.id) } }.tint(Theme.faint)
                            }
                    }
                }
                .listRowBackground(Theme.surface)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }
}

// MARK: - Taler ordnet zu

struct KontenSuggestion: Codable, Hashable, Sendable {
    let booking: String
    let payment: String
    let reason: String
    let sure: Bool
}

struct KontenSuggestRequest: Encodable, Sendable {
    struct B: Encodable, Sendable {
        let id: String, date: String, amount: Double, payee: String, purpose: String
    }
    struct P: Encodable, Sendable {
        let id: String, name: String, kind: String, date: String, amount: Double, payee: String, reference: String, candidates: [String]
    }
    let bookings: [B]
    let payments: [P]
}

struct KontenTalerSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bookings: [Booking]
    @Binding var toast: String?

    /// native.talerSetup rows.
    struct Row: Decodable, Identifiable, Sendable {
        let e: Expected
        let c: [Booking]
        let more: [Booking]
        let taken: [Booking]
        var id: String { e.ktKey }
        var all: [Booking] { c + more + taken }
    }

    @State private var payments: [Expected] = []
    @State private var rows: [Row] = []
    @State private var without: [Expected] = []
    @State private var suggestions: [KontenSuggestion]?
    /// Planned payment key → chosen booking id.
    @State private var picks: [String: String] = [:]
    @State private var adopt: Set<String> = []
    @State private var moves: Set<String> = []
    @State private var always: Set<String> = []
    /// Rule offered for the current pick (only when no equal rule exists).
    @State private var rules: [String: Rule] = [:]
    @State private var error: String?
    @State private var loaded = false
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Group {
                if let p = model.store?.project {
                    content(p)
                } else {
                    ProgressView()
                }
            }
            .navigationTitle("Taler ordnet zu")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("\(picks.count) übernehmen") { Task { await apply() } }.disabled(picks.isEmpty || busy)
                }
            }
            .task { await load() }
        }
    }

    @ViewBuilder
    private func content(_ p: Project) -> some View {
        List {
            if !loaded {
                Section { ProgressView("Suche offene Zahlungen …") }.listRowBackground(Theme.surface)
            } else if rows.isEmpty && suggestions != nil {
                Section {
                    HStack(alignment: .top, spacing: 14) {
                        Taler(pose: .sleep, size: 64)
                        Text(payments.isEmpty
                             ? "Für diese Konten gibt es im Zeitraum keine offenen geplanten Zahlungen. Gehören die Kosten im Plan vielleicht einer anderen Person bzw. dem Gemeinschaftskonto?"
                             : "Zu den \(payments.count) offenen geplanten Zahlungen gibt es keine Buchung mit ähnlichem Betrag (±30 %) und Datum (±12 Tage) auf dem Konto. Stimmen Betrag, Fälligkeit oder Konto im Plan?" as LocalizedStringKey)
                            .font(.footnote).foregroundStyle(Theme.muted)
                    }
                }
                .listRowBackground(Theme.surface)
            } else {
                Section {
                    Text("Offene geplante Zahlungen mit möglichen Buchungen (ähnlicher Betrag und Datum, gleiches Konto). Wähle die passende Buchung – ★ ist Talers Vorschlag. Was du bestätigst, erkennt finanzbear künftig von selbst.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                    if suggestions == nil {
                        HStack(spacing: 12) {
                            Taler(pose: .think, size: 48)
                            Text("Taler denkt nach … du kannst schon selbst auswählen.").font(.footnote).foregroundStyle(Theme.muted)
                        }
                    } else if let error {
                        Text("Taler ist gerade nicht erreichbar (\(error)) – du kannst selbst auswählen.").font(.footnote).foregroundStyle(Theme.warn)
                    }
                }
                .listRowBackground(Theme.surface)
                ForEach(rows) { r in rowSection(p, r) }
            }
            if !without.isEmpty {
                Section {
                    DisclosureGroup("Ohne passende Buchung (\(without.count))") {
                        Text("Keine offene Buchung auf dem Konto innerhalb von ±45 Tagen (andere Person bzw. anderes Konto im Plan?):")
                            .font(.caption).foregroundStyle(Theme.muted)
                        ForEach(without, id: \.ktKey) { e in
                            HStack {
                                Text(Fmt.date(e.date)).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                                Text(e.name).font(.subheadline)
                                Spacer()
                                Text(Fmt.money(e.amount)).font(.subheadline.monospacedDigit())
                            }
                        }
                    }
                }
                .listRowBackground(Theme.surface)
            }
        }
        .kontenForm()
    }

    @ViewBuilder
    private func rowSection(_ p: Project, _ r: Row) -> some View {
        let k = r.e.ktKey
        let s = suggestions?.first { $0.payment == k }
        let chosen = r.all.first { $0.id == picks[k] }
        Section {
            Picker(selection: Binding(get: { picks[k] ?? "" }, set: { pick(p, r, $0) })) {
                Text("– nicht zuordnen –").tag("")
                if !r.c.isEmpty {
                    Section("Passend (ähnlicher Betrag und Datum)") {
                        ForEach(KT.byDate(r.c), id: \.id) { b in Text((s?.booking == b.id ? "★ " : "") + bookingLabel(p, b)).tag(b.id) }
                    }
                }
                if !r.taken.isEmpty {
                    Section("Schon anders zugeordnet (wird umgehängt)") {
                        ForEach(KT.byDate(r.taken), id: \.id) { b in Text("\(bookingLabel(p, b)) → jetzt: \(KT.matchedName(p, b.matched))").tag(b.id) }
                    }
                }
                if !r.more.isEmpty {
                    Section("Weitere Buchungen (±45 Tage)") {
                        ForEach(KT.byDate(r.more), id: \.id) { b in Text(bookingLabel(p, b)).tag(b.id) }
                    }
                }
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(chosen.map { bookingLabel(p, $0) } ?? String(localized: "Buchung wählen")).font(.subheadline)
                }
            }
            .pickerStyle(.navigationLink)
            if let s {
                Text("★ Taler: \(s.sure ? String(localized: "sicher") : String(localized: "vermutlich")) · \(s.reason)").font(.caption).foregroundStyle(Theme.accent)
            }
            if let chosen {
                if let rule = rules[k] {
                    Toggle(rule.iban.isEmpty ? String(localized: "Künftig immer so zuordnen („\(rule.payee)“)") : String(localized: "Künftig immer so zuordnen (gleiche IBAN)"), isOn: KT.member($always, k)).font(.subheadline)
                }
                if chosen.account != r.e.account && !r.e.entity.hasPrefix("fuel:") {
                    Toggle("läuft über \(KT.accountName(p, chosen.account)) – im Plan umstellen (statt \(KT.accountName(p, r.e.account)))", isOn: KT.member($moves, k)).font(.subheadline)
                }
                if r.e.kind != .debt && abs(abs(chosen.amount) - r.e.amount) > max(r.e.amount * 0.05, 1) {
                    Toggle("Neuen Betrag \(Fmt.money(abs(chosen.amount))) im Plan übernehmen (statt \(Fmt.money(r.e.amount)))", isOn: KT.member($adopt, k)).font(.subheadline)
                }
            }
        } header: {
            VStack(alignment: .leading, spacing: 2) {
                Text(r.e.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).textCase(nil)
                Text("fällig \(Fmt.date(r.e.date)) · \(Fmt.money(r.e.amount))").font(.caption).textCase(nil)
            }
        }
        .listRowBackground(picks[k] != nil ? Theme.surface2 : Theme.surface)
    }

    private func bookingLabel(_ p: Project, _ b: Booking) -> String {
        "\(Fmt.date(b.date)) · \(Fmt.money(b.amount)) · \(String((b.payee.isEmpty ? (b.purpose.isEmpty ? "–" : b.purpose) : b.payee).prefix(40))) · \(KT.accountName(p, b.account))"
    }

    private func pick(_ p: Project, _ r: Row, _ booking: String) {
        let k = r.e.ktKey
        if booking.isEmpty {
            picks.removeValue(forKey: k)
            rules.removeValue(forKey: k)
            return
        }
        // A booking belongs to one payment only: taken away from another pick.
        for (other, id) in picks where other != k && id == booking { picks.removeValue(forKey: other) }
        picks[k] = booking
        rules.removeValue(forKey: k)
        guard var b = r.all.first(where: { $0.id == booking }) else { return }
        b.matched = k
        Task {
            if let rule = await KT.suggestRule(b), (try? await Engine.shared.call("rules.hasRule", [p, rule], as: Bool.self)) == false, picks[k] == booking {
                rules[k] = rule
            }
        }
    }

    private func load() async {
        guard !loaded, let store = model.store, let p = store.project else { return }
        defer { loaded = true }
        struct Ask: Decodable, Sendable { let e: Expected; let c: [Booking] }
        struct Setup: Decodable, Sendable { let payments: [Expected]; let rows: [Row]; let without: [Expected]; let ask: [Ask]; let sent: [Booking] }
        guard let setup: Setup = try? await Engine.shared.call("native.talerSetup", [p, bookings]) else { suggestions = []; return }
        payments = setup.payments
        rows = setup.rows
        without = setup.without
        let withCandidates = setup.ask.map { ($0.e, $0.c) }
        if withCandidates.isEmpty { suggestions = []; return }
        loaded = true
        let sent = setup.sent
        let body = KontenSuggestRequest(
            bookings: sent.map { .init(id: $0.id, date: $0.date, amount: $0.amount, payee: $0.payee, purpose: $0.purpose) },
            payments: withCandidates.map { e, c in
                .init(id: e.ktKey, name: e.name, kind: e.kind.rawValue, date: e.date, amount: e.amount,
                      payee: e.names.first { $0 != e.name } ?? "",
                      reference: [e.mandateRef, e.creditorId].filter { !$0.isEmpty }.joined(separator: " "),
                      candidates: c.map(\.id))
            })
        do {
            let s: [KontenSuggestion] = try await model.api.send("/api/plans/\(store.planId)/bank/suggest", body: body)
            suggestions = s
            // Sure suggestions are preselected – unless the user already picked something.
            var taken = Set(picks.values)
            for x in s where x.sure && picks[x.payment] == nil && !taken.contains(x.booking) {
                if let r = rows.first(where: { $0.id == x.payment }) {
                    pick(p, r, x.booking)
                    taken.insert(x.booking)
                }
            }
        } catch {
            suggestions = []
            self.error = error.localizedDescription
        }
    }

    private func apply() async {
        guard let store = model.store, var p = store.project else { return }
        busy = true
        defer { busy = false }
        let e = Engine.shared
        do {
            // Same bookkeeping as assigning by hand: one booking per payment, the old payment
            // of a re-assigned booking is freed, instalments are marked paid.
            for (payment, booking) in picks.sorted(by: { $0.key < $1.key }) {
                p = try await e.call("assign.assign", [p, booking, payment])
            }
            var newRules: [Rule] = []
            for (payment, booking) in picks {
                guard let ex = payments.first(where: { $0.ktKey == payment }), let b = p.bookings.first(where: { $0.id == booking }) else { continue }
                if ex.kind != .debt && adopt.contains(payment) {
                    let amount = (abs(b.amount) * 100).rounded() / 100
                    if ex.kind == .cost { if let i = p.costs.firstIndex(where: { $0.id == ex.entity }) { p.costs[i].amount = amount } }
                    else if let i = p.incomes.firstIndex(where: { $0.id == ex.entity }) { p.incomes[i].amount = amount }
                }
                if moves.contains(payment) && !ex.entity.hasPrefix("fuel:") {
                    p = try await e.call("hints.moveOwner", [p, ex.kind.rawValue, ex.entity, b.account])
                }
                if always.contains(payment), let r = rules[payment] { newRules.append(r) }
            }
            if !newRules.isEmpty { p = try await e.call("rules.addRules", [p, newRules]) }
            await store.update(p)
            let n = picks.count
            toast = String(localized: "\(n) Buchungen zugeordnet")
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Nach Empfänger zuordnen

struct KontenBulkSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    /// native.payeeGroups
    struct PayeeGroup: Decodable, Identifiable, Sendable {
        let key: String
        let label: String
        var ids: [String]
        var total: Double
        var accounts: [String]
        let incoming: Bool
        var id: String { "\(key)|\(incoming ? "in" : "out")" }
    }

    @State private var groups: [PayeeGroup]?
    @State private var action: [String: String] = [:]
    @State private var category: [String: String] = [:]
    @State private var keep: [String: Bool] = [:]
    @State private var done: [String: String] = [:]
    @State private var busy = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("Offene Buchungen der letzten vier Monate, gruppiert nach Empfänger. Eine Entscheidung gilt für die ganze Gruppe; mit „als Regel merken“ werden künftige Buchungen automatisch so behandelt.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
                .listRowBackground(Theme.surface)
                if let groups, let p = model.store?.project {
                    if groups.isEmpty {
                        Section { Label("Keine offenen Buchungen – alles zugeordnet.", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.pos) }
                            .listRowBackground(Theme.surface)
                    }
                    ForEach(groups.prefix(40)) { g in groupSection(p, g) }
                } else {
                    Section { ProgressView("Gruppiere Buchungen …") }.listRowBackground(Theme.surface)
                }
            }
            .kontenForm()
            .navigationTitle("Nach Empfänger zuordnen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
            }
            .task { await load() }
        }
    }

    @ViewBuilder
    private func groupSection(_ p: Project, _ g: PayeeGroup) -> some View {
        let k = g.id
        let a = action[k] ?? ""
        Section {
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(g.label).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Spacer()
                    Text("\(g.ids.count)× · \(Fmt.money(g.total))").font(.subheadline.monospacedDigit()).foregroundStyle(g.total >= 0 ? Theme.pos : Theme.text)
                }
                Text(g.accounts.map { KT.accountName(p, $0) }.joined(separator: ", ")).font(.caption).foregroundStyle(Theme.muted)
            }
            if let msg = done[k] {
                Label(msg, systemImage: "checkmark").font(.footnote).foregroundStyle(Theme.pos)
            } else {
                Picker("Was ist das?", selection: Binding(get: { a }, set: { action[k] = $0 })) {
                    Text("– was ist das? –").tag("")
                    Text("gehört zu nichts im Plan").tag("none")
                    Text("Umbuchung zwischen eigenen Konten").tag("internal")
                    Text("nur Kategorie setzen …").tag("category")
                    Section("Planeintrag") {
                        ForEach(KT.targets(p, incoming: g.incoming), id: \.value) { t in Text(t.label).tag(t.value) }
                    }
                }
                .pickerStyle(.navigationLink)
                if a == "category" {
                    TextField("z. B. Lebensmittel", text: Binding(get: { category[k] ?? "" }, set: { category[k] = $0 }))
                }
                if !a.isEmpty && a != "internal" && a != "category" {
                    Toggle("als Regel merken", isOn: Binding(get: { keep[k] ?? true }, set: { keep[k] = $0 }))
                }
                Button("Anwenden") { Task { await apply(g) } }
                    .disabled(a.isEmpty || busy)
            }
        }
        .listRowBackground(Theme.surface)
    }

    private func load() async {
        guard groups == nil, let p = model.store?.project else { return }
        // Open, non-internal bank bookings of the last four months, grouped by payee.
        groups = (try? await Engine.shared.call("native.payeeGroups", [p, KT.addDays(todayISO(), -120)])) ?? []
    }

    private func apply(_ g: PayeeGroup) async {
        guard let store = model.store, let p = store.project else { return }
        let k = g.id
        let a = action[k] ?? ""
        let remember = keep[k] ?? true
        let ids = Set(g.ids)
        let e = Engine.shared
        busy = true
        defer { busy = false }
        var next = p
        var msg = ""
        do {
            if a == "none" || a == "internal" || a == "category" {
                let cat = a == "internal" ? "Umbuchung" : (category[k] ?? "").trimmingCharacters(in: .whitespaces)
                if a == "category" && cat.isEmpty { return }
                next.bookings = p.bookings.map { b in
                    guard ids.contains(b.id) else { return b }
                    var x = b
                    if a == "none" { x.matched = "none" } else { x.category = cat }
                    return x
                }
                msg = String(localized: "\(g.ids.count) erledigt")
                if a == "none" && remember { next = try await e.call("rules.addRules", [next, [KT.rule("none", payee: g.key)]]) }
            } else if !a.isEmpty {
                let r = KT.rule(a, payee: g.key)
                struct Applied: Decodable, Sendable { let project: Project; let assigned: Int }
                let res: Applied = try await e.call("native.applyRuleTo", [p, r, g.ids])
                let assigned = res.assigned
                next = remember ? try await e.call("rules.addRules", [res.project, [r]]) : res.project
                msg = assigned < g.ids.count
                    ? String(localized: "\(assigned) von \(g.ids.count) zugeordnet (Rest: Betrag oder Datum passt nicht)")
                    : String(localized: "\(assigned) von \(g.ids.count) zugeordnet")
            } else {
                return
            }
            await store.update(next)
            done[k] = msg
        } catch {
            done[k] = String(localized: "Fehler: \(error.localizedDescription)")
        }
    }
}

// MARK: - Rules

struct KontenRulesView: View {
    @Environment(AppModel.self) private var model
    @State private var sheet: KontenSheet?
    @State private var toast: String?
    @State private var hits: [String: Int] = [:]
    @State private var bank = KontenBank()

    var body: some View {
        Group {
            if let store = model.store, let p = store.project {
                list(store, p)
                    .task(id: store.revision) { await countHits(p) }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Zuordnungsregeln")
        .navigationBarTitleDisplayMode(.inline)
        .kontenSheets($sheet, bank: bank, toast: $toast)
        .kontenToast($toast)
    }

    @ViewBuilder
    private func list(_ store: PlanStore, _ p: Project) -> some View {
        let rules = p.rules.sorted { KT.targetName(p, $0.target).localizedCompare(KT.targetName(p, $1.target)) == .orderedAscending }
        List {
            Section {
                Text("Buchungen eines Empfängers gehören immer zu einem Planeintrag. Neue Bankbuchungen werden damit sofort beim Abruf zugeordnet – auch wenn niemand die App offen hat. Regeln entstehen beim Zuordnen über „Künftig immer so zuordnen“.")
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
            .listRowBackground(Theme.surface)
            Section(rules.isEmpty ? "noch keine" : "\(rules.count) aktiv" as LocalizedStringKey) {
                ForEach(rules, id: \.id) { r in
                    Button { sheet = .rule(r, isNew: false) } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(title(r) + " → " + KT.targetName(p, r.target)).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                            Text([r.account.isEmpty ? String(localized: "alle Konten") : KT.accountName(p, r.account), "±\(Int((r.tolerance * 100).rounded())) %", hits[r.id].map { String(localized: "\($0) Buchungen") }]
                                .compactMap { $0 }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(Theme.muted)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .swipeActions(edge: .trailing) {
                        Button("Löschen", systemImage: "trash", role: .destructive) { Task { await remove(r) } }
                    }
                }
            }
            .listRowBackground(Theme.surface)
            Section {
                Button("Regel hinzufügen", systemImage: "plus") { sheet = .rule(KT.rule("", payee: ""), isNew: true) }
                if !rules.isEmpty {
                    Button("Jetzt anwenden", systemImage: "play") { Task { await applyNow() } }
                }
            }
            .listRowBackground(Theme.surface)
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }

    private func title(_ r: Rule) -> String {
        (r.iban.isEmpty ? String(localized: "„\(r.payee)“") : "IBAN \(r.iban)") + (r.purpose.isEmpty ? "" : " " + String(localized: "+ Zweck „\(r.purpose)“"))
    }

    /// How many bookings a rule describes (assigned or not) – shows whether it works.
    private func countHits(_ p: Project) async {
        guard !p.rules.isEmpty else { hits = [:]; return }
        hits = (try? await Engine.shared.call("native.ruleHits", [p])) ?? [:]
    }

    private func remove(_ r: Rule) async {
        guard let store = model.store, var p = store.project else { return }
        p.rules.removeAll { $0.id == r.id }
        await store.update(p)
    }

    private func applyNow() async {
        guard let store = model.store, let p = store.project else { return }
        let before = p.bookings.filter { $0.matched != nil }.count
        guard let next = (try? await Engine.shared.call("core.applyRules", [p, todayISO()], as: Project?.self)) ?? nil else {
            toast = String(localized: "Keine offene Buchung passt zu einer Regel")
            return
        }
        await store.update(next)
        let n = next.bookings.filter { $0.matched != nil }.count - before
        toast = String(localized: "\(n) Buchungen per Regel zugeordnet")
    }
}

struct KontenRuleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let initial: Rule
    let isNew: Bool
    @State private var r: Rule

    init(initial: Rule, isNew: Bool) {
        self.initial = initial
        self.isNew = isNew
        _r = State(initialValue: initial)
    }

    private var valid: Bool {
        !r.target.isEmpty && (!r.payee.trimmingCharacters(in: .whitespaces).isEmpty || r.iban.replacingOccurrences(of: " ", with: "").count >= 15)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let p = model.store?.project { form(p) } else { ProgressView() }
            }
            .navigationTitle(isNew ? "Neue Zuordnungsregel" : "Zuordnungsregel" as LocalizedStringKey)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Speichern") { Task { await save() } }.disabled(!valid) }
            }
        }
    }

    @ViewBuilder
    private func form(_ p: Project) -> some View {
        Form {
            Section {
                Picker("Gehört immer zu", selection: $r.target) {
                    Text("– Planeintrag wählen –").tag("")
                    Text("gehört zu nichts im Plan (z. B. Umbuchung, Aufladung)").tag("none")
                    ForEach(KT.targets(p, incoming: nil), id: \.value) { t in Text(t.label).tag(t.value) }
                }
                .pickerStyle(.navigationLink)
            }
            .listRowBackground(Theme.surface)
            Section {
                LabeledContent("Empfänger enthält") { TextField("z. B. Hausverwaltung", text: $r.payee).multilineTextAlignment(.trailing) }
                LabeledContent("oder IBAN") {
                    TextField("DE…", text: $r.iban).multilineTextAlignment(.trailing).textInputAutocapitalization(.characters).autocorrectionDisabled()
                }
                LabeledContent("Verwendungszweck enthält") { TextField("optional", text: $r.purpose).multilineTextAlignment(.trailing) }
            }
            .listRowBackground(Theme.surface)
            Section {
                Picker("Konto", selection: $r.account) {
                    Text("alle Konten").tag("")
                    ForEach(KT.accountOptions(p, keep: r.account.isEmpty ? nil : r.account), id: \.id) { o in Text(o.name).tag(o.id) }
                }
                Picker("Betrag darf abweichen", selection: $r.tolerance) {
                    ForEach([0.05, 0.1, 0.3, 0.5, 1], id: \.self) { t in Text("±\(Int((t * 100).rounded())) %").tag(t) }
                }
            }
            .listRowBackground(Theme.surface)
            if !isNew {
                Section {
                    Button("Regel löschen", role: .destructive) { Task { await remove() } }
                }
                .listRowBackground(Theme.surface)
            }
        }
        .kontenForm()
    }

    private func save() async {
        guard let store = model.store, var p = store.project else { return }
        var x = r
        x.payee = x.payee.trimmingCharacters(in: .whitespaces)
        x.iban = x.iban.replacingOccurrences(of: " ", with: "").uppercased()
        x.purpose = x.purpose.trimmingCharacters(in: .whitespaces)
        p.rules = p.rules.filter { $0.id != x.id } + [x]
        let applied = (try? await Engine.shared.call("core.applyRules", [p, todayISO()], as: Project?.self)) ?? nil
        await store.update(applied ?? p)
        dismiss()
    }

    private func remove() async {
        guard let store = model.store, var p = store.project else { return }
        p.rules.removeAll { $0.id == r.id }
        await store.update(p)
        dismiss()
    }
}

// MARK: - Missing receipts

struct KontenReceiptsView: View {
    @Environment(AppModel.self) private var model
    @State private var list: [OpenBooking] = []
    @State private var toast: String?

    /// Paperless set up and no what-if scenario: receipts can be added.
    private var paperless: Bool {
        model.store?.scenarioId == nil && PaperlessState.shared.config(model.api)?.enabled == true
    }

    var body: some View {
        Group {
            if let store = model.store, let p = store.project {
                content(p)
                    .task(id: store.revision) {
                        list = (try? await Engine.shared.call("core.missingReceipts", [p, todayISO(), 100])) ?? []
                    }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Belege fehlen")
        .navigationBarTitleDisplayMode(.inline)
        .kontenToast($toast)
        .paperlessPreload()
    }

    @ViewBuilder
    private func content(_ p: Project) -> some View {
        List {
            Section {
                Text("\(list.count) Käufe ab 100 € ohne Beleg (Garantie, Steuer)").font(.footnote).foregroundStyle(Theme.muted)
            }
            .listRowBackground(Theme.surface)
            if list.isEmpty {
                Section {
                    Label("Für alle größeren Käufe liegt ein Beleg vor.", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.pos)
                }
                .listRowBackground(Theme.surface)
            }
            Section {
                ForEach(list, id: \.id) { b in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(b.payee.isEmpty ? (b.purpose.isEmpty ? "–" : b.purpose) : b.payee).font(.subheadline.weight(.semibold)).lineLimit(1)
                                Text("\(Fmt.date(b.date)) · \(KT.accountName(p, b.account))").font(.caption).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            KontenAmount(value: b.amount)
                        }
                        HStack(spacing: 10) {
                            if paperless, let store = model.store {
                                DocumentAddMenu(
                                    planId: store.planId,
                                    suggest: "\(b.payee.isEmpty ? b.purpose : b.payee) \(b.date)".trimmingCharacters(in: .whitespaces),
                                    onLink: { d in Task { await link(b, d) } },
                                    onError: { if let m = $0 { toast = m } }
                                ) { busy in
                                    Text(busy ? "Lädt …" : "Beleg hinzufügen" as LocalizedStringKey)
                                }
                                .buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(.black)
                            }
                            Button("Kein Beleg nötig") { Task { await dismissReceipt(b) } }
                                .buttonStyle(.bordered).tint(Theme.accent)
                        }
                        .controlSize(.small)
                    }
                    .padding(.vertical, 4)
                    .swipeActions(edge: .trailing) {
                        Button("Kein Beleg nötig", systemImage: "checkmark") { Task { await dismissReceipt(b) } }.tint(Theme.faint)
                    }
                }
            }
            .listRowBackground(Theme.surface)
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }

    private func dismissReceipt(_ b: OpenBooking) async {
        guard let store = model.store, let p = store.project else { return }
        guard let next: Project = try? await Engine.shared.call("assign.dismiss", [p, b.account, "receipt:\(b.id)"]) else { return }
        await store.update(next)
    }

    private func link(_ b: OpenBooking, _ doc: PaperlessDoc) async {
        guard let store = model.store, var p = store.project, let i = p.bookings.firstIndex(where: { $0.id == b.id }) else { return }
        var docs = p.bookings[i].documents ?? [:]
        docs[String(doc.id)] = DocRef(added: todayISO(), title: doc.title)
        p.bookings[i].documents = docs
        await store.update(p)
        toast = String(localized: "Beleg verknüpft")
    }
}

// MARK: - Bank (Enable Banking via the server)

struct KontenBankLink: Codable, Hashable, Sendable {
    let account: String
    let aspspName: String
    let aspspCountry: String
    let iban: String
    /// Unix seconds: the bank's consent ends.
    let validUntil: Double
    let syncedFrom: String?
    let lastSync: Double?
    let lastError: String?

    var daysLeft: Int { Int(floor((validUntil - Date().timeIntervalSince1970) / 86400)) }
    var warn: Bool { daysLeft < 0 || lastError != nil || daysLeft <= 14 }
}

struct KontenAspsp: Codable, Hashable, Sendable {
    let name: String?
    let country: String?
}

@MainActor
@Observable
final class KontenBank {
    /// The server does bank access (connections of others in the plan are shown even without an own key).
    var enabled = false
    /// This user stored their own Enable Banking key (BYOK) and can connect banks.
    var ownKey = false
    var links: [KontenBankLink] = []
    var busy = false
    var error: String?
    private var api: API?
    private var planId = ""

    static var countries: [(code: String, label: String)] {
        [
            ("DE", String(localized: "Deutschland")), ("LT", String(localized: "Litauen (z. B. Revolut)")), ("AT", String(localized: "Österreich")),
            ("NL", String(localized: "Niederlande")), ("FR", String(localized: "Frankreich")), ("ES", String(localized: "Spanien")),
            ("IE", String(localized: "Irland")), ("BE", String(localized: "Belgien")), ("LU", String(localized: "Luxemburg")),
        ]
    }

    func link(_ account: String) -> KontenBankLink? { links.first { $0.account == account } }

    func load(api: API, planId: String) async {
        self.api = api
        if self.planId != planId {
            links = []
            self.planId = planId
        }
        struct Config: Decodable, Sendable {
            let enabled: Bool
            let byok: Bool?
        }
        guard let c: Config = try? await api.get("/api/bank/config") else { return }
        // Servers before BYOK only send `enabled`.
        enabled = c.byok ?? c.enabled
        ownKey = c.enabled
        if enabled { await reload() }
    }

    func reload() async {
        guard let api, !planId.isEmpty else { return }
        if let l: [KontenBankLink] = try? await api.get("/api/plans/\(planId)/bank") { links = l }
    }

    /// "Jetzt abrufen": balance and bookings of all connected accounts.
    func sync() async {
        guard let api, !planId.isEmpty, !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            links = try await api.send("/api/plans/\(planId)/bank/sync")
        } catch {
            self.error = error.localizedDescription
        }
    }

    func disconnect(_ account: String) async {
        guard let api else { return }
        let id = account.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? account
        _ = try? await api.data("/api/plans/\(planId)/bank/\(id)", method: "DELETE")
        await reload()
    }

    func aspsps(_ country: String) async throws -> [KontenAspsp] {
        guard let api else { return [] }
        return try await api.get("/api/bank/aspsps?country=\(country)")
    }

    /// Starts the consent at the bank; returns the bank's page.
    func connect(account: String, aspsp: KontenAspsp) async throws -> URL {
        guard let api else { throw API.Failure.network(String(localized: "Nicht angemeldet")) }
        struct Body: Encodable, Sendable {
            struct A: Encodable, Sendable { let name: String, country: String }
            let account: String
            let aspsp: A
            /// The bank sends the user back to finanzbear://bank (not the web app).
            let app = true
        }
        struct Answer: Decodable, Sendable { let url: String }
        let a: Answer = try await api.send("/api/plans/\(planId)/bank/connect", body: Body(account: account, aspsp: .init(name: aspsp.name ?? "", country: aspsp.country ?? "DE")))
        guard let url = URL(string: a.url) else { throw API.Failure.network(String(localized: "Ungültige Adresse der Bank")) }
        return url
    }
}

struct KontenBankView: View {
    @Environment(AppModel.self) private var model
    let bank: KontenBank
    @State private var connectFor: KontenConnectTarget?
    @State private var toFints: (KontenBankLink, FintsBank)?
    @State private var disconnecting: KontenBankLink?

    var body: some View {
        Group {
            if let p = model.store?.project {
                list(p)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Bankverbindungen")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    Task { await bank.sync() }
                } label: {
                    if bank.busy { ProgressView() } else { Label("Jetzt abrufen", systemImage: "arrow.clockwise") }
                }
                .disabled(bank.busy || bank.links.isEmpty)
            }
        }
        .sheet(item: $connectFor) { t in
            KontenConnectSheet(account: t.id, bank: bank).presentationBackground(Theme.bg).formSheet()
        }
        .sheet(isPresented: Binding(get: { toFints != nil }, set: { if !$0 { toFints = nil } }), onDismiss: { Task { await bank.reload() } }) {
            if let (l, fb) = toFints {
                FintsConnectSheet(preset: fb, replaces: EbReplace(account: l.account, iban: l.iban.replacingOccurrences(of: " ", with: "").uppercased()) { await bank.disconnect(l.account) })
                    .formSheet()
            }
        }
        .confirmationDialog("Verbindung zur Bank trennen? Bereits abgerufene Buchungen bleiben erhalten.", isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } }), titleVisibility: .visible, presenting: disconnecting) { l in
            Button("Trennen", role: .destructive) { Task { await bank.disconnect(l.account) } }
        }
    }

    @ViewBuilder
    private func list(_ p: Project) -> some View {
        let linked = Set(bank.links.map(\.account))
        List {
            Section {
                if bank.ownKey {
                    Text("Kontostand und Buchungen automatisch von der Bank holen (mehrmals täglich). Du meldest dich dafür einmal bei deiner Bank an – finanzbear bekommt nur Lesezugriff, nie deine Zugangsdaten. Die Freigabe gilt rund 6 Monate.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                } else {
                    KontenBankKeyHint()
                }
                if let e = bank.error { Text(e).font(.footnote).foregroundStyle(Theme.neg) }
            }
            .listRowBackground(Theme.surface)
            if !bank.links.isEmpty {
                Section("Verbunden") {
                    ForEach(bank.links, id: \.account) { l in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(KT.accountName(p, l.account)).font(.subheadline.weight(.semibold))
                            Text([l.aspspName, l.iban.isEmpty ? "" : KT.maskIban(l.iban)].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted)
                            Text(l.daysLeft < 0 ? "Bankfreigabe abgelaufen – neu verbinden" : "Abgerufen \(KT.ago(l.lastSync)) · Freigabe bis \(KT.day(l.validUntil))" as LocalizedStringKey)
                                .font(.caption).foregroundStyle(l.daysLeft <= 14 ? Theme.warn : Theme.muted)
                            if let e = l.lastError { Text(e).font(.caption).foregroundStyle(Theme.warn) }
                        }
                        .swipeActions(edge: .trailing) {
                            Button("Trennen", systemImage: "link.badge.plus", role: .destructive) { disconnecting = l }
                        }
                        .swipeActions(edge: .leading) {
                            if bank.ownKey {
                                Button("Neu verbinden", systemImage: "arrow.triangle.2.circlepath") { connectFor = KontenConnectTarget(id: l.account) }.tint(Theme.accent)
                            }
                            if Fints.available, let fb = FintsBanks.forIban(l.iban) {
                                Button("Auf FinTS", systemImage: "building.columns.circle") { toFints = (l, fb) }.tint(Theme.pos)
                            }
                        }
                        .contextMenu {
                            if bank.ownKey {
                                Button("Neu verbinden", systemImage: "arrow.triangle.2.circlepath") { connectFor = KontenConnectTarget(id: l.account) }
                            }
                            if Fints.available, let fb = FintsBanks.forIban(l.iban) {
                                Button("Auf FinTS umstellen", systemImage: "building.columns.circle") { toFints = (l, fb) }
                            }
                            Button("Trennen", systemImage: "xmark", role: .destructive) { disconnecting = l }
                        }
                    }
                }
                .listRowBackground(Theme.surface)
            }
            let free = KT.accountOptions(p).filter { !linked.contains($0.id) }
            if !free.isEmpty && bank.ownKey {
                Section("Mit Bank verbinden") {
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
                }
                .listRowBackground(Theme.surface)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .refreshable { await bank.sync() }
    }
}

/// No own Enable Banking application yet: where to set it up (BYOK, docs/enable-banking.md).
struct KontenBankKeyHint: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Für den automatischen Abruf (z. B. PayPal, Revolut, Volkswagen Bank) brauchst du eine eigene, kostenlose Enable-Banking-Anwendung. Hinterlege sie unter Mehr → Einstellungen → Bankzugang. Ohne Anwendung: Kontoauszug importieren oder – bei deutschen Banken – Bankzugang (FinTS).")
                .font(.footnote).foregroundStyle(Theme.muted)
            Link("Anleitung (ca. 10 Min.)", destination: BankKeySection.guide).font(.footnote)
        }
    }
}

struct KontenConnectTarget: Identifiable, Hashable {
    let id: String
}

struct KontenConnectSheet: View {
    @Environment(\.dismiss) private var dismiss
    let account: String
    let bank: KontenBank
    /// Chosen in "Bank verbinden" already: straight to the bank.
    var preset: KontenAspsp? = nil

    @State private var country = "DE"
    @State private var banks: [KontenAspsp]?
    @State private var query = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("Land der Bank", selection: $country) {
                        ForEach(KontenBank.countries, id: \.code) { c in Text(c.label).tag(c.code) }
                    }
                } footer: {
                    Text("Du meldest dich in Safari bei deiner Bank an. Danach zurück zu finanzbear – die Verbindung erscheint hier.")
                }
                .listRowBackground(Theme.surface)
                Section {
                    if banks == nil && error == nil {
                        ProgressView("Lade Banken …")
                    }
                    ForEach(shown, id: \.self) { b in
                        Button {
                            Task { await connect(b) }
                        } label: {
                            HStack {
                                Text(b.name ?? "").foregroundStyle(Theme.text)
                                Spacer()
                                if busy { ProgressView() }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(busy)
                    }
                    if banks != nil && shown.isEmpty {
                        Text("Keine Bank gefunden.").foregroundStyle(Theme.muted)
                    }
                    if let error { Text(error).font(.footnote).foregroundStyle(Theme.neg) }
                }
                .listRowBackground(Theme.surface)
            }
            .kontenForm()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Bank suchen, z. B. Sparkasse")
            .navigationTitle("Mit Bank verbinden")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
            }
            .task {
                if let preset { await connect(preset) }
            }
            .task(id: country) {
                banks = nil
                error = nil
                do { banks = try await bank.aspsps(country) } catch { self.error = error.localizedDescription }
            }
        }
    }

    private var shown: [KontenAspsp] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return Array((banks ?? []).filter { ($0.name ?? "").isEmpty == false && (q.isEmpty || ($0.name ?? "").lowercased().contains(q)) }.prefix(40))
    }

    private func connect(_ b: KontenAspsp) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let url = try await bank.connect(account: account, aspsp: b)
            // In-app web sheet; closes itself when the server redirects to finanzbear://bank.
            let back: URL
            do {
                back = try await Login.shared.open(url)
            } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
                return
            }
            let items = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
            await bank.reload()
            if items.first(where: { $0.name == "bank" })?.value == "ok" {
                dismiss()
            } else {
                self.error = items.first(where: { $0.name == "detail" })?.value ?? String(localized: "Die Bank hat die Verbindung nicht freigegeben.")
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Statement import (CSV)

struct KontenTx: Codable, Hashable, Sendable {
    var date: String
    var amount: Double
    var payee: String
    var purpose: String
}

struct KontenCandidate: Codable, Hashable, Sendable {
    var expected: Expected
    var tx: KontenTx
    var confidence: String
    var reasons: [String]
    var amountDiffers: Bool
    var score: Double
}

struct KontenReconcileResult: Codable, Hashable, Sendable {
    var matches: [KontenCandidate]
    var missing: [Expected]
    var from: String
    var to: String
}

struct KontenImportSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Binding var toast: String?

    @State private var picking = false
    @State private var source = ""
    @State private var txs: [KontenTx] = []
    @State private var account = ""
    @State private var keep = true
    @State private var result: KontenReconcileResult?
    @State private var chosen: Set<String> = []
    @State private var adopt: Set<String> = []
    @State private var markOpen: Set<String> = []
    @State private var error: String?
    @State private var busy = false

    private static var kindLabel: [ExpectedKind: String] { [.cost: String(localized: "Kosten"), .income: String(localized: "Einkommen"), .debt: String(localized: "Rate")] }

    var body: some View {
        NavigationStack {
            Group {
                if let p = model.store?.project { form(p) } else { ProgressView() }
            }
            .navigationTitle("Kontoauszug")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Abgleich übernehmen") { Task { await apply() } }
                        .disabled(result == nil || busy || (chosen.isEmpty && markOpen.isEmpty && !keep))
                }
            }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.commaSeparatedText, .xml, UTType("de.finanzbear.mt940") ?? .plainText, .plainText, .text, .data]) { r in
                if case .success(let url) = r { Task { await load(url) } }
            }
            .onAppear {
                if account.isEmpty, let p = model.store?.project { account = p.persons.first?.id ?? KT.joint }
            }
        }
    }

    @ViewBuilder
    private func form(_ p: Project) -> some View {
        Form {
            Section {
                Text("CSV-Export der Umsätze (Sparkasse, Volksbank, ING, DKB, Comdirect, N26, Revolut, C24, PayPal …). Die Datei wird auf diesem Gerät ausgewertet. Mit „Buchungen speichern“ landen die Umsätze im gewählten Konto (Buchungsliste und Kontostand), sonst werden nur die geplanten Zahlungen bestätigt. Tipp: mindestens 3 Monate exportieren.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                Button(result == nil ? "CSV-Datei wählen …" : "Andere Datei wählen …" as LocalizedStringKey, systemImage: "doc.badge.plus") { picking = true }
                if busy { ProgressView() }
                if let error { Text(error).font(.footnote).foregroundStyle(Theme.neg) }
            }
            .listRowBackground(Theme.surface)

            if let result {
                Section {
                    let dates = txs.map(\.date).sorted()
                    Text("Erkannt: \(source) · \(txs.count) Umsätze\(dates.isEmpty ? "" : " · \(Fmt.date(dates.first)) – \(Fmt.date(dates.last))") · \(result.matches.count) zugeordnet")
                        .font(.footnote)
                    Toggle("Buchungen speichern", isOn: $keep)
                    if keep {
                        Picker("auf Konto", selection: $account) {
                            ForEach(KT.accountOptions(p, keep: account), id: \.id) { o in Text(o.name).tag(o.id) }
                        }
                    }
                }
                .listRowBackground(Theme.surface)

                let sure = result.matches.filter { $0.confidence == "sure" }
                let check = result.matches.filter { $0.confidence != "sure" }
                if !sure.isEmpty {
                    Section("Sicher zugeordnet (\(sure.count))") { ForEach(sure, id: \.expected.ktKey) { candidateRow($0) } }
                        .listRowBackground(Theme.surface)
                }
                if !check.isEmpty {
                    Section("Bitte prüfen (\(check.count))") { ForEach(check, id: \.expected.ktKey) { candidateRow($0) } }
                        .listRowBackground(Theme.surface)
                }
                if !result.missing.isEmpty {
                    Section("Nicht im Kontoauszug (\(result.missing.count))") {
                        ForEach(result.missing, id: \.ktKey) { e in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 6) {
                                    Image(systemName: "exclamationmark.circle").foregroundStyle(Theme.warn)
                                    Text(e.name).font(.subheadline.weight(.semibold))
                                    Text(Self.kindLabel[e.kind] ?? "").font(.caption2).foregroundStyle(Theme.muted)
                                }
                                Text("fällig \(Fmt.date(e.date)) · \(Fmt.money(e.amount)) – evtl. anderes Konto?").font(.caption).foregroundStyle(Theme.muted)
                                if e.kind == .debt {
                                    Toggle("Rate als offen markieren", isOn: KT.member($markOpen, e.ktKey)).font(.subheadline)
                                }
                            }
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
                if result.matches.isEmpty && result.missing.isEmpty {
                    Section { Text("In diesem Zeitraum erwartet der Plan keine (weiteren) Zahlungen.").foregroundStyle(Theme.muted) }
                        .listRowBackground(Theme.surface)
                }
            }
        }
        .kontenForm()
    }

    @ViewBuilder
    private func candidateRow(_ m: KontenCandidate) -> some View {
        let e = m.expected
        let k = e.ktKey
        VStack(alignment: .leading, spacing: 4) {
            KontenCheck(on: chosen.contains(k), title: "\(e.name) · \(Self.kindLabel[e.kind] ?? "")",
                        sub: String(localized: "fällig \(Fmt.date(e.date)) · \(Fmt.money(e.amount))") + "\n↔ \(Fmt.date(m.tx.date)) \(m.tx.payee.isEmpty ? m.tx.purpose : m.tx.payee) \(Fmt.money(abs(m.tx.amount))) · \(m.reasons.joined(separator: ", "))") {
                KT.toggle(&chosen, k)
            }
            if m.amountDiffers {
                Text("Betrag weicht ab (\(Fmt.money(abs(m.tx.amount))) statt \(Fmt.money(e.amount)))").font(.caption).foregroundStyle(Theme.warn)
                if e.kind != .debt && chosen.contains(k) {
                    Toggle("im Plan übernehmen", isOn: KT.member($adopt, k)).font(.subheadline)
                }
            }
        }
    }

    private func load(_ url: URL) async {
        guard let p = model.store?.project else { return }
        busy = true
        error = nil
        defer { busy = false }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { error = String(localized: "Die Datei konnte nicht gelesen werden."); return }
        // UTF-8 if valid, otherwise Windows-1252 (Sparkasse, Volksbank) – like csv.decode.
        var text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .windowsCP1252) ?? ""
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        let e = Engine.shared
        do {
            // CAMT and MT940 carry IBAN and balance: imported right away, without the CSV review.
            struct Probe: Decodable { let format: String }
            let probe: [Probe] = try await e.call("statement.parseStatementFile", [text])
            if let f = probe.first, f.format != "csv", let store = model.store {
                let results = try await StatementImport.run([(name: url.lastPathComponent, data: data)], store: store)
                toast = StatementImport.summary(results)
                dismiss()
                return
            }
            let parsed = try await e.call("csv.analyze", [text], as: JSON?.self)
            if let byIban = try await e.call("bookings.accountByIban", [p, text], as: String?.self) { account = byIban }
            guard let parsed else {
                result = nil
                error = String(localized: "Das Format wurde nicht erkannt. Ist es ein CSV-Export der Umsätze?")
                return
            }
            source = parsed["source"]?.string ?? String(localized: "Unbekannt")
            txs = try await e.call("csv.transactions", [parsed])
            let dates = txs.map(\.date).sorted()
            guard let first = dates.first, let last = dates.last else {
                result = nil
                error = String(localized: "Keine Buchungen in der Datei.")
                return
            }
            let expected: [Expected] = try await e.call("core.expected", [p, KT.addDays(first, -10), KT.addDays(last, 10)])
            let r: KontenReconcileResult = try await e.call("reconcile.reconcile", [txs, expected, p.matches])
            result = r
            chosen = Set(r.matches.filter { $0.confidence == "sure" }.map(\.expected.ktKey))
            adopt = []
            markOpen = Set(r.missing.filter { $0.kind == .debt }.map(\.ktKey))
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func apply() async {
        guard let store = model.store, var p = store.project, let result else { return }
        busy = true
        defer { busy = false }
        let e = Engine.shared
        do {
            let picked = result.matches.filter { chosen.contains($0.expected.ktKey) }
            for m in picked {
                let record: BankMatch = try await e.call("reconcile.toBankMatch", [m, m.confidence == "sure"])
                p.matches.append(record)
                let x = m.expected
                if x.kind == .debt, let i = p.debts.firstIndex(where: { $0.id == x.entity }) {
                    p.debts[i] = try await e.call("debt.setOverride", [p.debts[i], x.due, JSON.object(["paid": .bool(true)])])
                }
                if adopt.contains(x.ktKey) && x.kind != .debt {
                    let amount = (abs(m.tx.amount) * 100).rounded() / 100
                    if x.kind == .cost { if let i = p.costs.firstIndex(where: { $0.id == x.entity }) { p.costs[i].amount = amount } }
                    else if let i = p.incomes.firstIndex(where: { $0.id == x.entity }) { p.incomes[i].amount = amount }
                }
            }
            let open = result.missing.filter { $0.kind == .debt && markOpen.contains($0.ktKey) }
            for x in open {
                if let i = p.debts.firstIndex(where: { $0.id == x.entity }) {
                    p.debts[i] = try await e.call("debt.setOverride", [p.debts[i], x.due, JSON.object(["paid": .bool(false)])])
                }
            }
            if keep && !account.isEmpty {
                // Statement transaction → matched payment (by position; identical rows are told apart).
                var matched = [String?](repeating: nil, count: txs.count)
                for m in picked {
                    if let i = txs.indices.first(where: { txs[$0] == m.tx && matched[$0] == nil }) { matched[i] = m.expected.ktKey }
                }
                p = try await e.call("native.storeStatement", [p, account, txs, matched])
            }
            await store.update(p)
            toast = [String(localized: "\(picked.count) Zahlungen bestätigt"),
                     open.isEmpty ? nil : String(localized: "\(open.count) als offen markiert"),
                     keep ? String(localized: "\(txs.count) Buchungen gespeichert") : nil].compactMap { $0 }.joined(separator: ", ")
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Helpers

extension Expected {
    /// `<kind>:<entity>:<due>` – the id of a planned payment.
    var ktKey: String { "\(kind.rawValue):\(entity):\(due)" }
}

extension LedgerRow {
    var ktId: String { "\(account):\(id)" }
}

enum KT {
    static let joint = "joint"

    /// `returned:<id>` (the debit) / `return:<id>` (the bank's return booking), see packages/client/src/import/returns.ts.
    static func isReturnPair(_ matched: String?) -> Bool {
        guard let m = matched else { return false }
        return m.hasPrefix("returned:") || m.hasPrefix("return:")
    }

    static func kindLabel(_ k: AccountKind) -> String { EngineLabels.accountKind(k) }

    static func kindColor(_ k: AccountKind) -> Color {
        switch k {
        case .giro: Theme.accent
        case .credit: Theme.warn
        case .savings, .depot: Theme.pos
        case .paypal, .cash: Theme.muted
        }
    }

    static func status(_ s: RowStatus) -> (label: String, color: Color) {
        switch s {
        case .planned: (String(localized: "Plan"), Theme.yellow)
        case .confirmed: (String(localized: "bestätigt"), Theme.pos)
        case .bank: (String(localized: "Bank"), Theme.accent)
        case .manual: (String(localized: "manuell"), Theme.muted)
        case .upcoming: (String(localized: "anstehend"), Theme.faint)
        case .missing: (String(localized: "fehlt"), Theme.warn)
        }
    }

    static func rowKind(_ k: LedgerRowKind) -> String {
        switch k {
        case .cost: String(localized: "Kosten")
        case .income: String(localized: "Einkommen")
        case .debt: String(localized: "Rate")
        case .saving: String(localized: "Sparen")
        case .transfer: String(localized: "Überweisung")
        case .expense: String(localized: "Auslage")
        case .booking: String(localized: "Buchung")
        }
    }

    // ---------- accounts (display helpers like web/src/util.ts) ----------

    static func emptyAccount(_ id: String) -> Account {
        Account(aliases: [], archived: false, balance: nil, balanceDate: nil, bank: "", fundedBy: nil, iban: "", id: id, identifiers: [], ignoredRecurring: [],
                internalPatterns: [], kind: .giro, name: "", nextMonthFrom: nil, note: "", order: 0, owner: "", settlementDay: nil, statements: [:])
    }

    static func newAccount(_ p: Project, me: String?) -> Account {
        var a = emptyAccount(newId())
        a.owner = me ?? p.persons.first?.id ?? joint
        return a
    }

    static func stored(_ p: Project, _ id: String) -> Account { p.accounts.first { $0.id == id } ?? emptyAccount(id) }
    static func isMain(_ p: Project, _ id: String) -> Bool { id == joint || p.persons.contains { $0.id == id } }
    static func kind(_ p: Project, _ id: String) -> AccountKind { p.accounts.first { $0.id == id }?.kind ?? .giro }

    /// Owner key of an account (person id or "joint").
    static func owner(_ p: Project, _ id: String) -> String {
        if isMain(p, id) { return id }
        let o = p.accounts.first { $0.id == id }?.owner ?? joint
        return p.persons.contains { $0.id == o } ? o : joint
    }

    static func accountName(_ p: Project, _ id: String) -> String {
        let a = p.accounts.first { $0.id == id }
        let n = (a?.name ?? "").trimmingCharacters(in: .whitespaces)
        if !n.isEmpty { return n }
        if id == joint { return String(localized: "Gemeinschaftskonto") }
        let o = owner(p, id)
        let ownerName = p.persons.first { $0.id == o }?.name ?? String(localized: "Gemeinsam")
        return "\(kindLabel(a?.kind ?? .giro)) \(ownerName)"
    }

    static func furtherAccounts(_ p: Project) -> [Account] {
        p.accounts.filter { !($0.archived ?? false) && !isMain(p, $0.id) }
            .sorted { a, b in
                if (a.order ?? 0) != (b.order ?? 0) { return (a.order ?? 0) < (b.order ?? 0) }
                if a.name != b.name { return a.name < b.name }
                return a.id < b.id
            }
    }

    /// Main accounts, then further ones; `keep` stays selectable even if archived.
    static func accountOptions(_ p: Project, keep: String? = nil) -> [(id: String, name: String)] {
        var out = p.persons.map { (id: $0.id, name: accountName(p, $0.id)) }
        out.append((id: joint, name: accountName(p, joint)))
        out += furtherAccounts(p).map { (id: $0.id, name: accountName(p, $0.id)) }
        if let keep, !keep.isEmpty, !out.contains(where: { $0.id == keep }) { out.append((id: keep, name: accountName(p, keep))) }
        return out
    }

    static func ownerOptions(_ p: Project) -> [(id: String, name: String)] {
        p.persons.map { (id: $0.id, name: $0.name) } + [(id: joint, name: String(localized: "Gemeinsam"))]
    }

    struct AccountGroup: Identifiable {
        let owner: String
        let name: String
        let total: Double?
        let accounts: [AccountStatus]
        var id: String { owner }
    }

    /// Accounts grouped by person (own first) and "Gemeinsam".
    static func groups(_ p: Project, _ accounts: [AccountStatus], me: String?) -> [AccountGroup] {
        let all = p.persons.map { (id: $0.id, name: $0.id == me ? String(localized: "\($0.name) (ich)") : $0.name) } + [(id: joint, name: String(localized: "Gemeinsam"))]
        let owners = all.filter { $0.id == me } + all.filter { $0.id != me }
        return owners.compactMap { o in
            let list = accounts.filter { owner(p, $0.id) == o.id }
            guard !list.isEmpty else { return nil }
            let known = list.compactMap(\.balance)
            return AccountGroup(owner: o.id, name: o.name, total: known.isEmpty ? nil : known.reduce(0, +), accounts: list)
        }
    }

    /// Bank status and forecast warning under an account.
    static func detail(_ a: AccountStatus, link: KontenBankLink?, forecast: Forecast?) -> [(text: String, warn: Bool)] {
        var parts: [(text: String, warn: Bool)] = []
        if !a.iban.isEmpty { parts.append((maskIban(a.iban), false)) }
        if let link {
            let expired = link.daysLeft < 0
            parts.append((expired ? String(localized: "Bankfreigabe abgelaufen – neu verbinden") : (link.lastError ?? String(localized: "Bank \(ago(link.lastSync))")), link.warn))
        } else if let c = a.coveredUntil {
            parts.append((String(localized: "Auszug bis \(Fmt.dayMonth(c))"), false))
        }
        if let n = forecast?.negativeFrom { parts.append((String(localized: "ab \(Fmt.dayMonth(n)) im Minus"), true)) }
        return parts
    }

    static func maskIban(_ iban: String) -> String {
        let s = iban.replacingOccurrences(of: " ", with: "")
        return s.count > 8 ? "\(s.prefix(4)) … \(s.suffix(4))" : s
    }

    // ---------- bookings ----------

    static func title(_ b: Booking) -> String {
        !b.payee.isEmpty ? b.payee : !b.purpose.isEmpty ? b.purpose : Fmt.money(b.amount)
    }

    static func newBooking(_ p: Project, account: String?) -> Booking {
        Booking(account: account ?? p.persons.first?.id ?? joint, also: nil, amount: 0, category: nil, counterIban: nil, date: todayISO(), documents: nil,
                id: newId(), matched: nil, note: "", payee: "", purpose: "", source: .manual, tax: nil)
    }

    /// Unmatched bank/statement bookings, newest first (web: openBookings).
    static func openBookings(_ p: Project) -> [Booking] {
        p.bookings.filter { $0.source != .manual && $0.matched == nil }.sorted { $0.date != $1.date ? $0.date > $1.date : $0.id > $1.id }
    }

    static func byDate(_ list: [Booking]) -> [Booking] {
        list.sorted { $0.date != $1.date ? $0.date < $1.date : $0.id < $1.id }
    }

    static func byDay(_ rows: [LedgerRow]) -> [(day: String, rows: [LedgerRow])] {
        var out: [(day: String, rows: [LedgerRow])] = []
        for r in rows {
            if let i = out.firstIndex(where: { $0.day == r.date }) { out[i].rows.append(r) } else { out.append((r.date, [r])) }
        }
        return out
    }

    static func byMonth(_ list: [Booking]) -> [(month: String, list: [Booking])] {
        var out: [(month: String, list: [Booking])] = []
        for b in list {
            let m = String(b.date.prefix(7))
            if let i = out.firstIndex(where: { $0.month == m }) { out[i].list.append(b) } else { out.append((m, [b])) }
        }
        return out
    }

    /// `cost:<id>:<due>` → (kind, entity) for plan payments.
    static func parsePlan(_ m: String?) -> (String, String)? {
        guard let m, let colon = m.firstIndex(of: ":") else { return nil }
        let kind = String(m[..<colon])
        guard ["cost", "income", "debt"].contains(kind) else { return nil }
        let rest = m[m.index(after: colon)...]
        guard let last = rest.lastIndex(of: ":") else { return nil }
        let entity = String(rest[..<last])
        return entity.isEmpty ? nil : (kind, entity)
    }

    static func entry(_ p: Project, _ kind: String, _ id: String) -> (owner: String, account: String?)? {
        switch kind {
        case "cost": p.costs.first { $0.id == id }.map { ($0.owner, $0.account) }
        case "income": p.incomes.first { $0.id == id }.map { ($0.owner, $0.account) }
        case "debt": p.debts.first { $0.id == id }.map { ($0.owner, $0.account) }
        default: nil
        }
    }

    /// Name of the plan entry a booking is matched to.
    static func matchedName(_ p: Project, _ m: String?) -> String {
        let other = String(localized: "anderes")
        guard let (kind, id) = parsePlan(m) else { return other }
        switch kind {
        case "cost": return p.costs.first { $0.id == id }?.name ?? other
        case "income": return p.incomes.first { $0.id == id }?.name ?? other
        default: return p.debts.first { $0.id == id }?.name ?? other
        }
    }

    static func targetName(_ p: Project, _ target: String) -> String {
        if target == "none" { return String(localized: "gehört zu nichts im Plan") }
        let parts = target.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return String(localized: "(gelöschter Eintrag)") }
        let name: String? = switch parts[0] {
        case "cost": p.costs.first { $0.id == parts[1] }?.name
        case "income": p.incomes.first { $0.id == parts[1] }?.name
        case "debt": p.debts.first { $0.id == parts[1] }?.name
        default: nil
        }
        return name ?? String(localized: "(gelöschter Eintrag)")
    }

    /// Plan entries a rule or a payee group can point to.
    static func targets(_ p: Project, incoming: Bool?) -> [(value: String, label: String)] {
        let costs = p.costs.filter { $0.interval != .once }.map { (value: "cost:\($0.id)", label: String(localized: "Kosten · \($0.name)")) }
        let incomes = p.incomes.map { (value: "income:\($0.id)", label: String(localized: "Einkommen · \($0.name)")) }
        let debts = p.debts.map { (value: "debt:\($0.id)", label: String(localized: "Rate · \($0.name)")) }
        switch incoming {
        case .some(true): return incomes
        case .some(false): return costs + debts
        case .none: return costs + incomes + debts
        }
    }

    static func categories(_ p: Project) -> [String] {
        Array(Set((p.costs.map(\.category) + p.budgets.map(\.category)).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })).sorted()
    }

    static func rule(_ target: String, payee: String) -> Rule {
        Rule(account: "", createdBy: "", iban: "", id: newId(), payee: payee, purpose: "", target: target, tolerance: 0.3)
    }

    // ---------- engine-backed actions ----------

    /// Rule for "künftig immer so zuordnen" of a booking (by IBAN, else payee), or nil.
    static func suggestRule(_ b: Booking) async -> Rule? {
        let e = Engine.shared
        guard let target = (try? await e.call("rules.targetOf", [b.matched], as: String?.self)) ?? nil else { return nil }
        return (try? await e.call("core.suggestRule", [b, target, newId(), ""], as: Rule?.self)) ?? nil
    }

    @MainActor
    static func assignNothing(_ store: PlanStore?, _ bookingId: String) async {
        guard let store, let p = store.project else { return }
        guard let next: Project = try? await Engine.shared.call("assign.assign", [p, bookingId, "none"]) else { return }
        await store.update(next)
    }

    /// Saves an edited booking like the web's booking dialog: collective debits through
    /// assign.assignSplit, otherwise assign.assign (one booking per payment, match record,
    /// instalment paid), plus the remembered sender, the moved plan entry and a new rule.
    @MainActor
    static func saveBooking(_ store: PlanStore, _ project: Project, _ b: Booking, sender: (person: String, key: String)? = nil, move: Bool = false, rule: Rule? = nil) async throws {
        let e = Engine.shared
        let prev = project.bookings.first { $0.id == b.id }
        if !(b.also ?? []).isEmpty || !(prev?.also ?? []).isEmpty {
            let ids = ([b.matched].compactMap { $0 } + (b.also ?? [])).filter { !$0.isEmpty && $0 != "none" }
            var keep = b
            keep.matched = prev?.matched
            keep.also = prev?.also ?? []
            var p = project
            p.bookings = p.bookings.filter { $0.id != b.id } + [keep]
            let next: Project = try await e.call("assign.assignSplit", [p, b.id, b.matched == "none" ? [String]() : ids])
            await store.update(next)
            return
        }
        var p = project
        if let sender, !sender.key.isEmpty {
            var acc = stored(p, sender.person)
            var aliases = acc.aliases ?? []
            if !aliases.contains(sender.key) {
                aliases.append(sender.key)
                acc.aliases = aliases
                p.accounts = p.accounts.filter { $0.id != acc.id } + [acc]
            }
        }
        var keep = b
        keep.matched = prev?.matched
        p.bookings = p.bookings.filter { $0.id != b.id } + [keep]
        if prev == nil || prev?.matched != b.matched {
            p = try await e.call("assign.assign", [p, b.id, b.matched])
        }
        if move, let (kind, entity) = parsePlan(b.matched) {
            p = try await e.call("hints.moveOwner", [p, kind, entity, b.account])
        }
        if let rule { p = try await e.call("rules.addRules", [p, [rule]]) }
        await store.update(p)
    }

    // ---------- small utilities ----------

    static func newId() -> String { UUID().uuidString.lowercased() }

    static func list(_ s: String) -> [String] {
        s.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    static func toggle(_ set: inout Set<String>, _ k: String) {
        if set.contains(k) { set.remove(k) } else { set.insert(k) }
    }

    static func member(_ set: Binding<Set<String>>, _ k: String) -> Binding<Bool> {
        Binding(get: { set.wrappedValue.contains(k) }, set: { on in
            if on { set.wrappedValue.insert(k) } else { set.wrappedValue.remove(k) }
        })
    }

    static func signed(_ v: Double) -> String { v > 0 ? "+\(Fmt.money(v))" : v < 0 ? "−\(Fmt.money(-v))" : Fmt.money(v) }

    /// Decimal separator of the device region ("," in Germany, "." in the US/UK).
    private static var decimalSeparator: String { Locale.current.decimalSeparator == "," ? "," : "." }

    /// Accepts amounts in the device region's notation and the other one:
    /// German region: "1.234,56", "1234,56", "3.000" (thousands) and "1234.56";
    /// "." region: "1,234.56", "1234.56", "3,000" (thousands) and "1234,56".
    /// With both separators, the last one is the decimal separator.
    static func parseAmount(_ s: String) -> Double? {
        var t = s.replacingOccurrences(of: "−", with: "-")
        for junk in [" ", "\u{00A0}", "\u{202F}", "€", "'", "’"] { t = t.replacingOccurrences(of: junk, with: "") }
        if t.isEmpty { return nil }
        let sep = decimalSeparator
        let other = sep == "," ? "." : ","
        let normalized: String
        if let lastComma = t.lastIndex(of: ","), let lastDot = t.lastIndex(of: ".") {
            // Both present: the later one separates the decimals, the other groups thousands.
            let (dec, group) = lastComma > lastDot ? (",", ".") : (".", ",")
            normalized = t.replacingOccurrences(of: group, with: "").replacingOccurrences(of: dec, with: ".")
        } else if t.contains(sep) {
            // Several of them can only group thousands ("1.234.567" in a "." region).
            let several = t.filter { String($0) == sep }.count > 1
            normalized = t.replacingOccurrences(of: sep, with: several ? "" : ".")
        } else if t.contains(other) {
            // The other region's separator: thousands if it groups exactly (e.g. "3.000" in Germany), else decimals.
            let g = other == "." ? #"\."# : ","
            let grouped = t.range(of: #"^-?\d{1,3}("# + g + #"\d{3})+$"#, options: .regularExpression) != nil
            normalized = grouped ? t.replacingOccurrences(of: other, with: "") : t.replacingOccurrences(of: other, with: ".")
        } else {
            normalized = t
        }
        return Double(normalized)
    }

    /// Amount for an input field in the device region's notation, without grouping ("1234,56" / "1234.56").
    static func formatAmount(_ v: Double) -> String { String(format: "%.2f", v).replacingOccurrences(of: ".", with: decimalSeparator) }

    /// "2026-05" → "Mai 2026" (month name in the device language).
    static func monthTitle(_ ym: String) -> String {
        date("\(ym)-01").formatted(.dateTime.month(.wide).year())
    }

    static func date(_ iso: String) -> Date {
        let p = iso.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return Date() }
        return Calendar.current.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12)) ?? Date()
    }

    static func dateBinding(_ s: Binding<String>) -> Binding<Date> {
        Binding(get: { date(s.wrappedValue) }, set: { s.wrappedValue = todayISO($0) })
    }

    static func addDays(_ iso: String, _ n: Int) -> String {
        todayISO(Calendar.current.date(byAdding: .day, value: n, to: date(iso)) ?? date(iso))
    }

    static func shiftMonth(_ ym: String, _ n: Int) -> String {
        let y = Int(ym.prefix(4)) ?? 2026, m = Int(ym.suffix(2)) ?? 1
        let total = y * 12 + (m - 1) + n
        return String(format: "%04d-%02d", total / 12, total % 12 + 1)
    }

    static func monthBounds(_ ym: String) -> (String, String) {
        let y = Int(ym.prefix(4)) ?? 2026, m = Int(ym.suffix(2)) ?? 1
        let d = Calendar(identifier: .gregorian).range(of: .day, in: .month, for: DateComponents(calendar: .init(identifier: .gregorian), year: y, month: m).date!)?.count ?? 30
        return (String(format: "%04d-%02d-01", y, m), String(format: "%04d-%02d-%02d", y, m, d))
    }

    /// Unix seconds → "01.05.2027".
    static func day(_ seconds: Double) -> String { Fmt.date(todayISO(Date(timeIntervalSince1970: seconds))) }

    /// "vor 5 Min." / "vor 3 Std." / date.
    static func ago(_ seconds: Double?) -> String {
        guard let s = seconds, s > 0 else { return String(localized: "noch nie") }
        let d = Date().timeIntervalSince1970 - s
        if d < 90 { return String(localized: "gerade eben") }
        if d < 3600 { return String(localized: "vor \(Int((d / 60).rounded())) Min.") }
        if d < 86400 { return String(localized: "vor \(Int((d / 3600).rounded())) Std.") }
        return day(s)
    }
}

/// What a return pair means, from the engine (returns.pair).
private struct KontenReturnInfo: View {
    let project: Project
    let bookingId: String
    @State private var text: String?

    private struct Pair: Decodable, Sendable { let text: String? }

    var body: some View {
        (text.map { Text($0) } ?? Text("Diese Buchung gehört zu einer Rücklastschrift: Abbuchung und Rückbuchung heben sich auf, die geplante Zahlung ist wieder offen."))
            .font(.footnote)
            .foregroundStyle(Theme.muted)
            .task(id: bookingId) {
                if let p: Pair = try? await Engine.shared.call("returns.pair", [project, bookingId]) { text = p.text }
            }
    }
}
