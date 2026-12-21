import Foundation
import JavaScriptCore
import Security

/// The shared finanzbear logic (packages/core + packages/client) running in JavaScriptCore:
/// identical numbers to web and desktop, offline. All calls run on one serial queue.
final class Engine: @unchecked Sendable {
    static let shared = Engine()

    enum Failure: LocalizedError {
        case notLoaded(String)
        case js(String)
        var errorDescription: String? {
            switch self {
            case .notLoaded(let m), .js(let m): m
            }
        }
    }

    private let queue = DispatchQueue(label: "de.finanzbear.engine")
    private let context: JSContext
    private var fb: JSValue!
    /// Open async calls (FinTS), resumed by `__fbAsyncDone` – only touched on `queue`.
    private var waiting: [Int: CheckedContinuation<Data, Error>] = [:]
    private var nextId = 1
    /// HTTP for the engine's fetch (FinTS): no redirects – they would send the PIN elsewhere.
    private let http = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)

    private init() {
        context = JSContext()!
        context.name = "finanzbear"
        // Real randomness for ids (the polyfill falls back to Math.random otherwise).
        let random: @convention(block) (Int) -> [UInt8] = { n in
            var bytes = [UInt8](repeating: 0, count: max(0, n))
            _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
            return bytes
        }
        context.setObject(random, forKeyedSubscript: "__fbRandomBytes" as NSString)
        // Answers of async calls; called from JS on `queue`.
        let done: @convention(block) (Int, String) -> Void = { [unowned self] id, json in
            let cont = waiting.removeValue(forKey: id)
            cont?.resume(with: Self.unwrap(json))
        }
        context.setObject(done, forKeyedSubscript: "__fbAsyncDone" as NSString)
        // fetch polyfill → URLSession; the answer goes back on `queue` via FB.httpDone.
        let httpBlock: @convention(block) (Int, String, String, String, String) -> Void = { [unowned self] id, url, method, headersJson, body in
            self.send(id: id, url: url, method: method, headersJson: headersJson, body: body)
        }
        context.setObject(httpBlock, forKeyedSubscript: "__fbHttp" as NSString)
        context.exceptionHandler = { _, e in print("Engine JS-Fehler:", e?.toString() ?? "?") }
        if let url = Bundle.main.url(forResource: "fbengine", withExtension: "js"), let code = try? String(contentsOf: url, encoding: .utf8) {
            context.evaluateScript(code, withSourceURL: url)
        }
        fb = context.objectForKeyedSubscript("FB")
        // Texts in the app's language, numbers and dates in the device's region.
        let region = Locale.current.identifier.replacingOccurrences(of: "_", with: "-")
        if let args = try? Self.encode([AppLanguage.current, region]) {
            _ = fb.invokeMethod("call", withArguments: ["engine.setLang", args])
        }
    }

    /// Calls `<module>.<function>` with JSON-encodable arguments and decodes the result.
    func call<T: Decodable & Sendable>(_ name: String, _ args: [any Encodable & Sendable] = [], as: T.Type = T.self) async throws -> T {
        let data = try await raw(name, args)
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// Calls a function whose result is not needed (or is `true`).
    func run(_ name: String, _ args: [any Encodable & Sendable] = []) async throws {
        _ = try await raw(name, args)
    }

    /// The `value` of the call as JSON bytes.
    func raw(_ name: String, _ args: [any Encodable & Sendable]) async throws -> Data {
        let argsJson = try Self.encode(args)
        return try await withCheckedThrowingContinuation { cont in
            queue.async { [self] in
                guard fb.isObject else { return cont.resume(throwing: Failure.notLoaded(String(localized: "Rechenkern nicht geladen"))) }
                let out = fb.invokeMethod("call", withArguments: [name, argsJson])?.toString() ?? ""
                cont.resume(with: Self.unwrap(out))
            }
        }
    }

    /// Calls an async function (FinTS) and waits for its result.
    func callAsync<T: Decodable & Sendable>(_ name: String, _ args: [any Encodable & Sendable] = [], as: T.Type = T.self) async throws -> T {
        let argsJson = try Self.encode(args)
        let data: Data = try await withCheckedThrowingContinuation { cont in
            queue.async { [self] in
                guard fb.isObject else { return cont.resume(throwing: Failure.notLoaded(String(localized: "Rechenkern nicht geladen"))) }
                let id = nextId
                nextId += 1
                waiting[id] = cont
                fb.invokeMethod("callAsync", withArguments: [name, argsJson, id])
            }
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func send(id: Int, url: String, method: String, headersJson: String, body: String) {
        @Sendable func answer(_ status: Int, _ text: String, _ error: String?) {
            queue.async { [self] in
                fb.invokeMethod("httpDone", withArguments: [id, status, text, error ?? NSNull()])
            }
        }
        guard let u = URL(string: url), u.scheme == "https" else { return answer(0, "", String(localized: "Ungültige Bank-Adresse (nur https).")) }
        var req = URLRequest(url: u, timeoutInterval: 60)
        req.httpMethod = method
        if let h = try? JSONSerialization.jsonObject(with: Data(headersJson.utf8)) as? [String: String] {
            for (k, v) in h { req.setValue(v, forHTTPHeaderField: k) }
        }
        if !body.isEmpty { req.httpBody = Data(body.utf8) }
        // Enable Banking (local mode, BYOK): signed here with the key from the keychain.
        let eb = u.host == EnableBankingKey.host
        if eb {
            guard let token = EnableBankingKey.jwt() else { return answer(0, "", String(localized: "Kein Enable-Banking-Schlüssel hinterlegt.")) }
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        http.dataTask(with: req) { data, res, error in
            if let error { return answer(0, "", error.localizedDescription) }
            let http = res as? HTTPURLResponse
            let status = http?.statusCode ?? 0
            let d = data ?? Data()
            // JSON (Enable Banking) is UTF-8; FinTS answers stay Latin-1 (ISO 8859-1) as before.
            let type = http?.value(forHTTPHeaderField: "Content-Type")?.lowercased() ?? ""
            let utf8 = eb || type.contains("charset=utf-8") || type.contains("json")
            let text = utf8 ? (String(data: d, encoding: .utf8) ?? String(data: d, encoding: .isoLatin1)) : String(data: d, encoding: .isoLatin1)
            answer(status, text ?? "", nil)
        }.resume()
    }

    /// Blocking call for small constant data (labels) that views need synchronously.
    func callSync<T: Decodable>(_ name: String, _ args: [any Encodable & Sendable] = [], as: T.Type = T.self) throws -> T {
        let argsJson = try Self.encode(args)
        let out: String = queue.sync {
            guard fb.isObject else { return "" }
            return fb.invokeMethod("call", withArguments: [name, argsJson])?.toString() ?? ""
        }
        return try JSONDecoder().decode(T.self, from: try Self.unwrap(out).get())
    }

    private static func encode(_ args: [any Encodable & Sendable]) throws -> String {
        let enc = JSONEncoder()
        let parts = try args.map { String(decoding: try enc.encode(AnyEncodable($0)), as: UTF8.self) }
        return "[" + parts.joined(separator: ",") + "]"
    }

    /// `{"ok":true,"value":…}` → the bytes of `value`.
    private static func unwrap(_ out: String) -> Result<Data, Error> {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(out.utf8), options: [.fragmentsAllowed]) as? [String: Any] else {
            return .failure(Failure.js(String(localized: "Ungültige Antwort des Rechenkerns")))
        }
        if obj["ok"] as? Bool != true { return .failure(Failure.js(obj["error"] as? String ?? String(localized: "Fehler im Rechenkern"))) }
        let value = obj["value"] ?? NSNull()
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) else {
            return .failure(Failure.js(String(localized: "Antwort nicht lesbar")))
        }
        return .success(data)
    }
}

/// Type-erased Encodable (heterogeneous argument lists).
struct AnyEncodable: Encodable {
    let value: any Encodable
    init(_ value: any Encodable) { self.value = value }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}

/// `null`-tolerant result for calls that return nothing interesting.
struct Ignored: Decodable, Sendable {
    init(from decoder: Decoder) throws {}
}

/// Excel and other binary results come back as `{ base64 }`.
struct Base64Blob: Decodable, Sendable {
    let base64: String
    var data: Data { Data(base64Encoded: base64) ?? Data() }
}

/// Labels the TypeScript side defines once (core INTERVALS / DEBT_KINDS, client ACCOUNT_KINDS),
/// loaded from the engine on first use.
enum EngineLabels {
    struct Item<V: Decodable & Hashable & Sendable>: Decodable, Hashable, Sendable {
        let value: V
        let label: String
        let hint: String?
    }

    static let intervals: [Item<Interval>] = (try? Engine.shared.callSync("native.intervalLabels")) ?? []
    static let debtKinds: [Item<DebtKind>] = (try? Engine.shared.callSync("native.debtKinds")) ?? []
    static let accountKinds: [Item<AccountKind>] = (try? Engine.shared.callSync("native.accountKinds")) ?? []

    static func interval(_ i: Interval) -> String { intervals.first { $0.value == i }?.label ?? i.rawValue }
    static func debtKind(_ k: DebtKind) -> String { debtKinds.first { $0.value == k }?.label ?? k.rawValue }
    static func accountKind(_ k: AccountKind) -> String { accountKinds.first { $0.value == k }?.label ?? String(localized: "Konto") }
}

/// Refuses HTTP redirects (FinTS: a redirect would send the message with the PIN again).
private final class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
