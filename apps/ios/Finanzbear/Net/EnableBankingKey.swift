import Foundation
import Security

/// The user's own Enable Banking application for the local mode (BYOK): app id and RSA
/// private key in the keychain (this device only). Engine.send signs every request to
/// api.enablebanking.com with a short JWT (RS256), so the key never reaches JavaScript.
/// Server mode keeps the key on the server instead (Features/Mehr/BankKeySection.swift).
enum EnableBankingKey {
    static let host = "api.enablebanking.com"
    private static let appAccount = "eb.appId"
    private static let keyAccount = "eb.key"

    /// A key being checked before it is stored (signing uses it meanwhile).
    nonisolated(unsafe) private static var candidate: (appId: String, key: SecKey)?
    private static let lock = NSLock()

    static var appId: String? { Keychain.get(appAccount) }
    static var stored: Bool { appId != nil && Keychain.get(keyAccount) != nil }

    static func save(appId: String, pem: String) {
        Keychain.set(appId, appAccount)
        Keychain.set(pem, keyAccount)
    }

    static func remove() {
        Keychain.delete(appAccount)
        Keychain.delete(keyAccount)
    }

    /// Signs with `appId`/`pem` instead of the stored key until `end` (to check a new key).
    static func trying(appId: String, pem: String) throws {
        let key = try privateKey(pem)
        lock.withLock { candidate = (appId, key) }
    }
    static func endTrying() { lock.withLock { candidate = nil } }

    /// Bearer token for one request; nil without a key.
    static func jwt(now: Date = Date()) -> String? {
        let current: (appId: String, key: SecKey)? = lock.withLock { candidate } ?? {
            guard let id = appId, let pem = Keychain.get(keyAccount), let key = try? privateKey(pem) else { return nil }
            return (id, key)
        }()
        guard let current else { return nil }
        let iat = Int(now.timeIntervalSince1970)
        let header = #"{"alg":"RS256","typ":"JWT","kid":"\#(current.appId)"}"#
        let payload = #"{"iss":"enablebanking.com","aud":"api.enablebanking.com","iat":\#(iat),"exp":\#(iat + 3600)}"#
        let input = b64url(Data(header.utf8)) + "." + b64url(Data(payload.utf8))
        var error: Unmanaged<CFError>?
        guard let sig = SecKeyCreateSignature(current.key, .rsaSignatureMessagePKCS1v15SHA256, Data(input.utf8) as CFData, &error) as Data? else { return nil }
        return input + "." + b64url(sig)
    }

    enum KeyError: LocalizedError {
        case unreadable(String)
        var errorDescription: String? { if case .unreadable(let m) = self { String(localized: "Privater Schlüssel nicht lesbar: \(m)") } else { nil } }
    }

    /// PEM (PKCS#8 "PRIVATE KEY" or PKCS#1 "RSA PRIVATE KEY") → SecKey. The env form with
    /// literal "\n" is accepted too.
    static func privateKey(_ pem: String) throws -> SecKey {
        let text = pem.replacingOccurrences(of: "\\n", with: "\n")
        let pkcs1 = text.contains("BEGIN RSA PRIVATE KEY")
        let body = text.split(separator: "\n").filter { !$0.hasPrefix("-----") }.joined().trimmingCharacters(in: .whitespacesAndNewlines)
        guard let der = Data(base64Encoded: body, options: .ignoreUnknownCharacters), !der.isEmpty else { throw KeyError.unreadable(String(localized: "kein PEM")) }
        guard let rsa = pkcs1 ? der : pkcs1FromPkcs8(der) else { throw KeyError.unreadable(String(localized: "kein RSA-Schlüssel (PKCS#8)")) }
        let attrs: [String: Any] = [kSecAttrKeyType as String: kSecAttrKeyTypeRSA, kSecAttrKeyClass as String: kSecAttrKeyClassPrivate]
        var error: Unmanaged<CFError>?
        guard let key = SecKeyCreateWithData(rsa as CFData, attrs as CFDictionary, &error) else {
            throw KeyError.unreadable((error?.takeRetainedValue() as Error?)?.localizedDescription ?? String(localized: "unbekannt"))
        }
        return key
    }

    // PrivateKeyInfo ::= SEQUENCE { INTEGER version, SEQUENCE algorithm, OCTET STRING privateKey }
    private static func pkcs1FromPkcs8(_ der: Data) -> Data? {
        let b = [UInt8](der)
        var i = 0
        func header(_ tag: UInt8) -> Int? {
            guard i < b.count, b[i] == tag else { return nil }
            i += 1
            guard i < b.count else { return nil }
            var len = Int(b[i])
            i += 1
            if len & 0x80 != 0 {
                let n = len & 0x7f
                guard n > 0, n <= 4, i + n <= b.count else { return nil }
                len = 0
                for _ in 0..<n { len = (len << 8) | Int(b[i]); i += 1 }
            }
            return i + len <= b.count ? len : nil
        }
        guard header(0x30) != nil else { return nil }
        guard let vl = header(0x02) else { return nil }
        i += vl
        guard let al = header(0x30) else { return nil }
        // rsaEncryption OID 1.2.840.113549.1.1.1
        let oid: [UInt8] = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]
        guard Array(b[i..<min(i + oid.count, b.count)]) == oid else { return nil }
        i += al
        guard let kl = header(0x04) else { return nil }
        return Data(b[i..<(i + kl)])
    }

    private static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
