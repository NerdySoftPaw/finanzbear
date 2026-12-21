import Charts
import CoreLocation
import MapKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Tanken: fuel cards with their monthly limit, fill-ups per month, live prices, a map of past
/// fill-ups and costs/consumption per vehicle. Counterpart of web/src/fuel/FuelView.tsx,
/// Prices.tsx, FuelMap.tsx and FuelUpDialog.tsx. Numbers come from the engine
/// (`summary.fuelCards`, `summary.vehicles`, `checks.fuelChecks`, `core.debitDate`).
struct TankenView: View {
    @Environment(AppModel.self) private var model

    @AppStorage("finanzbear.fuel.tab") private var tab = TKTab.list.rawValue
    @State private var openCard: String?
    @State private var expanded: Set<String> = []
    @State private var sheet: TKSheet?
    @State private var derived = TKDerived()
    @State private var config = TKConfig()
    @State private var geoTried: Set<String> = []
    @State private var geoTask: Task<Void, Never>?
    @State private var deletingFuelUp: FuelUp?

    var body: some View {
        Group {
            if let store = model.store, let project = store.project {
                content(store, project, store.summary)
                    .task(id: "\(store.revision)|\(config.paperless)") {
                        await derive(store, project, store.summary)
                        startGeocoding()
                    }
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Tanken")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let project = model.store?.project {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        Button("Fahrzeug", systemImage: "car") {
                            sheet = .vehicle(Vehicle(fuel: .e10, id: TK.newId(), name: "", note: "", plate: "", priceAlert: nil), true)
                        }
                        Button("Tankkarte", systemImage: "creditcard") {
                            sheet = .card(FuelCard(account: nil, debitDay: 10, defaultVehicle: project.vehicles.first?.id, id: TK.newId(), limit: 0, name: "", note: "", owner: project.persons.count == 1 ? project.persons[0].id : "joint", provider: ""), true)
                        }
                    } label: {
                        Label("Neu", systemImage: "plus")
                    }
                }
            }
        }
        .task { config = await TKConfig.load(model.api) }
        .onDisappear {
            geoTask?.cancel()
            geoTask = nil
        }
        .sheet(item: $sheet) { s in
            if let store = model.store, let project = store.project {
                switch s {
                case .card(let c, let isNew):
                    TKCardSheet(project: project, initial: c, isNew: isNew) { c in
                        Task { await edit(store) { p in TK.upsert(&p.fuelCards, c, \.id) } }
                    } onDelete: { c in
                        Task { await edit(store) { p in
                            p.fuelCards.removeAll { $0.id == c.id }
                            p.fuelUps.removeAll { $0.card == c.id }
                        } }
                    }
                    .formSheet()
                case .vehicle(let v, let isNew):
                    TKVehicleSheet(initial: v, isNew: isNew) { v in
                        Task { await edit(store) { p in TK.upsert(&p.vehicles, v, \.id) } }
                    } onDelete: { v in
                        Task { await edit(store) { p in
                            p.vehicles.removeAll { $0.id == v.id }
                            for i in p.fuelUps.indices where p.fuelUps[i].vehicle == v.id { p.fuelUps[i].vehicle = nil }
                        } }
                    }
                    .formSheet()
                case .fuelUp(let f, let isNew):
                    TKFuelUpSheet(project: project, initial: f, isNew: isNew, api: model.api, planId: store.planId, canSearch: config.stations == true, receipts: config.paperless && store.scenarioId == nil) { f in
                        Task { await edit(store) { p in TK.upsert(&p.fuelUps, f, \.id) } }
                    } onDelete: { f in
                        Task { await edit(store) { p in p.fuelUps.removeAll { $0.id == f.id } } }
                    }
                    .formSheet()
                }
            }
        }
    }

    // ---------- layout ----------

    @ViewBuilder
    private func content(_ store: PlanStore, _ project: Project, _ summary: Summary?) -> some View {
        let selected = openCard.flatMap { id in project.fuelCards.first { $0.id == id } } ?? project.fuelCards.first
        List {
            if project.fuelCards.count > 1 {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(project.fuelCards, id: \.id) { c in
                                TKChip(label: c.name, active: selected?.id == c.id) { openCard = c.id }
                            }
                        }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                }
            }

            if let card = selected {
                cardSections(store, project, summary, card)
            } else {
                Section {
                    VStack(spacing: 12) {
                        Taler(pose: .coins, size: 96)
                        Text("Noch keine Tankkarte. Leg z. B. deine Hoyer Card mit Limit und Abbuchungstag an – Fahrzeuge kannst du danach zuordnen.")
                            .font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                        Button("Tankkarte anlegen") {
                            sheet = .card(FuelCard(account: nil, debitDay: 10, defaultVehicle: project.vehicles.first?.id, id: TK.newId(), limit: 0, name: "", note: "", owner: project.persons.count == 1 ? project.persons[0].id : "joint", provider: ""), true)
                        }
                        .buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(.black)
                    }
                    .frame(maxWidth: .infinity)
                    .card(padding: 20)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
                if !project.vehicles.isEmpty { vehicleSections(project, summary) }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .alert("Tankvorgang löschen?", isPresented: Binding(get: { deletingFuelUp != nil }, set: { if !$0 { deletingFuelUp = nil } })) {
            Button("Abbrechen", role: .cancel) { deletingFuelUp = nil }
            Button("Löschen", role: .destructive) {
                if let f = deletingFuelUp { Task { await edit(store) { p in p.fuelUps.removeAll { $0.id == f.id } } } }
                deletingFuelUp = nil
            }
        }
    }

    @ViewBuilder
    private func cardSections(_ store: PlanStore, _ project: Project, _ summary: Summary?, _ c: FuelCard) -> some View {
        let status = summary?.fuelCards.first { $0.id == c.id }
        if let status {
            Section {
                TKCardTile(status: status) {
                    sheet = .card(c, false)
                } onAdd: {
                    sheet = .fuelUp(newFuelUp(project, card: c), true)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
        } else {
            Section {
                HStack {
                    Text(c.name).font(.headline)
                    Spacer()
                    Button("Bearbeiten") { sheet = .card(c, false) }.buttonStyle(.bordered)
                    Button("+ Getankt") { sheet = .fuelUp(newFuelUp(project, card: c), true) }.buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(.black)
                }
                .listRowBackground(Theme.surface)
            }
        }
        Section {
            let n = derived.checks.count
            PillSwitch(items: [
                (id: TKTab.list.rawValue, label: n > 0 ? String(localized: "Tankvorgänge · \(n)") : String(localized: "Tankvorgänge")),
                (id: TKTab.prices.rawValue, label: String(localized: "Preise")),
                (id: TKTab.vehicles.rawValue, label: String(localized: "Fahrzeuge")),
            ], selection: $tab)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
        }
        switch TKTab(rawValue: tab) ?? .list {
        case .list:
            listSections(store, project, c)
        case .prices:
            TKPrices(project: project, api: model.api, enabled: config.stations) { st in
                var f = newFuelUp(project, card: c)
                f.station = TK.toStation(st)
                sheet = .fuelUp(f, true)
            } onVehicle: { v in
                Task { await edit(store) { p in TK.upsert(&p.vehicles, v, \.id) } }
            }
            if !project.fuelUps.isEmpty {
                TKFuelMap(project: project, card: c.id) { f in sheet = .fuelUp(f, false) }
            }
        case .vehicles:
            vehicleSections(project, summary)
        }
    }

    // ---------- Tankvorgänge ----------

    @ViewBuilder
    private func listSections(_ store: PlanStore, _ project: Project, _ c: FuelCard) -> some View {
        let ups = project.fuelUps.filter { $0.card == c.id }.sorted { ($0.date + $0.time) > ($1.date + $1.time) }
        let now = String(todayISO().prefix(7))
        let older = Array(Set(ups.map { String($0.date.prefix(7)) })).filter { $0 < now }.sorted(by: >)
        let current = ups.filter { $0.date.hasPrefix(now) }
        let cur = TK.totals(current)

        if !derived.checks.isEmpty {
            Section {
                ForEach(derived.checks, id: \.key) { k in
                    HStack(spacing: 12) {
                        ToneTile(symbol: "exclamationmark", tone: Tone(k.tone))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(k.title).font(.subheadline.weight(.semibold))
                            if let sub = k.sub, !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(Theme.muted) }
                        }
                        Spacer(minLength: 4)
                        if let f = k.fuelUps.first {
                            Button("Öffnen") { sheet = .fuelUp(f, false) }
                                .buttonStyle(.bordered).tint(Theme.accent).controlSize(.small)
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            } header: {
                TKGroupHead(title: "Prüfen")
            }
        }

        Section {
            if current.isEmpty {
                HStack {
                    Text("Im \(TK.month(Int(now.suffix(2)) ?? 1)) noch nicht getankt.").font(.subheadline).foregroundStyle(Theme.muted)
                    Spacer()
                    Button("+ Getankt") { sheet = .fuelUp(newFuelUp(project, card: c), true) }
                        .buttonStyle(.bordered).tint(Theme.accent).controlSize(.small)
                }
                .listRowBackground(Theme.surface)
            } else {
                rows(project, current)
            }
        } header: {
            HStack {
                Text(TK.monthName(now).uppercased()).font(.caption.weight(.bold)).tracking(1.1).foregroundStyle(Theme.accent)
                Spacer()
                Text(monthSummary(cur, c, now)).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
            }
        }

        if !older.isEmpty {
            Section {
                ForEach(older, id: \.self) { m in
                    let list = ups.filter { $0.date.hasPrefix(m) }
                    let t = TK.totals(list)
                    let open = expanded.contains(m)
                    Button {
                        withAnimation(.snappy) { if open { expanded.remove(m) } else { expanded.insert(m) } }
                    } label: {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(TK.monthName(m)).font(.subheadline.weight(.semibold))
                                Text("\(list.count)× getankt\(t.liters > 0 ? " · \(TK.num(t.liters, max: 1)) l" : "") · Abbuchung \(String(Fmt.date(derived.debit["\(c.id)|\(m)"]).prefix(6)))")
                                    .font(.caption).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            Text(Fmt.money(t.sum)).font(.subheadline.monospacedDigit().weight(.bold))
                            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                                .rotationEffect(.degrees(open ? 90 : 0))
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .listRowBackground(Theme.surface)
                    if open { rows(project, list) }
                }
            } header: {
                TKGroupHead(title: "Frühere Monate")
            }
        }
    }

    private func monthSummary(_ t: (sum: Double, liters: Double), _ c: FuelCard, _ m: String) -> String {
        let l = t.liters > 0 ? "\(TK.num(t.liters, max: 1)) l · " : ""
        return String(localized: "\(l)\(Fmt.money(t.sum)) · Abbuchung \(String(Fmt.date(derived.debit["\(c.id)|\(m)"]).prefix(6)))")
    }

    @ViewBuilder
    private func rows(_ project: Project, _ list: [FuelUp]) -> some View {
        ForEach(list, id: \.id) { f in
            Button { sheet = .fuelUp(f, false) } label: { TKFuelRow(project: project, f: f) }
                .buttonStyle(.plain)
                .listRowBackground(Theme.surface)
                .swipeActions(edge: .trailing) {
                    Button(role: .destructive) { deletingFuelUp = f } label: { Label("Löschen", systemImage: "trash") }
                }
        }
    }

    // ---------- Fahrzeuge ----------

    @ViewBuilder
    private func vehicleSections(_ project: Project, _ summary: Summary?) -> some View {
        if project.vehicles.isEmpty {
            Section {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Noch kein Fahrzeug – leg eins an, dann siehst du Kosten und Verbrauch pro Auto.").font(.subheadline).foregroundStyle(Theme.muted)
                    Button("+ Fahrzeug") {
                        sheet = .vehicle(Vehicle(fuel: .e10, id: TK.newId(), name: "", note: "", plate: "", priceAlert: nil), true)
                    }
                    .buttonStyle(.bordered).tint(Theme.accent)
                }
                .listRowBackground(Theme.surface)
            }
        }
        ForEach(project.vehicles, id: \.id) { v in
            Section {
                TKVehicleCard(project: project, vehicle: v, status: summary?.vehicles.first { $0.id == v.id }) {
                    sheet = .vehicle(v, false)
                }
                .listRowBackground(Theme.surface)
            }
        }
    }

    // ---------- edits ----------

    private func edit(_ store: PlanStore, _ change: (inout Project) -> Void) async {
        guard var p = store.project else { return }
        change(&p)
        await store.update(p)
    }

    /// The most used card first; its default vehicle, or the only vehicle (web newFuelUp).
    private func newFuelUp(_ project: Project, card: FuelCard? = nil) -> FuelUp {
        let uses = { (id: String) in project.fuelUps.filter { $0.card == id }.count }
        let top = project.fuelCards.sorted { uses($0.id) > uses($1.id) }.first
        let c = card ?? top
        var vehicle: String?
        if let d = c?.defaultVehicle, project.vehicles.contains(where: { $0.id == d }) { vehicle = d }
        else if project.vehicles.count == 1 { vehicle = project.vehicles[0].id }
        let fmt = DateFormatter()
        fmt.dateFormat = "HH:mm"
        return FuelUp(amount: nil, card: c?.id ?? "", date: todayISO(), documents: [:], fuel: project.vehicles.first { $0.id == vehicle }?.fuel,
                      id: TK.newId(), liters: nil, note: "", odometer: nil, station: Station(address: "", geo: nil, id: "", lat: nil, lng: nil, name: ""),
                      time: fmt.string(from: Date()), vehicle: vehicle)
    }

    // ---------- engine ----------

    private func derive(_ store: PlanStore, _ p: Project, _ s: Summary?) async {
        let e = Engine.shared
        var d = TKDerived()
        let planning = store.scenarioId != nil
        if let s {
            d.checks = (try? await e.call("checks.fuelChecks", [p, s, config.paperless && !planning])) ?? []
        }
        let now = String(todayISO().prefix(7))
        for c in p.fuelCards {
            let months = Set(p.fuelUps.filter { $0.card == c.id }.map { String($0.date.prefix(7)) }).union([now])
            for m in months {
                guard let y = Int(m.prefix(4)), let mo = Int(m.suffix(2)) else { continue }
                if let date: String = try? await e.call("core.debitDate", [c, y, mo]) { d.debit["\(c.id)|\(m)"] = date }
            }
        }
        derived = d
    }

    // ---------- coordinates for older fill-ups ----------

    /// Older fill-ups (delivery note, typed by hand) get coordinates once, one station at a time.
    private func startGeocoding() {
        guard geoTask == nil else { return }
        let api = model.api
        geoTask = Task { @MainActor in
            defer { geoTask = nil }
            while !Task.isCancelled, let store = model.store, let p = store.project, let (key, station) = nextToLocate(p) {
                geoTried.insert(key)
                // Typed as "Name, Straße, PLZ Ort": split so the address can be found.
                let split = station.address.trimmingCharacters(in: .whitespaces).isEmpty ? TK.splitStation(station.name) : station
                let pos = await TK.locate(api, split)
                if Task.isCancelled { return }
                if pos == nil && split.address == station.address && station.lat == nil { continue }
                guard var q = store.project else { return }
                for i in q.fuelUps.indices where TK.stationKey(q.fuelUps[i].station) == key && TK.needsPlace(q.fuelUps[i].station) {
                    var s = q.fuelUps[i].station
                    s.name = split.name
                    s.address = split.address
                    // Not found: better no point than a wrong one ("ohne Ort – korrigieren").
                    s.lat = pos?.lat
                    s.lng = pos?.lng
                    s.geo = pos != nil ? (s.id.isEmpty ? 2 : 0) : 2
                    q.fuelUps[i].station = s
                }
                await store.update(q)
            }
        }
    }

    private func nextToLocate(_ p: Project) -> (String, Station)? {
        for f in p.fuelUps where TK.needsPlace(f.station) {
            let k = TK.stationKey(f.station)
            if !geoTried.contains(k) { return (k, f.station) }
        }
        return nil
    }
}

// ============================================================================
// Model helpers
// ============================================================================

private enum TKTab: String { case list, prices, vehicles }

private enum TKSheet: Identifiable {
    case card(FuelCard, Bool)
    case vehicle(Vehicle, Bool)
    case fuelUp(FuelUp, Bool)
    var id: String {
        switch self {
        case .card(let c, _): "card:\(c.id)"
        case .vehicle(let v, _): "vehicle:\(v.id)"
        case .fuelUp(let f, _): "fuelUp:\(f.id)"
        }
    }
}

private struct TKDerived {
    var checks: [TKCheck] = []
    /// "<card>|YYYY-MM" → debit date (core.debitDate).
    var debit: [String: String] = [:]
}

private struct TKCheck: Decodable, Sendable {
    let key: String
    let tone: String
    let title: String
    let sub: String?
    let fuelUps: [FuelUp]
}

private struct TKConfig {
    /// Tankerkönig available on the server (nil = not known yet).
    var stations: Bool?
    /// Paperless set up: delivery notes can be archived and read.
    var paperless = false

    static func load(_ api: API) async -> TKConfig {
        var c = TKConfig()
        let f: JSON? = try? await api.get("/api/fuel/config")
        if case .bool(let b)? = f?["stations"] { c.stations = b } else { c.stations = false }
        let p: JSON? = try? await api.get("/api/paperless/config")
        if case .bool(let b)? = p?["enabled"] { c.paperless = b }
        return c
    }
}

/// Tankerkönig station from the server.
private struct TKStationInfo: Decodable, Hashable, Sendable {
    let id: String
    let name: String
    let brand: String
    let address: String
    let dist: Double
    let lat: Double?
    let lng: Double?
    let isOpen: Bool
    let e5: Double?
    let e10: Double?
    let diesel: Double?

    func price(_ fuel: FuelType?) -> Double? {
        switch fuel {
        case .e5: e5
        case .e10: e10
        case .diesel: diesel
        default: nil
        }
    }

    var label: String {
        !brand.isEmpty && !name.lowercased().contains(brand.lowercased()) ? "\(brand) \(name)" : name
    }
}

private struct TKLivePrice: Decodable, Sendable {
    let open: Bool
    let e5: Double?
    let e10: Double?
    let diesel: Double?
    func price(_ fuel: FuelType) -> Double? {
        switch fuel {
        case .e5: e5
        case .e10: e10
        case .diesel: diesel
        case .other: nil
        }
    }
}

private struct TKError: LocalizedError {
    let message: String
    init(_ m: String) { message = m }
    var errorDescription: String? { message }
}

private enum TK {
    static func newId() -> String { UUID().uuidString.lowercased() }

    static func upsert<T>(_ list: inout [T], _ x: T, _ id: KeyPath<T, String>) {
        if let i = list.firstIndex(where: { $0[keyPath: id] == x[keyPath: id] }) { list[i] = x } else { list.append(x) }
    }

    static var fuels: [(FuelType, String)] {
        [(.e10, String(localized: "Super E10")), (.e5, String(localized: "Super E5")), (.diesel, String(localized: "Diesel")), (.other, String(localized: "Sonstiges"))]
    }
    static var shortFuels: [(FuelType, String)] {
        [(.e10, "E10"), (.e5, "E5"), (.diesel, String(localized: "Diesel")), (.other, String(localized: "Andere"))]
    }
    static func fuelLabel(_ f: FuelType?) -> String? { fuels.first { $0.0 == f }?.1 }
    static func shortLabel(_ f: FuelType) -> String { shortFuels.first { $0.0 == f }?.1 ?? f.rawValue }

    /// Month name (1…12) in the device language.
    static func month(_ m: Int) -> String {
        let f = DateFormatter()
        f.locale = .current
        return f.standaloneMonthSymbols[Swift.max(0, Swift.min(11, m - 1))]
    }

    static func monthName(_ ym: String) -> String {
        "\(month(Int(ym.dropFirst(5).prefix(2)) ?? 1)) \(ym.prefix(4))"
    }

    static func num(_ v: Double, min: Int = 0, max: Int = 3) -> String {
        v.formatted(.number.precision(.fractionLength(min...max)).locale(Locale.current))
    }
    static func price(_ v: Double) -> String { "\(num(v, min: 3, max: 3)) €/l" }
    static func ct(_ v: Double) -> String { "\(v > 0 ? "+" : "−")\(num(abs(v * 100), max: 1)) ct" }

    static func totals(_ list: [FuelUp]) -> (sum: Double, liters: Double) {
        (list.reduce(0) { $0 + ($1.amount ?? 0) }, list.reduce(0) { $0 + ($1.liters ?? 0) })
    }

    /// Categorical palette (PACE brand colours) – the same in the list and on the map.
    static let series: [Color] = [Color(hex: 0x00CCF0), Color(hex: 0xFF9601), Color(hex: 0x86CB28), Color(hex: 0xFFDA01), Color(hex: 0xFF5C8A), Color(hex: 0x9085E9)]
    static let otherColor = Color(hex: 0x7B8893)
    static func vehicleColor(_ p: Project, _ id: String?) -> Color {
        guard let i = p.vehicles.firstIndex(where: { $0.id == id }) else { return otherColor }
        return i < series.count ? series[i] : otherColor
    }

    static func fuelOf(_ p: Project, _ f: FuelUp) -> FuelType {
        f.fuel ?? p.vehicles.first { $0.id == f.vehicle }?.fuel ?? .other
    }

    static func stationKey(_ s: Station) -> String { s.id.isEmpty ? "\(s.name)|\(s.address)".lowercased() : s.id }

    /// Missing position – or found by address before the postcode check.
    static func needsPlace(_ s: Station) -> Bool { !s.name.isEmpty && (s.lat == nil || (s.id.isEmpty && (s.geo ?? 0) < 2)) }

    static func toStation(_ s: TKStationInfo) -> Station {
        Station(address: s.address, geo: nil, id: s.id, lat: s.lat, lng: s.lng, name: s.label)
    }

    /// "Q1 Tankstelle, Georg-Schumann-Str. 270, 04159 Leipzig" → name + address.
    static func splitStation(_ text: String) -> Station {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let m = t.firstMatch(of: /^(.+?),\s*(.*\b\d{5}\b.*)$/) {
            return Station(address: String(m.2).trimmingCharacters(in: .whitespaces), geo: nil, id: "", lat: nil, lng: nil, name: String(m.1).trimmingCharacters(in: .whitespaces))
        }
        return Station(address: "", geo: nil, id: "", lat: nil, lng: nil, name: t)
    }

    /// Stations used before, most frequent first.
    static func recentStations(_ p: Project, limit: Int = 5) -> [Station] {
        var count: [String: (s: Station, n: Int, last: String)] = [:]
        var order: [String] = []
        for f in p.fuelUps where !f.station.name.isEmpty {
            let key = f.station.id.isEmpty ? f.station.name.lowercased() : f.station.id
            var e = count[key] ?? (f.station, 0, "")
            if count[key] == nil { order.append(key) }
            e.n += 1
            if f.date > e.last { e.last = f.date }
            count[key] = e
        }
        return order.compactMap { count[$0] }.sorted { $0.n != $1.n ? $0.n > $1.n : $0.last > $1.last }.prefix(limit).map(\.s)
    }

    /// Simple name match between a delivery note and the nearby list.
    static func matchStation(_ name: String, _ address: String, _ list: [TKStationInfo]) -> TKStationInfo? {
        func norm(_ x: String) -> String { x.lowercased().filter { $0.isLetter || $0.isNumber } }
        let n = norm(name), a = norm(address)
        if !a.isEmpty, let hit = list.first(where: { let s = String(norm($0.address).prefix(12)); return !s.isEmpty && a.contains(s) }) { return hit }
        if !n.isEmpty, let hit = list.first(where: { norm($0.name).contains(n) || n.contains(norm($0.name)) }) { return hit }
        return nil
    }

    /// Coordinates for a station: Tankerkönig id first, then the address.
    static func locate(_ api: API, _ s: Station) async -> (lat: Double, lng: Double)? {
        func ok(_ r: JSON?) -> (lat: Double, lng: Double)? {
            guard let lat = r?["lat"]?.number, let lng = r?["lng"]?.number else { return nil }
            return (lat, lng)
        }
        if !s.id.isEmpty, let id = s.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) {
            if let r = ok(try? await api.get("/api/fuel/station/\(id)", as: JSON.self)) { return r }
        }
        struct Body: Encodable, Sendable { let address: String }
        func geo(_ q: String) async -> (lat: Double, lng: Double)? {
            ok(try? await api.send("/api/geocode", body: Body(address: q), as: JSON.self))
        }
        let addr = s.address.trimmingCharacters(in: .whitespaces)
        let q = addr.isEmpty ? s.name.trimmingCharacters(in: .whitespaces) : addr
        if q.count < 5 { return nil }
        if let hit = await geo(q) { return hit }
        // Typo in the town ("Leizig"): street + postcode is enough.
        if let m = q.firstMatch(of: /^(.*\b\d{5})\b/), String(m.1) != q { return await geo(String(m.1)) }
        return nil
    }

    static func nearby(_ api: API, lat: Double, lng: Double) async throws -> [TKStationInfo] {
        try await api.get("/api/fuel/stations?lat=\(lat)&lng=\(lng)&rad=5")
    }

    static func search(_ api: API, _ q: String) async throws -> [TKStationInfo] {
        try await api.get("/api/fuel/search?q=\(q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+="))) ?? "")")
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

    static func timeBinding(_ hm: Binding<String>) -> Binding<Date> {
        Binding(
            get: {
                let p = hm.wrappedValue.split(separator: ":").compactMap { Int($0) }
                return Calendar.current.date(bySettingHour: p.first ?? 12, minute: p.count > 1 ? p[1] : 0, second: 0, of: Date()) ?? Date()
            },
            set: {
                let c = Calendar.current.dateComponents([.hour, .minute], from: $0)
                hm.wrappedValue = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
            }
        )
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

    static func editText(_ v: Double?, digits: Int) -> String {
        guard let v else { return "" }
        return v.formatted(.number.precision(.fractionLength(0...digits)).grouping(.never).locale(Locale.current))
    }
}

/// Device location (CoreLocation). Needs NSLocationWhenInUseUsageDescription in Info.plist –
/// without it the app must not ask, so callers fall back to searching by place.
private enum TKLocation {
    static var configured: Bool { Bundle.main.object(forInfoDictionaryKey: "NSLocationWhenInUseUsageDescription") != nil }

    @MainActor static var allowed: Bool {
        guard configured else { return false }
        let s = CLLocationManager().authorizationStatus
        #if os(iOS)
        return s == .authorizedWhenInUse || s == .authorizedAlways
        #else
        return s == .authorizedAlways
        #endif
    }

    static func current() async throws -> (lat: Double, lng: Double) {
        guard configured else { throw TKError(String(localized: "Standort ist in dieser App-Version nicht freigeschaltet – such nach Ort oder PLZ.")) }
        let r = try await withThrowingTaskGroup(of: [Double].self) { group in
            group.addTask {
                #if os(iOS)
                let session = CLServiceSession(authorization: .whenInUse)
                defer { session.invalidate() }
                #endif
                for try await u in CLLocationUpdate.liveUpdates() {
                    if u.authorizationDenied || u.authorizationDeniedGlobally || u.authorizationRestricted { throw TKError(String(localized: "Standort nicht freigegeben.")) }
                    if let l = u.location { return [l.coordinate.latitude, l.coordinate.longitude] }
                }
                throw TKError(String(localized: "Standort nicht verfügbar."))
            }
            group.addTask {
                try await Task.sleep(for: .seconds(15))
                throw TKError(String(localized: "Standort nicht verfügbar."))
            }
            defer { group.cancelAll() }
            return try await group.next() ?? []
        }
        guard r.count == 2 else { throw TKError(String(localized: "Standort nicht verfügbar.")) }
        return (r[0], r[1])
    }
}

// ============================================================================
// Small views
// ============================================================================

private struct TKGroupHead: View {
    let title: LocalizedStringKey
    var trailing: String?
    var body: some View {
        HStack {
            Text(title).textCase(.uppercase).font(.caption.weight(.bold)).tracking(1.1).foregroundStyle(Theme.muted)
            Spacer()
            if let trailing { Text(trailing).font(.caption).foregroundStyle(Theme.muted) }
        }
    }
}

private struct TKChip: View {
    let label: String
    let active: Bool
    var color: Color?
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let color { Circle().fill(color).frame(width: 9, height: 9) }
                Text(label).font(.subheadline.weight(active ? .semibold : .regular)).lineLimit(1)
            }
            .padding(.horizontal, 12).padding(.vertical, 7)
            .foregroundStyle(active ? Theme.accent : Theme.text)
            .background(active ? Theme.accent.opacity(0.16) : Theme.surface2, in: .capsule)
            .overlay(Capsule().stroke(active ? Theme.accent.opacity(0.5) : .white.opacity(0.07)))
        }
        .buttonStyle(.plain)
    }
}

