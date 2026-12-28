import SwiftUI

// The design foundation (12/2026): 8 point grid, type scale, glass layers and ambient light.
//
// Type scale (at the default text size): 56 amount · 28 title (.title) · 20 section (.title3) ·
// 16 text (.callout) · 13 note (.footnote) · 11 badge/tab bar (.caption2). One big amount per page.
// Grid: multiples of 8 for spacing and heights; 4 and 12 only inside rows.

// MARK: - Layers

extension Theme {
    /// Layer 1: content on the light (cards, list rows).
    static let glass = Color.white.opacity(0.07)
    static let glassStroke = Color.white.opacity(0.11)
    /// Fields and groups set into a glass card.
    static let inset = Color.black.opacity(0.22)
    static let secondary = Color(hex: 0xB4BDC4)
    static let onAccent = Color(hex: 0x0F1215)
    /// Lighter green/orange/cyan for amounts on glass.
    static let posText = Color(hex: 0x9BE33A)
    static let warnText = Color(hex: 0xFFAB3D)
    static let ice = Color(hex: 0x80E5F7)
}

// MARK: - Ambient light

/// The light behind a page shows the state before the number is read.
enum Ambient: Equatable {
    case plus, tight, overdraft, positive, planning, plan

    init(_ level: AccountMood.Level) {
        switch level {
        case .plus: self = .plus
        case .tight: self = .tight
        case .overdraft: self = .overdraft
        }
    }

    /// Glow in the middle and the wide light from the top left.
    var colors: (glow: Color, wide: Color) {
        switch self {
        case .plus: (Color(hex: 0x00CCF0, opacity: 0.30), Color(hex: 0x145CBE, opacity: 0.50))
        case .tight: (Color(hex: 0xFF9601, opacity: 0.28), Color(hex: 0xA0420A, opacity: 0.50))
        case .overdraft: (Color(hex: 0xE62048, opacity: 0.32), Color(hex: 0x7A1048, opacity: 0.52))
        case .positive: (Color(hex: 0x86CB28, opacity: 0.26), Color(hex: 0x0A6054, opacity: 0.50))
        case .planning: (Color(hex: 0x00CCF0, opacity: 0.32), Color(hex: 0x2C3CBE, opacity: 0.50))
        case .plan: (Color(hex: 0xFFDA01, opacity: 0.24), Color(hex: 0x8C5C0A, opacity: 0.46))
        }
    }

    var accent: Color {
        switch self {
        case .plus, .positive, .planning: Theme.accent
        case .tight: Theme.orange
        case .overdraft: Theme.neg
        case .plan: Theme.plan
        }
    }
}

/// native `mood.accountMood`: state of the Girokonten and the curve of the start page.
struct AccountMood: Decodable, Equatable, Sendable {
    enum Level: String, Decodable, Sendable { case plus, tight, overdraft }
    struct Point: Decodable, Equatable, Sendable {
        let date: String
        let balance: Double
    }
    let level: Level
    let date: String?
    let account: String?
    let past: [Point]
    let future: [Point]
}

