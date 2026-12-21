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
            // Documents shared from other apps, waiting to be assigned.
            InboxBanner()
            // What is really there: Girokonten | last bookings.
            TwoColumns {
                if let l = derived.liquidity { LiquidCard(l: l) { open(.konten) } }
            } trailing: {
                if let l = derived.liquidity { recentSection(l) }
            }
            SectionHead(title: "Haushalt") { EmptyView() }
            TwoColumns {
                HeroCard(hero: Hero.make(view: Self.all, s: s, month: project.referenceMonth, me: me), details: $householdDetails)
                debtsSavingsSection(s)
            } trailing: {
                todoSection(store, project, s, me)
                upcomingSection()
            }
            PillSwitch(items: views(project, me), selection: Binding(get: { view }, set: { chosen = $0 }))
                .padding(.top, 8)
            HeroCard(hero: Hero.make(view: view, s: s, month: project.referenceMonth, me: me), details: $details)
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
            VStack(spacing: 10) {
                ForEach(items) { t in
                    HStack(alignment: .center, spacing: 14) {
                        ToneTile(symbol: t.symbol, tone: t.tone)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(t.title).font(.subheadline.weight(.semibold))
                            if let sub = t.sub { Text(sub).font(.footnote).foregroundStyle(Theme.muted) }
                        }
                        Spacer(minLength: 4)
                        if let a = t.action {
                            Button(a.label) { open(a.area) }.buttonStyle(.bordered).tint(Theme.accent).controlSize(.small)
                        }
                    }
                    .card(padding: 14)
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
                            Text(r.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                            Text(r.body).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.vertical, 10)
                    if i < items.count - 1 { Divider().overlay(.white.opacity(0.06)) }
                }
            }
            .card(padding: 14)
        }
    }

    // ---------- last bookings ----------

    @ViewBuilder
    private func recentSection(_ l: Liquidity) -> some View {
        SectionHead(title: "Letzte Buchungen") {
            Button("Alle") { open(.konten) }.font(.subheadline)
        }
        if l.recent.isEmpty {
            Text("Noch keine Buchungen – Bank verbinden oder Kontoauszug importieren.")
                .font(.subheadline).foregroundStyle(Theme.muted).frame(maxWidth: .infinity, alignment: .leading).card(padding: 14)
        } else {
            VStack(spacing: 0) {
                ForEach(Array(l.recent.enumerated()), id: \.element.id) { i, r in
                    HStack(spacing: 14) {
                        DateTile(iso: r.date, now: false)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(verbatim: r.name.isEmpty ? String(localized: "Buchung") : r.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                            Text([r.accountName, r.detail].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                        Text(r.amount < 0 ? "−\(Fmt.money(-r.amount))" : "+\(Fmt.money(r.amount))")
                            .font(.subheadline.monospacedDigit().weight(.semibold))
                            .foregroundStyle(r.amount < 0 ? Theme.text : Theme.pos)
                    }
                    .padding(.vertical, 10)
                    if i < l.recent.count - 1 { Divider().overlay(.white.opacity(0.06)) }
                }
            }
            .card(padding: 14)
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
                        Text("Restschuld").font(.subheadline.weight(.semibold))
                        Text(verbatim: debt > 0.005 ? (s.debtFreeOn.map { String(localized: "schuldenfrei \(Fmt.date($0))") } ?? String(localized: "laut Plan")) : String(localized: "keine Schulden")).font(.caption).foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    Money(value: debt, font: .subheadline.monospacedDigit().weight(.semibold))
                }
                .padding(.vertical, 10)
            }
            .buttonStyle(.plain)
            Divider().overlay(.white.opacity(0.06))
            Button { open(.planen) } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Gespart").font(.subheadline.weight(.semibold))
                        Text("\(s.savings.count) Sparziele").font(.caption).foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    Money(value: saved, colored: true, font: .subheadline.monospacedDigit().weight(.semibold))
                }
                .padding(.vertical, 10)
            }
            .buttonStyle(.plain)
        }
        .card(padding: 14)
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
        let sub = LiquidCard.sub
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

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(verbatim: hero.eyebrow.uppercased(with: .current)).font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(Theme.accent)
            Money(value: hero.value, colored: hero.colored, font: .system(size: 46, weight: .heavy, design: .default).monospacedDigit())
                .minimumScaleFactor(0.6).lineLimit(1)
            Text(hero.sub).font(.subheadline).foregroundStyle(Theme.muted)
            if !hero.segments.isEmpty {
                StackBar(segments: hero.segments).padding(.top, 4)
                VStack(spacing: 8) {
                    ForEach(hero.segments) { g in
                        HStack(spacing: 10) {
                            RoundedRectangle(cornerRadius: 3).fill(g.color).frame(width: 11, height: 11)
                            Text(g.label).font(.subheadline).foregroundStyle(Theme.muted)
                            Spacer()
                            Money(value: g.amount, font: .subheadline.monospacedDigit().weight(.semibold))
                        }
                    }
                }
            }
            Button(details ? "Weniger anzeigen" : "So setzt sich das zusammen" as LocalizedStringKey) { withAnimation(.snappy) { details.toggle() } }
                .font(.subheadline.weight(.semibold)).padding(.top, 4)
            if details {
                VStack(spacing: 8) {
                    ForEach(hero.details, id: \.label) { d in
                        HStack {
                            Text(d.label).font(d.total ? .subheadline.weight(.bold) : .subheadline)
                            Spacer()
                            if d.total {
                                Money(value: d.amount, colored: true, font: .subheadline.monospacedDigit().weight(.bold))
                            } else {
                                Text(verbatim: "\(d.amount > 0 ? "+" : "−")\(Fmt.money(abs(d.amount)))").font(.subheadline.monospacedDigit()).foregroundStyle(d.amount > 0 ? Theme.pos : Theme.text)
                            }
                        }
                    }
                    if let note = hero.note { Text(note).font(.footnote).foregroundStyle(Theme.muted).frame(maxWidth: .infinity, alignment: .leading) }
                }
                .padding(.top, 4)
            }
        }
        .card(padding: 20)
        .background(
            LinearGradient(colors: [Theme.accent.opacity(0.10), Theme.red.opacity(0.06)], startPoint: .topLeading, endPoint: .bottomTrailing)
                .clipShape(.rect(cornerRadius: 18))
        )
    }
}

