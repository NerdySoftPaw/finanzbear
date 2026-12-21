import Charts
import SwiftUI

/// Auswertung: breakdown per person, joint account and household of the reference month,
/// month report, insights, net worth, subscriptions, emergency fund, budgets, actuals,
/// categories, month comparison, snapshots, charts, reserve, month plan and the tax year.
/// Counterpart of web/src/components/Analysis.tsx (+ Charts, History, MonthReport, Household,
/// Budgets, Afford, YearCard, ActualsCard, ReserveCard).
struct AuswertungView: View {
    @Environment(AppModel.self) private var model

    @State private var derived = Derived()
    @State private var affording = false
    @State private var editingBudgets = false
    @State private var report: String?
    @State private var transferFor: PersonSummary?
    @State private var transferAmount: Double = 0
    @State private var subsOpen = false
    @State private var taxBusy: String?
    @State private var taxMsg: String?

    struct Derived {
        var prev: Summary?
        var history: [HistoryRow]?
        var netWorth: [NetWorthPoint] = []
        var subs: [Subscription] = []
        var fund: EmergencyFund?
        var insights: Insights?
        var actuals: Actuals?
        var reserve: ReservePlan?
        var accountNames: [String: String] = [:]
        var csvAll: URL?
        var csvTax: URL?
    }

    struct HistoryRow: Decodable, Hashable, Sendable {
        var month: String
        var income, costs, debt, savings, balance, savingsBalance, debtRemaining: Double
    }

    /// native.reserve
    struct ReservePlan: Decodable, Sendable {
        struct Item: Decodable, Hashable, Sendable {
            var id, name, next: String
            var amount, monthly, due: Double
        }
        struct Account: Decodable, Hashable, Sendable { var id, name: String }
        var items: [Item]
        var monthly, needed, suggestedRate: Double
        var reserve: Account?
        var reserveBalance: Double?
        var slower: [SavingsPace]
    }