struct AmbientBackground: View {
    let light: Ambient
    var body: some View {
        GeometryReader { g in
            let k = min(2, max(1, g.size.width / 390))
            let c = light.colors
            ZStack {
                Theme.bg
                EllipticalGradient(colors: [c.wide, .clear])
                    .frame(width: 880 * k, height: 840 * k)
                    .position(x: 0, y: 40)
                EllipticalGradient(colors: [c.glow, .clear])
                    .frame(width: 560 * k, height: 480 * k)
                    .position(x: g.size.width * 0.55, y: 280)
            }
            .animation(.smooth(duration: 0.6), value: light)
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

private struct PageBackground: ViewModifier {
    @Environment(AppModel.self) private var model: AppModel?
    let light: Ambient?
    func body(content: Content) -> some View {
        // Heroes start right below the bar, in lists too.
        content
            .contentMargins(.top, 0, for: .scrollContent)
            .scrollEdgeEffectStyle(.soft, for: .top)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background { AmbientBackground(light: resolved) }
    }
    /// Planning mode always wins, then the page's own light, then the state of the accounts.
    private var resolved: Ambient {
        if model?.store?.scenarioId != nil { return .plan }
        return light ?? Ambient(model?.mood?.level ?? .plus)
    }
}

extension View {
    /// The app's background behind scrolling pages.
    func pageBackground(_ light: Ambient? = nil) -> some View { modifier(PageBackground(light: light)) }

    /// Sheets: dense glass, the page's light shines through.
    func sheetGlass() -> some View {
        presentationBackground {
            ZStack {
                Rectangle().fill(.ultraThinMaterial)
                Color(hex: 0x182026, opacity: Platform.isMac ? 1 : 0.80)
            }
        }
    }

    /// Form/List inside a sheet: the sheet's glass is the background.
    func formGlass() -> some View { scrollContentBackground(.hidden).contentMargins(.top, 8, for: .scrollContent) }

    /// Hero and other rows that sit directly on the light (no card behind them).
    func bareRow(top: CGFloat = 0, bottom: CGFloat = 0) -> some View {
        listRowInsets(EdgeInsets(top: top, leading: 0, bottom: bottom, trailing: 0))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }

    /// Fields and small tiles set into a card.
    func insetTile(radius: CGFloat = 16) -> some View {
        background(Theme.inset, in: .rect(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(.white.opacity(0.08)))
    }
}

// MARK: - Hero

/// The one big amount of a page.
struct BigAmount: View {
    let value: Double
    var color: Color = Theme.text
    @ScaledMetric(relativeTo: .largeTitle) private var size: CGFloat = 56
    var body: some View {
        let s = min(size, 72)
        Text(value < 0 ? "−\(Fmt.money(-value))" : Fmt.money(value))
            .font(.system(size: s, weight: .bold).monospacedDigit())
            .tracking(-0.03 * s)
            .foregroundStyle(color)
            .lineLimit(1).minimumScaleFactor(0.45)
            .contentTransition(.numericText(value: value))
    }
}

/// Page head directly on the light: label, big amount, one line of context.
struct HeroHead<Extra: View>: View {
    let label: String
    let value: Double?
    var color: Color = Theme.text
    var missing: String?
    var sub: String?
    @ViewBuilder var extra: Extra

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).font(.callout.weight(.medium)).foregroundStyle(Theme.text.opacity(0.92))
            if let value {
                BigAmount(value: value, color: color)
            } else if let missing {
                Text(missing).font(.title.weight(.bold)).padding(.vertical, 8)
            }
            if let sub, !sub.isEmpty {
                Text(sub).font(.callout.weight(.medium)).foregroundStyle(Theme.text.opacity(0.92)).fixedSize(horizontal: false, vertical: true)
            }
            extra
        }
        .padding(.horizontal, 8)
        .padding(.top, 8).padding(.bottom, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }
}

extension HeroHead where Extra == EmptyView {
    init(label: String, value: Double?, color: Color = Theme.text, missing: String? = nil, sub: String? = nil) {
        self.init(label: label, value: value, color: color, missing: missing, sub: sub) { EmptyView() }
    }
}

/// Head of a page without an amount: title and one explaining line.
struct TitleHead: View {
    let title: String
    var sub: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.title.weight(.bold)).tracking(-0.5)
            if let sub { Text(sub).font(.callout).foregroundStyle(Theme.text.opacity(0.9)).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(.horizontal, 8).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Head of a list section: name left, sum right.
struct ListHead: View {
    let title: String
    var trailing: String?
    init(_ title: String, _ trailing: String? = nil) {
        self.title = title
        self.trailing = trailing
    }
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.title3.weight(.semibold)).foregroundStyle(Theme.text)
            Spacer()
            if let trailing { Text(trailing).font(.callout.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.secondary) }
        }
        .textCase(nil)
    }
}

