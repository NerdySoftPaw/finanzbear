import Charts
import SwiftUI

/// Vorhersage: month-by-month rest, account balance, remaining debt and savings; in what-if
/// mode the scenario is drawn over the real plan (or another scenario). Plus the per-account
/// balance forecast of the next 60 days. Counterpart of web/src/components/Forecast.tsx.
struct VorhersageView: View {
    @Environment(AppModel.self) private var model

    @AppStorage("finanzbear.forecast.months") private var months = 24
    @State private var compareWith = "real"
    @State private var table = false
    @State private var data: Loaded?

    private static let horizons = [12, 24, 36, 60]
    private static let forecastDays = 60

    struct Loaded {
        var plan: Projection
        var base: Projection?
        var others: [ScenarioInfo]
        var forecasts: [Forecast]
        var stats: Stats
        var key: String
    }

    /// native.forecastStats
    struct Stats: Decodable, Sendable {
        var restAvg: Double
        var restDelta, interestDelta, balanceDelta: Double?
        var freeDelta: Int?
        var firstNegative: ProjectionMonth?
        var hasBalance, hasDebt, hasSavings: Bool
        var firstDiff: Int?
    }

    var body: some View {
        ScrollView {
            if let store = model.store, let project = store.project {
                let key = "\(store.revision):\(store.scenarioId ?? "-"):\(months):\(compareWith)"
                Group {
                    if let data {
                        content(store, data)
                    } else {
                        ProgressView("Berechne Vorhersage …").padding(.top, 80)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
                .task(id: key) { await load(store, project, key) }
            } else {
                ProgressView("Lade Plan …").padding(.top, 80)
            }
        }
        .pageBackground()
        .navigationTitle("Vorhersage")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .barTrailing) {
                Button(table ? "Diagramme" : "Als Tabelle" as LocalizedStringKey) { withAnimation(.snappy) { table.toggle() } }
            }
        }
    }

    // ---------- layout ----------