    var body: some View {
        ScrollView {
            if let store = model.store, let project = store.project {
                if let s = store.summary {
                    content(store, project, s)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 32)
                        .task(id: store.revision) { await derive(store, project) }
                } else {
                    ProgressView("Berechne …").padding(.top, 80)
                }
            } else {
                ProgressView("Lade Plan …").padding(.top, 80)
            }
        }
        .pageBackground()
        .navigationTitle("Auswertung")
        .sheet(isPresented: $affording) { AffordSheet().formSheet() }
        .sheet(isPresented: $editingBudgets) { BudgetEditor().formSheet() }
        .sheet(item: Binding(get: { report.map { ReportMonth(id: $0) } }, set: { report = $0?.id })) { r in
            MonthReportSheet(month: r.id).formSheet()
        }
        .alert("Als überwiesen eintragen", isPresented: Binding(get: { transferFor != nil }, set: { if !$0 { transferFor = nil } }), presenting: transferFor) { p in
            TextField("Betrag", value: $transferAmount, format: .number.precision(.fractionLength(2)).locale(.current))
                .keyboardType(.decimalPad)
            Button("Abbrechen", role: .cancel) {}
            Button("OK") { saveTransfer(p, transferAmount) }
        } message: { p in
            Text("\(p.name) aufs Gemeinschaftskonto, heute")
        }
    }

    private struct ReportMonth: Identifiable { let id: String }

    // ---------- layout ----------

    @ViewBuilder
    private func content(_ store: PlanStore, _ project: Project, _ s: Summary) -> some View {
        let rm = Int(project.referenceMonth.suffix(2)) ?? 1
        let monthName = AW.monthLong(rm)
        let planning = store.scenarioId != nil
        VStack(alignment: .leading, spacing: 16) {
            refMonthPicker(store, project)
            if !s.warnings.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(s.warnings, id: \.self) { w in Label(w, systemImage: "exclamationmark.triangle.fill").font(.subheadline) }
                }
                .foregroundStyle(Theme.neg)
                .card(padding: 14)
            }

            // iPad / unfolded Duo: cards in two columns.
            WideColumns {
                ForEach(s.persons, id: \.id) { p in personCard(p, s) }
                jointCard(store, project, s)
                householdCard(s)

                actionsCard(project)
                reconcileCard(s, monthName)
                insightsCard()

                if !planning {
                    netWorthCard()
                    subscriptionsCard(project)
                    emergencyCard(store, project)
                }
                budgetsCard(s, monthName)
                actualsCard(project)
                categoriesCard(s)
                debtSavingsCard(s)
                comparisonCard(project, s)
                historyCard()
                balanceChartCard(s)
                outlookCard(s)
                reserveCard(store, project, s)
                monthPlanCard(store, project, s)
                yearCard(store, project)
            }
        }
    }

    private func refMonthPicker(_ store: PlanStore, _ project: Project) -> some View {
        let ry = Int(project.referenceMonth.prefix(4)) ?? 2026
        let rm = Int(project.referenceMonth.suffix(2)) ?? 1
        let thisYear = Calendar.current.component(.year, from: Date())
        let years = Array(Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, ry, Int(project.year)])).sorted()
        let set: (Int, Int) -> Void = { y, m in
            var p = project
            p.referenceMonth = String(format: "%04d-%02d", y, m)
            Task { await store.update(p) }
        }
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Stichmonat").font(.subheadline.weight(.semibold))
                Spacer()
                Picker("Monat", selection: Binding(get: { rm }, set: { set(ry, $0) })) {
                    ForEach(1...12, id: \.self) { Text(AW.monthLong($0)).tag($0) }
                }
                .fixedSize()
                Picker("Jahr", selection: Binding(get: { ry }, set: { set($0, rm) })) {
                    ForEach(years, id: \.self) { Text(String($0)).tag($0) }
                }
            }
            .pickerStyle(.menu).tint(Theme.accent)
            .labelsHidden()
            Text("Regelmäßige Beträge als Monatsdurchschnitt · einmalige Beträge, deren Datum im Stichmonat liegt · Kredite & Raten so, wie sie im \(AW.monthLong(rm)) fällig sind")
                .font(.caption).foregroundStyle(Theme.muted)
        }
        .card(padding: 14)
    }

    // ---------- persons, joint, household ----------

    private func dl(_ rows: [(String, String, String?)]) -> some View {
        VStack(spacing: 7) {
            ForEach(rows, id: \.0) { r in
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(r.0).font(.subheadline).foregroundStyle(Theme.muted)
                        if let sub = r.2 { Text(sub).font(.caption2).foregroundStyle(Theme.faint) }
                    }
                    Spacer()
                    Text(r.1).font(.subheadline.monospacedDigit())
                }
            }
        }
    }

    private func result(_ label: LocalizedStringKey, _ value: String, tone: Color?) -> some View {
        HStack {
            Text(label).font(.subheadline.weight(.semibold))
            Spacer()
            Text(value).font(.title3.weight(.bold).monospacedDigit()).foregroundStyle(tone ?? Theme.text)
        }
        .padding(12)
        .background((tone ?? Theme.accent).opacity(0.10), in: .rect(cornerRadius: 12))
    }

    private func personCard(_ p: PersonSummary, _ s: Summary) -> some View {
        let all = s.persons.reduce(0) { $0 + $1.income }
        return VStack(alignment: .leading, spacing: 10) {
            Text(p.name).font(.headline)
            dl([
                (String(localized: "Einkommen"), Fmt.money(p.income), nil),
                (String(localized: "Anteil Gemeinschaftskonto"), percent(p.share), String(localized: "= Anteil am Einkommen aller Personen (\(Fmt.money(p.income)) von \(Fmt.money(all)))")),
                (String(localized: "− Überweisung aufs Gem.-Konto"), Fmt.money(p.transferDue), p.carryOver != 0 ? String(localized: "inkl. Vortrag \(Fmt.money(p.carryOver))") : nil),
                (String(localized: "− Eigene Kosten"), Fmt.money(p.ownCosts), nil),
                (String(localized: "− Eigene Raten & Kredite"), Fmt.money(p.ownDebt), nil),
                (String(localized: "− Eigenes Sparen"), Fmt.money(p.ownSavings), nil),
            ])
            result(p.rest < 0 ? "Plan geht nicht auf" : "Bleibt übrig" as LocalizedStringKey, p.rest < 0 ? "−\(Fmt.money(-p.rest))" : Fmt.money(p.rest), tone: p.rest < 0 ? Theme.neg : Theme.pos)
            if p.rest < 0 {
                Text("Laut Plan gibt \(p.name) in diesem Monat \(Fmt.money(-p.rest)) mehr aus als reinkommt (Einkommen minus Überweisung, eigene Kosten, Raten und Sparen). Bereits überwiesenes Geld ändert daran nichts.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
            let extra = [p.savingsBalance > 0 ? String(localized: "Sparguthaben: \(Fmt.money(p.savingsBalance))") : nil, p.debtRemaining > 0 ? String(localized: "Restschulden: \(Fmt.money(p.debtRemaining))") : nil].compactMap { $0 }
            if !extra.isEmpty { Text(extra.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted) }
        }
        .card()
    }

    private func jointCard(_ store: PlanStore, _ project: Project, _ s: Summary) -> some View {
        let running = project.referenceMonth >= String(todayISO().prefix(7))
        return VStack(alignment: .leading, spacing: 10) {
            Text("Gemeinschaftskonto").font(.headline)
            dl([
                (String(localized: "Gemeinsame Kosten"), Fmt.money(s.joint.costs), nil),
                (String(localized: "Gemeinsame Raten & Kredite"), Fmt.money(s.joint.debt), nil),
                (String(localized: "Gemeinsames Sparen"), Fmt.money(s.joint.savings), nil),
                (String(localized: "− Gemeinsames Einkommen"), Fmt.money(s.joint.income), nil),
            ])
            result("Monatlich einzahlen", Fmt.money(s.joint.net), tone: nil)
            ForEach(s.persons, id: \.id) { p in
                let paid = p.transferDone?.amount ?? 0
                let ratio = p.transferDue > 0 ? min(1, paid / p.transferDue) : paid > 0 ? 1 : 0
                VStack(alignment: .leading, spacing: 5) {
                    HStack {
                        Text(p.name).font(.subheadline.weight(.semibold))
                        Text(percent(p.share)).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                        Spacer()
                        Text(Fmt.money(p.transferDue)).font(.subheadline.monospacedDigit().weight(.semibold))
                    }
                    ProgressView(value: ratio).tint(ratio >= 0.999 ? Theme.pos : Theme.accent)
                    if abs(p.carryOver) >= 0.01 {
                        Text(p.carryOver < 0
                             ? "inkl. Guthaben \(Fmt.money(-p.carryOver)) aus Vormonaten · \(Fmt.money(p.transfer)) regulär"
                             : "inkl. Rest \(Fmt.money(p.carryOver)) aus Vormonaten · \(Fmt.money(p.transfer)) regulär" as LocalizedStringKey)
                            .font(.caption).foregroundStyle(Theme.muted)
                    }
                    if let done = p.transferDone {
                        HStack(spacing: 4) {
                            Text("✓ \(Fmt.money(done.amount))").foregroundStyle(Theme.pos)
                            Text(done.auto ? String(localized: "bis \(AW.dayMonth(done.date)) · Bank") : AW.dayMonth(done.date)).foregroundStyle(Theme.muted)
                            if abs(done.difference) >= 0.01 {
                                Text("· " + (done.difference > 0
                                             ? (running ? String(localized: "noch \(Fmt.money(done.difference)) offen") : String(localized: "\(Fmt.money(done.difference)) fehlen → Folgemonat"))
                                             : (running ? String(localized: "\(Fmt.money(-done.difference)) zu viel") : String(localized: "\(Fmt.money(-done.difference)) zu viel → Folgemonat"))))
                                    .foregroundStyle(done.difference > 0 ? Theme.neg : Theme.pos)
                            }
                            Spacer()
                            Button { resetTransfer(store, project, "\(project.referenceMonth):\(p.id)") } label: { Image(systemName: "xmark.circle") }
                                .buttonStyle(.borderless).foregroundStyle(Theme.faint).accessibilityLabel("Zurücksetzen")
                        }
                        .font(.caption)
                    } else {
                        Button("Als überwiesen eintragen …") {
                            transferAmount = p.transferDue
                            transferFor = p
                        }
                        .font(.caption.weight(.semibold)).buttonStyle(.borderless)
                    }
                }
                .padding(.top, 4)
            }
            let extra = [s.joint.savingsBalance > 0 ? String(localized: "Sparguthaben gemeinsam: \(Fmt.money(s.joint.savingsBalance))") : nil,
                         s.joint.debtRemaining > 0 ? String(localized: "Restschulden gemeinsam: \(Fmt.money(s.joint.debtRemaining))") : nil].compactMap { $0 }
            if !extra.isEmpty { Text(extra.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.muted) }
        }
        .card()
    }

    private func householdCard(_ s: Summary) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Haushalt gesamt").font(.headline)
            dl([
                (String(localized: "Einkommen"), Fmt.money(s.totalIncome), nil),
                (String(localized: "− Kosten"), Fmt.money(s.totalCosts), nil),
                (String(localized: "− Raten & Kredite"), Fmt.money(s.totalDebt), nil),
                (String(localized: "− Sparen"), Fmt.money(s.totalSavings), nil),
            ])
            result(s.balance < 0 ? "Fehlbetrag" : "Überschuss" as LocalizedStringKey, Fmt.money(abs(s.balance)), tone: s.balance < 0 ? Theme.neg : Theme.pos)
        }
        .card()
    }

    // ---------- month report, afford ----------

    private func actionsCard(_ project: Project) -> some View {
        let today = todayISO()
        let (y, m) = (Int(today.prefix(4))!, Int(today.dropFirst(5).prefix(2))!)
        let prev = m == 1 ? String(format: "%04d-12", y - 1) : String(format: "%04d-%02d", y, m - 1)
        return VStack(spacing: 0) {
            Button { report = prev } label: {
                row(symbol: "doc.text.magnifyingglass", tone: .accent, title: "Monatsbericht", sub: "\(PlanFmt.monthLabel(prev)) auf einen Blick – Plan gegen Bank, Schulden, Erspartes")
            }
            Divider().overlay(.white.opacity(0.06))
            Button { affording = true } label: {
                row(symbol: "cart", tone: .warn, title: "Kann ich mir das leisten?", sub: "Kauf oder Ratenkauf eingeben – Taler rechnet gegen Plan und Kontostand")
            }
        }
        .buttonStyle(.plain)
        .card(padding: 10)
    }

    private func row(symbol: String, tone: Tone, title: LocalizedStringKey, sub: LocalizedStringKey) -> some View {
        HStack(spacing: 12) {
            ToneTile(symbol: symbol, tone: tone)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(sub).font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 4)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.faint)
        }
        .padding(.vertical, 6)
        .contentShape(.rect)
    }

    // ---------- reconcile ----------

    @ViewBuilder
    private func reconcileCard(_ s: Summary, _ monthName: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let r = s.reconcile {
                let done = r.missing.isEmpty && r.deviations.isEmpty
                HStack(alignment: .firstTextBaseline) {
                    Text("Kontoabgleich \(monthName)").font(.headline)
                    Text("· Umsätze bis \(Fmt.date(r.coveredUntil))").font(.caption).foregroundStyle(Theme.muted)
                }
                HStack(spacing: 10) {
                    if done { Taler(pose: .celebrate, size: 48) }
                    let confirmed = Text(verbatim: "\(Int(r.confirmed))").bold()
                    Group {
                        if done {
                            Text("\(confirmed) von \(Int(r.expected)) erwarteten Zahlungen bestätigt – alles da!")
                        } else {
                            Text("\(confirmed) von \(Int(r.expected)) erwarteten Zahlungen bestätigt")
                        }
                    }
                    .font(.subheadline)
                }
                ForEach(Array(r.missing.enumerated()), id: \.offset) { _, e in
                    Text("\(Text("fehlt:").foregroundStyle(Theme.warn)) \(e.name) · \(Fmt.date(e.date)) · \(Fmt.money(e.amount))").font(.caption)
                }
                ForEach(Array(r.deviations.enumerated()), id: \.offset) { _, pair in
                    if case .expected(let e)? = pair.first, case .double(let booked)? = pair.last {
                        Text("\(Text("abweichend:").foregroundStyle(Theme.warn)) \(e.name) · \(Fmt.money(booked)) statt \(Fmt.money(e.amount))").font(.caption)
                    }
                }
            } else {
                Text("Kontoabgleich").font(.headline)
                Text("CSV-Umsätze importieren oder Bank verbinden (unter Konten), um zu sehen, ob alle Raten und Kosten wirklich abgebucht wurden.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .card()
    }

    // ---------- insights ----------

    @ViewBuilder
    private func insightsCard() -> some View {
        if let i = derived.insights, !i.pace.isEmpty || !i.anomalies.isEmpty {
            let fmt = { (d: String) in AW.dayMonth(d) }
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    Taler(pose: .think, size: 40)
                    Text("Taler hat etwas gefunden").font(.headline)
                }
                if !i.pace.isEmpty {
                    Text("Budget läuft schneller als der Monat").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.warn)
                    ForEach(i.pace, id: \.category) { p in
                        hintRow(p.category, String(localized: "\(Int((p.used * 100).rounded())) % des Budgets nach \(Int((p.elapsed * 100).rounded())) % des Monats · so geht's weiter: ca. \(Fmt.money(p.projected)) von \(Fmt.money(p.budget))"), Fmt.money(p.spent))
                    }
                }
                if !i.anomalies.isEmpty {
                    Text("Auffällig").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.warn)
                    ForEach(i.anomalies, id: \.booking) { a in
                        hintRow(a.payee.isEmpty ? String(localized: "Buchung") : a.payee,
                                a.kind == .duplicate
                                    ? String(localized: "zweimal derselbe Betrag kurz hintereinander (\(fmt(a.date))) – doppelt abgebucht?")
                                    : String(localized: "sonst meist \(Fmt.money(a.typical ?? 0)) – diesmal deutlich mehr (\(fmt(a.date)))"),
                                Fmt.money(-a.amount))
                    }
                }
            }
            .card()
        }
    }

    private func hintRow(_ title: String, _ sub: String, _ value: String) -> some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline)
                Text(sub).font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer()
            Text(value).font(.subheadline.monospacedDigit())
        }
    }

    // ---------- household: net worth, subscriptions, emergency fund ----------

    @ViewBuilder
    private func netWorthCard() -> some View {
        let pts = derived.netWorth
        let past = pts.filter { !$0.future }
        if !pts.isEmpty, !pts.allSatisfy({ $0.accounts == nil && $0.savings == 0 && $0.debt == 0 }), let now = past.last, let first = pts.first, let last = pts.last {
            let lastPast = past.count - 1
            VStack(alignment: .leading, spacing: 10) {
                Text("Vermögen").font(.headline)
                Text(now.accounts == nil ? "Konten mit bekanntem Stand + Erspartes − Restschulden (noch kein Kontostand eingetragen)" : "Konten mit bekanntem Stand + Erspartes − Restschulden" as LocalizedStringKey)
                    .font(.caption).foregroundStyle(Theme.muted)
                HStack(alignment: .top) {
                    stat("heute", Text(Fmt.money(now.net)))
                    stat("seit \(PlanFmt.monthLabel(first.month))",
                         Text("\(now.net >= first.net ? "+" : "−")\(Fmt.money(abs(now.net - first.net)))").foregroundStyle(now.net >= first.net ? Theme.pos : Theme.warn))
                    stat("\(PlanFmt.monthLabel(last.month)) (Plan)", Text(Fmt.money(last.net)))
                }
                PlanMonthChart(months: pts.map(\.month), series: [
                    .init(label: String(localized: "bisher"), color: Theme.accent, values: pts.enumerated().map { $0.offset <= lastPast ? $0.element.net : nil }),
                    .init(label: String(localized: "laut Plan"), color: Theme.pos, values: pts.enumerated().map { $0.offset >= lastPast ? $0.element.net : nil }),
                ], height: 160)
            }
            .card()
        }
    }

    private func stat(_ label: LocalizedStringKey, _ value: Text) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
            value.font(.subheadline.weight(.bold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private static func unique(_ xs: [Subscription]) -> [Subscription] {
        var seen = Set<String>()
        return xs.filter { seen.insert($0.id).inserted }
    }

    @ViewBuilder
    private func subscriptionsCard(_ project: Project) -> some View {
        let list = derived.subs
        if !list.isEmpty {
            let yearly = list.reduce(0) { $0 + $1.yearly }
            let hinted = list.filter { $0.silent || $0.bookedAverage != nil || $0.noticeBy != nil }
            let shown = subsOpen ? list : Array(Self.unique(hinted + list).prefix(5))
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Abos & Mitgliedschaften").font(.headline)
                    Spacer()
                    Button(subsOpen ? "weniger" : "alle \(list.count)" as LocalizedStringKey) { withAnimation(.snappy) { subsOpen.toggle() } }.font(.subheadline)
                }
                Text(hinted.isEmpty
                     ? "\(Text(Fmt.money(yearly)).bold()) im Jahr · \(Fmt.money(yearly / 12)) im Monat"
                     : "\(Text(Fmt.money(yearly)).bold()) im Jahr · \(Fmt.money(yearly / 12)) im Monat · \(hinted.count) mit Hinweis" as LocalizedStringKey)
                    .font(.subheadline)
                ForEach(shown, id: \.id) { s in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(s.name).font(.subheadline.weight(.semibold))
                            Spacer()
                            Text("\(Fmt.money(s.yearly))/Jahr").font(.subheadline.monospacedDigit())
                        }
                        Text("\(Fmt.money(s.amount)) \(EngineLabels.interval(s.interval)) · \(ownerName(project, s.owner))\(s.lastBooking.map { " · " + String(localized: "zuletzt \(Fmt.date($0))") } ?? "")")
                            .font(.caption).foregroundStyle(Theme.muted)
                        if s.silent { Text("seit Längerem nicht abgebucht – noch aktiv?").font(.caption).foregroundStyle(Theme.warn) }
                        if let avg = s.bookedAverage { Text("abgebucht Ø \(Fmt.money(avg))").font(.caption).foregroundStyle(Theme.warn) }
                        if let n = s.noticeBy { Text("kündbar bis \(Fmt.date(n))").font(.caption) }
                    }
                    .padding(.vertical, 3)
                }
            }
            .card()
        }
    }

    @ViewBuilder
    private func emergencyCard(_ store: PlanStore, _ project: Project) -> some View {
        if let f = derived.fund, f.monthlyNeed > 0 {
            let share = f.target > 0 ? min(1, f.current / f.target) : 0
            let fund = project.savings.first { $0.id == f.fund }
            VStack(alignment: .leading, spacing: 8) {
                Text("Notgroschen-Ziel").font(.headline)
                Text((f.actualMonthly ?? 0) > f.plannedMonthly && f.actualMonthly != nil
                     ? "\(Int(f.months)) Monate Ausgaben: \(Fmt.money(f.monthlyNeed)) im Monat (laut Bank, mehr als geplant)"
                     : "\(Int(f.months)) Monate Ausgaben: \(Fmt.money(f.monthlyNeed)) im Monat (laut Plan)" as LocalizedStringKey)
                    .font(.caption).foregroundStyle(Theme.muted)
                result("Ziel", Fmt.money(f.target), tone: nil)
                if let fund {
                    ProgressView(value: share).tint(share >= 1 ? Theme.pos : Theme.accent)
                    Text(String(localized: "„\(f.fundName)“: \(Fmt.money(f.current)) (\(Int((share * 100).rounded())) %)")
                         + " · " + (f.reachedOn.map { String(localized: "bei \(Fmt.money(f.monthlyRate))/Monat erreicht im \(PlanFmt.monthLabel(String($0.prefix(7))))") }
                            ?? (share >= 1 ? String(localized: "erreicht 🎉") : String(localized: "ohne Sparrate noch kein Termin"))))
                        .font(.caption)
                    if fund.goalAmount != f.target {
                        Button("Als Sparziel von „\(f.fundName)“ übernehmen") { adoptFund(store, project, f) }.font(.subheadline)
                    }
                } else {
                    Button("Notgroschen mit diesem Ziel anlegen") { adoptFund(store, project, f) }.font(.subheadline)
                }
            }
            .card()
        }
    }

    // ---------- budgets, actuals ----------

    private func budgetsCard(_ s: Summary, _ monthName: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Budgets \(monthName)").font(.headline)
                Spacer()
                Button(s.budgets.isEmpty ? "+ Budget festlegen" : "bearbeiten" as LocalizedStringKey) { editingBudgets = true }.font(.subheadline)
            }
            if s.budgets.isEmpty {
                Text("Lege fest, wie viel pro Monat z. B. für Einkauf oder Ausgehen drin ist – die Ausgaben laufen automatisch dagegen.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
            ForEach(s.budgets, id: \.id) { b in
                let color = b.ratio > 1 ? Theme.neg : b.ratio >= 0.8 ? Theme.warn : Theme.pos
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(b.category).font(.subheadline)
                        Spacer()
                        Text("\(Fmt.money(b.spent)) / \(Fmt.money(b.budget))").font(.caption.monospacedDigit())
                    }
                    ProgressView(value: min(1, max(0, b.ratio))).tint(color)
                    Text(b.remaining >= 0 ? "noch \(Fmt.money(b.remaining)) übrig" : "\(Fmt.money(-b.remaining)) überschritten" as LocalizedStringKey)
                        .font(.caption).foregroundStyle(b.remaining >= 0 ? Theme.muted : Theme.neg)
                }
            }
        }
        .card()
    }

    @ViewBuilder
    private func actualsCard(_ project: Project) -> some View {
        if let a = derived.actuals, !a.accountsWithData.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Ist vs. Plan · \(AW.monthLong(Int(a.month.suffix(2)) ?? 1))").font(.headline)
                Text("was laut Bank wirklich ausgegeben wurde").font(.caption).foregroundStyle(Theme.muted)
                ForEach(a.rows, id: \.category) { r in
                    let limit = r.budget ?? r.plan
                    let ratio = limit > 0 ? r.actual / limit : r.actual > 0 ? 1.2 : 0
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Text(r.category).font(.subheadline)
                            Spacer()
                            Text(Fmt.money(r.actual)).font(.caption.monospacedDigit())
                            Text("/ \(Fmt.money(limit))").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                        }
                        ProgressView(value: min(1, ratio)).tint(ratio > 1.05 ? Theme.neg : ratio > 0.9 ? Theme.warn : Theme.pos)
                    }
                }
                let notes = [
                    a.uncategorizedCount > 0 ? String(localized: "Ohne Kategorie: \(Fmt.money(a.uncategorized)) (\(Int(a.uncategorizedCount)) Buchungen).") : nil,
                    a.actualsInternal > 0 ? String(localized: "Zwischen euren Konten verschoben (nicht gezählt): \(Fmt.money(a.actualsInternal)).") : nil,
                ].compactMap { $0 }
                if !notes.isEmpty { Text(notes.joined(separator: " ")).font(.caption).foregroundStyle(Theme.muted) }
            }
            .card()
        }
    }

    // ---------- categories, debt & savings ----------

    private func categoriesCard(_ s: Summary) -> some View {
        let cats = s.categories.sorted { $0.amount > $1.amount }
        let maxCat = max(1, cats.first?.amount ?? 1)
        return VStack(alignment: .leading, spacing: 8) {
            Text("Kosten nach Kategorie").font(.headline)
            if cats.isEmpty { Text("Noch keine Kosten.").font(.subheadline).foregroundStyle(Theme.muted) }
            ForEach(cats, id: \.label) { c in
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(c.label).font(.subheadline)
                        Spacer()
                        Text(Fmt.money(c.amount)).font(.subheadline.monospacedDigit())
                    }
                    GeometryReader { g in
                        Capsule().fill(Theme.yellow.opacity(0.85)).frame(width: max(3, g.size.width * c.amount / maxCat))
                    }
                    .frame(height: 6)
                }
            }
        }
        .card()
    }

    private func debtSavingsCard(_ s: Summary) -> some View {
        let col = { (title: LocalizedStringKey, rows: [Amount], empty: String?) in
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
                if rows.isEmpty, let empty { Text(empty).font(.caption).foregroundStyle(Theme.faint) }
                ForEach(rows, id: \.label) { a in
                    HStack {
                        Text(a.label).font(.subheadline)
                        Spacer()
                        Text(Fmt.money(a.amount)).font(.subheadline.monospacedDigit())
                    }
                }
            }
        }
        return VStack(alignment: .leading, spacing: 12) {
            Text("Restschulden & Sparguthaben").font(.headline)
            col("Restschulden", s.debtByOwner, nil)
            col("Sparguthaben", s.savingsByOwner, nil)
            col("Schulden nach Anbieter", s.debtByProvider, String(localized: "keine"))
        }
        .card()
    }

    // ---------- month comparison, snapshots ----------

    @ViewBuilder
    private func comparisonCard(_ project: Project, _ s: Summary) -> some View {
        if let prev = derived.prev {
            let out = { (x: Summary) in x.totalCosts + x.totalDebt + x.totalSavings }
            let before = Dictionary(prev.categories.map { ($0.label, $0.amount) }, uniquingKeysWith: { a, _ in a })
            let labels = Set(prev.categories.map(\.label)).union(s.categories.map(\.label))
            let changes = labels.map { l in (label: l, delta: (s.categories.first { $0.label == l }?.amount ?? 0) - (before[l] ?? 0)) }
                .filter { abs($0.delta) >= 0.01 }
                .sorted { abs($0.delta) > abs($1.delta) }
                .prefix(5)
            VStack(alignment: .leading, spacing: 8) {
                Text("Vergleich zu \(PlanFmt.monthLabel(prevMonth(project.referenceMonth)))").font(.headline)
                deltaRow("Einnahmen", s.totalIncome, s.totalIncome - prev.totalIncome, inverse: false)
                deltaRow("Ausgaben (inkl. Raten & Sparen)", out(s), out(s) - out(prev), inverse: true)
                deltaRow("Saldo", s.balance, s.balance - prev.balance, inverse: false)
                if changes.isEmpty {
                    Text("Keine Veränderung bei den Kategorien.").font(.caption).foregroundStyle(Theme.muted)
                } else {
                    Text("Größte Veränderungen").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted).padding(.top, 4)
                    ForEach(Array(changes), id: \.label) { c in
                        HStack {
                            Text(c.label).font(.subheadline)
                            Spacer()
                            delta(c.delta, inverse: true)
                        }
                    }
                }
            }
            .card()
        }
    }

    private func deltaRow(_ label: LocalizedStringKey, _ value: Double, _ d: Double, inverse: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(.subheadline).foregroundStyle(Theme.muted)
            Spacer()
            VStack(alignment: .trailing, spacing: 1) {
                Text(Fmt.money(value)).font(.subheadline.monospacedDigit())
                delta(d, inverse: inverse)
            }
        }
    }

    private func delta(_ v: Double, inverse: Bool) -> some View {
        let good = inverse ? v < 0 : v > 0
        return Group {
            if abs(v) < 0.005 {
                Text("±0").foregroundStyle(Theme.muted)
            } else {
                Text("\(v > 0 ? "▲ +" : "▼ ")\(v < 0 ? "−\(Fmt.money(-v))" : Fmt.money(v))").foregroundStyle(good ? Theme.pos : Theme.neg)
            }
        }
        .font(.caption.monospacedDigit())
    }

    private func historyCard() -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Monatsstände").font(.headline)
            if let rows = derived.history, !rows.isEmpty {
                ForEach(rows.reversed(), id: \.month) { r in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(PlanFmt.monthLabel(r.month)).font(.subheadline.weight(.semibold))
                            Spacer()
                            Money(value: r.balance, font: .subheadline.monospacedDigit().weight(.semibold)).foregroundStyle(r.balance < 0 ? Theme.neg : Theme.text)
                        }
                        HStack(spacing: 10) {
                            miniKV("Einnahmen", r.income)
                            miniKV("Ausgaben", r.costs + r.debt + r.savings)
                            miniKV("Sparguthaben", r.savingsBalance)
                            miniKV("Restschulden", r.debtRemaining)
                        }
                    }
                    .padding(.vertical, 4)
                }
            } else {
                Text("Am Monatsersten wird der Stand des Vormonats automatisch gespeichert. So siehst du später, wie sich eure Finanzen entwickelt haben – auch wenn der Plan inzwischen geändert wurde.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .card()
    }

    private func miniKV(_ label: LocalizedStringKey, _ v: Double) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label).font(.caption2).foregroundStyle(Theme.faint)
            Text(Fmt.money(v)).font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // ---------- charts ----------

    private func balanceChartCard(_ s: Summary) -> some View {
        let months = (0..<12).map { m -> (inc: Double, out: Double, bal: Double) in
            var inc = 0.0, out = 0.0
            for r in s.planRows where m < r.months.count {
                if r.kind == .income { inc += r.months[m] } else { out += r.months[m] }
            }
            return (inc, out, inc - out)
        }
        return VStack(alignment: .leading, spacing: 6) {
            Text("Monatssaldo \(String(Int(s.planYear)))").font(.headline)
            Text("Einnahmen − Ausgaben (inkl. Raten und Sparen) – wann wird es eng?").font(.caption).foregroundStyle(Theme.muted)
            BalanceBars(months: months, year: Int(s.planYear))
        }
        .card()
    }

    @ViewBuilder
    private func outlookCard(_ s: Summary) -> some View {
        if s.outlook.contains(where: { $0.savings > 0 || $0.debt > 0 }) {
            let showSavings = s.outlook.contains { $0.savings > 0 }
            let showDebt = s.outlook.contains { $0.debt > 0 }
            VStack(alignment: .leading, spacing: 6) {
                Text("Ausblick 24 Monate").font(.headline)
                Text("Sparguthaben und Restschulden am Monatsende, wenn alles wie geplant läuft.").font(.caption).foregroundStyle(Theme.muted)
                PlanMonthChart(months: s.outlook.map(\.month), series: [
                    showSavings ? .init(label: String(localized: "Sparguthaben"), color: Theme.accent, values: s.outlook.map { $0.savings }) : nil,
                    showDebt ? .init(label: String(localized: "Restschulden"), color: Theme.warn, values: s.outlook.map { $0.debt }) : nil,
                ].compactMap { $0 }, height: 170)
                if let free = s.debtFreeOn {
                    Text("Schuldenfrei voraussichtlich am \(Text(Fmt.date(free)).bold())").font(.subheadline).padding(.top, 4)
                }
            }
            .card()
        }
    }

    // ---------- reserve for rare payments ----------

    @ViewBuilder
    private func reserveCard(_ store: PlanStore, _ project: Project, _ s: Summary) -> some View {
        if let r = derived.reserve, !r.items.isEmpty || !r.slower.isEmpty {
            let (items, slower, monthly, needed) = (r.items, r.slower, r.monthly, r.needed)
            let (reserve, reserveBalance, suggested) = (r.reserve, r.reserveBalance, r.suggestedRate)
            VStack(alignment: .leading, spacing: 8) {
                if !items.isEmpty {
                    Text("Rücklage für seltene Zahlungen").font(.headline)
                    Text("Monatlich zurücklegen: \(Text(Fmt.money(monthly)).bold())").font(.subheadline)
                    Text("für \(items.count) Zahlungen im Quartal, Halbjahr oder Jahr").font(.caption).foregroundStyle(Theme.muted)
                    if let reserve, let bal = reserveBalance {
                        Text(bal + 0.5 < needed
                             ? "Auf „\(reserve.name)“: \(Fmt.money(bal)) · nötig wären jetzt ca. \(Fmt.money(needed)) – es fehlen \(Fmt.money(needed - bal))"
                             : "Auf „\(reserve.name)“: \(Fmt.money(bal)) · nötig wären jetzt ca. \(Fmt.money(needed)) ✓" as LocalizedStringKey)
                            .font(.caption).foregroundStyle(bal + 0.5 < needed ? Theme.neg : Theme.pos)
                    } else {
                        Text("Nötig wären jetzt ca. \(Fmt.money(needed)).").font(.caption)
                        Button("Rücklage als Sparkonto einrichten (\(Fmt.money(suggested))/Monat)") {
                            Task {
                                guard var s = await newSavings(project) else { return }
                                (s.name, s.rate, s.note) = (String(localized: "Rücklage Jahreszahlungen"), suggested, String(localized: "Für seltene Zahlungen (Versicherungen, Beiträge …)"))
                                var p = project
                                p.savings.append(s)
                                await store.update(p)
                            }
                        }
                        .font(.caption.weight(.semibold))
                    }
                    DisclosureGroup("Die Zahlungen") {
                        ForEach(items, id: \.id) { i in
                            HStack {
                                Text(Fmt.date(i.next)).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                                Text(i.name).font(.caption)
                                Spacer()
                                Text(Fmt.money(i.amount)).font(.caption.monospacedDigit())
                            }
                        }
                    }
                    .font(.subheadline).tint(Theme.accent)
                }
                if !slower.isEmpty {
                    Text("Sparziele im echten Tempo").font(.subheadline.weight(.semibold)).padding(.top, 4)
                    ForEach(slower, id: \.id) { p in
                        let goal = p.reachedOnPace.map { String(localized: "Ziel \(AW.monthYear($0))") } ?? String(localized: "Ziel so nicht erreichbar")
                        Text("\(Text(p.name).bold()): in den letzten 3 Monaten \(Fmt.money(p.perMonth))/Monat (geplant \(Fmt.money(p.planned))) → \(goal) statt \(AW.monthYear(p.reachedOnPlan))")
                            .font(.caption)
                    }
                }
            }
            .card()
        }
    }

    // ---------- month plan ----------

    private func monthPlanCard(_ store: PlanStore, _ project: Project, _ s: Summary) -> some View {
        // The engine's joint owner name in planRows.ownerName follows the engine language ("Gemeinsam" / "Joint").
        let jointName = AppLanguage.current == "en" ? "Joint" : "Gemeinsam"
        let owners: [String?] = project.persons.map { Optional($0.name) } + [jointName, nil]
        let thisYear = Calendar.current.component(.year, from: Date())
        let ry = Int(project.referenceMonth.prefix(4)) ?? thisYear
        let years = Array(Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, ry, Int(project.year)])).sorted()
        let monthly = { (owner: String?, kinds: Set<PlanRowKind>) in
            (0..<12).map { m in
                s.planRows.filter { (owner == nil || $0.ownerName == owner) && kinds.contains($0.kind) && m < $0.months.count }.reduce(0) { $0 + $1.months[m] }
            }
        }
        let fmt = { (v: Double) -> String in
            let f = NumberFormatter()
            f.locale = .current
            f.maximumFractionDigits = 0
            return f.string(from: NSNumber(value: v.rounded())) ?? "\(Int(v))"
        }
        let short = PlanFmt.shortMonths
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Monatsplan").font(.headline)
                Spacer()
                Picker("Jahr", selection: Binding(get: { Int(project.year) }, set: { y in
                    var p = project
                    p.year = Double(y)
                    Task { await store.update(p) }
                })) {
                    ForEach(years, id: \.self) { Text(String($0)).tag($0) }
                }
                .pickerStyle(.menu).tint(Theme.accent)
            }
            Text("Tatsächliche Buchungen (Einnahmen − Ausgaben) pro Monat – zeigt, wann es eng wird. „Gemeinsam“ ohne die Überweisungen der Personen, deshalb meist negativ.")
                .font(.caption).foregroundStyle(Theme.muted)
            ScrollView(.horizontal, showsIndicators: false) {
                Grid(alignment: .trailing, horizontalSpacing: 12, verticalSpacing: 8) {
                    GridRow {
                        Text("").gridColumnAlignment(.leading)
                        ForEach(short, id: \.self) { Text($0).font(.caption2.weight(.semibold)).foregroundStyle(Theme.muted) }
                        Text("Jahr").font(.caption2.weight(.semibold)).foregroundStyle(Theme.muted)
                    }
                    ForEach(owners, id: \.self) { o in
                        let inc = monthly(o, [.income])
                        let out = monthly(o, [.cost, .debt, .saving])
                        let bal = zip(inc, out).map { $0 - $1 }
                        let total = bal.reduce(0, +)
                        GridRow {
                            Text(o.map { $0 == jointName ? String(localized: "Gemeinsam") : $0 } ?? String(localized: "Haushalt")).font(.caption.weight(o == nil ? .bold : .regular)).lineLimit(1)
                            ForEach(Array(bal.enumerated()), id: \.offset) { _, v in
                                Text(fmt(v)).font(.caption.monospacedDigit()).foregroundStyle(v < 0 ? Theme.neg : Theme.text)
                            }
                            Text(fmt(total)).font(.caption.monospacedDigit().weight(.bold)).foregroundStyle(total < 0 ? Theme.neg : Theme.text)
                        }
                    }
                }
                .padding(.vertical, 4)
            }
        }
        .card()
    }

    // ---------- year: tax & export (YearCard) ----------

    @ViewBuilder
    private func yearCard(_ store: PlanStore, _ project: Project) -> some View {
        let year = Int(project.year)
        let inYear = project.bookings.filter { $0.date.hasPrefix(String(year)) }
        if !inYear.isEmpty {
            let outgoing = inYear.filter { $0.amount < 0 && !Self.isInternalTransfer($0) }
            let unchecked = outgoing.filter { $0.tax == nil }
            let relevant = outgoing.filter { !($0.tax ?? "").isEmpty }
            let totals = Dictionary(grouping: relevant, by: { $0.tax ?? "" }).map { (key: $0.key, sum: $0.value.reduce(0) { $0 - $1.amount }, count: $0.value.count) }
                .sorted { $0.sum > $1.sum }
            VStack(alignment: .leading, spacing: 8) {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Für die Steuererklärung").font(.subheadline.weight(.semibold)).padding(.top, 6)
                        if totals.isEmpty { Text("Noch nichts markiert.").font(.caption).foregroundStyle(Theme.muted) }
                        ForEach(totals, id: \.key) { t in
                            HStack {
                                Text(t.key).font(.subheadline)
                                Spacer()
                                Text("\(t.count)×").font(.caption).foregroundStyle(Theme.muted)
                                Text(Fmt.money(t.sum)).font(.subheadline.monospacedDigit())
                            }
                        }
                        if !unchecked.isEmpty {
                            Button(taxBusy ?? String(localized: "Taler prüft \(unchecked.count) Buchungen")) { checkTax(store, unchecked) }
                                .buttonStyle(.bordered).tint(Theme.accent).disabled(taxBusy != nil)
                            Text("Empfänger, Verwendungszweck und Betrag gehen an OpenAI (gpt-5-nano).").font(.caption2).foregroundStyle(Theme.faint)
                        }
                        HStack {
                            if !relevant.isEmpty, let url = derived.csvTax {
                                ShareLink("Steuerliste (CSV)", item: url).buttonStyle(.bordered)
                            }
                            if let url = derived.csvAll {
                                ShareLink("Alle Buchungen \(String(year)) (CSV)", item: url).buttonStyle(.bordered)
                            }
                        }
                        .font(.subheadline).tint(Theme.accent)
                        Text("Der Plan selbst lässt sich über „Excel-Export“ exportieren. Steuerkategorien sind Vorschläge – an jeder Buchung änderbar, keine Steuerberatung.")
                            .font(.caption).foregroundStyle(Theme.muted)
                        if let taxMsg { Text(taxMsg).font(.caption) }
                    }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Jahr \(String(year)): Steuer & Export").font(.headline).foregroundStyle(Theme.text)
                        Text("\(inYear.count) Buchungen").font(.caption).foregroundStyle(Theme.muted)
                    }
                }
                .tint(Theme.accent)
            }
            .card()
        }
    }

    private static func isInternalTransfer(_ b: Booking) -> Bool {
        b.category == "Umbuchung" || (b.matched?.hasPrefix("transfer:") ?? false)
    }

    private func checkTax(_ store: PlanStore, _ todo: [Booking]) {
        struct Item: Encodable, Sendable { let id, date: String; let amount: Double; let payee, purpose: String }
        struct Body: Encodable, Sendable { let bookings: [Item] }
        struct Res: Decodable, Sendable { let booking: String; let tax: String }
        let api = model.api
        let planId = store.planId
        Task {
            var result: [String: String] = [:]
            do {
                for start in stride(from: 0, to: todo.count, by: 200) {
                    let batch = Array(todo[start..<min(start + 200, todo.count)])
                    taxBusy = String(localized: "Taler prüft … \(min(start + 200, todo.count)) / \(todo.count)")
                    let res: [Res] = try await api.send("/api/plans/\(planId)/bank/tax", body: Body(bookings: batch.map { Item(id: $0.id, date: $0.date, amount: $0.amount, payee: $0.payee, purpose: $0.purpose) }))
                    for r in res { result[r.booking] = r.tax }
                }
                taxMsg = String(localized: "\(result.count) Buchungen geprüft, \(result.values.filter { !$0.isEmpty }.count) davon steuerlich interessant.")
            } catch {
                taxMsg = error.localizedDescription
            }
            taxBusy = nil
            if !result.isEmpty, var p = store.project {
                p.bookings = p.bookings.map { b in
                    guard let t = result[b.id] else { return b }
                    var n = b
                    n.tax = t
                    return n
                }
                await store.update(p)
            }
        }
    }

    // ---------- edits ----------

    private func saveTransfer(_ p: PersonSummary, _ amount: Double) {
        guard let store = model.store, var project = store.project else { return }
        let month = project.referenceMonth
        let id = "\(month):\(p.id)"
        project.transfers = project.transfers.filter { $0.id != id } + [ProjectTransfer(amount: amount, auto: nil, date: todayISO(), id: id, month: month, note: "", person: p.id)]
        Task { await store.update(project) }
    }

    private func resetTransfer(_ store: PlanStore, _ project: Project, _ id: String) {
        var p = project
        let t = p.transfers.first { $0.id == id }
        p.transfers.removeAll { $0.id == id }
        // A detected transfer the user removes: its bookings no longer count as one.
        if let t, t.auto == true {
            let key = "transfer:\(t.person):\(t.month)"
            p.bookings = p.bookings.map { b in
                guard b.matched == key else { return b }
                var n = b
                n.matched = "none"
                return n
            }
        }
        Task { await store.update(p) }
    }

    private func adoptFund(_ store: PlanStore, _ project: Project, _ f: EmergencyFund) {
        Task {
            var p = project
            if let i = p.savings.firstIndex(where: { $0.id == f.fund }) {
                p.savings[i].goalAmount = f.target
            } else {
                guard var s = await newSavings(project) else { return }
                s.name = String(localized: "Notgroschen")  // en must contain "emergency" (engine isFundName)
                s.goalAmount = f.target
                p.savings.append(s)
            }
            await store.update(p)
        }
    }

    /// A new joint savings account with the defaults of native.newSavings.
    private func newSavings(_ p: Project) async -> Savings? {
        try? await Engine.shared.call("native.newSavings", [p, "joint", todayISO()])
    }

    // ---------- derived data (engine + server) ----------

    private func derive(_ store: PlanStore, _ p: Project) async {
        let e = Engine.shared
        let today = todayISO()
        var d = Derived()
        var prevProject = p
        prevProject.referenceMonth = prevMonth(p.referenceMonth)
        d.prev = try? await e.call("core.compute", [prevProject, today])
        d.netWorth = (try? await e.call("core.netWorth", [p, today, 12, 12])) ?? []
        d.subs = (try? await e.call("core.subscriptions", [p, today])) ?? []
        d.fund = try? await e.call("core.emergencyFund", [p, today])
        d.insights = try? await e.call("core.insights", [p, today])
        let (ry, rm) = (Int(p.referenceMonth.prefix(4)) ?? 2026, Int(p.referenceMonth.suffix(2)) ?? 1)
        d.actuals = try? await e.call("core.actuals", [p, ry, rm, today])

        // Rare large payments (quarterly … yearly) for the reserve.
        d.reserve = try? await e.call("native.reserve", [p, store.summary, today])

        // CSV exports of the plan year.
        let year = String(Int(p.year))
        let inYear = p.bookings.filter { $0.date.hasPrefix(year) }.sorted { $0.date < $1.date }
        if !inYear.isEmpty {
            for id in Set(inYear.map(\.account)) {
                d.accountNames[id] = (try? await e.call("util.accountName", [p, id], as: String.self)) ?? id
            }
            let names = d.accountNames
            let name = { (id: String) in names[id] ?? id }
            d.csvAll = writeCSV(String(localized: "finanzbear Buchungen \(year).csv"), [[String(localized: "Datum"), String(localized: "Konto"), String(localized: "Empfänger/Absender"), String(localized: "Verwendungszweck"), String(localized: "Betrag"), String(localized: "Kategorie"), String(localized: "Planeintrag"), String(localized: "Quelle"), String(localized: "Steuer")]]
                + inYear.map { b in [b.date, name(b.account), b.payee, b.purpose, Self.csvAmount(b.amount), category(p, b), planName(p, b), b.source.rawValue, b.tax ?? ""] })
            let relevant = inYear.filter { $0.amount < 0 && !Self.isInternalTransfer($0) && !($0.tax ?? "").isEmpty }
                .sorted { (($0.tax ?? ""), $0.date) < (($1.tax ?? ""), $1.date) }
            d.csvTax = writeCSV(String(localized: "finanzbear Steuer \(year).csv"), [[String(localized: "Steuerkategorie"), String(localized: "Datum"), String(localized: "Konto"), String(localized: "Empfänger"), String(localized: "Verwendungszweck"), String(localized: "Betrag")]]
                + relevant.map { b in [b.tax ?? "", b.date, name(b.account), b.payee, b.purpose, Self.csvAmount(-b.amount)] })
        }

        d.history = derived.history
        derived = d
        if let rows: [HistoryRow] = try? await model.api.get("/api/plans/\(store.planId)/history") { derived.history = rows }
    }

    private func prevMonth(_ m: String) -> String {
        let y = Int(m.prefix(4)) ?? 2026, mm = Int(m.suffix(2)) ?? 1
        return mm == 1 ? String(format: "%04d-12", y - 1) : String(format: "%04d-%02d", y, mm - 1)
    }

    private func ownerName(_ p: Project, _ owner: String) -> String {
        p.persons.first { $0.id == owner }?.name ?? String(localized: "Gemeinsam")
    }

    private func matchedParts(_ b: Booking) -> (kind: String, id: String) {
        let m = b.matched ?? ""
        guard let i = m.firstIndex(of: ":") else { return (m, "") }
        let rest = String(m[m.index(after: i)...])
        let id = rest.range(of: ":[^:]*$", options: .regularExpression).map { String(rest[..<$0.lowerBound]) } ?? rest
        return (String(m[..<i]), id)
    }

    private func planName(_ p: Project, _ b: Booking) -> String {
        let (kind, id) = matchedParts(b)
        switch kind {
        case "cost": return p.costs.first { $0.id == id }?.name ?? ""
        case "income": return p.incomes.first { $0.id == id }?.name ?? ""
        case "debt": return p.debts.first { $0.id == id }?.name ?? ""
        case "transfer": return String(localized: "Überweisung Gemeinschaftskonto")
        case "expense": return String(localized: "Auslage")
        default: return ""
        }
    }

    private func category(_ p: Project, _ b: Booking) -> String {
        if let c = b.category, !c.isEmpty { return c }
        let (kind, id) = matchedParts(b)
        return kind == "cost" ? p.costs.first { $0.id == id }?.category ?? "" : kind == "debt" ? "Kredite & Raten" : ""
    }

    private static func csvAmount(_ v: Double) -> String { String(format: "%.2f", v).replacingOccurrences(of: ".", with: ",") }

    /// CSV for Excel (semicolon, decimal comma, UTF-8 BOM) in the temporary folder.
    private func writeCSV(_ name: String, _ rows: [[String]]) -> URL? {
        let cell = { (s: String) -> String in
            s.contains(where: { $0 == ";" || $0 == "\"" || $0 == "\n" }) ? "\"\(s.replacingOccurrences(of: "\"", with: "\"\""))\"" : s
        }
        let text = "\u{FEFF}" + rows.map { $0.map(cell).joined(separator: ";") }.joined(separator: "\r\n") + "\r\n"
        let url = URL.temporaryDirectory.appending(path: name)
        do {
            try text.write(to: url, atomically: true, encoding: .utf8)
            return url
        } catch {
            return nil
        }
    }
}

