import SwiftUI

/// Start: what is really on the Girokonten (PayPal/credit cards separately) and the last
/// bookings, then household tiles (plan, debts & savings, to do, due soon), then the plan per
/// person / joint account in tabs. Counterpart of web/src/components/Home.tsx.
struct StartView: View {
    @Environment(AppModel.self) private var model
    var open: (Area) -> Void = { _ in }

    @State private var chosen: String?
    @State private var details = false
    @State private var householdDetails = false
    @State private var derived = Derived()

    private static let all = "all"
    private static let joint = "joint"

    struct Derived {
        var liquidity: Liquidity?
        var health: MonthHealth?
        var openBookings = 0
        var upcoming: [Reminder] = []
        var fuel: [FuelCheck] = []
        var closeMonth = ""
    }

    struct FuelCheck: Decodable, Hashable {
        let key: String
        let tone: String
        let title: String
        let sub: String?
    }

    var body: some View {
        ScrollView {
            if let store = model.store, let project = store.project, let summary = store.summary {
                content(store, project, summary)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 32)
                    .task(id: store.revision) { await derive(store, project, summary) }
            } else {
                ProgressView("Lade Plan …").padding(.top, 80)
            }
        }
        .pageBackground()
        .navigationTitle("Start")
        .navigationBarTitleDisplayMode(.inline)
    }

    // ---------- layout ----------

    @ViewBuilder
    private func content(_ store: PlanStore, _ project: Project, _ s: Summary) -> some View {
        let me = store.myPersonId
        let view = currentView(project, me)
        VStack(alignment: .leading, spacing: 16) {
            if let l = derived.liquidity {
                StartHero(l: l, mood: model.mood) { open(.konten) }
            }
            TwoColumns {
                todoSection(store, project, s, me)
                if let l = derived.liquidity { recentSection(l) }
            } trailing: {
                upcomingSection()
                SectionHead("Haushalt")
                HeroCard(hero: Hero.make(view: Self.all, s: s, month: project.referenceMonth, me: me), details: $householdDetails)
                debtsSavingsSection(s)
            }
            SectionHead(title: "Dein Plan im \(MONTHS_LONG[(Int(project.referenceMonth.suffix(2)) ?? 1) - 1])") { EmptyView() }
            PillSwitch(items: views(project, me), selection: Binding(get: { view }, set: { chosen = $0 }))
            HeroCard(hero: Hero.make(view: view, s: s, month: project.referenceMonth, me: me), details: .constant(true), foldable: false)
            // Documents shared from other apps, waiting to be assigned.
            InboxBanner()
        }
    }

    private func currentView(_ p: Project, _ me: String?) -> String {
        if let chosen { return chosen }
        if let me, p.persons.contains(where: { $0.id == me }) { return me }
        return p.persons.first?.id ?? Self.joint
    }

    private func views(_ p: Project, _ me: String?) -> [(id: String, label: String)] {
        let persons = p.persons.sorted { a, _ in a.id == me }.map { (id: $0.id, label: $0.id == me ? String(localized: "\($0.name) (ich)") : $0.name) }
        return persons + [(id: Self.joint, label: String(localized: "Gemeinsam"))]
    }

    // ---------- to do ----------

    private struct Todo: Identifiable {
        let id: String
        let tone: Tone
        let symbol: String
        let title: String
        var sub: String?
        var action: (label: String, area: Area)?
    }

    private func todos(_ project: Project, _ s: Summary, _ me: String?) -> [Todo] {
        var out = s.warnings.enumerated().map { Todo(id: "w\($0)", tone: .neg, symbol: "exclamationmark.triangle", title: $1) }
        if let h = derived.health, h.hasData, !h.done {
            let open = h.todoCount
            let name = MONTHS_LONG[(Int(derived.closeMonth.suffix(2)) ?? 1) - 1]
            out.append(Todo(id: "close", tone: .pos, symbol: "checkmark", title: String(localized: "\(name) abschließen"), sub: String(localized: "Plan-Gesundheit \(Int((h.ratio * 100).rounded())) % · \(open) Punkte offen"), action: (String(localized: "Öffnen"), .konten)))
        }
        if derived.openBookings > 0 {
            let n = derived.openBookings
            out.append(Todo(id: "book", tone: .accent, symbol: "link", title: String(localized: "\(n) Buchungen zuordnen"), sub: String(localized: "Taler und Regeln haben sie nicht sicher erkannt"), action: (String(localized: "Zuordnen"), .konten)))
        }
        if project.referenceMonth == String(todayISO().prefix(7)) {
            for p in s.persons where me == nil || p.id == me {
                let done = p.transferDone
                if p.transferDue < 0.005 || (done.map { $0.difference < 0.01 } ?? false) { continue }
                let month = MONTHS_LONG[(Int(project.referenceMonth.suffix(2)) ?? 1) - 1]
                out.append(Todo(id: "transfer:\(p.id)", tone: .warn, symbol: "arrow.right", title: me != nil ? String(localized: "Überweisung aufs Gemeinschaftskonto") : String(localized: "Überweisung \(p.name) → Gemeinschaftskonto"), sub: done.map { String(localized: "noch \(Fmt.money($0.difference)) offen") } ?? String(localized: "\(Fmt.money(p.transferDue)) für \(month)")))
            }
        }
        if s.ledger.openCount > 0, let t = s.ledger.transfers.first {
            out.append(Todo(id: "ledger", tone: .accent, symbol: "person.2", title: String(localized: "Auslagen ausgleichen"), sub: String(localized: "\(t.fromName) schuldet \(t.toName) \(Fmt.money(t.amount))") + (s.ledger.transfers.count > 1 ? " …" : ""), action: (String(localized: "Ansehen"), .mehr)))
        }
        for f in derived.fuel {
            out.append(Todo(id: f.key, tone: Tone(f.tone), symbol: "fuelpump", title: f.title, sub: f.sub, action: (String(localized: "Ansehen"), .mehr)))
        }
        return out
    }

    @ViewBuilder
    private func todoSection(_ store: PlanStore, _ project: Project, _ s: Summary, _ me: String?) -> some View {
        let items = todos(project, s, me)
        SectionHead(title: "Zu tun") { if !items.isEmpty { CountPill(count: items.count) } }
        if items.isEmpty {
            Label("Alles erledigt – nichts offen.", systemImage: "checkmark.circle.fill").foregroundStyle(Theme.pos).card()
        } else {
            VStack(spacing: 8) {
                ForEach(items) { t in
                    HStack(alignment: .center, spacing: 14) {
                        ToneTile(symbol: t.symbol, tone: t.tone)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(t.title).font(.callout.weight(.semibold))
                            if let sub = t.sub { Text(sub).font(.footnote).foregroundStyle(Theme.muted) }
                        }
                        Spacer(minLength: 4)
                        if let a = t.action {
                            Button(a.label) { open(a.area) }.buttonStyle(.soft).controlSize(.small)
                        }
                    }
                    .card()
                }
            }
        }
    }

    // ---------- upcoming ----------

    @ViewBuilder
    private func upcomingSection() -> some View {
        let items = derived.upcoming
        if !items.isEmpty {
            SectionHead(title: "Demnächst") { Text("nächste 14 Tage").font(.footnote).foregroundStyle(Theme.muted) }
            VStack(spacing: 0) {
                ForEach(Array(items.enumerated()), id: \.element.key) { i, r in
                    HStack(spacing: 14) {
                        DateTile(iso: r.date, now: r.kind == "transfer" || r.kind == "goal")
                        VStack(alignment: .leading, spacing: 3) {
                            Text(r.title).font(.callout.weight(.semibold)).lineLimit(2)
                            Text(r.body).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.vertical, 10)
                    if i < items.count - 1 { Divider().overlay(.white.opacity(0.06)) }
                }
            }
            .card()
        }
    }

    // ---------- last bookings ----------

    @ViewBuilder
    private func recentSection(_ l: Liquidity) -> some View {
        SectionHead(title: "Letzte Buchungen") {
            Button("Alle") { open(.konten) }.font(.callout)
        }
        if l.recent.isEmpty {
            Text("Noch keine Buchungen – Bank verbinden oder Kontoauszug importieren.")
                .font(.callout).foregroundStyle(Theme.muted).frame(maxWidth: .infinity, alignment: .leading).card()
        } else {
            VStack(spacing: 0) {
                ForEach(Array(l.recent.enumerated()), id: \.element.id) { i, r in
                    HStack(spacing: 14) {
                        DateTile(iso: r.date, now: false)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(verbatim: r.name.isEmpty ? String(localized: "Buchung") : r.name).font(.callout.weight(.semibold)).lineLimit(1)
                            Text([r.accountName, r.detail].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                        Text(r.amount < 0 ? "−\(Fmt.money(-r.amount))" : "+\(Fmt.money(r.amount))")
                            .font(.callout.monospacedDigit().weight(.semibold))
                            .foregroundStyle(r.amount < 0 ? Theme.text : Theme.pos)
                    }
                    .padding(.vertical, 10)
                    if i < l.recent.count - 1 { Divider().overlay(.white.opacity(0.06)) }
                }
            }
            .card()
        }
    }

    // ---------- debts & savings ----------

    @ViewBuilder
    private func debtsSavingsSection(_ s: Summary) -> some View {
        let debt = s.persons.reduce(s.joint.debtRemaining) { $0 + $1.debtRemaining }
        let saved = s.persons.reduce(s.joint.savingsBalance) { $0 + $1.savingsBalance }
        SectionHead(title: "Schulden & Sparen") { EmptyView() }
        VStack(spacing: 0) {
            Button { open(.planen) } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Restschuld").font(.callout.weight(.semibold))
                        Text(verbatim: debt > 0.005 ? (s.debtFreeOn.map { String(localized: "schuldenfrei \(Fmt.date($0))") } ?? String(localized: "laut Plan")) : String(localized: "keine Schulden")).font(.footnote).foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    Money(value: debt, font: .callout.monospacedDigit().weight(.semibold))
                }
                .padding(.vertical, 10)
            }
            .buttonStyle(.plain)
            Divider().overlay(.white.opacity(0.06))
            Button { open(.planen) } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Gespart").font(.callout.weight(.semibold))
                        Text("\(s.savings.count) Sparziele").font(.footnote).foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    Money(value: saved, colored: true, font: .callout.monospacedDigit().weight(.semibold))
                }
                .padding(.vertical, 10)
            }
            .buttonStyle(.plain)
        }
        .card()
    }

    // ---------- derived data (engine) ----------

    private func derive(_ store: PlanStore, _ p: Project, _ s: Summary) async {
        let e = Engine.shared
        let today = todayISO()
        let month = String(today.prefix(7))
        let (y, m) = (Int(today.prefix(4))!, Int(month.suffix(2))!)
        let last = lastDay(y, m)
        var d = Derived()
        let prev = m == 1 ? (y - 1, 12) : (y, m - 1)
        d.closeMonth = String(format: "%04d-%02d", prev.0, prev.1)
        let liquid: Liquidity? = try? await e.call("core.liquidity", [p, today, 6])
        d.liquidity = liquid.map { var l = $0; l.recent = Array(l.recent.prefix(5)); return l }
        let hasBank = p.bookings.contains { $0.source != .manual }
        let planning = store.scenarioId != nil
        if hasBank && !planning {
            d.health = try? await e.call("core.monthHealth", [p, prev.0, prev.1, today])
            if let cur: MonthHealth = try? await e.call("core.monthHealth", [p, y, m, today]) { d.openBookings = cur.monthHealthOpen.count }
        }
        d.upcoming = (try? await e.call("core.upcoming", [p, today, 14])) ?? []
        if !planning { d.fuel = (try? await e.call("checks.fuelChecks", [p, s, false])) ?? [] }
        derived = d
        // Widgets: only real data, never a what-if scenario.
        if !planning, let liquid { widgetSnapshot(store, p, s, liquid, d.upcoming).save() }
    }

    private func widgetSnapshot(_ store: PlanStore, _ p: Project, _ s: Summary, _ l: Liquidity, _ upcoming: [Reminder]) -> WidgetSnapshot {
        let me = store.myPersonId
        let sub = StartHero.sub
        let accounts = l.giro.map { WidgetSnapshot.Account(name: $0.name, sub: sub($0), balance: $0.balance, separate: false) }
            + l.other.map { WidgetSnapshot.Account(name: $0.name, sub: sub($0), balance: $0.balance, separate: true) }
        let recent = l.recent.map { WidgetSnapshot.Booking(date: $0.date, name: $0.name.isEmpty ? String(localized: "Buchung") : $0.name, sub: [$0.accountName, $0.detail].filter { !$0.isEmpty }.joined(separator: " · "), amount: $0.amount) }
        let due = upcoming.prefix(8).map { WidgetSnapshot.Due(date: $0.date, title: $0.title, body: $0.body, now: $0.kind == "transfer" || $0.kind == "goal") }
        let plans = (views(p, me).map(\.id) + [Self.all]).map { id in
            let h = Hero.make(view: id, s: s, month: p.referenceMonth, me: me)
            let label = id == Self.all ? String(localized: "Haushalt") : id == Self.joint ? String(localized: "Gemeinsam") : (p.persons.first { $0.id == id }?.name ?? id)
            return WidgetSnapshot.Plan(id: id, label: label, eyebrow: h.eyebrow, value: h.value, sub: h.sub, mine: id == me)
        }
        return WidgetSnapshot(updated: .now, planName: AppGroup.planName ?? "finanzbear", available: l.available, complete: l.complete, withOverdraft: l.withOverdraft, accounts: accounts, recent: recent, upcoming: Array(due), plans: plans)
    }

    private func lastDay(_ y: Int, _ m: Int) -> String {
        let days = Calendar(identifier: .gregorian).range(of: .day, in: .month, for: DateComponents(calendar: .init(identifier: .gregorian), year: y, month: m).date!)!.count
        return String(format: "%04d-%02d-%02d", y, m, days)
    }
}