    @ViewBuilder
    private func content(_ store: PlanStore, _ d: Loaded) -> some View {
        let plan = d.plan
        let base = d.base
        let other = d.others.first { $0.id == compareWith }
        let baseName = other.map { String(localized: "Planspiel „\($0.name)“") } ?? String(localized: "Echte Planung")
        let baseShort = other.map { String(localized: "„\($0.name)“") } ?? String(localized: "echt")
        let scenarioName = store.scenarios.first { $0.id == store.scenarioId }?.name
        let compare = base != nil
        let labels = plan.months.map(\.month)

        let two: (KeyPath<ProjectionMonth, Double?>) -> [PlanMonthChart.Series] = { f in
            if let base {
                return [
                    .init(label: baseName, color: Theme.accent, values: base.months.map { $0[keyPath: f] }),
                    .init(label: scenarioName.map { String(localized: "Planspiel „\($0)“") } ?? String(localized: "Planspiel"), color: Theme.plan, values: plan.months.map { $0[keyPath: f] }),
                ]
            }
            return [.init(label: String(localized: "Planung"), color: Theme.accent, values: plan.months.map { $0[keyPath: f] })]
        }

        let st = d.stats
        let (restAvg, restDelta, freeDelta, interestDelta, balanceDelta) = (st.restAvg, st.restDelta, st.freeDelta, st.interestDelta, st.balanceDelta)
        let (firstNegative, hasBalance, hasDebt, hasSavings) = (st.firstNegative, st.hasBalance, st.hasDebt, st.hasSavings)
        let lastPlan = plan.months.last
        let firstDiff = st.firstDiff

        VStack(alignment: .leading, spacing: 16) {
            HeroHead(label: compare ? String(localized: "Rest pro Monat im Planspiel") : String(localized: "Rest pro Monat"), value: restAvg, color: restAvg < 0 ? Theme.neg : Theme.text,
                     sub: restDelta.flatMap { abs($0) >= 0.5 ? String(localized: "\(signed($0)) gegenüber \(baseShort)") : nil } ?? String(localized: "im Schnitt über \(months) Monate"))
            if !d.others.isEmpty {
                Picker("Vergleichen mit", selection: $compareWith) {
                    Text("echter Planung").tag("real")
                    ForEach(d.others, id: \.id) { o in Text("Planspiel „\(o.name)“").tag(o.id) }
                }
                .pickerStyle(.menu).tint(Theme.plan)
            }
            Picker("Zeitraum", selection: $months) {
                ForEach(Self.horizons, id: \.self) { Text("\($0) Monate").tag($0) }
            }
            .pickerStyle(.segmented)

            if !compare {
                Text("Tipp: Über „Planspiel“ kannst du Raten, Sondertilgungen oder neue Kosten ausprobieren und hier mit der echten Planung vergleichen.")
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
            if let base, let i = firstDiff {
                let diff = plan.months[i].rest - base.months[i].rest
                let month = PlanFmt.monthLabel(plan.months[i].month)
                let amount = Text(signed(diff)).bold()
                Group {
                    switch (diff >= 0, other != nil) {
                    case (true, true): Text("Ab \(month) bleiben im Planspiel \(amount) pro Monat mehr übrig als im Planspiel \(baseShort).")
                    case (true, false): Text("Ab \(month) bleiben im Planspiel \(amount) pro Monat mehr übrig als in der echten Planung.")
                    case (false, true): Text("Ab \(month) bleiben im Planspiel \(amount) pro Monat übrig als im Planspiel \(baseShort).")
                    case (false, false): Text("Ab \(month) bleiben im Planspiel \(amount) pro Monat übrig als in der echten Planung.")
                    }
                }
                    .font(.callout)
                    .card(padding: 14)
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                StatTile(label: "Schuldenfrei am",
                         value: plan.debtFreeOn.map { Fmt.date($0) } ?? (hasDebt ? String(localized: "nach dem Zeitraum") : String(localized: "keine Schulden")),
                         delta: freeDelta.flatMap { $0 != 0 ? ($0 > 0 ? String(localized: "\(abs($0)) Monate früher") : String(localized: "\(abs($0)) Monate später")) : nil },
                         good: freeDelta.flatMap { $0 != 0 ? $0 > 0 : nil })
                StatTile(label: "Noch zu zahlende Zinsen", value: Fmt.money(plan.remainingInterest),
                         delta: interestDelta.flatMap { abs($0) >= 0.5 ? ($0 > 0 ? String(localized: "\(Fmt.money(abs($0))) gespart") : String(localized: "\(Fmt.money(abs($0))) mehr")) : nil },
                         good: interestDelta.map { $0 > 0 })
                if hasBalance, let lp = lastPlan, let bal = lp.accountBalance {
                    StatTile(label: "Kontostand \(PlanFmt.monthLabel(lp.month))", value: Fmt.money(bal),
                             delta: balanceDelta.flatMap { abs($0) >= 0.5 ? String(localized: "\(signed($0)) gegenüber \(baseShort)") : nil }, good: balanceDelta.map { $0 > 0 })
                }
                if let lp = lastPlan, let r = lp.reserveBalance {
                    StatTile(label: "Tagesgeld & Depot \(PlanFmt.monthLabel(lp.month))", value: Fmt.money(r), delta: String(localized: "nicht im Kontostand enthalten"), good: nil)
                }
            }

            if let n = firstNegative {
                Label(compare ? "Im \(PlanFmt.monthLabel(n.month)) fehlen \(Fmt.money(-n.rest)) im Planspiel." : "Im \(PlanFmt.monthLabel(n.month)) fehlen \(Fmt.money(-n.rest))." as LocalizedStringKey, systemImage: "exclamationmark.triangle.fill")
                    .font(.callout).foregroundStyle(Theme.neg)
                    .card(padding: 14)
            }

            if table {
                monthTable(plan, base, baseShort: baseShort, hasBalance: hasBalance, hasDebt: hasDebt, hasSavings: hasSavings)
            }
            // iPad / unfolded Duo: cards in two columns.
            WideColumns {
                if !table {
                    chartCard("Rest pro Monat", "Einnahmen minus Kosten, Raten und Sparen im ganzen Haushalt",
                              PlanMonthChart(months: labels, series: two(\.restValue), detail: { i in
                                  plan.months[i].persons.map { p in
                                      let b = base?.months[i].persons.first { $0.id == p.id }?.rest
                                      return "\(p.name): \(Fmt.money(p.rest))\(base != nil ? " (\(baseShort) \(Fmt.money(b ?? 0)))" : "")"
                                  }
                              }))
                    if hasBalance {
                        chartCard("Kontostand", "Erwarteter Stand aller Konten mit bekanntem Kontostand am Monatsende, laut Plan und üblicher Abweichung vom Plan",
                                  PlanMonthChart(months: labels, series: two(\.accountBalance)))
                    }
                    if hasDebt {
                        chartCard("Restschuld", "Offene Tilgung aller Kredite und Ratenzahlungen am Monatsende",
                                  PlanMonthChart(months: labels, series: two(\.debtValue), tint: Theme.orange))
                    }
                    if hasSavings {
                        chartCard("Erspartes", "Guthaben aller Sparkonten am Monatsende",
                                  PlanMonthChart(months: labels, series: two(\.savingsValue), tint: Theme.ice))
                    }
                }
                if !plan.debts.isEmpty { debtsCard(plan, base, compare: compare, baseShort: other != nil ? baseShort : String(localized: "Echt")) }
                VStack(alignment: .leading, spacing: 16) { accountForecast(d.forecasts) }
            }
        }
    }

    private func chartCard(_ title: LocalizedStringKey, _ sub: LocalizedStringKey, _ chart: PlanMonthChart) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.callout.weight(.semibold))
            Text(sub).font(.footnote).foregroundStyle(Theme.muted)
            chart.padding(.top, 6)
        }
        .card()
    }

    // ---------- month table ----------

    private func monthTable(_ plan: Projection, _ base: Projection?, baseShort: String, hasBalance: Bool, hasDebt: Bool, hasSavings: Bool) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(plan.months.enumerated()), id: \.element.month) { i, m in
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(PlanFmt.monthLabel(m.month)).font(.callout.weight(.semibold))
                        Spacer()
                        Money(value: m.rest, font: .callout.monospacedDigit().weight(.semibold))
                            .foregroundStyle(m.rest < 0 ? Theme.neg : Theme.text)
                    }
                    let cells: [(String, Double?)] = [
                        base != nil ? (String(localized: "Rest \(baseShort)"), base!.months[planSafe: i]?.rest) : nil,
                        hasBalance ? (String(localized: "Kontostand"), m.accountBalance) : nil,
                        hasDebt ? (String(localized: "Restschuld"), m.debtRemaining) : nil,
                        hasSavings ? (String(localized: "Erspartes"), m.savingsBalance) : nil,
                    ].compactMap { $0 }
                    if !cells.isEmpty {
                        HStack(spacing: 12) {
                            ForEach(cells, id: \.0) { c in
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(c.0).font(.caption2).foregroundStyle(Theme.faint)
                                    Text(c.1.map { Fmt.money($0) } ?? "–").font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                }
                .padding(.vertical, 9)
                if i < plan.months.count - 1 { Divider().overlay(.white.opacity(0.06)) }
            }
        }
        .card(padding: 14)
    }

    // ---------- debts ----------

    private func debtsCard(_ plan: Projection, _ base: Projection?, compare: Bool, baseShort: String) -> some View {
        let sorted = plan.debts.sorted { ($0.endDate ?? "9999") < ($1.endDate ?? "9999") }
        let removed = base?.debts.filter { b in !plan.debts.contains { $0.id == b.id } } ?? []
        return VStack(alignment: .leading, spacing: 0) {
            Text("Kredite & Raten").font(.callout.weight(.semibold)).padding(.bottom, 6)
            ForEach(sorted, id: \.id) { d in
                let b = base?.debts.first { $0.id == d.id }
                let moved = b != nil && b?.endDate != d.endDate
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(d.name).font(.callout.weight(.semibold))
                        Spacer()
                        Text(d.remaining > 0.005 && d.endDate != nil ? "letzte Rate \(Fmt.date(d.endDate))" : "erledigt" as LocalizedStringKey)
                            .font(.footnote).foregroundStyle(Theme.muted)
                    }
                    HStack(spacing: 12) {
                        kv("Rate", Fmt.money(d.monthlyRate))
                        kv("Restschuld", Fmt.money(d.remaining))
                        kv("Zinsen offen", Fmt.money(d.remainingInterest))
                    }
                    if compare {
                        Text("\(baseShort): \(b.map { $0.endDate.map { Fmt.date($0) } ?? "–" } ?? String(localized: "neu im Planspiel"))")
                            .font(.footnote).foregroundStyle(moved || b == nil ? Theme.plan : Theme.faint)
                    }
                }
                .padding(.vertical, 8)
                Divider().overlay(.white.opacity(0.06))
            }
            ForEach(removed, id: \.id) { b in
                HStack {
                    Text(b.name).font(.callout).strikethrough()
                    Spacer()
                    Text("im Planspiel entfernt · \(b.endDate.map { Fmt.date($0) } ?? "–")").font(.footnote)
                }
                .foregroundStyle(Theme.muted)
                .padding(.vertical, 8)
            }
        }
        .card(padding: 14)
    }

    private func kv(_ label: LocalizedStringKey, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label).font(.caption2).foregroundStyle(Theme.faint)
            Text(value).font(.footnote.monospacedDigit())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // ---------- account balance forecast (core.balanceForecast) ----------

    @ViewBuilder
    private func accountForecast(_ list: [Forecast]) -> some View {
        if !list.isEmpty {
            SectionHead(title: "Kontostände") { Text("nächste \(Self.forecastDays) Tage").font(.footnote).foregroundStyle(Theme.muted) }
            VStack(spacing: 12) {
                ForEach(list, id: \.account) { f in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(f.name).font(.callout.weight(.semibold))
                            Spacer()
                            if let last = f.points.last { Money(value: last.balance, font: .callout.monospacedDigit().weight(.semibold)) }
                        }
                        Chart {
                            ForEach(f.points, id: \.date) { p in
                                if let d = PlanFmt.isoDate(p.date) {
                                    AreaMark(x: .value("Tag", d), y: .value("Stand", p.balance))
                                        .foregroundStyle(LinearGradient(colors: [Theme.accent.opacity(0.25), Theme.accent.opacity(0.02)], startPoint: .top, endPoint: .bottom))
                                        .interpolationMethod(.stepEnd)
                                    LineMark(x: .value("Tag", d), y: .value("Stand", p.balance))
                                        .foregroundStyle(Theme.accent)
                                        .interpolationMethod(.stepEnd)
                                }
                            }
                            RuleMark(y: .value("Null", 0)).foregroundStyle(.white.opacity(0.25)).lineStyle(.init(lineWidth: 1, dash: [3, 3]))
                        }
                        .chartYAxis { AxisMarks(position: .leading) { v in
                            AxisGridLine().foregroundStyle(.white.opacity(0.06))
                            AxisValueLabel { if let x = v.as(Double.self) { Text(PlanFmt.shortMoney(x)).font(.caption2) } }
                        } }
                        .chartXAxis { AxisMarks(values: .stride(by: .day, count: 14)) { _ in
                            AxisValueLabel(format: .dateTime.day().month(.abbreviated))
                        } }
                        .frame(height: 110)
                        if let neg = f.negativeFrom {
                            Label("ab \(Fmt.date(neg)) im Minus", systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Theme.neg)
                        }
                        Text(abs(f.variablePerMonth) >= 1
                             ? "Tiefster Stand \(Fmt.money(f.min)) am \(Fmt.date(f.minDate)) · übliche Abweichung vom Plan \(Fmt.money(f.variablePerMonth)) / Monat"
                             : "Tiefster Stand \(Fmt.money(f.min)) am \(Fmt.date(f.minDate))" as LocalizedStringKey)
                            .font(.footnote).foregroundStyle(Theme.muted)
                    }
                    .card(padding: 14)
                }
            }
        }
    }

    // ---------- data ----------

    private func load(_ store: PlanStore, _ project: Project, _ key: String) async {
        let e = Engine.shared
        let today = todayISO()
        do {
            let plan: Projection = try await e.call("core.projection", [project, today, months])
            var base: Projection?
            var others: [ScenarioInfo] = []
            if let active = store.scenarioId {
                others = store.scenarios.filter { $0.id != active }
                if compareWith != "real", !others.contains(where: { $0.id == compareWith }) { compareWith = "real" }
                let reference: Project? = compareWith == "real"
                    ? try await e.call("plan.realProject", [store.planId])
                    : try await e.call("plan.scenarioProject", [store.planId, compareWith])
                if let reference { base = try await e.call("core.projection", [reference, today, months]) }
            } else if compareWith != "real" {
                compareWith = "real"
            }
            let forecasts: [Forecast] = (try? await e.call("core.balanceForecast", [project, today, Self.forecastDays])) ?? []
            let stats: Stats = try await e.call("native.forecastStats", [plan, base])
            data = Loaded(plan: plan, base: base, others: others, forecasts: forecasts, stats: stats, key: key)
        } catch {
            data = nil
        }
    }

    // ---------- helpers ----------

    private func signed(_ v: Double) -> String { "\(v > 0 ? "+" : "")\(v < 0 ? "−\(Fmt.money(-v))" : Fmt.money(v))" }
}