/// Limit bar and next debit of a fuel card (web CardTile).
private struct TKCardTile: View {
    let status: CardStatus
    let onEdit: () -> Void
    let onAdd: () -> Void

    var body: some View {
        let c = status.current
        let ratio = status.ratio
        let over = (ratio ?? 0) > 1
        let warn = (ratio ?? 0) >= 0.85
        let barColor = over ? Theme.neg : warn ? Theme.warn : Theme.accent
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(status.name).font(.headline)
                    Text(TK.monthName(c.month)).font(.caption.weight(.bold)).tracking(1).foregroundStyle(Theme.accent)
                }
                Spacer()
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Fmt.money(c.spent)).font(.system(size: 38, weight: .heavy).monospacedDigit()).minimumScaleFactor(0.6).lineLimit(1)
                if status.limit > 0 { Text("von \(Fmt.money(status.limit))").font(.subheadline).foregroundStyle(Theme.muted) }
            }
            if let ratio {
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.surface3)
                        Capsule().fill(barColor).frame(width: max(6, g.size.width * min(1, ratio)))
                    }
                }
                .frame(height: 10)
                .accessibilityElement()
                .accessibilityLabel("Limit")
                .accessibilityValue("\(Int((ratio * 100).rounded())) %")
            }
            HStack(spacing: 6) {
                if let r = status.remaining {
                    Text(over ? String(localized: "\(Fmt.money(-r)) über dem Limit") : String(localized: "noch \(Fmt.money(r)) frei"))
                        .foregroundStyle(over ? Theme.neg : warn ? Theme.warn : Theme.text)
                    Text("·").foregroundStyle(Theme.faint)
                }
                Text("\(Int(c.count)) × getankt").foregroundStyle(Theme.muted)
                if c.missing > 0 { Text("· \(Int(c.missing)) ohne Betrag").foregroundStyle(Theme.warn) }
            }
            .font(.footnote)
            Text(debitLine).font(.footnote).foregroundStyle(Theme.muted)
            HStack(spacing: 10) {
                Button("Bearbeiten", action: onEdit).buttonStyle(.bordered).tint(Theme.accent)
                Button(action: onAdd) { Label("Getankt", systemImage: "plus").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent).tint(Theme.accent).foregroundStyle(.black)
            }
            .padding(.top, 2)
        }
        .card(padding: 20)
        .background(
            LinearGradient(colors: [Theme.accent.opacity(0.10), Theme.red.opacity(0.06)], startPoint: .topLeading, endPoint: .bottomTrailing)
                .clipShape(.rect(cornerRadius: 18))
        )
    }

    private var debitLine: String {
        let c = status.current, p = status.previous
        var s = String(localized: "Abbuchung \(Fmt.date(c.debitDate)): \(Fmt.money(c.spent))")
        if p.spent > 0 { s += " · " + String(localized: "\(TK.month(Int(p.month.suffix(2)) ?? 1)): \(Fmt.money(p.spent)) am \(Fmt.date(p.debitDate))") }
        return s
    }
}