extension MonthHealth {
    var todoCount: Int { monthHealthOpen.count + deviations.count + missing.count }
}

// ---------- hero ----------

struct Hero {
    var eyebrow: String
    var value: Double
    var colored: Bool
    var sub: String
    var segments: [StackBar.Segment]
    var details: [(label: String, amount: Double, total: Bool)]
    var note: String?

    static let free = Theme.pos, jointC = Theme.accent, costs = Theme.yellow, debt = Theme.warn, savings = Color(hex: 0x80E5F7)

    static func make(view: String, s: Summary, month: String, me: String?) -> Hero {
        let monthName = MONTHS_LONG[(Int(month.suffix(2)) ?? 1) - 1]
        let running = month == String(todayISO().prefix(7))
        let cal = Calendar.current
        let daysLeft = (cal.range(of: .day, in: .month, for: Date())?.count ?? 30) - cal.component(.day, from: Date())
        func fromIncome(_ income: Double) -> String {
            running ? String(localized: "von \(Fmt.money(income)) Einkommen · noch \(daysLeft) Tage") : String(localized: "von \(Fmt.money(income)) Einkommen")
        }
        func nz(_ xs: [StackBar.Segment]) -> [StackBar.Segment] { xs.filter { abs($0.amount) >= 0.005 } }
        func nzd(_ xs: [(String, Double)]) -> [(label: String, amount: Double, total: Bool)] { xs.filter { abs($0.1) >= 0.005 }.map { ($0.0, $0.1, false) } }

        if view == "joint" {
            let j = s.joint
            return Hero(
                eyebrow: String(localized: "Gemeinschaftskonto · \(monthName)"), value: j.net, colored: false, sub: String(localized: "monatlich einzahlen – deckt alle gemeinsamen Ausgaben"),
                segments: nz([.init(label: String(localized: "Gemeinsame Kosten"), amount: j.costs, color: costs), .init(label: String(localized: "Gemeinsame Raten & Kredite"), amount: j.debt, color: debt), .init(label: String(localized: "Gemeinsames Sparen"), amount: j.savings, color: savings)]),
                details: nzd(s.persons.map { (String(localized: "Einzahlung \($0.name) (\(percent($0.share)))"), $0.transferDue) } + [(String(localized: "Gemeinsames Einkommen"), j.income), (String(localized: "Kosten"), -j.costs), (String(localized: "Raten & Kredite"), -j.debt), (String(localized: "Sparen"), -j.savings)]),
                note: j.debtRemaining > 0 ? String(localized: "Restschulden gemeinsam: \(Fmt.money(j.debtRemaining))") : nil)
        }
        if view == "all" || !s.persons.contains(where: { $0.id == view }) {
            return Hero(
                eyebrow: String(localized: "Frei verfügbar · Haushalt · \(monthName)"), value: s.balance, colored: true, sub: fromIncome(s.totalIncome),
                segments: nz([.init(label: String(localized: "Frei verfügbar"), amount: max(0, s.balance), color: free), .init(label: String(localized: "Kosten"), amount: s.totalCosts, color: costs), .init(label: String(localized: "Raten & Kredite"), amount: s.totalDebt, color: debt), .init(label: String(localized: "Sparen"), amount: s.totalSavings, color: savings)]),
                details: nzd([(String(localized: "Einkommen"), s.totalIncome), (String(localized: "Kosten"), -s.totalCosts), (String(localized: "Raten & Kredite"), -s.totalDebt), (String(localized: "Sparen"), -s.totalSavings)]) + [(s.balance < 0 ? String(localized: "Fehlbetrag") : String(localized: "Überschuss"), s.balance, true)])
        }
        let p = s.persons.first { $0.id == view }!
        let hidden = [p.ownCosts == 0 ? String(localized: "eigene Kosten") : nil, p.ownDebt == 0 ? String(localized: "Raten") : nil, p.ownSavings == 0 ? String(localized: "Sparbeträge") : nil].compactMap { $0 }
        return Hero(
            eyebrow: p.id == me ? String(localized: "Frei verfügbar · \(monthName)") : String(localized: "Frei verfügbar · \(monthName) · \(p.name)"), value: p.rest, colored: true,
            sub: p.rest < 0 ? String(localized: "Plan geht nicht auf: \(Fmt.money(-p.rest)) mehr aus als rein") : fromIncome(p.income),
            segments: nz([.init(label: String(localized: "Frei verfügbar"), amount: max(0, p.rest), color: free), .init(label: String(localized: "Anteil Gemeinschaftskonto (\(percent(p.share)))"), amount: p.transferDue, color: jointC), .init(label: String(localized: "Eigene Kosten"), amount: p.ownCosts, color: costs), .init(label: String(localized: "Eigene Raten & Kredite"), amount: p.ownDebt, color: debt), .init(label: String(localized: "Eigenes Sparen"), amount: p.ownSavings, color: savings)]),
            details: nzd([(String(localized: "Einkommen"), p.income), (p.carryOver != 0 ? String(localized: "Überweisung aufs Gem.-Konto (inkl. Vortrag \(Fmt.money(p.carryOver)))") : String(localized: "Überweisung aufs Gemeinschaftskonto"), -p.transferDue), (String(localized: "Eigene Kosten"), -p.ownCosts), (String(localized: "Eigene Raten & Kredite"), -p.ownDebt), (String(localized: "Eigenes Sparen"), -p.ownSavings)]) + [(p.rest < 0 ? String(localized: "Fehlt") : String(localized: "Bleibt übrig"), p.rest, true)],
            note: hidden.isEmpty ? nil : String(localized: "Keine \(hidden.joined(separator: ", ")) – deshalb ausgeblendet."))
    }
}

