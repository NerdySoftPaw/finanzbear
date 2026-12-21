import AppIntents
import SwiftUI
import WidgetKit

// finanzbear widgets (iOS home + lock screen, macOS desktop / notification center).
// Data: WidgetSnapshot from the App Group, written by the app – no network here.
// Amounts are privacySensitive: redacted while the device is locked.

@main
struct FinanzbearWidgets: WidgetBundle {
    var body: some Widget {
        AvailableWidget()
        RecentWidget()
        UpcomingWidget()
        PlanWidget()
    }
}

// ---------- timeline ----------

struct SnapshotEntry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot?
}

struct SnapshotProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: .now, snapshot: .preview) }
    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
        completion(SnapshotEntry(date: .now, snapshot: context.isPreview ? (WidgetSnapshot.load() ?? .preview) : WidgetSnapshot.load()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        // The app reloads the widgets after every change; the refresh only updates "Stand vor …".
        completion(Timeline(entries: [SnapshotEntry(date: .now, snapshot: WidgetSnapshot.load())], policy: .after(.now.addingTimeInterval(3600))))
    }
}

// ---------- shared pieces ----------

private func signed(_ v: Double) -> String { v < 0 ? "−\(Fmt.money(-v))" : Fmt.money(v) }

private struct Eyebrow: View {
    var text: String
    var body: some View {
        Text(text.uppercased()).font(.caption2.weight(.bold)).tracking(0.8).foregroundStyle(Theme.accent).lineLimit(1)
    }
}

private struct Amount: View {
    var value: Double
    var font: Font
    var colored = false
    var body: some View {
        Text(signed(value))
            .font(font.monospacedDigit())
            .foregroundStyle(colored ? (value < 0 ? Theme.neg : Theme.pos) : (value < 0 ? Theme.neg : Theme.text))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .privacySensitive()
    }
}

private struct Empty: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Eyebrow(text: "finanzbear")
            Spacer(minLength: 0)
            Text("App öffnen, um das Widget zu füllen.").font(.footnote).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct DayTile: View {
    var iso: String
    var now = false
    var body: some View {
        VStack(spacing: 0) {
            if now {
                Text("jetzt").font(.caption2.weight(.heavy)).foregroundStyle(Theme.accent)
            } else {
                Text(String(iso.dropFirst(8).prefix(2))).font(.footnote.weight(.heavy))
                Text(Self.month(iso)).font(.system(size: 8, weight: .bold)).foregroundStyle(Theme.muted)
            }
        }
        .frame(width: 32, height: 32)
        .background(Theme.surface2, in: .rect(cornerRadius: 8))
    }
    /// Short month name in the device's language ("MÄR", "MAR").
    static func month(_ iso: String) -> String {
        let m = Int(iso.dropFirst(5).prefix(2)) ?? 1
        let f = DateFormatter()
        f.locale = .current
        let names = f.shortStandaloneMonthSymbols ?? []
        guard names.count == 12 else { return "\(m)" }
        return names[max(0, min(11, m - 1))].replacingOccurrences(of: ".", with: "").uppercased(with: .current)
    }
}

private extension View {
    func widgetBackground() -> some View {
        containerBackground(for: .widget) {
            LinearGradient(colors: [Theme.surface, Theme.bg], startPoint: .top, endPoint: .bottom)
        }
    }
}

// ---------- Jetzt verfügbar ----------

struct AvailableWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "available", provider: SnapshotProvider()) { e in
            AvailableView(s: e.snapshot).widgetBackground()
        }
        .configurationDisplayName("Jetzt verfügbar")
        .description("Was wirklich auf den Girokonten ist – PayPal und Kreditkarten extra.")
        .supportedFamilies(Self.families)
    }

    static var families: [WidgetFamily] {
        #if os(iOS)
        [.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline]
        #else
        [.systemSmall, .systemMedium]
        #endif
    }
}

struct AvailableView: View {
    @Environment(\.widgetFamily) private var family
    var s: WidgetSnapshot?