private struct TKFuelRow: View {
    let project: Project
    let f: FuelUp

    var body: some View {
        let v = project.vehicles.first { $0.id == f.vehicle }
        let fuel = TK.fuelLabel(f.fuel ?? v?.fuel)
        let docs = f.documents?.count ?? 0
        HStack(spacing: 12) {
            VStack(spacing: 0) {
                Text(String(f.date.dropFirst(8).prefix(2))).font(.headline.monospacedDigit())
                Text(f.time.isEmpty ? String(TK.monthName(String(f.date.prefix(7))).prefix(3)).uppercased() : f.time)
                    .font(.caption2.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.muted)
            }
            .frame(width: 46, height: 46)
            .background(Theme.surface2, in: .rect(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 3) {
                Text(f.station.name.isEmpty ? "–" : f.station.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                HStack(spacing: 5) {
                    if let v {
                        Circle().fill(TK.vehicleColor(project, v.id)).frame(width: 8, height: 8)
                        Text(v.name)
                    }
                    let parts = [f.liters.map { "\(TK.num($0)) l" }, fuel].compactMap { $0 }
                    if !parts.isEmpty { Text((v != nil ? "· " : "") + parts.joined(separator: " · ")) }
                    if docs > 0 {
                        Text("Beleg").font(.caption2.weight(.bold)).padding(.horizontal, 5).padding(.vertical, 1)
                            .foregroundStyle(Theme.pos).background(Theme.pos.opacity(0.15), in: .capsule)
                    }
                }
                .font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 3) {
                if let a = f.amount, a > 0 {
                    Text(Fmt.money(a)).font(.subheadline.monospacedDigit().weight(.bold))
                    if let l = f.liters, l > 0 { Text(TK.price(a / l)).font(.caption.monospacedDigit()).foregroundStyle(Theme.muted) }
                } else {
                    Text("Betrag fehlt").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.warn)
                }
            }
        }
        .contentShape(.rect)
    }
}

private struct TKVehicleCard: View {
    let project: Project
    let vehicle: Vehicle
    let status: VehicleStatus?
    let onEdit: () -> Void

