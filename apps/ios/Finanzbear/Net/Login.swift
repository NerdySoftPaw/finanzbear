import AuthenticationServices
import Foundation
#if os(macOS)
import AppKit
#endif

/// Login on the server's page (passkey / OIDC) in a system web sheet; the server sends the one-time
/// code back to `finanzbear://auth`, which is exchanged for a session token.
@MainActor
final class Login: NSObject, ASWebAuthenticationPresentationContextProviding {
    /// One shared instance: it must outlive the web sheet (macOS cancels sessions whose
    /// provider or session object is released right after `start()`).
    static let shared = Login()
    private var session: ASWebAuthenticationSession?

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        #if os(iOS)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let window = scenes.compactMap(\.keyWindow).first { return window }
        return ASPresentationAnchor(windowScene: scenes.first!)
        #else
        NSApplication.shared.keyWindow ?? NSApplication.shared.windows.first { $0.isVisible } ?? ASPresentationAnchor()
        #endif
    }

    func start(server: String) async throws -> String {
        let state = UUID().uuidString.replacingOccurrences(of: "-", with: "")
        let api = API(server: server, token: nil)
        var c = URLComponents(url: api.url("/auth/mobile"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "state", value: state)]
        // Ephemeral: no shared Safari cookies, so after "Abmelden" the next login asks for the
        // account again instead of silently reusing an old provider (OIDC) session.
        let callback = try await open(c.url!, ephemeral: true)
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard items.first(where: { $0.name == "state" })?.value == state, let code = items.first(where: { $0.name == "code" })?.value else {
            throw API.Failure.network(String(localized: "Anmeldung fehlgeschlagen – bitte erneut versuchen."))
        }
        struct Token: Decodable { let token: String }
        struct Code: Encodable, Sendable { let code: String }
        return try await api.send("/api/auth/token", body: Code(code: code), as: Token.self).token
    }

    /// Opens `url` in a system web sheet until the server redirects to `finanzbear://…`.
    /// `ephemeral`: private browsing, nothing shared with Safari (used for the app login).
    func open(_ url: URL, ephemeral: Bool = false) async throws -> URL {
        defer { session = nil }
        return try await withCheckedThrowingContinuation { cont in
            // @Sendable: macOS calls this on an XPC queue, not the main thread. A main-actor
            // closure would trap there (Swift 6 isolation check) – resuming is thread-safe.
            let done: @Sendable (URL?, Error?) -> Void = { url, error in
                if let url { cont.resume(returning: url) } else { cont.resume(throwing: error ?? URLError(.cancelled)) }
            }
            let session = ASWebAuthenticationSession(url: url, callback: .customScheme("finanzbear"), completionHandler: done)
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = ephemeral
            self.session = session
            if !session.start() {
                self.session = nil
                cont.resume(throwing: API.Failure.network(String(localized: "Anmeldefenster konnte nicht geöffnet werden.")))
            }
        }
    }
}