    var body: some View {
        if let s {
            switch family {
            #if os(iOS)
            case .accessoryInline:
                Text("Verfügbar \(signed(s.available))").privacySensitive()
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: 0) {
                        Image(systemName: "eurosign.circle").font(.caption)
                        Text(Self.short(s.available)).font(.caption.weight(.bold).monospacedDigit()).minimumScaleFactor(0.5).privacySensitive()
                    }
                    .widgetAccentable()
                }
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text("Jetzt verfügbar").font(.caption2.weight(.semibold)).widgetAccentable()
                    Text(signed(s.available)).font(.headline.monospacedDigit()).minimumScaleFactor(0.6).privacySensitive()
                    Text("Girokonten").font(.caption2).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            #endif
            case .systemMedium:
                HStack(alignment: .top, spacing: 14) {
                    total(s).frame(maxWidth: .infinity, alignment: .leading)
                    VStack(spacing: 5) {
                        ForEach(Array(s.accounts.prefix(5).enumerated()), id: \.offset) { _, a in
                            HStack(spacing: 6) {
                                Text(a.name).font(.caption2).foregroundStyle(a.separate ? Theme.muted : Theme.text).lineLimit(1)
                                Spacer(minLength: 4)
                                if let b = a.balance { Amount(value: b, font: .caption2.weight(.semibold)) } else { Text("–").font(.caption2) }
                            }
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            default:
                total(s)
            }
        } else {
            Empty()
        }
    }

    private func total(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Eyebrow(text: String(localized: "Jetzt verfügbar"))
            Spacer(minLength: 0)
            Amount(value: s.available, font: .system(size: 28, weight: .heavy))
            Text(s.withOverdraft != nil ? String(localized: "ohne Dispo") : (s.complete ? String(localized: "Girokonten") : String(localized: "Girokonten · Stand fehlt"))).font(.caption2).foregroundStyle(Theme.muted)
            if let w = s.withOverdraft {
                Text("mit Dispo \(signed(w))").font(.caption2).foregroundStyle(Theme.muted).lineLimit(1).privacySensitive()
            }
            Text("aktualisiert \(s.updated, style: .relative)").font(.system(size: 9)).foregroundStyle(Theme.faint).lineLimit(1)
        }
    }

    /// 6.154,67 → "6,2k" for the small circle (decimal separator of the device region).
    static func short(_ v: Double) -> String {
        abs(v) >= 1000
            ? (v < 0 ? "−" : "") + (abs(v) / 1000).formatted(.number.precision(.fractionLength(1)).grouping(.never)) + "k"
            : String(format: "%.0f", v)
    }
}

// ---------- Letzte Buchungen ----------

struct RecentWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "recent", provider: SnapshotProvider()) { e in
            RecentView(s: e.snapshot).widgetBackground()
        }
        .configurationDisplayName("Letzte Buchungen")
        .description("Die neuesten Buchungen des Haushalts.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct RecentView: View {
    @Environment(\.widgetFamily) private var family
    var s: WidgetSnapshot?

    var body: some View {
        if let s {
            let n = family == .systemLarge ? 6 : 3
            VStack(alignment: .leading, spacing: 8) {
                Eyebrow(text: String(localized: "Letzte Buchungen"))
                if s.recent.isEmpty {
                    Text("Noch keine Buchungen.").font(.footnote).foregroundStyle(Theme.muted)
                }
                ForEach(Array(s.recent.prefix(n).enumerated()), id: \.offset) { _, b in
                    HStack(spacing: 10) {
                        DayTile(iso: b.date)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(b.name).font(.caption.weight(.semibold)).lineLimit(1)
                            Text(b.sub).font(.caption2).foregroundStyle(Theme.muted).lineLimit(1)
                        }
                        Spacer(minLength: 4)
                        Text(b.amount < 0 ? "−\(Fmt.money(-b.amount))" : "+\(Fmt.money(b.amount))")
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .foregroundStyle(b.amount < 0 ? Theme.text : Theme.pos)
                            .privacySensitive()
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Empty()
        }
    }
}

// ---------- Demnächst fällig ----------

struct UpcomingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "upcoming", provider: SnapshotProvider()) { e in
            UpcomingView(s: e.snapshot).widgetBackground()
        }
        .configurationDisplayName("Demnächst fällig")
        .description("Abbuchungen und Überweisungen der nächsten 14 Tage.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct UpcomingView: View {
    @Environment(\.widgetFamily) private var family
    var s: WidgetSnapshot?

    var body: some View {
        if let s {
            let n = family == .systemLarge ? 6 : 3
            VStack(alignment: .leading, spacing: 8) {
                Eyebrow(text: String(localized: "Demnächst · 14 Tage"))
                if s.upcoming.isEmpty {
                    Text("Nichts fällig – alles ruhig.").font(.footnote).foregroundStyle(Theme.muted)
                }
                ForEach(Array(s.upcoming.prefix(n).enumerated()), id: \.offset) { _, d in
                    HStack(spacing: 10) {
                        DayTile(iso: d.date, now: d.now)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(d.title).font(.caption.weight(.semibold)).lineLimit(1)
                            Text(d.body).font(.caption2).foregroundStyle(Theme.muted).lineLimit(1).privacySensitive()
                        }
                        Spacer(minLength: 0)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Empty()
        }
    }
}

// ---------- Monatsplan (configurable: person / joint / household) ----------

struct PlanChoice: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Ansicht"
    static let defaultQuery = PlanChoiceQuery()
    var id: String
    var label: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(label)") }
}

struct PlanChoiceQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [PlanChoice] {
        try await suggestedEntities().filter { identifiers.contains($0.id) }
    }
    func suggestedEntities() async throws -> [PlanChoice] {
        (WidgetSnapshot.load()?.plans ?? []).map { PlanChoice(id: $0.id, label: $0.label) }
    }
    func defaultResult() async -> PlanChoice? {
        let plans = WidgetSnapshot.load()?.plans ?? []
        return (plans.first { $0.mine } ?? plans.first).map { PlanChoice(id: $0.id, label: $0.label) }
    }
}

struct PlanWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Monatsplan"
    static let description = IntentDescription("Frei verfügbar laut Plan – für dich, das Gemeinschaftskonto oder den Haushalt.")
    @Parameter(title: "Ansicht") var view: PlanChoice?
}