private extension ProjectionMonth {
    var restValue: Double? { rest }
    var debtValue: Double? { debtRemaining }
    var savingsValue: Double? { savingsBalance }
}

extension Array {
    fileprivate subscript(planSafe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}

/// Key figure tile with an optional delta (good = green, bad = red).
private struct StatTile: View {
    let label: LocalizedStringKey
    let value: String
    var delta: String?
    var good: Bool?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
            if let delta {
                Text(delta).font(.footnote.weight(.semibold))
                    .foregroundStyle(good == true ? Theme.pos : good == false ? Theme.neg : Theme.faint)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .card(padding: 12)
    }
}

// ---------- month line chart (shared with Auswertung) ----------

enum PlanFmt {
    /// "YYYY-MM" → first of that month.
    static func monthDate(_ m: String) -> Date {
        var c = DateComponents()
        c.year = Int(m.prefix(4))
        c.month = Int(m.dropFirst(5).prefix(2))
        c.day = 1
        return Calendar(identifier: .gregorian).date(from: c) ?? .distantPast
    }

    /// "YYYY-MM-DD" → date.
    static func isoDate(_ s: String) -> Date? {
        var c = DateComponents()
        c.year = Int(s.prefix(4))
        c.month = Int(s.dropFirst(5).prefix(2))
        c.day = Int(s.dropFirst(8).prefix(2))
        return Calendar(identifier: .gregorian).date(from: c)
    }

