import Foundation

/// HTTP access to the finanzbear server with the bearer token (like the desktop app).
struct API: Sendable {
    enum Failure: LocalizedError {
        case http(Int, String)
        case network(String)
        var errorDescription: String? {
            switch self {
            case .http(_, let m), .network(let m): m
            }
        }
        var status: Int? { if case .http(let s, _) = self { s } else { nil } }
    }

    static let defaultServer = AppGroup.defaultServer

    var server: String
    var token: String?
    /// Local mode: no server – every request fails right away, nothing leaves the device.
    var local = false

    func url(_ path: String) -> URL { URL(string: server.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path)! }

    func data(_ path: String, method: String = "GET", body: (any Encodable & Sendable)? = nil, rawBody: Data? = nil, contentType: String? = nil) async throws -> Data {
        if local { throw Failure.network(String(localized: "Nur mit Sync-Server verfügbar.")) }
        var req = URLRequest(url: url(path))
        req.httpMethod = method
        req.setValue("1", forHTTPHeaderField: "x-finanzbear")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(AnyEncodable(body))
        } else if let rawBody {
            req.setValue(contentType ?? "application/octet-stream", forHTTPHeaderField: "Content-Type")
            req.httpBody = rawBody
        }
        let (data, res): (Data, URLResponse)
        do {
            (data, res) = try await URLSession.shared.data(for: req)
        } catch {
            throw Failure.network(error.localizedDescription)
        }
        let status = (res as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw Failure.http(status, msg ?? HTTPURLResponse.localizedString(forStatusCode: status))
        }
        return data
    }

    func get<T: Decodable>(_ path: String, as: T.Type = T.self) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await data(path))
    }

    func send<T: Decodable>(_ path: String, method: String = "POST", body: (any Encodable & Sendable)? = nil, as: T.Type = T.self) async throws -> T {
        let d = try await data(path, method: method, body: body ?? EmptyBody())
        return try JSONDecoder().decode(T.self, from: d.isEmpty ? Data("null".utf8) : d)
    }

    /// WebSocket URL (the token goes into the query: no headers on the upgrade in browsers; same here for symmetry).
    func wsURL(_ path: String) -> URL {
        var c = URLComponents(url: url(path), resolvingAgainstBaseURL: false)!
        c.scheme = c.scheme == "https" ? "wss" : "ws"
        if let token { c.queryItems = [URLQueryItem(name: "token", value: token)] }
        return c.url!
    }
}

struct EmptyBody: Encodable, Sendable {}
struct OkResponse: Decodable, Sendable {}