struct HeroCard: View {
    let hero: Hero
    @Binding var details: Bool
    var foldable = true

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: hero.eyebrow).font(.footnote).foregroundStyle(Theme.secondary)
                Money(value: hero.value, colored: hero.colored, font: .title.weight(.bold).monospacedDigit())
                    .minimumScaleFactor(0.6).lineLimit(1)
                Text(hero.sub).font(.footnote).foregroundStyle(Theme.secondary)
            }
            if details {
                VStack(spacing: 16) {
                    if hero.segments.count > 1 { StackBar(segments: hero.segments) }
                    ForEach(hero.details, id: \.label) { d in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            if let c = hero.segments.first(where: { abs($0.amount - abs(d.amount)) < 0.005 && !d.total })?.color {
                                Circle().fill(c).frame(width: 8, height: 8)
                            }
                            Text(d.label).font(.callout.weight(d.total ? .semibold : .regular))
                            Spacer()
                            if d.total {
                                Money(value: d.amount, colored: true, font: .callout.monospacedDigit().weight(.semibold))
                            } else {
                                Text(verbatim: "\(d.amount > 0 ? "+" : "−")\(Fmt.money(abs(d.amount)))").font(.callout.monospacedDigit().weight(.semibold)).foregroundStyle(d.amount > 0 ? Theme.pos : Theme.text)
                            }
                        }
                    }
                    if let note = hero.note { Text(note).font(.footnote).foregroundStyle(Theme.muted).frame(maxWidth: .infinity, alignment: .leading) }
                }
            }
            if foldable {
                Button(details ? "Weniger anzeigen" : "So setzt sich das zusammen" as LocalizedStringKey) { withAnimation(.snappy) { details.toggle() } }
                    .font(.callout.weight(.medium)).foregroundStyle(Theme.accent).buttonStyle(.plain)
            }
        }
        .card()
    }
}