    private static let monthYear: DateFormatter = {
        let f = DateFormatter()
        f.locale = .current
        f.setLocalizedDateFormatFromTemplate("MMMMyyyy")
        return f
    }()

    /// "März 2027" (device region).
    static func monthLabel(_ m: String) -> String {
        var c = DateComponents()
        c.year = Int(m.prefix(4)) ?? 2000
        c.month = max(1, min(12, Int(m.dropFirst(5).prefix(2)) ?? 1))
        c.day = 1
        guard let d = Calendar(identifier: .gregorian).date(from: c) else { return m }
        return monthYear.string(from: d)
    }

    /// Short month names in the device's language ("Jan", "Mär", …).
    static let shortMonths: [String] = {
        let f = DateFormatter()
        f.locale = .current
        return (f.shortStandaloneMonthSymbols ?? []).map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 }
    }()

    /// Axis labels: "1,2 T€" / "350 €" (device region).
    static func shortMoney(_ v: Double) -> String {
        if abs(v) >= 1000 {
            let f = NumberFormatter()
            f.locale = .current
            f.maximumFractionDigits = 1
            let n = f.string(from: NSNumber(value: v / 1000)) ?? "\(v / 1000)"
            return String(localized: "\(n) T€")
        }
        return v.formatted(.currency(code: "EUR").precision(.fractionLength(0)))
    }
}