    var body: some View {
        let v = vehicle, s = status
        let color = TK.vehicleColor(project, v.id)
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Circle().fill(color).frame(width: 11, height: 11)
                        Text(v.name).font(.headline)
                    }
                    Text([v.plate.isEmpty ? nil : v.plate, TK.fuelLabel(v.fuel), s?.lastOdometer.map { "\(TK.num($0, max: 0)) km" }].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(Theme.muted)
                }
                Spacer()
                Button("Bearbeiten", action: onEdit).buttonStyle(.bordered).tint(Theme.accent).controlSize(.small)
            }
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 12) {
                GridRow {
                    kv("Diesen Monat", Fmt.money(s?.spent ?? 0))
                    kv("Verbrauch", s?.consumption.map { "\(TK.num($0)) l/100 km" } ?? "–")
                }
                GridRow {
                    kv("Kosten", s?.costPer100km.map { "\(Fmt.money($0)) / 100 km" } ?? "–")
                    kv("Ø Preis", s?.avgPrice.map { TK.price($0) } ?? "–")
                }
            }
            if let s, s.months.contains(where: { $0.spent > 0 }) {
                Chart(s.months, id: \.month) { m in
                    BarMark(x: .value("Monat", String(TK.month(Int(m.month.suffix(2)) ?? 1).prefix(3))), y: .value("Betrag", m.spent))
                        .foregroundStyle(color.gradient)
                        .cornerRadius(4)
                        .annotation(position: .top) {
                            if m.spent > 0 { Text("\(Int(m.spent.rounded()))").font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted) }
                        }
                }
                .chartYAxis(.hidden)
                .chartXAxis {
                    AxisMarks { _ in AxisValueLabel().foregroundStyle(Theme.muted) }
                }
                .frame(height: 110)
                .accessibilityLabel("Tankkosten der letzten sechs Monate")
            }
            if s?.consumption == nil {
                Text("Für den Verbrauch beim Tanken den Kilometerstand eintragen (mindestens zweimal).").font(.caption).foregroundStyle(Theme.muted)
            }
            if let a = v.priceAlert, a > 0 {
                Label("Preis-Alarm: höchstens \(TK.num(a, min: 2)) €/l", systemImage: "bell").font(.caption)
            }
        }
        .padding(.vertical, 6)
    }

    private func kv(_ label: LocalizedStringKey, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).font(.subheadline.monospacedDigit().weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Decimal input in the device's number format bound to an optional number.
private struct TKNumberField: View {
    var title: LocalizedStringKey?
    @Binding var value: Double?
    var placeholder = ""
    var suffix: String?
    var digits = 2
    var integer = false
    @State private var text = ""

    var body: some View {
        HStack {
            if let title { Text(title) }
            Spacer()
            TextField(placeholder, text: $text)
                .keyboardType(integer ? .numberPad : .decimalPad)
                .multilineTextAlignment(.trailing)
                .font(.body.monospacedDigit())
                .onChange(of: text) { _, t in
                    let v = TK.parse(t)
                    if v != value { value = v.map { integer ? $0.rounded() : $0 } }
                }
            if let suffix { Text(suffix).foregroundStyle(Theme.muted) }
        }
        .onAppear { text = TK.editText(value, digits: digits) }
        .onChange(of: value) { _, v in
            if TK.parse(text) != v { text = TK.editText(v, digits: digits) }
        }
    }
}

// ============================================================================
// Preise
// ============================================================================

/// Live prices of the usual stations, cheapest stations nearby and a price alarm per vehicle.
private struct TKPrices: View {
    let project: Project
    let api: API
    let enabled: Bool?
    let onTanken: (TKStationInfo) -> Void
    let onVehicle: (Vehicle) -> Void

    @State private var chosenFuel: FuelType?
    @State private var live: [String: TKLivePrice]?
    @State private var near: [TKStationInfo]?
    @State private var busy = false
    @State private var error: String?
    @State private var place = ""

    private var fuels: [FuelType] {
        var out: [FuelType] = []
        for v in project.vehicles where v.fuel != .other && !out.contains(v.fuel) { out.append(v.fuel) }
        return out
    }
    private var fuel: FuelType { chosenFuel ?? fuels.first ?? .e10 }
    private var usual: [Station] { Array(TK.recentStations(project, limit: 8).filter { !$0.id.isEmpty }.prefix(5)) }

    /// Own average price per liter at a station (fill-ups with amount and liters).
    private func ownAverage(_ station: Station) -> Double? {
        let ups = project.fuelUps.filter {
            (station.id.isEmpty ? $0.station.name == station.name : $0.station.id == station.id) && ($0.amount ?? 0) > 0 && ($0.liters ?? 0) > 0 && TK.fuelOf(project, $0) == fuel
        }
        let l = ups.reduce(0) { $0 + ($1.liters ?? 0) }
        return l > 0 ? ups.reduce(0) { $0 + ($1.amount ?? 0) } / l : nil
    }

    var body: some View {
        let ids = usual.map(\.id).joined(separator: ",")
        let rows = usual.map { s -> (s: Station, p: TKLivePrice?, price: Double?, avg: Double?) in
            let p = live?[s.id]
            return (s, p, p.flatMap { $0.open ? $0.price(fuel) : nil }, ownAverage(s))
        }
        let best = rows.compactMap(\.price).min()
        let nearSorted = Array((near ?? []).filter { $0.isOpen && $0.price(fuel) != nil }
            .sorted { ($0.price(fuel)!, $0.dist) < ($1.price(fuel)!, $1.dist) }.prefix(8))

        if fuels.count > 1 || enabled == false {
            Section {
                if fuels.count > 1 {
                    Picker("Kraftstoff", selection: Binding(get: { fuel }, set: { chosenFuel = $0 })) {
                        ForEach(fuels, id: \.self) { Text(TK.shortLabel($0)).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
                if enabled == false {
                    Label("Live-Preise sind auf dem Server nicht eingerichtet (Tankerkönig-Schlüssel fehlt).", systemImage: "info.circle")
                        .font(.footnote).foregroundStyle(Theme.warn)
                        .listRowBackground(Theme.surface)
                }
            }
        }

        Section {
            if usual.isEmpty {
                Text("Sobald ihr Tankstellen aus der Liste wählt (mit Live-Preis), erscheinen sie hier.").font(.footnote).foregroundStyle(Theme.muted)
                    .listRowBackground(Theme.surface)
            } else {
                ForEach(rows, id: \.s.id) { r in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(r.s.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                                if let price = r.price, price == best, rows.count > 1 { TKBadge(text: "günstigste") }
                            }
                            Text([r.s.address.isEmpty ? nil : r.s.address, r.p.map { $0.open ? nil : String(localized: "geschlossen") } ?? nil, r.avg.map { String(localized: "euer Ø \(TK.price($0))") }].compactMap { $0 }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
                        }
                        Spacer(minLength: 4)
                        VStack(alignment: .trailing, spacing: 3) {
                            Text(r.price.map(TK.price) ?? (live != nil ? "–" : "…")).font(.subheadline.monospacedDigit().weight(.bold))
                            if let price = r.price, let avg = r.avg, abs(price - avg) >= 0.005 {
                                Text("\(TK.ct(price - avg)) zu eurem Ø").font(.caption.monospacedDigit()).foregroundStyle(price < avg ? Theme.pos : Theme.warn)
                            }
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            }
        } header: {
            TKGroupHead(title: "Eure Tankstellen · jetzt", trailing: TK.shortLabel(fuel))
        }
        .task(id: "\(ids)|\(enabled == true)") {
            guard enabled == true, !ids.isEmpty else { return }
            let q = ids.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ids
            live = (try? await api.get("/api/fuel/prices?ids=\(q)", as: [String: TKLivePrice].self)) ?? [:]
        }

        Section {
            if near == nil {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Die günstigsten offenen Tankstellen um deinen Standort.").font(.subheadline).foregroundStyle(Theme.muted)
                    if TKLocation.configured {
                        Button { Task { await findNear() } } label: {
                            Label(busy ? String(localized: "Suche …") : String(localized: "Standort nutzen"), systemImage: "location.fill")
                        }
                        .buttonStyle(.bordered).tint(Theme.accent)
                        .disabled(busy || enabled == false)
                    } else {
                        HStack {
                            TextField("Ort oder PLZ", text: $place).textContentType(.addressCity).submitLabel(.search)
                                .onSubmit { Task { await findNear(place: place) } }
                            Button(busy ? String(localized: "Suche …") : String(localized: "Suchen")) { Task { await findNear(place: place) } }
                                .buttonStyle(.bordered).tint(Theme.accent)
                                .disabled(busy || enabled == false || place.trimmingCharacters(in: .whitespaces).count < 3)
                        }
                    }
                }
                .listRowBackground(Theme.surface)
            } else if nearSorted.isEmpty {
                Text("Keine offene Tankstelle mit \(TK.shortLabel(fuel))-Preis in der Nähe.").font(.footnote).foregroundStyle(Theme.muted)
                    .listRowBackground(Theme.surface)
            } else {
                ForEach(Array(nearSorted.enumerated()), id: \.element.id) { i, s in
                    Button { onTanken(s) } label: {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(s.label).font(.subheadline.weight(.semibold)).lineLimit(1)
                                    if i == 0 { TKBadge(text: "günstigste") }
                                }
                                Text("\(s.address) · \(TK.num(s.dist, max: 1)) km").font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
                            }
                            Spacer(minLength: 4)
                            VStack(alignment: .trailing, spacing: 3) {
                                Text(TK.price(s.price(fuel)!)).font(.subheadline.monospacedDigit().weight(.bold))
                                if i > 0, let a = s.price(fuel), let b = nearSorted[0].price(fuel) {
                                    Text(TK.ct(a - b)).font(.caption.monospacedDigit()).foregroundStyle(Theme.warn)
                                }
                            }
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .listRowBackground(Theme.surface)
                }
            }
            if let error {
                Text(error).font(.footnote).foregroundStyle(Theme.neg).listRowBackground(Theme.surface)
            }
        } header: {
            TKGroupHead(title: "Jetzt günstig in der Nähe", trailing: near != nil ? String(localized: "5 km um dich") : nil)
        } footer: {
            if near != nil {
                Button("Neu suchen") {
                    near = nil
                    error = nil
                }
                .font(.footnote)
            }
        }

        if !project.vehicles.isEmpty {
            Section {
                ForEach(project.vehicles, id: \.id) { v in
                    TKPriceAlertRow(vehicle: v, onSave: onVehicle).listRowBackground(Theme.surface)
                }
            } header: {
                TKGroupHead(title: "Preis-Alarm", trailing: String(localized: "Push bei günstigem Preis"))
            } footer: {
                Text("Push, wenn eine eurer Tankstellen so günstig ist. Geprüft wird bis 22 Uhr, höchstens ein Push pro Fahrzeug und Tag – an alle mit Benachrichtigungen.")
            }
        }
    }

    private func findNear(place: String? = nil) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let pos: (lat: Double, lng: Double)
            if let place {
                guard let hit = await TK.locate(api, Station(address: place, geo: nil, id: "", lat: nil, lng: nil, name: place)) else {
                    throw TKError(String(localized: "Ort nicht gefunden."))
                }
                pos = hit
            } else {
                pos = try await TKLocation.current()
            }
            near = try await TK.nearby(api, lat: pos.lat, lng: pos.lng)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct TKBadge: View {
    let text: LocalizedStringKey
    var body: some View {
        Text(text).font(.caption2.weight(.bold)).padding(.horizontal, 6).padding(.vertical, 2)
            .foregroundStyle(Theme.pos).background(Theme.pos.opacity(0.15), in: .capsule)
    }
}

private struct TKPriceAlertRow: View {
    let vehicle: Vehicle
    let onSave: (Vehicle) -> Void
    @State private var value: Double?

    var body: some View {
        let dirty = value != vehicle.priceAlert
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(vehicle.name).font(.subheadline.weight(.semibold))
                Text(vehicle.fuel == .other ? String(localized: "Kraftstoff ohne Live-Preis") : String(localized: "\(TK.shortLabel(vehicle.fuel)) höchstens")).font(.caption).foregroundStyle(Theme.muted)
            }
            TKNumberField(value: $value, placeholder: String(localized: "z. B. \(TK.num(1.65, min: 2))"), suffix: "€/l", digits: 3)
                .frame(maxWidth: 150)
            if dirty {
                Button((value ?? 0) > 0 ? String(localized: "Speichern") : String(localized: "Aus")) {
                    var v = vehicle
                    v.priceAlert = (value ?? 0) > 0 ? value : nil
                    onSave(v)
                }
                .buttonStyle(.bordered).tint(Theme.accent).controlSize(.small)
            }
        }
        .onAppear { value = vehicle.priceAlert }
        .onChange(of: vehicle.priceAlert) { _, v in value = v }
    }
}

// ============================================================================
// Karte
// ============================================================================

private struct TKStationGroup: Identifiable {
    let key: String
    let name: String
    let address: String
    let lat: Double
    let lng: Double
    var ups: [FuelUp]
    var id: String { key }
}

private struct TKPriceRow: Identifiable {
    let station: TKStationGroup
    let fuel: FuelType
    let count: Int
    let avg: Double
    var id: String { "\(station.key):\(fuel.rawValue)" }
}

/// Where was fuelled: one point per station (ring = vehicles, size = how often), filters for
/// vehicle and period, price comparison per station (web FuelMap with MapKit).
private struct TKFuelMap: View {
    let project: Project
    let card: String?
    let onFix: (FuelUp) -> Void

    @State private var vehicle = "all"
    @State private var period = "3m"
    @State private var position: MapCameraPosition = .automatic
    @State private var picked: String?

    private static var periods: [(String, String)] {
        [("month", String(localized: "Dieser Monat")), ("3m", String(localized: "3 Monate")), ("year", String(localized: "12 Monate")), ("all", String(localized: "Alles"))]
    }

    private func since(_ p: String) -> String {
        let today = todayISO()
        switch p {
        case "month": return "\(today.prefix(7))-01"
        case "all": return "0000"
        default:
            let d = Calendar.current.date(byAdding: .month, value: p == "3m" ? -3 : -12, to: Date()) ?? Date()
            return todayISO(d)
        }
    }

    private static func perLiter(_ f: FuelUp) -> Double? {
        guard let a = f.amount, a > 0, let l = f.liters, l > 0 else { return nil }
        return a / l
    }

    private func vname(_ id: String?) -> String { project.vehicles.first { $0.id == id }?.name ?? String(localized: "ohne Fahrzeug") }

    var body: some View {
        let from = since(period)
        let ups = project.fuelUps.filter { (card == nil || $0.card == card) && (vehicle == "all" || $0.vehicle == vehicle) && $0.date >= from }
        let stations = groups(ups)
        let unplaced = ups.filter { $0.station.lat == nil }
        let prices = priceRows(stations)
        let best = Self.bestRows(prices)
        let fuels = Set(best.keys)
        // Ring only where there is something to compare (≥ 2 stations with that fuel).
        let cheapest = Set(fuels.filter { f in prices.filter { $0.fuel == f }.count > 1 }.compactMap { best[$0]?.station.key })
        let selected = stations.first { $0.key == picked }

        Section {
            VStack(alignment: .leading, spacing: 10) {
                if project.vehicles.count > 1 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            TKChip(label: String(localized: "Alle Fahrzeuge"), active: vehicle == "all") { vehicle = "all" }
                            ForEach(project.vehicles, id: \.id) { v in
                                TKChip(label: v.name, active: vehicle == v.id, color: TK.vehicleColor(project, v.id)) { vehicle = v.id }
                            }
                        }
                    }
                }
                Map(position: $position) {
                    ForEach(stations) { g in
                        Annotation(g.name, coordinate: CLLocationCoordinate2D(latitude: g.lat, longitude: g.lng), anchor: .center) {
                            TKPin(slices: slices(g), count: g.ups.count, best: cheapest.contains(g.key), selected: picked == g.key)
                                .onTapGesture { withAnimation(.snappy) { picked = picked == g.key ? nil : g.key } }
                        }
                        .annotationTitles(.hidden)
                    }
                }
                .mapStyle(.standard(elevation: .flat, pointsOfInterest: .excludingAll))
                .environment(\.colorScheme, .dark)
                .frame(height: 300)
                .clipShape(.rect(cornerRadius: 14))
                .onChange(of: "\(vehicle)|\(period)|\(card ?? "")") { _, _ in
                    picked = nil
                    withAnimation { position = .automatic }
                }

                if let g = selected { popup(g, best: cheapest.contains(g.key), prices: prices) }

                VStack(alignment: .leading, spacing: 4) {
                    if project.vehicles.count > 1 && vehicle == "all" {
                        HStack(spacing: 10) {
                            ForEach(project.vehicles, id: \.id) { v in
                                HStack(spacing: 4) {
                                    Circle().fill(TK.vehicleColor(project, v.id)).frame(width: 8, height: 8)
                                    Text(v.name)
                                }
                            }
                        }
                    }
                    Text("Größe = wie oft · Farben = welches Fahrzeug")
                    if !cheapest.isEmpty {
                        HStack(spacing: 4) {
                            Circle().stroke(Theme.yellow, lineWidth: 2).frame(width: 9, height: 9)
                            Text("günstigste Tankstelle")
                        }
                    }
                    if let first = unplaced.first {
                        Button("\(unplaced.count) ohne Ort – antippen zum Korrigieren") { onFix(first) }
                            .font(.caption).foregroundStyle(Theme.accent)
                            .buttonStyle(.plain)
                    }
                    if stations.isEmpty && unplaced.isEmpty { Text("Im Zeitraum nichts getankt.") }
                }
                .font(.caption).foregroundStyle(Theme.muted)
            }
            .listRowBackground(Theme.surface)
        } header: {
            HStack {
                Text("WO GETANKT").font(.caption.weight(.bold)).tracking(1.1).foregroundStyle(Theme.muted)
                Spacer()
                Menu {
                    Picker("Zeitraum", selection: $period) {
                        ForEach(Self.periods, id: \.0) { Text($0.1).tag($0.0) }
                    }
                } label: {
                    HStack(spacing: 3) {
                        Text(Self.periods.first { $0.0 == period }?.1 ?? "")
                        Image(systemName: "chevron.up.chevron.down").imageScale(.small)
                    }
                    .font(.caption.weight(.semibold))
                }
                .textCase(nil)
            }
        }

        if !prices.isEmpty {
            Section {
                ForEach(prices) { r in
                    let top = best[r.fuel]!
                    let isTop = top.id == r.id && prices.filter { $0.fuel == r.fuel }.count > 1
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(r.station.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                                if isTop { TKBadge(text: "günstigste") }
                            }
                            Text([r.station.address.isEmpty ? nil : r.station.address, fuels.count > 1 ? TK.shortLabel(r.fuel) : nil, String(localized: "\(r.count)× getankt")].compactMap { $0 }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(Theme.muted).lineLimit(2)
                        }
                        Spacer(minLength: 4)
                        VStack(alignment: .trailing, spacing: 3) {
                            Text(TK.price(r.avg)).font(.subheadline.monospacedDigit().weight(.bold))
                            if top.id != r.id {
                                Text("+\(TK.num((r.avg - top.avg) * 100, max: 1)) ct/l").font(.caption.monospacedDigit()).foregroundStyle(Theme.warn)
                            }
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            } header: {
                TKGroupHead(title: "Preisvergleich", trailing: String(localized: "Ø Betrag ÷ Liter"))
            }
        }
    }

    private static func bestRows(_ prices: [TKPriceRow]) -> [FuelType: TKPriceRow] {
        var best: [FuelType: TKPriceRow] = [:]
        for r in prices where best[r.fuel] == nil { best[r.fuel] = r }
        return best
    }

    private func groups(_ ups: [FuelUp]) -> [TKStationGroup] {
        var m: [String: TKStationGroup] = [:]
        var order: [String] = []
        for f in ups {
            guard let lat = f.station.lat, let lng = f.station.lng else { continue }
            let k = TK.stationKey(f.station)
            if m[k] == nil {
                m[k] = TKStationGroup(key: k, name: f.station.name, address: f.station.address, lat: lat, lng: lng, ups: [])
                order.append(k)
            }
            m[k]!.ups.append(f)
        }
        return order.compactMap { m[$0] }
    }

    /// Prices only compare within one fuel (E10 vs. Diesel would be meaningless).
    private func priceRows(_ stations: [TKStationGroup]) -> [TKPriceRow] {
        var rows: [TKPriceRow] = []
        for g in stations {
            var byFuel: [FuelType: [FuelUp]] = [:]
            for f in g.ups where Self.perLiter(f) != nil { byFuel[TK.fuelOf(project, f), default: []].append(f) }
            for (fuel, list) in byFuel {
                let liters = list.reduce(0) { $0 + ($1.liters ?? 0) }
                rows.append(TKPriceRow(station: g, fuel: fuel, count: list.count, avg: list.reduce(0) { $0 + ($1.amount ?? 0) } / liters))
            }
        }
        return rows.sorted { $0.fuel.rawValue != $1.fuel.rawValue ? $0.fuel.rawValue < $1.fuel.rawValue : $0.avg < $1.avg }
    }

    private func byVehicle(_ g: TKStationGroup) -> [(vehicle: String?, ups: [FuelUp])] {
        var m: [String: [FuelUp]] = [:]
        for f in g.ups { m[f.vehicle ?? "", default: []].append(f) }
        return m.map { (vehicle: $0.key.isEmpty ? nil : $0.key, ups: $0.value) }.sorted { $0.ups.count > $1.ups.count }
    }

    private func slices(_ g: TKStationGroup) -> [(color: Color, from: Double, to: Double)] {
        var acc = 0
        let total = max(1, g.ups.count)
        return byVehicle(g).map { e in
            let from = Double(acc) / Double(total)
            acc += e.ups.count
            return (TK.vehicleColor(project, e.vehicle), from, Double(acc) / Double(total))
        }
    }

    @ViewBuilder
    private func popup(_ g: TKStationGroup, best: Bool, prices: [TKPriceRow]) -> some View {
        let avg = prices.filter { $0.station.key == g.key }
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(g.name).font(.subheadline.weight(.bold))
                if best { Text("★ günstigste").font(.caption.weight(.bold)).foregroundStyle(Theme.yellow) }
                Spacer()
                Button { picked = nil } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted) }.buttonStyle(.plain)
            }
            if !g.address.isEmpty { Text(g.address).font(.caption).foregroundStyle(Theme.muted) }
            if !avg.isEmpty {
                Text(String(localized: "Ø hier: \(avg.map { "\(TK.shortLabel($0.fuel)) \(TK.price($0.avg))" }.joined(separator: " · "))")).font(.caption).foregroundStyle(Theme.muted)
            }
            ForEach(byVehicle(g), id: \.vehicle) { e in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Circle().fill(TK.vehicleColor(project, e.vehicle)).frame(width: 8, height: 8)
                        Text(vname(e.vehicle)).font(.caption.weight(.bold))
                        Text("· \(e.ups.count)× getankt").font(.caption).foregroundStyle(Theme.muted)
                    }
                    ForEach(e.ups.sorted { $0.date > $1.date }.prefix(6), id: \.id) { f in
                        HStack {
                            Text(Fmt.date(f.date))
                            Text(f.liters.map { "\(TK.num($0)) l" } ?? "").foregroundStyle(Theme.muted)
                            Spacer()
                            Text(f.amount.map { Fmt.money($0) } ?? "–")
                            Text(Self.perLiter(f).map(TK.price) ?? "").foregroundStyle(Theme.muted).frame(minWidth: 76, alignment: .trailing)
                        }
                        .font(.caption.monospacedDigit())
                        .contentShape(.rect)
                        .onTapGesture { onFix(f) }
                    }
                }
            }
        }
        .padding(12)
        .background(Theme.surface2, in: .rect(cornerRadius: 12))
    }
}