// ---------- Monatssaldo bars (BalanceChart) ----------

private struct BalanceBars: View {
    let months: [(inc: Double, out: Double, bal: Double)]
    let year: Int
    @State private var selected: String?
    private static let short = PlanFmt.shortMonths

    var body: some View {
        let extreme = months.indices.min { months[$0].bal < months[$1].bal }
        Chart {
            RuleMark(y: .value("Null", 0)).foregroundStyle(.white.opacity(0.3))
            ForEach(Array(months.enumerated()), id: \.offset) { i, m in
                BarMark(x: .value("Monat", Self.short[i]), y: .value("Saldo", abs(m.bal) >= 0.5 ? m.bal : 0), width: .ratio(0.6))
                    .foregroundStyle((m.bal < 0 ? Theme.neg : Theme.pos).opacity(selected == nil || selected == Self.short[i] ? 1 : 0.45))
                    .cornerRadius(4)
                    .annotation(position: m.bal < 0 ? .bottom : .top) {
                        if i == extreme && m.bal < 0 { Text(PlanFmt.shortMoney(m.bal)).font(.caption2.weight(.bold)).foregroundStyle(Theme.neg) }
                    }
            }
            if let s = selected, let i = Self.short.firstIndex(of: s) {
                RuleMark(x: .value("Monat", s))
                    .foregroundStyle(.clear)
                    .annotation(position: .top, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: "\(AW.monthLong(i + 1)) \(String(year))").font(.caption.weight(.bold))
                            Text("Einnahmen \(Fmt.money(months[i].inc))").font(.caption)
                            Text("Ausgaben \(Fmt.money(months[i].out))").font(.caption)
                            Text("Saldo \(Fmt.money(months[i].bal))").font(.caption).foregroundStyle(months[i].bal < 0 ? Theme.neg : Theme.text)
                        }
                        .padding(8)
                        .background(Theme.surface3, in: .rect(cornerRadius: 10))
                    }
            }
        }
        .chartXSelection(value: $selected)
        .chartYAxis {
            AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { v in
                AxisGridLine().foregroundStyle(.white.opacity(0.06))
                AxisValueLabel { if let x = v.as(Double.self) { Text(PlanFmt.shortMoney(x)).font(.caption2) } }
            }
        }
        .frame(height: 190)
    }
}