/// Key figure on glass ("Schuldenfrei am / 15.01.2031").
struct MetricTile: View {
    let label: String
    let value: String
    var sub: String?
    var color: Color = Theme.text
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.footnote).foregroundStyle(Theme.secondary)
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.6)
            if let sub { Text(sub).font(.footnote).foregroundStyle(Theme.secondary) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
        .background(Theme.glass, in: .rect(cornerRadius: 24))
        .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(Theme.glassStroke))
    }
}

// MARK: - Sheet toolbar

/// Left pill of a sheet: glass with white text.
struct CancelItem<Content: View>: ToolbarContent {
    @ViewBuilder let content: Content
    var body: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) { content.tint(Theme.text) }
    }
}

/// Right pill of a sheet: the filled main action.
struct SaveItem<Content: View>: ToolbarContent {
    @ViewBuilder let content: Content
    var body: some ToolbarContent {
        ToolbarItem(placement: .confirmationAction) {
            content.fontWeight(.semibold).foregroundStyle(Theme.onAccent).buttonStyle(.glassProminent).tint(Theme.accent)
        }
    }
}

extension View {
    /// Sheets carry their title below the pills, 28 pt.
    func sheetTitle() -> some View { navigationBarTitleDisplayMode(.large) }
}

// MARK: - Buttons

/// Filled capsule: the one main action (cyan; yellow in planning).
struct PrimaryButtonStyle: ButtonStyle {
    var color: Color = Theme.accent
    @Environment(\.controlSize) private var size
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(size == .small ? .footnote.weight(.semibold) : .callout.weight(.semibold))
            .foregroundStyle(Theme.onAccent)
            .padding(.horizontal, 16)
            .frame(minHeight: size == .small ? 36 : 48)
            .background(color, in: .capsule)
            .overlay(Capsule().strokeBorder(LinearGradient(colors: [.white.opacity(0.5), .clear], startPoint: .top, endPoint: .center)))
            .contentShape(.capsule)
            .opacity(enabled ? (configuration.isPressed ? 0.75 : 1) : 0.4)
    }
}

/// Glass capsule with colored text: every other action.
struct SoftButtonStyle: ButtonStyle {
    var color: Color = Theme.accent
    @Environment(\.controlSize) private var size
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(size == .small ? .footnote.weight(.semibold) : .callout.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 16)
            .frame(minHeight: size == .small ? 36 : 48)
            .background(Theme.inset, in: .capsule)
            .background(.white.opacity(0.05), in: .capsule)
            .overlay(Capsule().strokeBorder(.white.opacity(0.12)))
            .contentShape(.capsule)
            .opacity(enabled ? (configuration.isPressed ? 0.6 : 1) : 0.4)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
    static func primary(_ color: Color) -> PrimaryButtonStyle { PrimaryButtonStyle(color: color) }
}

extension ButtonStyle where Self == SoftButtonStyle {
    static var soft: SoftButtonStyle { SoftButtonStyle() }
    static func soft(_ color: Color) -> SoftButtonStyle { SoftButtonStyle(color: color) }
}

/// Filter chip (48 pt high touch area).
struct GlassChip: View {
    let label: String
    let active: Bool
    var dot: Color?
    let action: () -> Void
    var body: some View {
        Button { withAnimation(.snappy) { action() } } label: {
            HStack(spacing: 8) {
                if let dot { Circle().fill(dot).frame(width: 8, height: 8) }
                Text(label).font(.callout.weight(.medium)).lineLimit(1)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 40)
            .foregroundStyle(active ? Theme.accent : Theme.text)
            .background(active ? Theme.accent.opacity(0.16) : Theme.glass, in: .capsule)
            .overlay(Capsule().strokeBorder(active ? Theme.accent : Theme.glassStroke))
            .padding(.vertical, 4)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}

/// Search field on glass, part of the page (not in a bar).
struct GlassSearch: View {
    let prompt: LocalizedStringKey
    @Binding var text: String
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.secondary)
            TextField("", text: $text, prompt: Text(prompt).foregroundStyle(Theme.muted)).textFieldStyle(.plain).autocorrectionDisabled().submitLabel(.search)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted) }
                    .buttonStyle(.plain).accessibilityLabel("Suche löschen")
            }
        }
        .font(.callout)
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
        .background(Theme.glass, in: .capsule)
        .overlay(Capsule().strokeBorder(Theme.glassStroke))
    }
}