// ---------- what is really there ----------

/// Full-bleed head of the start page: available now, the curve (past solid, forecast dashed) and
/// the accounts on glass over its lower edge.
struct StartHero: View {
    let l: Liquidity
    let mood: AccountMood?
    var openAccounts: () -> Void = {}

    var body: some View {
        let light = Ambient(mood?.level ?? .plus)
        let points = (mood?.past.count ?? 0) + (mood?.future.count ?? 0)
        VStack(alignment: .leading, spacing: 0) {
            head
            if points > 2, let mood {
                BalanceCurve(past: mood.past, future: mood.future, color: light.accent)
                    .frame(height: 136)
                    .padding(.horizontal, -16)
                    .padding(.bottom, -24)
            } else {
                Color.clear.frame(height: 16)
            }
            rows(l.giro + l.other)
        }
    }

    private var head: some View {
        // Everything below zero: "available 0 €" would hide the minus.
        let minus = l.giro.compactMap(\.balance).filter { $0 < 0 }.reduce(0, +)
        let unknown = l.giro.allSatisfy { $0.balance == nil }
        let onlyMinus = l.available < 0.005 && minus < 0
        return HeroHead(label: onlyMinus ? String(localized: "Im Dispo") : String(localized: "Jetzt verfügbar"), value: unknown ? nil : onlyMinus ? minus : l.available, missing: String(localized: "Stand fehlt"),
                        sub: unknown ? String(localized: "Trag den Kontostand aus der Banking-App ein – ab dann rechnet finanzbear alle Buchungen mit.") : sub)
    }