// ---------- Budgets editor (BudgetDialog) ----------

private struct BudgetEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var rows: [Budget] = []
    @State private var loaded = false

    var body: some View {
        let categories = Array(Set((model.store?.project?.costs ?? []).map { $0.category.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })).sorted()
        let valid = rows.allSatisfy { !$0.category.trimmingCharacters(in: .whitespaces).isEmpty && $0.amount > 0 }
        NavigationStack {
            Form {
                Section {
                    ForEach($rows, id: \.id) { $r in
                        HStack {
                            TextField("Kategorie, z. B. Einkauf", text: $r.category)
                            if !categories.isEmpty {
                                Menu {
                                    ForEach(categories, id: \.self) { c in Button(c) { r.category = c } }
                                } label: { Image(systemName: "chevron.down.circle") }
                            }
                            TextField("Betrag", value: $r.amount, format: .number.precision(.fractionLength(0...2)).locale(.current))
                                .keyboardType(.decimalPad).multilineTextAlignment(.trailing).frame(width: 90)
                            Text("€").foregroundStyle(Theme.muted)
                        }
                    }
                    .onDelete { rows.remove(atOffsets: $0) }
                    Button("+ weiteres Budget") { rows.append(Budget(amount: 0, category: "", id: UUID().uuidString.lowercased())) }
                } footer: {
                    Text("Gilt für den ganzen Haushalt. Es zählen alle Kosten der Kategorie im Monat – einmalige mit ihrem Datum, laufende anteilig.")
                }
                .listRowBackground(Theme.surface)
            }
            .scrollContentBackground(.hidden)
            .pageBackground()
            .navigationTitle("Budgets pro Monat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Speichern") {
                        guard let store = model.store, var p = store.project else { return }
                        p.budgets = rows.map { var b = $0; b.category = b.category.trimmingCharacters(in: .whitespaces); return b }
                        Task { await store.update(p) }
                        dismiss()
                    }
                    .disabled(!valid)
                }
            }
            .onAppear {
                guard !loaded else { return }
                loaded = true
                let b = model.store?.project?.budgets ?? []
                rows = b.isEmpty ? [Budget(amount: 0, category: "", id: UUID().uuidString.lowercased())] : b
            }
        }
        .presentationDetents([.medium, .large])
    }
}

