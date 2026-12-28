import SwiftUI

// PACE building blocks shared by all screens.

/// Layer 1 of the glass: content cards on the ambient light.
struct CardBackground: ViewModifier {
    var padding: CGFloat = 16
    func body(content: Content) -> some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.glass, in: .rect(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(LinearGradient(colors: [.white.opacity(0.18), .white.opacity(0.09)], startPoint: .top, endPoint: .center)))
    }
}

extension View {
    func card(padding: CGFloat = 16) -> some View { modifier(CardBackground(padding: padding)) }

}

/// Section title with an optional count or trailing action.
struct SectionHead<Trailing: View>: View {
    let title: LocalizedStringKey
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack {
            Text(title).font(.title3.weight(.semibold))
            Spacer()
            trailing
        }
        .padding(.top, 16)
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
            .lineLimit(1).minimumScaleFactor(0.6)
    }
}

/// Small orange count badge.
struct CountPill: View {
    let count: Int
    var body: some View {
        Text(verbatim: "\(count)").font(.footnote.weight(.bold)).foregroundStyle(.black)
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
            .font(.system(size: 18, weight: .medium))
            .foregroundStyle(tone.color)
            .frame(width: 40, height: 40)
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

/// Segmented switch on glass (48 pt).
struct PillSwitch<ID: Hashable>: View {
    let items: [(id: ID, label: String)]
    @Binding var selection: ID
    @Namespace private var ns
    var body: some View {
        HStack(spacing: 0) {
            ForEach(items, id: \.id) { item in
                let on = selection == item.id
                Button {
                    withAnimation(.snappy) { selection = item.id }
                } label: {
                    Text(item.label).font(.callout.weight(on ? .semibold : .medium))
                        .lineLimit(1).minimumScaleFactor(0.75)
                        .padding(.horizontal, 8)
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .foregroundStyle(on ? Theme.text : Theme.secondary)
                        .background { if on { Capsule().fill(.white.opacity(0.18)).matchedGeometryEffect(id: "on", in: ns) } }
                        .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Theme.glass, in: .capsule)
        .overlay(Capsule().strokeBorder(Theme.glassStroke))
    }
}

/// Day of a row ("26 / NOV"), without a box: the number leads.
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
                Text("jetzt").font(.footnote.weight(.bold))
            } else {
                Text(String(iso.dropFirst(8).prefix(2))).font(.title3.weight(.semibold).monospacedDigit())
                Text(Self.months[(Int(iso.dropFirst(5).prefix(2)) ?? 1) - 1]).font(.caption2.weight(.semibold)).foregroundStyle(Theme.muted)
            }
        }
        .frame(minWidth: 36, minHeight: 40)
        .foregroundStyle(now ? Theme.warnText : Theme.secondary)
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