// MARK: - Amount entry

/// The amount as the head of a form: label and a 56 pt field, centered.
struct BigAmountField: View {
    var label: LocalizedStringKey = "Betrag"
    @Binding var text: String
    var autofocus = false
    /// Balances may be negative: keyboard with a minus.
    var signed = false
    @FocusState private var focused: Bool
    @ScaledMetric(relativeTo: .largeTitle) private var size: CGFloat = 56
    var body: some View {
        VStack(spacing: 0) {
            Text(label).font(.footnote).foregroundStyle(Theme.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                TextField(Fmt.number(0), text: $text)
                    .textFieldStyle(.plain)
                    .keyboardType(signed ? .numbersAndPunctuation : .decimalPad)
                    .multilineTextAlignment(text.isEmpty ? .center : .trailing)
                    .fixedSize(horizontal: true, vertical: false)
                    .focused($focused)
                    .accessibilityLabel(label)
                Text(verbatim: "€").foregroundStyle(Theme.secondary)
            }
            // Long amounts step down (a text field doesn't shrink on its own).
            .font(.system(size: min(size, 64) * (text.count > 11 ? 0.6 : text.count > 9 ? 0.75 : 1), weight: .bold).monospacedDigit())
            .tracking(-1.4)
            .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .contentShape(.rect)
        .onTapGesture { focused = true }
        .onAppear { if autofocus { focused = true } }
    }
}

/// Form of a sheet: all sections on glass, no system background.
struct GlassForm<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        Form { Group { content }.listRowBackground(Theme.glass) }.formGlass()
    }
}

/// Wide sum card with a title tile (three in a row on the accounts page).
struct ActionTile: View {
    let symbol: String
    let tone: Tone
    let title: String
    let sub: String
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ToneTile(symbol: symbol, tone: tone).padding(.bottom, 16)
            Text(title).font(.callout.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
            Text(sub).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
        }
        .foregroundStyle(Theme.text)
        .card(padding: 12)
        .contentShape(.rect)
    }
}

/// Side by side, or stacked at the accessibility text sizes, where two columns no longer fit.
struct AdaptiveRow<Content: View>: View {
    var spacing: CGFloat = 16
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: spacing))
        layout { content }
            .frame(maxWidth: size.isAccessibilitySize ? .infinity : nil, alignment: .leading)
    }
}

/// Equal columns, or two per line at the accessibility text sizes.
struct AdaptiveColumns<Content: View>: View {
    let count: Int
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        if size.isAccessibilitySize {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8, alignment: .topLeading), count: count > 3 ? 2 : 1), alignment: .leading, spacing: 8) { content }
        } else {
            HStack(spacing: 8) { content }
        }
    }
}

extension EnvironmentValues {
    /// Width the system's side controls take (folded Duo), so full-bleed curves can run below them.
    @Entry var sideInsets = EdgeInsets()
}

private struct FullBleed: ViewModifier {
    @Environment(\.sideInsets) private var side
    func body(content: Content) -> some View {
        content.padding(.leading, -16 - side.leading).padding(.trailing, -16 - side.trailing)
    }
}

extension View {
    /// Out of the 16 pt page margin to the edges of the screen.
    func fullBleed() -> some View { modifier(FullBleed()) }
}