struct PlanEntry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot?
    var view: String?
}

struct PlanProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> PlanEntry { PlanEntry(date: .now, snapshot: .preview, view: nil) }
    func snapshot(for configuration: PlanWidgetIntent, in context: Context) async -> PlanEntry {
        PlanEntry(date: .now, snapshot: WidgetSnapshot.load() ?? (context.isPreview ? .preview : nil), view: configuration.view?.id)
    }
    func timeline(for configuration: PlanWidgetIntent, in context: Context) async -> Timeline<PlanEntry> {
        Timeline(entries: [PlanEntry(date: .now, snapshot: WidgetSnapshot.load(), view: configuration.view?.id)], policy: .after(.now.addingTimeInterval(3600)))
    }
}

struct PlanWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "plan", intent: PlanWidgetIntent.self, provider: PlanProvider()) { e in
            PlanView(e: e).widgetBackground()
        }
        .configurationDisplayName("Monatsplan")
        .description("Frei verfügbar laut Plan diesen Monat.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct PlanView: View {
    var e: PlanEntry

    var body: some View {
        if let s = e.snapshot, let p = s.plans.first(where: { $0.id == e.view }) ?? s.plans.first(where: \.mine) ?? s.plans.first {
            VStack(alignment: .leading, spacing: 4) {
                Eyebrow(text: p.eyebrow)
                Spacer(minLength: 0)
                Amount(value: p.value, font: .system(size: 28, weight: .heavy), colored: true)
                Text(p.sub).font(.caption2).foregroundStyle(Theme.muted).lineLimit(2)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        } else {
            Empty()
        }
    }
}

// ---------- preview data (widget gallery) ----------

extension WidgetSnapshot {
    static let preview = WidgetSnapshot(
        updated: .now, planName: String(localized: "Haushalt"), available: 6154.67, complete: true, withOverdraft: nil,
        accounts: [
            .init(name: String(localized: "Girokonto Anna"), sub: String(localized: "Stand heute"), balance: 1785.22, separate: false),
            .init(name: String(localized: "Girokonto Ben"), sub: String(localized: "Stand heute"), balance: 947.90, separate: false),
            .init(name: String(localized: "Gemeinschaftskonto"), sub: String(localized: "Stand heute"), balance: 3421.55, separate: false),
            .init(name: "PayPal", sub: String(localized: "Stand heute"), balance: 42.30, separate: true),
            .init(name: "Visa", sub: String(localized: "Limit \(Fmt.money(2500))"), balance: -516.19, separate: true),
        ],
        recent: [
            .init(date: "2026-12-14", name: String(localized: "Bäckerei Müller"), sub: String(localized: "Girokonto Ben"), amount: -12.5),
            .init(date: "2026-12-14", name: "REWE Markt", sub: String(localized: "Girokonto Anna"), amount: -54.9),
            .init(date: "2026-12-13", name: String(localized: "Stadtwerke"), sub: String(localized: "Gemeinschaftskonto"), amount: -89),
        ],
        upcoming: [.init(date: "2026-12-20", title: String(localized: "Kreditrate Autokredit"), body: String(localized: "\(Fmt.money(300)) · Gemeinsam"), now: false)],
        plans: [.init(id: "all", label: String(localized: "Haushalt"), eyebrow: String(localized: "Frei verfügbar · Haushalt"), value: 2805.0, sub: String(localized: "von \(Fmt.money(5200)) Einkommen"), mine: false)])
}
