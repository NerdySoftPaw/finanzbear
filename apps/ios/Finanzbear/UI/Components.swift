import SwiftUI

// PACE building blocks shared by all screens.

/// A dark card like the web's `.panel`/`.list-card`.
struct CardBackground: ViewModifier {
    var padding: CGFloat = 16
    func body(content: Content) -> some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: .rect(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(.white.opacity(0.07)))
    }
}

extension View {
    func card(padding: CGFloat = 16) -> some View { modifier(CardBackground(padding: padding)) }

    /// The app's background behind scrolling pages.
    func pageBackground() -> some View {
        background(Theme.bg.ignoresSafeArea())
    }
}

/// Section title with an optional count or trailing action.
struct SectionHead<Trailing: View>: View {
    let title: LocalizedStringKey
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack {
            Text(title).font(.title3.weight(.bold))
            Spacer()
            trailing
        }
        .padding(.top, 8)
    }
}

extension SectionHead where Trailing == EmptyView {
    init(_ title: LocalizedStringKey) {
        self.title = title
        trailing = EmptyView()
    }
}

/// Money with sign coloring; negative values with a real minus.
struct Money: View {
    let value: Double
    var colored = false
    var font: Font = .body.monospacedDigit()
    var body: some View {
        Text(value < 0 ? "−\(Fmt.money(-value))" : Fmt.money(value))
            .font(font)
            .foregroundStyle(colored ? (value < 0 ? Theme.neg : Theme.pos) : Theme.text)
    }
}

/// Small orange count badge.
struct CountPill: View {
    let count: Int
    var body: some View {
        Text(verbatim: "\(count)").font(.caption.weight(.bold)).foregroundStyle(.black)
            .padding(.horizontal, 8).padding(.vertical, 2)
            .background(Theme.warn, in: .capsule)
    }
}

enum Tone {
    case accent, warn, pos, neg
    var color: Color {
        switch self {
        case .accent: Theme.accent
        case .warn: Theme.warn
        case .pos: Theme.pos
        case .neg: Theme.neg
        }
    }
    init(_ s: String) {
        switch s {
        case "warn": self = .warn
        case "pos": self = .pos
        case "neg": self = .neg
        default: self = .accent
        }
    }
}

/// Rounded icon tile in a tone color.
struct ToneTile: View {
    let symbol: String
    let tone: Tone
    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(tone.color)
            .frame(width: 42, height: 42)
            .background(tone.color.opacity(0.15), in: .rect(cornerRadius: 12))
    }
}

/// Horizontal stacked bar (shares of a total).
struct StackBar: View {
    struct Segment: Identifiable {
        let label: String
        let amount: Double
        let color: Color
        var id: String { label }
    }
    let segments: [Segment]
    var body: some View {
        let total = max(segments.reduce(0) { $0 + $1.amount }, 0.01)
        GeometryReader { g in
            HStack(spacing: 3) {
                ForEach(segments) { s in
                    Capsule().fill(s.color).frame(width: max(4, (g.size.width - CGFloat(segments.count - 1) * 3) * s.amount / total))
                }
            }
        }
        .frame(height: 12)
    }
}

/// Segmented switch like the web's person switch.
struct PillSwitch<ID: Hashable>: View {
    let items: [(id: ID, label: String)]
    @Binding var selection: ID
    var body: some View {
        HStack(spacing: 4) {
            ForEach(items, id: \.id) { item in
                Button {
                    withAnimation(.snappy) { selection = item.id }
                } label: {
                    Text(item.label).font(.subheadline.weight(selection == item.id ? .semibold : .regular))
                        .lineLimit(1).minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity).padding(.vertical, 9)
                        .foregroundStyle(selection == item.id ? Theme.accent : Theme.muted)
                        .background(selection == item.id ? Theme.accent.opacity(0.14) : .clear, in: .rect(cornerRadius: 11))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .background(Theme.surface, in: .rect(cornerRadius: 15))
        .overlay(RoundedRectangle(cornerRadius: 15).stroke(.white.opacity(0.07)))
    }
}

/// Date tile ("26 / NOV") for upcoming items.
struct DateTile: View {
    let iso: String
    var now = false
    /// "JAN" … "DEZ" in the device's language/region.
    private static let months: [String] = {
        let f = DateFormatter()
        f.locale = Locale.current
        return f.shortStandaloneMonthSymbols.map { $0.replacingOccurrences(of: ".", with: "").uppercased(with: Locale.current) }
    }()
    var body: some View {
        VStack(spacing: 0) {
            if now {
                Text("jetzt").font(.caption.weight(.bold))
            } else {
                Text(String(iso.dropFirst(8).prefix(2))).font(.headline.monospacedDigit())
                Text(Self.months[(Int(iso.dropFirst(5).prefix(2)) ?? 1) - 1]).font(.caption2.weight(.semibold)).foregroundStyle(Theme.muted)
            }
        }
        .frame(width: 46, height: 46)
        .foregroundStyle(now ? Theme.warn : Theme.text)
        .background(Theme.surface2, in: .rect(cornerRadius: 12))
    }
}

/// Month names ("Januar" … "Dezember") in the device's language/region.
let MONTHS_LONG: [String] = {
    let f = DateFormatter()
    f.locale = Locale.current
    return f.standaloneMonthSymbols
}()

/// 0.123 → "12,3 %" (Germany), "12.3%" (US).
func percent(_ v: Double) -> String { v.formatted(.percent.precision(.fractionLength(1)).locale(Locale.current)) }
