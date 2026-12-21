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
        f.locale = Locale.current
        f.numberStyle = .decimal
        f.minimumFractionDigits = 2
        f.maximumFractionDigits = 2
        return f
    }()
    /// 1234.5 → "1.234,50" in Germany, "1,234.50" in the US (amount fields; parse with `Fmt.parseAmount`).
    static func number(_ v: Double) -> String { num.string(from: NSNumber(value: v)) ?? "\(v)" }

    /// Amount typed by the user, in the device region's notation – also accepts the other
    /// common notation: "12,50" / "1.234,5" / "12.5" (Germany), "12.50" / "1,234.5" / "12,5" (US).
    static func parseAmount(_ text: String, decimalSeparator: String? = Locale.current.decimalSeparator) -> Double? {
        let dec: Character = decimalSeparator == "." ? "." : ","
        let group: Character = dec == "," ? "." : ","
        var t = text.trimmingCharacters(in: .whitespaces).filter { !"€ \u{00A0}\u{202F}'".contains($0) }
        if t.contains(dec) {
            t = String(t.filter { $0 != group }.map { $0 == dec ? "." : $0 })
        } else if let g = t.lastIndex(of: group), t.distance(from: g, to: t.endIndex) == 4 {
            t = String(t.filter { $0 != group }) // 1.234 / 1,234
        } else {
            t = String(t.map { $0 == group ? "." : $0 }) // 12.5 in Germany, 12,5 in the US
        }
        guard let v = Double(t), v.isFinite else { return nil }
        return v
    }

    private static func formatter(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale.current
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = pattern
        return f
    }
    /// The region's numeric date ("dd.MM.yyyy", "MM/dd/yyyy", …).
    private static let datePattern = DateFormatter.dateFormat(fromTemplate: "ddMMyyyy", options: 0, locale: .current) ?? "dd.MM.yyyy"
    private static let dateFmt = formatter(datePattern)
    private static let dayMonthFmt = formatter(DateFormatter.dateFormat(fromTemplate: "ddMM", options: 0, locale: .current) ?? "dd.MM.")
    /// The numeric date without the day ("MM.yyyy", "MM/yyyy").
    private static let monthYearFmt = formatter(
        datePattern.replacingOccurrences(of: #"^dd[^My]*|[^My]*dd"#, with: "", options: .regularExpression)
    )

    private static func day(_ iso: String?) -> Date? {
        guard let iso, iso.count >= 10 else { return nil }
        let p = iso.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        return Calendar(identifier: .gregorian).date(from: DateComponents(timeZone: .current, year: p[0], month: p[1], day: p[2], hour: 12))
    }

    /// "2026-12-05" → "05.12.2026" (Germany), "12/05/2026" (US).
    static func date(_ iso: String?) -> String {
        guard let iso else { return "–" }
        guard let d = day(iso) else { return iso.count >= 10 ? iso : "–" }
        return dateFmt.string(from: d)
    }

    /// "2026-12-05" → "05.12." (Germany), "12/05" (US).
    static func dayMonth(_ iso: String?) -> String {
        guard let d = day(iso) else { return "–" }
        return dayMonthFmt.string(from: d)
    }

    /// "2026-12-05" → "12.2026" (Germany), "12/2026" (US).
    static func monthYear(_ iso: String?) -> String {
        guard let d = day(iso) else { return "–" }
        return monthYearFmt.string(from: d)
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
