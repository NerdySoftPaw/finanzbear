import XCTest
@testable import finanzbear

/// FinTS in the app engine: async calls and the fetch bridge (JavaScriptCore → URLSession → back).
final class FintsEngineTests: XCTestCase {
    private struct Step: Decodable { let state: String; let message: String? }

    private func login(productId: String, url: String) -> JSON {
        .object([
            "productId": .string(productId), "productVersion": .string("1.4"), "url": .string(url),
            "blz": .string("37040044"), "userId": .string("anna"), "pin": .string("1234"),
        ])
    }

    func testWithoutProductIdNothingIsSent() async throws {
        let step: Step = try await Engine.shared.callAsync("fints.connect", ["t1", login(productId: "", url: "https://127.0.0.1:9/")])
        XCTAssertEqual(step.state, "error")
        XCTAssertTrue(step.message?.contains("Produktregistrierung") ?? false)
    }

    func testFetchBridgeReportsNetworkErrors() async throws {
        // Nothing listens there: the request goes through the bridge and fails cleanly.
        let step: Step = try await Engine.shared.callAsync("fints.connect", ["t2", login(productId: "TEST", url: "https://127.0.0.1:9/fints")])
        XCTAssertEqual(step.state, "error")
        XCTAssertFalse(step.message?.isEmpty ?? true)
        _ = try await Engine.shared.call("fints.close", ["t2"], as: Bool.self)
    }

    func testPlainHttpIsRefused() async throws {
        let step: Step = try await Engine.shared.callAsync("fints.connect", ["t3", login(productId: "TEST", url: "http://example.invalid/fints")])
        XCTAssertEqual(step.state, "error")
    }
}