/// Line chart over months with selection tooltip; one or more series on one axis.
/// Counterpart of MonthChart in web/src/components/Forecast.tsx.
struct PlanMonthChart: View {
    struct Series: Identifiable {
        let label: String
        let color: Color
        let values: [Double?]
        var id: String { label }
    }

    let months: [String]
    let series: [Series]
    var detail: ((Int) -> [String])?
    var height: CGFloat = 190
    /// Color of a single curve (comparisons keep the colors of their series).
    var tint: Color?

    private func color(_ s: Series) -> Color { series.count == 1 ? tint ?? s.color : s.color }

    @State private var selected: Date?

    private var same: Bool {
        series.count > 1 && series[0].values.indices.allSatisfy { i in
            abs((series[0].values[i] ?? 0) - (series[1].values[planSafe: i].flatMap { $0 } ?? 0)) < 0.5
        }
    }

    private var selectedIndex: Int? {
        guard let selected else { return nil }
        let cal = Calendar(identifier: .gregorian)
        let c = cal.dateComponents([.year, .month], from: selected)
        let key = String(format: "%04d-%02d", c.year ?? 0, c.month ?? 0)
        return months.firstIndex(of: key)
    }

    var body: some View {
        let hasData = series.contains { $0.values.contains { $0 != nil } }
        if hasData {
            VStack(alignment: .leading, spacing: 6) {
                if same { Text("Im Planspiel genauso wie in der echten Planung.").font(.footnote).foregroundStyle(Theme.muted) }
                chart
                if series.count > 1 {
                    HStack(spacing: 14) {
                        ForEach(series) { s in
                            HStack(spacing: 5) {
                                RoundedRectangle(cornerRadius: 2).fill(s.color).frame(width: 12, height: 4)
                                Text(s.label).font(.footnote).foregroundStyle(Theme.muted)
                            }
                        }
                    }
                }
            }
        }
    }