// ---------- Monatsbericht (MonthReport) ----------

private struct MonthReportSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State var month: String
    @State private var report: MonthReport?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Button { month = shift(-1) } label: { Image(systemName: "chevron.left") }
                        Spacer()
                        Text(PlanFmt.monthLabel(month)).font(.headline)
                        Spacer()
                        Button { month = shift(1) } label: { Image(systemName: "chevron.right") }
                            .disabled(month >= String(todayISO().prefix(7)))
                    }
                    if let r = report { content(r) } else { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
                }
                .padding(16)
            }
            .pageBackground()
            .navigationTitle("Monatsbericht")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Schließen") { dismiss() } } }
            .task(id: "\(month):\(model.store?.revision ?? 0)") { await load() }
        }
    }

    @ViewBuilder
    private func content(_ r: MonthReport) -> some View {
        let diff = r.plannedSpent - r.actualSpent
        VStack(alignment: .leading, spacing: 6) {
            Text(PlanFmt.monthLabel(month).uppercased()).font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(Theme.accent)
            Text("\(r.planRest < 0 ? "−" : "+")\(Fmt.money(abs(r.planRest)))")
                .font(.system(size: 40, weight: .heavy).monospacedDigit()).foregroundStyle(r.planRest < 0 ? Theme.neg : Theme.pos)
            Text(r.hasBankData
                 ? (diff >= 0 ? "übrig laut Plan · \(Fmt.money(diff)) weniger ausgegeben als geplant" : "übrig laut Plan · \(Fmt.money(-diff)) mehr ausgegeben als geplant")
                 : "übrig laut Plan" as LocalizedStringKey)
                .font(.subheadline).foregroundStyle(Theme.muted)
        }
        .card(padding: 20)

        let persons = r.persons.compactMap { pair -> String? in
            guard case .string(let n)? = pair.first, case .double(let v)? = pair.last else { return nil }
            return "\(n) \(Fmt.money(v))"
        }
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            tile("Übrig laut Plan", Fmt.money(r.planRest), persons.joined(separator: " · "), nil)
            tile("Ausgegeben laut Bank", r.hasBankData ? Fmt.money(r.actualSpent) : "–",
                 r.hasBankData ? (diff >= 0 ? String(localized: "\(Fmt.money(diff)) unter Plan (\(Fmt.money(r.plannedSpent)) geplant)") : String(localized: "\(Fmt.money(-diff)) über Plan (\(Fmt.money(r.plannedSpent)) geplant)")) : nil,
                 r.hasBankData ? diff >= 0 : nil)
            tile("Schulden abgebaut", Fmt.money(r.debtPaid), String(localized: "noch \(Fmt.money(r.debtEnd)) · \(Fmt.money(r.interestPaid)) Zinsen"), nil)
            if !(model.store?.project?.savings.isEmpty ?? true) {
                tile("Erspartes", Fmt.money(r.savingsEnd), String(localized: "\(r.savingsEnd >= r.savingsStart ? "+" : "−")\(Fmt.money(abs(r.savingsEnd - r.savingsStart))) im Monat"), r.savingsEnd >= r.savingsStart)
            }
        }
        if !r.finished.isEmpty {
            HStack(spacing: 10) {
                Taler(pose: .celebrate, size: 48)
                Text("\(Text("Abbezahlt:").bold()) \(r.finished.joined(separator: ", ")) 🎉").font(.subheadline)
            }
            .card(padding: 14)
        }
        if !r.deviations.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Mehr ausgegeben als geplant").font(.subheadline.weight(.semibold))
                ForEach(r.deviations, id: \.category) { d in
                    Text("\(d.category): \(Fmt.money(d.actual)) statt \(Fmt.money(d.plan)) (+\(Fmt.money(d.actual - d.plan)))").font(.caption)
                }
            }
            .card(padding: 14)
        }
        if r.hasBankData {
            Text(r.openItems > 0
                 ? "Plan-Gesundheit: \(Int((r.healthRatio * 100).rounded())) % der Buchungen zugeordnet · \(Int(r.openItems)) offene Punkte"
                 : "Plan-Gesundheit: \(Int((r.healthRatio * 100).rounded())) % der Buchungen zugeordnet · alles erledigt" as LocalizedStringKey)
                .font(.footnote).foregroundStyle(Theme.muted)
        }
    }

    private func tile(_ label: LocalizedStringKey, _ value: String, _ sub: String?, _ good: Bool?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).font(.headline.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
            if let sub { Text(sub).font(.caption2).foregroundStyle(good == true ? Theme.pos : good == false ? Theme.neg : Theme.muted) }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .card(padding: 12)
    }

    private func shift(_ by: Int) -> String {
        var y = Int(month.prefix(4)) ?? 2026, m = (Int(month.suffix(2)) ?? 1) + by
        if m < 1 { m = 12; y -= 1 }
        if m > 12 { m = 1; y += 1 }
        return String(format: "%04d-%02d", y, m)
    }

    private func load() async {
        guard let p = model.store?.project else { return }
        report = try? await Engine.shared.call("core.monthReport", [p, Int(month.prefix(4)) ?? 2026, Int(month.suffix(2)) ?? 1, todayISO()])
    }
}