/// One station on the map: pie of vehicles, size by number of fill-ups, ring for the cheapest.
private struct TKPin: View {
    let slices: [(color: Color, from: Double, to: Double)]
    let count: Int
    let best: Bool
    let selected: Bool

    var body: some View {
        let size = (14 + 6 * Double(count).squareRoot()).rounded()
        ZStack {
            ForEach(Array(slices.enumerated()), id: \.offset) { _, s in
                Circle()
                    .trim(from: s.from, to: s.to)
                    .stroke(s.color, lineWidth: size / 2)
                    .frame(width: size / 2, height: size / 2)
                    .rotationEffect(.degrees(-90))
            }
        }
        .frame(width: size, height: size)
        .overlay(Circle().stroke(best ? Theme.yellow : Theme.bg.opacity(0.9), lineWidth: best ? 3 : 1.5))
        .overlay(Circle().stroke(Theme.text, lineWidth: selected ? 2 : 0).padding(-3))
        .shadow(color: .black.opacity(0.4), radius: 3, y: 1)
        .contentShape(.circle)
    }
}

// ============================================================================
// Dialoge
// ============================================================================

private struct TKCardSheet: View {
    let project: Project
    let isNew: Bool
    let onSave: (FuelCard) -> Void
    let onDelete: (FuelCard) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var c: FuelCard
    @State private var limit: Double?
    @State private var owners: [TKOption] = []
    @State private var accounts: TKAccounts?
    @State private var confirmDelete = false

