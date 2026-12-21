import SwiftUI

/// PACE colors (web/src/styles.css :root) – always dark.
enum Theme {
    static let accent = Color(hex: 0x00CCF0)
    static let orange = Color(hex: 0xFF9601)
    static let green = Color(hex: 0x86CB28)
    static let yellow = Color(hex: 0xFFDA01)
    static let red = Color(hex: 0xE62048)

    static let bg = Color(hex: 0x0F1215)
    static let surface = Color(hex: 0x1D2328)
    static let surface2 = Color(hex: 0x242C33)
    static let surface3 = Color(hex: 0x2B343C)
    static let text = Color(hex: 0xF0F1F2)
    static let muted = Color(hex: 0xA2ACB4)
    static let faint = Color(hex: 0x7B8893)

    static let pos = Color(hex: 0x86CB28)
    static let neg = Color(hex: 0xFF4F6D)
    static let warn = Color(hex: 0xFF9601)
    /// Planning mode (what-if): its own accent, never mistaken for real data.
    static let plan = Color(hex: 0xFFDA01)

    static let cloud = LinearGradient(colors: [accent, red], startPoint: .topLeading, endPoint: .bottomTrailing)
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
}

/// Language of the app's texts: the localization iOS picked for the app ("de" or "en").
/// Numbers and dates follow the device's region instead (Locale.current).
enum AppLanguage {
    static var current: String { Bundle.main.preferredLocalizations.first?.hasPrefix("en") == true ? "en" : "de" }
}

/// Money in the device's region ("1.234,56 €" in Germany), always EUR.
enum Fmt {
    private static let eur: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale.current
        f.numberStyle = .currency
        f.currencyCode = "EUR"
        return f
    }()
    static func money(_ v: Double) -> String { eur.string(from: NSNumber(value: v)) ?? "\(v) €" }
    private static let num: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "de_DE")
        f.numberStyle = .decimal
        f.minimumFractionDigits = 2
        f.maximumFractionDigits = 2
        return f
    }()
    /// 1234.5 → "1.234,50" (amount fields).
    static func number(_ v: Double) -> String { num.string(from: NSNumber(value: v)) ?? "\(v)" }
    static func date(_ iso: String?) -> String {
        guard let iso, iso.count >= 10 else { return "–" }
        let p = iso.prefix(10).split(separator: "-")
        return p.count == 3 ? "\(p[2]).\(p[1]).\(p[0])" : iso
    }
}

/// Taler, the mascot.
struct Taler: View {
    enum Pose: String { case wave, think, celebrate, coins, piggy, sleep }
    var pose: Pose = .wave
    var size: CGFloat = 96
    var body: some View {
        Image("Taler-\(pose.rawValue)").resizable().scaledToFit().frame(height: size).accessibilityHidden(true)
    }
}