    private var sub: String {
        var lines: [String] = []
        switch mood?.level {
        case .tight: if let d = mood?.date { lines.append(String(localized: "Wird knapp: \(mood?.account ?? "") ab \(Fmt.dayMonth(d)) im Minus")) }
        case .overdraft: if let a = mood?.account, l.available >= 0.005 { lines.append(String(localized: "\(a) ist im Dispo")) }
        default: break
        }
        // Everything below zero: there is no credit to speak of, only what the overdraft still allows.
        if lines.isEmpty, l.available >= 0.005 || l.giro.allSatisfy({ ($0.balance ?? 0) >= 0 }) { lines.append(l.complete ? String(localized: "Guthaben auf \(l.giro.count) Girokonten") : String(localized: "ohne Konten, deren Stand noch fehlt")) }
        if let w = l.withOverdraft { lines.append(String(localized: "mit Dispo \(w < 0 ? "−\(Fmt.money(-w))" : Fmt.money(w))")) }
        return lines.joined(separator: "\n")
    }

    private func rows(_ xs: [LiquidAccount]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(xs.enumerated()), id: \.element.id) { i, a in
                Button(action: openAccounts) {
                    AdaptiveRow {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(a.name).font(.callout.weight(.medium)).lineLimit(1)
                            Text(Self.sub(a)).font(.footnote).foregroundStyle(Theme.muted)
                        }
                        Spacer(minLength: 0)
                        if let b = a.balance {
                            Money(value: b, font: .callout.monospacedDigit().weight(.semibold))
                        } else {
                            Text("Stand fehlt").font(.footnote).foregroundStyle(Theme.accent)
                        }
                    }
                    .padding(.vertical, 12)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if i < xs.count - 1 { Divider().overlay(.white.opacity(0.06)) }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 4)
        // Denser than other cards: the curve runs behind it.
        .background(.ultraThinMaterial.opacity(0.6), in: .rect(cornerRadius: 24))
        .card(padding: 0)
    }

    /// "im Dispo · Dispo 1.000,00 € · noch 500,00 € verfügbar" / "Stand 05.12.2026" (also for the widgets).
    static func sub(_ a: LiquidAccount) -> String {
        if let limit = a.limit {
            let parts: [String?] = a.kind == .giro
                ? [(a.balance ?? 0) < 0 ? String(localized: "im Dispo") : nil,
                   String(localized: "Dispo \(Fmt.money(limit))"),
                   a.free.map { String(localized: "noch \(Fmt.money($0)) verfügbar") }]
                : [String(localized: "Limit \(Fmt.money(limit))"),
                   a.free.map { String(localized: "noch \(Fmt.money($0)) frei") }]
            return parts.compactMap { $0 }.joined(separator: " · ")
        }
        return a.balanceDate.map { String(localized: "Stand \(Fmt.date($0))") } ?? String(localized: "Stand fehlt")
    }
}