    init(project: Project, initial: FuelCard, isNew: Bool, onSave: @escaping (FuelCard) -> Void, onDelete: @escaping (FuelCard) -> Void) {
        self.project = project
        self.isNew = isNew
        self.onSave = onSave
        self.onDelete = onDelete
        _c = State(initialValue: initial)
        _limit = State(initialValue: initial.limit > 0 ? initial.limit : nil)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name – z. B. Hoyer Card", text: $c.name)
                    TextField("Name auf dem Kontoauszug – z. B. Hoyer", text: $c.provider)
                }
                Section {
                    TKNumberField(title: "Limit pro Monat (optional)", value: $limit, placeholder: String(localized: "kein"), suffix: "€")
                    Stepper(value: $c.debitDay, in: 1...31, step: 1) {
                        HStack {
                            Text("Abbuchung am")
                            Spacer()
                            Text("\(Int(c.debitDay)). des Folgemonats").monospacedDigit().foregroundStyle(Theme.muted)
                        }
                    }
                } footer: {
                    Text("Alles vom 1. bis zum Monatsletzten wird zusammen am \(Int(c.debitDay)). des Folgemonats abgebucht – so steht es auch im Plan und im Kontoabgleich.")
                }
                Section {
                    Picker("Wer zahlt", selection: $c.owner) {
                        ForEach(owners) { Text($0.label).tag($0.value) }
                        if !owners.contains(where: { $0.value == c.owner }) { Text(c.owner).tag(c.owner) }
                    }
                    if let a = accounts, a.further > 0 || c.account != nil {
                        Picker("Abgebucht von", selection: Binding(get: { c.account.flatMap { $0 == a.main ? nil : $0 } ?? "" }, set: { c.account = $0.isEmpty ? nil : $0 })) {
                            Text("Hauptkonto (\(a.mainName))").tag("")
                            ForEach(a.options.filter { $0.value != a.main }) { Text($0.label).tag($0.value) }
                        }
                    }
                    Picker("Standard-Fahrzeug", selection: Binding(get: { c.defaultVehicle ?? "" }, set: { c.defaultVehicle = $0.isEmpty ? nil : $0 })) {
                        Text("–").tag("")
                        ForEach(project.vehicles, id: \.id) { Text($0.name).tag($0.id) }
                    }
                }
                Section("Notiz") {
                    TextField("optional", text: $c.note, axis: .vertical)
                }
                if !isNew {
                    Section {
                        Button("Tankkarte löschen", role: .destructive) { confirmDelete = true }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(isNew ? String(localized: "Tankkarte anlegen") : String(localized: "Tankkarte bearbeiten"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isNew ? "Anlegen" : "Speichern") {
                        var x = c
                        x.name = x.name.trimmingCharacters(in: .whitespaces)
                        x.limit = max(0, limit ?? 0)
                        onSave(x)
                        dismiss()
                    }
                    .disabled(c.name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .task { owners = (try? await Engine.shared.call("util.ownerOptions", [project])) ?? [] }
            .task(id: c.owner) { accounts = await TKAccounts.load(project, owner: c.owner) }
            .alert(deleteText, isPresented: $confirmDelete) {
                Button("Abbrechen", role: .cancel) {}
                Button("Löschen", role: .destructive) {
                    onDelete(c)
                    dismiss()
                }
            }
        }
    }

    private var deleteText: String {
        let n = project.fuelUps.filter { $0.card == c.id }.count
        return n > 0 ? String(localized: "„\(c.name)“ löschen? Die \(n) Tankvorgänge werden mit gelöscht.") : String(localized: "„\(c.name)“ löschen?")
    }
}

private struct TKOption: Decodable, Identifiable, Sendable {
    let value: String
    let label: String
    var id: String { value }
}

/// Account choice for a card (util.furtherAccounts / accountOf / accountName / accountOptions).
private struct TKAccounts {
    var further = 0
    var main = ""
    var mainName = ""
    var options: [TKOption] = []

    static func load(_ p: Project, owner: String) async -> TKAccounts {
        let e = Engine.shared
        var a = TKAccounts()
        let further: [JSON] = (try? await e.call("util.furtherAccounts", [p])) ?? []
        a.further = further.count
        a.main = (try? await e.call("util.accountOf", [p, owner, JSON.null])) ?? owner
        a.mainName = (try? await e.call("util.accountName", [p, a.main])) ?? a.main
        a.options = (try? await e.call("util.accountOptions", [p])) ?? []
        return a
    }
}

private struct TKVehicleSheet: View {
    let isNew: Bool
    let onSave: (Vehicle) -> Void
    let onDelete: (Vehicle) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var v: Vehicle
    @State private var confirmDelete = false

    init(initial: Vehicle, isNew: Bool, onSave: @escaping (Vehicle) -> Void, onDelete: @escaping (Vehicle) -> Void) {
        self.isNew = isNew
        self.onSave = onSave
        self.onDelete = onDelete
        _v = State(initialValue: initial)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name – z. B. Golf", text: $v.name)
                    TextField("Kennzeichen (optional)", text: $v.plate).textInputAutocapitalization(.characters)
                }
                Section {
                    Picker("Kraftstoff", selection: $v.fuel) {
                        ForEach(TK.fuels, id: \.0) { Text($0.1).tag($0.0) }
                    }
                } footer: {
                    Text("Der Kraftstoff bestimmt, welcher Preis beim Tanken vorgeschlagen wird.")
                }
                if !isNew {
                    Section {
                        Button("Fahrzeug löschen", role: .destructive) { confirmDelete = true }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(isNew ? String(localized: "Fahrzeug anlegen") : String(localized: "Fahrzeug bearbeiten"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isNew ? "Anlegen" : "Speichern") {
                        var x = v
                        x.name = x.name.trimmingCharacters(in: .whitespaces)
                        onSave(x)
                        dismiss()
                    }
                    .disabled(v.name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .alert("„\(v.name)“ löschen? Tankvorgänge bleiben erhalten.", isPresented: $confirmDelete) {
                Button("Abbrechen", role: .cancel) {}
                Button("Löschen", role: .destructive) {
                    onDelete(v)
                    dismiss()
                }
            }
        }
    }
}

/// Record or edit a fill-up paid with a fuel card (web FuelUpDialog).
private struct TKFuelUpSheet: View {
    let project: Project
    let isNew: Bool
    let api: API
    let planId: String
    let canSearch: Bool
    let receipts: Bool
    let onSave: (FuelUp) -> Void
    let onDelete: (FuelUp) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var f: FuelUp
    @State private var stations: [TKStationInfo]?
    @State private var searching = false
    @State private var msg: String?
    @State private var query = ""
    @State private var hits: [TKStationInfo]?
    @State private var finding = false
    @State private var reading = false
    @State private var photo: PhotosPickerItem?
    @State private var scanning = false
    @State private var importing = false
    @State private var confirmDelete = false

    init(project: Project, initial: FuelUp, isNew: Bool, api: API, planId: String, canSearch: Bool, receipts: Bool,
         onSave: @escaping (FuelUp) -> Void, onDelete: @escaping (FuelUp) -> Void) {
        self.project = project
        self.isNew = isNew
        self.api = api
        self.planId = planId
        self.canSearch = canSearch
        self.receipts = receipts
        self.onSave = onSave
        self.onDelete = onDelete
        _f = State(initialValue: initial)
    }

    private var vehicle: Vehicle? { project.vehicles.first { $0.id == f.vehicle } }
    private var fuel: FuelType? { f.fuel ?? vehicle?.fuel }
    private var shown: [TKStationInfo]? { hits ?? stations }
    private var picked: TKStationInfo? { stations?.first { !$0.id.isEmpty && $0.id == f.station.id } }
    private var currentPrice: Double? { picked?.price(fuel) }
    private var suggestion: Double? {
        guard let p = currentPrice, let l = f.liters, l > 0 else { return nil }
        return (p * l * 100).rounded() / 100
    }
    private var valid: Bool { !f.card.isEmpty && ((f.amount ?? 0) > 0 || (f.liters ?? 0) > 0) }
    private var canScan: Bool { Paperless.canScan }

    /// Last reading of this vehicle before this fill-up (hint and plausibility check).
    private var lastKm: Double? {
        project.fuelUps
            .filter { $0.id != f.id && $0.vehicle != nil && $0.vehicle == f.vehicle && $0.odometer != nil && "\($0.date) \($0.time)" <= "\(f.date) \(f.time)" }
            .compactMap(\.odometer).max()
    }

    var body: some View {
        NavigationStack {
            Form {
                if project.fuelCards.count > 1 || project.vehicles.count > 1 {
                    Section {
                        if project.fuelCards.count > 1 {
                            Picker("Karte", selection: Binding(get: { f.card }, set: { id in
                                f.card = id
                                if let d = project.fuelCards.first(where: { $0.id == id })?.defaultVehicle { f.vehicle = d }
                            })) {
                                ForEach(project.fuelCards, id: \.id) { Text($0.name).tag($0.id) }
                            }
                        }
                        if project.vehicles.count > 1 {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 8) {
                                    ForEach(project.vehicles, id: \.id) { v in
                                        TKChip(label: v.name, active: f.vehicle == v.id, color: TK.vehicleColor(project, v.id)) {
                                            f.vehicle = v.id
                                            f.fuel = v.fuel
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Section {
                    Picker("Kraftstoff", selection: Binding(get: { fuel ?? .other }, set: { f.fuel = $0 })) {
                        ForEach(TK.shortFuels, id: \.0) { Text($0.1).tag($0.0) }
                    }
                    .pickerStyle(.segmented)
                }

                stationSection

                Section {
                    TKNumberField(title: "Betrag", value: $f.amount, placeholder: String(localized: "laut Kasse"), suffix: "€")
                    TKNumberField(title: "Liter (optional)", value: $f.liters, placeholder: "0", suffix: "l", digits: 2)
                } footer: {
                    if let s = suggestion, (f.amount ?? 0) <= 0, let p = currentPrice {
                        HStack(spacing: 4) {
                            Text("≈ \(Fmt.money(s)) bei aktuell \(TK.num(p, min: 3)) €/l")
                            Button("übernehmen") { f.amount = s }.font(.footnote.weight(.semibold))
                        }
                    } else if (f.amount ?? 0) <= 0, (f.liters ?? 0) > 0 {
                        Text("Ohne Betrag gespeichert – du kannst ihn später ergänzen.")
                    }
                }

                Section {
                    TKNumberField(title: "Kilometerstand", value: $f.odometer, placeholder: lastKm.map { String(localized: "zuletzt \(TK.num($0, max: 0)) km") } ?? String(localized: "z. B. 123456"), suffix: "km", digits: 0, integer: true)
                } footer: {
                    if let o = f.odometer, let last = lastKm, o < last {
                        Text("Kleiner als der letzte Stand (\(TK.num(last, max: 0)) km) – Tippfehler?").foregroundStyle(Theme.warn)
                    } else {
                        Text("Optional, für den Verbrauch.")
                    }
                }

                Section {
                    DatePicker("Datum", selection: TK.dateBinding($f.date), displayedComponents: .date)
                    DatePicker("Uhrzeit", selection: TK.timeBinding($f.time), displayedComponents: .hourAndMinute)
                }

                if receipts { receiptSection }

                DocumentsSection(documents: $f.documents, suggest: f.station.name.isEmpty ? String(localized: "Tankbeleg") : String(localized: "Tankbeleg \(f.station.name)"), header: String(localized: "Belege"))

                if let msg {
                    Section { Text(msg).font(.footnote).foregroundStyle(Theme.muted) }
                }

                if !isNew {
                    Section {
                        Button("Tankvorgang löschen", role: .destructive) { confirmDelete = true }
                    } footer: {
                        Text("Gebucht auf die Abrechnung \(String(Fmt.date(f.date).dropFirst(3))).")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(isNew ? String(localized: "Getankt") : String(localized: "Tankvorgang bearbeiten"))
            .paperlessPreload()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Speichern") {
                        onSave(f)
                        dismiss()
                    }
                    .disabled(!valid)
                }
            }
            .task(id: query) { await runSearch() }
            .onChange(of: photo) { _, item in
                guard let item else { return }
                Task {
                    defer { photo = nil }
                    guard let data = try? await item.loadTransferable(type: Data.self) else {
                        msg = String(localized: "Foto konnte nicht geladen werden.")
                        return
                    }
                    await readSlip(Paperless.jpeg(data) ?? data, mime: "image/jpeg", name: "lieferschein.jpg")
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf, .image]) { result in
                guard case .success(let url) = result else { return }
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                guard let data = try? Data(contentsOf: url) else {
                    msg = String(localized: "Datei konnte nicht gelesen werden.")
                    return
                }
                let isPDF = url.pathExtension.lowercased() == "pdf"
                Task {
                    if isPDF {
                        await readSlip(data, mime: "application/pdf", name: url.lastPathComponent)
                    } else {
                        await readSlip(Paperless.jpeg(data) ?? data, mime: "image/jpeg", name: "lieferschein.jpg")
                    }
                }
            }
            #if os(iOS)
            .fullScreenCover(isPresented: $scanning) {
                DocumentScanner { pages in
                    scanning = false
                    if let image = pages.first, let data = Paperless.jpeg(image) {
                        Task { await readSlip(data, mime: "image/jpeg", name: "lieferschein.jpg") }
                    }
                }
                .ignoresSafeArea()
            }
            #endif
            .alert("Tankvorgang löschen?", isPresented: $confirmDelete) {
                Button("Abbrechen", role: .cancel) {}
                Button("Löschen", role: .destructive) {
                    onDelete(f)
                    dismiss()
                }
            }
        }
    }

    // ---------- station ----------

    @ViewBuilder
    private var stationSection: some View {
        Section {
            if !f.station.name.isEmpty {
                TextField("Name der Tankstelle", text: Binding(get: { f.station.name }, set: { v in
                    f.station.name = v
                    f.station.id = ""
                    f.station.lat = nil
                    f.station.lng = nil
                }))
                TextField("Adresse (für die Karte)", text: Binding(get: { f.station.address }, set: { v in
                    f.station.address = v
                    f.station.id = ""
                    f.station.lat = nil
                    f.station.lng = nil
                }))
                HStack {
                    Label(f.station.lat != nil ? String(localized: "auf der Karte") : String(localized: "Ort wird über die Adresse gesucht"), systemImage: f.station.lat != nil ? "mappin.circle.fill" : "mappin.slash")
                        .font(.caption).foregroundStyle(Theme.muted)
                    Spacer()
                    Button("andere Tankstelle") {
                        f.station = Station(address: "", geo: nil, id: "", lat: nil, lng: nil, name: "")
                    }
                    .font(.caption.weight(.semibold)).buttonStyle(.borderless)
                }
            } else {
                let recent = TK.recentStations(project)
                if canSearch || !recent.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            if canSearch {
                                if TKLocation.configured {
                                    TKChip(label: searching ? String(localized: "suche …") : String(localized: "In der Nähe"), active: false, color: nil) { Task { await searchNear() } }
                                        .disabled(searching)
                                }
                            }
                            ForEach(recent, id: \.self) { s in
                                TKChip(label: s.name, active: false) { f.station = s }
                            }
                        }
                    }
                }
                TextField(canSearch ? String(localized: "Suchen: Name und Ort, z. B. „Q1 Leipzig“") : String(localized: "Name der Tankstelle"), text: $query)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                if finding { HStack { ProgressView(); Text("suche …").font(.caption).foregroundStyle(Theme.muted) } }
                let q = query.trimmingCharacters(in: .whitespaces)
                if q.count >= 2 && !finding {
                    Button("„\(q)“ ohne Suche übernehmen") { f.station = TK.splitStation(query) }
                        .font(.footnote)
                }
                if let shown, !shown.isEmpty {
                    ForEach(shown, id: \.id) { s in
                        Button { f.station = TK.toStation(s) } label: { stationRow(s) }
                            .buttonStyle(.plain)
                    }
                }
            }
        } header: {
            Text("Tankstelle")
        }
    }

    private func stationRow(_ s: TKStationInfo) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(s.label).font(.subheadline.weight(.semibold))
                Text(s.address + (hits != nil ? "" : " · \(TK.num(s.dist)) km\(s.isOpen ? "" : " · " + String(localized: "geschlossen"))")).font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 4)
            if let p = s.price(fuel) {
                Text("\(TK.num(p, min: 3)) €").font(.subheadline.monospacedDigit())
            } else if fuel == nil {
                Text([s.e10.map { "E10 \(TK.num($0, min: 3))" }, s.e5.map { "E5 \(TK.num($0, min: 3))" }, s.diesel.map { "Diesel \(TK.num($0, min: 3))" }].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
            }
        }
        .contentShape(.rect)
    }

    /// Search by name and place (past fill-ups away from home), debounced.
    private func runSearch() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard canSearch, q.count >= 3 else {
            hits = nil
            return
        }
        try? await Task.sleep(for: .milliseconds(600))
        if Task.isCancelled { return }
        finding = true
        defer { finding = false }
        let r = (try? await TK.search(api, q)) ?? []
        if !Task.isCancelled { hits = r }
    }

    @discardableResult
    private func searchNear() async -> [TKStationInfo] {
        searching = true
        msg = nil
        defer { searching = false }
        do {
            let pos = try await TKLocation.current()
            let list = try await TK.nearby(api, lat: pos.lat, lng: pos.lng)
            stations = list
            if list.isEmpty { msg = String(localized: "Keine Tankstelle im Umkreis von 5 km gefunden.") }
            return list
        } catch {
            msg = error.localizedDescription
            return []
        }
    }

    // ---------- delivery note ----------

    @ViewBuilder
    private var receiptSection: some View {
        let docs = f.documents?.count ?? 0
        Section {
            if reading {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Taler liest den Lieferschein …").foregroundStyle(Theme.muted)
                }
            } else {
                PhotosPicker(selection: $photo, matching: .images) {
                    Label("Foto auswählen", systemImage: "photo")
                }
                if canScan {
                    Button { scanning = true } label: { Label("Lieferschein scannen", systemImage: "doc.viewfinder") }
                }
                Button { importing = true } label: { Label("PDF oder Datei", systemImage: "doc") }
            }
        } header: {
            Text(docs > 0 ? String(localized: "Lieferschein verknüpft – anderen auslesen") : String(localized: "Lieferschein auslesen (PDF/Foto)"))
        }
    }

    private func readSlip(_ data: Data, mime: String, name: String) async {
        reading = true
        msg = nil
        defer { reading = false }
        do {
            let fname = name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+="))) ?? "lieferschein.jpg"
            let raw = try await api.data("/api/plans/\(planId)/receipt?filename=\(fname)&categories=&kind=fuel", method: "POST", rawBody: data, contentType: mime)
            let r = try JSONDecoder().decode(JSON.self, from: raw)
            let v = r["values"] ?? .null
            if let l = v["liters"]?.number, l > 0 { f.liters = l }
            if let a = v["amount"]?.number, a > 0 { f.amount = a }
            if let o = v["odometer"]?.number, o > 0 { f.odometer = o.rounded() }
            if let d = v["date"]?.string, d.wholeMatch(of: /\d{4}-\d{2}-\d{2}/) != nil { f.date = d }
            if let t = v["time"]?.string, t.prefixMatch(of: /\d{1,2}:\d{2}/) != nil {
                let padded = t.count < 5 || t.firstIndex(of: ":") == t.index(after: t.startIndex) ? "0" + t : t
                f.time = String(padded.prefix(5))
            }
            if let p = v["product"]?.string, let read = Self.fuelFromProduct(p) { f.fuel = read }
            if let doc = r["doc"], let id = doc["id"]?.number {
                var docs = f.documents ?? [:]
                let title = doc["title"]?.string ?? ""
                docs[String(Int(id))] = DocRef(added: todayISO(), title: title.isEmpty ? "Lieferschein" : title)
                f.documents = docs
            }
            let sname = v["station"]?.string ?? ""
            let address = v["address"]?.string ?? ""
            if !sname.isEmpty || !address.isEmpty {
                // Find it nearby to get the current price (only if location was allowed before).
                var list = stations ?? []
                if stations == nil && canSearch && TKLocation.allowed { list = await searchNear() }
                f.station = TK.matchStation(sname, address, list).map(TK.toStation) ?? Station(address: address, geo: nil, id: "", lat: nil, lng: nil, name: sname)
            }
            let warnings = r["warnings"]?.array.compactMap(\.string) ?? []
            msg = warnings.isEmpty ? String(localized: "Lieferschein gelesen – bitte prüfen.") : warnings.joined(separator: " ")
        } catch {
            msg = String(localized: "Lieferschein: \(error.localizedDescription)")
        }
    }

    /// "Super E10", "SuperPlus", "Diesel", … from a delivery note.
    private static func fuelFromProduct(_ product: String) -> FuelType? {
        let p = product.lowercased()
        if p.contains("diesel") { return .diesel }
        if p.contains(/e\s*10/) { return .e10 }
        if p.contains(/super|e\s*5|benzin|plus|95|98/) { return .e5 }
        return p.trimmingCharacters(in: .whitespaces).isEmpty ? nil : .other
    }
}
