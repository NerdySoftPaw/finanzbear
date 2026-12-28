import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

// One SwiftUI code base for iPhone/iPad and the native Mac app: small shims so call sites stay the
// same on both platforms. iOS-only modifiers become no-ops on macOS; real platform differences
// (scanner, push delegate, login anchor, device checks) stay as `#if os(iOS)` at their call site.

// MARK: - Images

#if os(iOS)
typealias PlatformImage = UIImage
#else
typealias PlatformImage = NSImage
#endif

extension Image {
    init(platformImage: PlatformImage) {
        #if os(iOS)
        self.init(uiImage: platformImage)
        #else
        self.init(nsImage: platformImage)
        #endif
    }
}

enum ImageData {
    /// Photos are downscaled to at most `maxSide` pixels and sent as JPEG (receipts, documents).
    static func jpeg(_ data: Data, maxSide: CGFloat = 2000) -> Data? {
        guard let img = PlatformImage(data: data) else { return nil }
        return jpeg(img, maxSide: maxSide)
    }

    static func jpeg(_ img: PlatformImage, maxSide: CGFloat = 2000) -> Data? {
        #if os(iOS)
        let scale = min(1, maxSide / max(img.size.width, img.size.height))
        if scale >= 1 { return img.jpegData(compressionQuality: 0.85) }
        let size = CGSize(width: (img.size.width * scale).rounded(), height: (img.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let out = UIGraphicsImageRenderer(size: size, format: format).image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }
        return out.jpegData(compressionQuality: 0.85)
        #else
        guard var cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let w = CGFloat(cg.width), h = CGFloat(cg.height)
        let scale = min(1, maxSide / max(w, h))
        if scale < 1 {
            let width = Int((w * scale).rounded()), height = Int((h * scale).rounded())
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
            else { return nil }
            ctx.interpolationQuality = .high
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
            guard let scaled = ctx.makeImage() else { return nil }
            cg = scaled
        }
        return NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.85])
        #endif
    }
}

// MARK: - System

@MainActor
enum Platform {
    /// The system settings of finanzbear (iOS) or the notification settings (macOS).
    static func openSettings() {
        #if os(iOS)
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        #else
        if let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension") { NSWorkspace.shared.open(url) }
        #endif
    }

    static func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
    }

    /// Unfolded iPhone Duo or iPhone (not iPad, not Mac).
    static var isPhone: Bool {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .phone
        #else
        false
        #endif
    }

    static var isMac: Bool {
        #if os(macOS)
        true
        #else
        false
        #endif
    }
}

/// Haptic feedback on iPhone; nothing on the Mac.
@MainActor
enum Haptics {
    enum Style { case light, medium, heavy }

    static func impact(_ style: Style = .medium) {
        #if os(iOS)
        let s: UIImpactFeedbackGenerator.FeedbackStyle = switch style {
        case .light: .light
        case .medium: .medium
        case .heavy: .heavy
        }
        UIImpactFeedbackGenerator(style: s).impactOccurred()
        #endif
    }
}

// MARK: - Toolbar

extension ToolbarItemPlacement {
    /// Trailing end of the navigation bar (iOS) / the primary toolbar slot (macOS).
    static var barTrailing: ToolbarItemPlacement {
        #if os(iOS)
        .topBarTrailing
        #else
        .primaryAction
        #endif
    }

    /// Leading end of the navigation bar (iOS) / the navigation slot (macOS).
    static var barLeading: ToolbarItemPlacement {
        #if os(iOS)
        .topBarLeading
        #else
        .navigation
        #endif
    }

    /// Bottom bar (iOS) / the regular toolbar (macOS).
    static var barBottom: ToolbarItemPlacement {
        #if os(iOS)
        .bottomBar
        #else
        .automatic
        #endif
    }
}

// MARK: - Sheets and bars

extension View {
    /// Sheets: glass look; on the Mac the system form size (iOS: full sheet / iPad default).
    func formSheet() -> some View {
        #if os(macOS)
        sheetGlass().presentationSizing(.form)
        #else
        sheetGlass()
        #endif
    }

    /// Caps the width of phone-wide controls (login button, fields) in a Mac window; iOS unchanged.
    func macMaxWidth(_ width: CGFloat) -> some View {
        #if os(macOS)
        frame(maxWidth: width)
        #else
        self
        #endif
    }

    /// iPhone: the own glass bar replaces the system's tab bar.
    func hideTabBar(_ hidden: Bool) -> some View {
        #if os(iOS)
        toolbarVisibility(hidden ? .hidden : .automatic, for: .tabBar)
        #else
        self
        #endif
    }

    /// The ambient light runs behind the navigation bar (iOS); the Mac toolbar keeps its system glass.
    func clearNavigationBar() -> some View {
        #if os(iOS)
        toolbarBackgroundVisibility(.hidden, for: .navigationBar)
        #else
        self
        #endif
    }
}

// MARK: - iOS-only modifiers as no-ops on macOS

#if os(macOS)
/// Stand-ins for the iOS enums so `.keyboardType(.decimalPad)` etc. compile unchanged.
enum KeyboardKind { case `default`, decimalPad, numberPad, numbersAndPunctuation, URL, emailAddress, phonePad, asciiCapable }
enum AutocapitalizationKind { case never, words, sentences, characters }
enum TitleDisplayModeKind { case automatic, inline, large }

extension View {
    func keyboardType(_ type: KeyboardKind) -> some View { self }
    func textInputAutocapitalization(_ kind: AutocapitalizationKind?) -> some View { self }
    func navigationBarTitleDisplayMode(_ mode: TitleDisplayModeKind) -> some View { self }
}

extension ListStyle where Self == InsetListStyle {
    /// iOS grouped lists: the inset style on the Mac.
    static var insetGrouped: InsetListStyle { InsetListStyle() }
}

extension PickerStyle where Self == MenuPickerStyle {
    /// iOS pushes a selection list; the Mac shows a pop-up menu.
    static var navigationLink: MenuPickerStyle { MenuPickerStyle() }
}

extension SearchFieldPlacement {
    enum DrawerDisplayMode { case always, automatic }
    static func navigationBarDrawer(displayMode: DrawerDisplayMode) -> SearchFieldPlacement { .toolbar }
}
#endif