/// Sum of the Girokonten as a full-bleed curve: past solid, forecast dashed, a dot for today.
struct BalanceCurve: View {
    let past: [AccountMood.Point]
    let future: [AccountMood.Point]
    var color: Color = Theme.accent

    var body: some View {
        let xs = past.map { (balance: $0.balance, ahead: false) } + future.dropFirst(past.isEmpty ? 0 : 1).map { (balance: $0.balance, ahead: true) }
        let today = max(0, past.count - 1)
        let low = xs.map(\.balance).min() ?? 0, high = xs.map(\.balance).max() ?? 1
        let span = max(high - low, 1)
        Canvas { ctx, size in
            guard xs.count > 1 else { return }
            let points = xs.enumerated().map { i, p in
                CGPoint(x: size.width * CGFloat(i) / CGFloat(xs.count - 1), y: 16 + (size.height - 56) * (1 - (p.balance - low) / span))
            }
            func path(_ r: ClosedRange<Int>) -> Path {
                var p = Path()
                p.move(to: points[r.lowerBound])
                for i in r.dropFirst() {
                    let a = points[i - 1], b = points[i], mid = (a.x + b.x) / 2
                    p.addCurve(to: b, control1: CGPoint(x: mid, y: a.y), control2: CGPoint(x: mid, y: b.y))
                }
                return p
            }
            var area = path(0...points.count - 1)
            area.addLine(to: CGPoint(x: size.width, y: size.height))
            area.addLine(to: CGPoint(x: 0, y: size.height))
            area.closeSubpath()
            ctx.fill(area, with: .linearGradient(Gradient(colors: [color.opacity(0.50), color.opacity(0)]), startPoint: CGPoint(x: 0, y: 8), endPoint: CGPoint(x: 0, y: size.height)))
            if today > 0 { ctx.stroke(path(0...today), with: .color(color), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round)) }
            if today < points.count - 1 { ctx.stroke(path(today...points.count - 1), with: .color(color), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round, dash: [1, 6])) }
            guard !past.isEmpty else { return }
            let dot = points[today]
            ctx.fill(Path(ellipseIn: CGRect(x: dot.x - 12, y: dot.y - 12, width: 24, height: 24)), with: .color(color.opacity(0.35)))
            ctx.fill(Path(ellipseIn: CGRect(x: dot.x - 6, y: dot.y - 6, width: 12, height: 12)), with: .color(.white))
        }
        .accessibilityElement()
        .accessibilityLabel("Verlauf und Vorhersage der Girokonten")
        .accessibilityValue(future.last.map { "\(Fmt.date($0.date)): \(Fmt.money($0.balance))" } ?? "")
    }
}