// ---------- what is really there ----------

/// Girokonten (sum = available now), PayPal / credit cards / cash separately.
struct LiquidCard: View {
    let l: Liquidity
    var openAccounts: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("JETZT VERFÜGBAR · GIROKONTEN").font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(Theme.accent)
            HStack(alignment: .lastTextBaseline, spacing: 18) {
                VStack(alignment: .leading, spacing: 2) {
                    Money(value: l.available, font: .system(size: 42, weight: .heavy, design: .default).monospacedDigit())
                        .minimumScaleFactor(0.5).lineLimit(1)
                    Text(l.withOverdraft != nil ? "ohne Dispo" : "Guthaben" as LocalizedStringKey).font(.caption).foregroundStyle(Theme.muted)
                }
                if let w = l.withOverdraft {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(w < 0 ? "−\(Fmt.money(-w))" : Fmt.money(w))
                            .font(.system(size: 26, weight: .heavy).monospacedDigit())
                            .foregroundStyle(w < 0 ? Theme.neg : Theme.muted)
                            .minimumScaleFactor(0.5).lineLimit(1)
                        Text("mit Dispo").font(.caption).foregroundStyle(Theme.muted)
                    }
                }
            }
            Text(l.complete ? "echter Kontostand inkl. aller Buchungen bis heute" : "ohne Konten, deren Stand noch fehlt" as LocalizedStringKey)
                .font(.subheadline).foregroundStyle(Theme.muted)
            rows(l.giro)
            if !l.other.isEmpty { rows(l.other) }
        }
        .card(padding: 20)
        .background(
            LinearGradient(colors: [Theme.accent.opacity(0.10), Theme.red.opacity(0.06)], startPoint: .topLeading, endPoint: .bottomTrailing)
                .clipShape(.rect(cornerRadius: 18))
        )
    }

    private func rows(_ xs: [LiquidAccount]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(xs.enumerated()), id: \.element.id) { i, a in
                Button(action: openAccounts) {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(a.name).font(.subheadline.weight(.semibold))
                            Text(Self.sub(a)).font(.caption).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        if let b = a.balance {
                            Money(value: b, font: .subheadline.monospacedDigit().weight(.semibold))
                        } else {
                            Text("Stand fehlt").font(.footnote).foregroundStyle(Theme.accent)
                        }
                    }
                    .padding(.vertical, 9)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if i < xs.count - 1 { Divider().overlay(.white.opacity(0.06)) }
            }
        }
        .padding(.horizontal, 12)
        .background(.black.opacity(0.18), in: .rect(cornerRadius: 12))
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