// ---------- Kann ich mir das leisten? (Afford) ----------

/// A planned purchase on instalments against the forecast – nothing is stored until it
/// becomes a scenario or a real entry. Counterpart of web/src/components/Afford.tsx.
struct AffordSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var amount: Double?
    @State private var count: Int = 6
    @State private var interest: Double? = 0
    @State private var first = Calendar.current.date(byAdding: .month, value: 1, to: Date()) ?? Date()
    @State private var owner: String?
    @State private var result: Verdict?
    @State private var debtId = UUID().uuidString.lowercased()

    private static let months = 24

    /// native.afford: the purchase as a debt and its verdict.
    struct Verdict: Decodable, Sendable {
        struct Result: Decodable, Sendable {
            var tone: String
            var monthly: Double
            var restAfter: Double
            var negRest: ProjectionMonth?
            var low: ProjectionMonth?
            var baseLow: ProjectionMonth?
            var alreadyNegative: Bool
            var later: Int
        }
        var debt: Debt
        var verdict: Result
        var tone: Tone { Tone(verdict.tone) }
        var monthly: Double { verdict.monthly }
        var restAfter: Double { verdict.restAfter }
        var negRest: ProjectionMonth? { verdict.negRest }
        var low: ProjectionMonth? { verdict.low }
        var baseLow: ProjectionMonth? { verdict.baseLow }
        var alreadyNegative: Bool { verdict.alreadyNegative }
        var later: Int { verdict.later }
    }

    /// native.afford input.
    struct Input: Encodable, Sendable {
        var name: String
        var amount: Double?
        var count: Int
        var interest: Double?
        var first: String
        var owner: String
        var id: String
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Was – z. B. Fernseher", text: $name)
                    LabeledContent("Preis") {
                        TextField("0,00", value: $amount, format: .number.precision(.fractionLength(0...2)).locale(.current))
                            .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                    }
                    Stepper(value: $count, in: 1...120) {
                        LabeledContent("Raten (1 = sofort)", value: "\(count)")
                    }
                    LabeledContent("Zins % p. a.") {
                        TextField("0", value: $interest, format: .number.precision(.fractionLength(0...2)).locale(.current))
                            .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                    }
                    DatePicker(count == 1 ? "Bezahlt am" : "Erste Rate" as LocalizedStringKey, selection: $first, displayedComponents: .date)
                    if let p = model.store?.project {
                        Picker("Wer zahlt", selection: Binding(get: { owner ?? p.persons.first?.id ?? "joint" }, set: { owner = $0 })) {
                            ForEach(p.persons, id: \.id) { Text($0.name).tag($0.id) }
                            Text("Gemeinsam").tag("joint")
                        }
                    }
                } footer: {
                    Text("Ein geplanter Kauf auf Raten gegen eure Vorhersage – nichts wird gespeichert, bis du es einträgst.")
                }
                .listRowBackground(Theme.surface)

                if let v = result {
                    Section {
                        verdict(v)
                    }
                    .listRowBackground(v.tone.color.opacity(0.12))
                }
            }
            .scrollContentBackground(.hidden)
            .pageBackground()
            .navigationTitle("Kann ich mir das leisten?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Schließen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Eintragen") { add() }.disabled(result == nil)
                }
                ToolbarItem(placement: .barBottom) {
                    Button("Als Planspiel", systemImage: "flask") { asScenario() }.disabled(result == nil).tint(Theme.plan)
                }
            }
            .task(id: "\(name)|\(amount ?? -1)|\(count)|\(interest ?? -1)|\(todayISO(first))|\(owner ?? "")|\(model.store?.revision ?? 0)") {
                await evaluate()
            }
        }
    }

    @ViewBuilder
    private func verdict(_ v: Verdict) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Taler(pose: v.tone == .pos ? .celebrate : .think, size: 44)
                Text(v.tone == .pos ? "Passt: Es bleibt jeden Monat genug übrig." : v.tone == .warn ? "Knapp: Es geht, aber es bleibt wenig Puffer." : "Passt nicht ohne Abstriche." as LocalizedStringKey)
                    .font(.subheadline.weight(.bold)).foregroundStyle(v.tone.color)
            }
            Text((v.debt.kind == .once ? String(localized: "Einmal \(Fmt.money(v.monthly)) am \(Fmt.date(v.debt.firstDueDate))") : String(localized: "\(count) × \(Fmt.money(v.monthly)) ab \(Fmt.date(v.debt.firstDueDate))"))
                 + (v.debt.kind == .loan ? " · " + String(localized: "\(Fmt.money(v.monthly * Double(count) - v.debt.amount)) Zinsen") : ""))
                .font(.footnote)
        }
        Text("Kleinster Monatsrest in der Zeit: \(Text(Fmt.money(v.restAfter)).bold())").font(.footnote)
        if let n = v.negRest {
            Text("Im \(PlanFmt.monthLabel(n.month)) fehlen \(Fmt.money(-n.rest)).").font(.footnote).foregroundStyle(Theme.warn)
        }
        if let low = v.low, let bal = low.accountBalance {
            Group {
                if let without = v.baseLow?.accountBalance {
                    Text("Tiefster Kontostand: \(Fmt.money(bal)) im \(PlanFmt.monthLabel(low.month)) (ohne den Kauf \(Fmt.money(without)))")
                } else {
                    Text("Tiefster Kontostand: \(Fmt.money(bal)) im \(PlanFmt.monthLabel(low.month))")
                }
            }
                .font(.footnote).foregroundStyle(bal < 0 && !v.alreadyNegative ? Theme.warn : Theme.text)
        }
        if v.alreadyNegative {
            Text("Die Kontostand-Vorhersage läuft schon ohne den Kauf ins Minus – das liegt nicht an diesem Kauf.").font(.footnote).foregroundStyle(Theme.muted)
        }
        if v.later > 0 { Text("Schuldenfrei \(v.later) Monate später").font(.footnote) }
    }

    private func evaluate() async {
        guard let p = model.store?.project else { result = nil; return }
        let input = Input(name: name, amount: amount, count: count, interest: interest, first: todayISO(first),
                          owner: owner ?? p.persons.first?.id ?? "joint", id: debtId)
        result = (try? await Engine.shared.call("native.afford", [p, input, todayISO(), Self.months], as: Verdict?.self)) ?? nil
    }

    private func add() {
        guard let store = model.store, var p = store.project, let debt = result?.debt else { return }
        p.debts.append(debt)
        Task { await store.update(p) }
        dismiss()
    }

    private func asScenario() {
        guard let store = model.store, var p = store.project, let debt = result?.debt, let me = model.me else { return }
        p.debts.append(debt)
        let id = UUID().uuidString.lowercased()
        Task {
            await store.mutate("createScenarioFrom", [id, debt.name, me.id, p])
            await store.setScenario(id)
        }
        dismiss()
    }
}

/// Region-aware date bits for the Auswertung (device region, not fixed German).
private enum AW {
    private static func formatter(_ template: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = .current
        f.setLocalizedDateFormatFromTemplate(template)
        return f
    }
    private static let dm = formatter("ddMM")
    private static let my = formatter("yMM")
    private static let months: [String] = {
        let f = DateFormatter()
        f.locale = .current
        return f.standaloneMonthSymbols ?? []
    }()

    /// 1…12 → "März".
    static func monthLong(_ m: Int) -> String { months.indices.contains(m - 1) ? months[m - 1] : "\(m)" }

    /// "YYYY-MM-DD" → "05.03." / "3/5".
    static func dayMonth(_ iso: String) -> String { PlanFmt.isoDate(iso).map { dm.string(from: $0) } ?? iso }

    /// "YYYY-MM(-DD)" → "03/2027".
    static func monthYear(_ iso: String?) -> String {
        guard let iso, iso.count >= 7, let d = PlanFmt.isoDate("\(iso.prefix(7))-01") else { return "–" }
        return my.string(from: d)
    }
}