    private var chart: some View {
        let every = months.count > 36 ? 6 : months.count > 12 ? 3 : 1
        let idx = selectedIndex
        return Chart {
            RuleMark(y: .value("Null", 0)).foregroundStyle(.white.opacity(0.3)).lineStyle(.init(lineWidth: 1))
            ForEach(series) { s in
                ForEach(Array(months.enumerated()), id: \.offset) { i, m in
                    if let v = s.values[planSafe: i].flatMap({ $0 }) {
                        if s.id == series.first?.id {
                            AreaMark(x: .value("Monat", PlanFmt.monthDate(m)), y: .value("Betrag", v))
                                .foregroundStyle(LinearGradient(colors: [color(s).opacity(0.35), color(s).opacity(0.02)], startPoint: .top, endPoint: .bottom))
                                .interpolationMethod(.monotone)
                        }
                        LineMark(x: .value("Monat", PlanFmt.monthDate(m)), y: .value("Betrag", v), series: .value("Reihe", s.label))
                            .foregroundStyle(color(s))
                            .lineStyle(.init(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                            .interpolationMethod(.monotone)
                    }
                }
                if let i = s.values.lastIndex(where: { $0 != nil }), let v = s.values[i] {
                    PointMark(x: .value("Monat", PlanFmt.monthDate(months[i])), y: .value("Betrag", v)).foregroundStyle(color(s)).symbolSize(40)
                }
            }
            if let i = idx {
                RuleMark(x: .value("Monat", PlanFmt.monthDate(months[i])))
                    .foregroundStyle(.white.opacity(0.35))
                    .annotation(position: .top, spacing: 4, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        tooltip(i)
                    }
                ForEach(series) { s in
                    if let v = s.values[planSafe: i].flatMap({ $0 }) {
                        PointMark(x: .value("Monat", PlanFmt.monthDate(months[i])), y: .value("Betrag", v)).foregroundStyle(color(s)).symbolSize(55)
                    }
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
        .chartXAxis {
            AxisMarks(values: .stride(by: .month, count: every)) { v in
                AxisValueLabel {
                    if let d = v.as(Date.self) {
                        let m = Calendar(identifier: .gregorian).component(.month, from: d)
                        let y = Calendar(identifier: .gregorian).component(.year, from: d) % 100
                        let names = PlanFmt.shortMonths
                        let name = names.indices.contains(m - 1) ? names[m - 1] : "\(m)"
                        Text(verbatim: m == 1 ? "\(name) \(String(format: "%02d", y))" : name).font(.caption2)
                    }
                }
            }
        }
        .frame(height: height)
    }

    private func tooltip(_ i: Int) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(PlanFmt.monthLabel(months[i])).font(.footnote.weight(.bold))
            ForEach(series) { s in
                HStack(spacing: 4) {
                    if series.count > 1 { Circle().fill(s.color).frame(width: 6, height: 6) }
                    Text("\(series.count > 1 ? "\(s.label) " : "")\(s.values[planSafe: i].flatMap { $0 }.map { Fmt.money($0) } ?? "–")")
                        .font(.footnote.monospacedDigit())
                }
            }
            if let detail {
                ForEach(detail(i), id: \.self) { Text($0).font(.caption2).foregroundStyle(Theme.muted) }
            }
        }
        .padding(8)
        .background(Theme.surface3, in: .rect(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(.white.opacity(0.08)))
    }
}
