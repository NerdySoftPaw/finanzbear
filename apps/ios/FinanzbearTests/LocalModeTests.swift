import XCTest
@testable import finanzbear

/// Local mode: a plan lives only on the device – seeded, edited, saved and loaded again
/// without any server (the API refuses every request).
@MainActor
final class LocalModeTests: XCTestCase {
    private func demo() async throws -> Project {
        let url = Bundle(for: Self.self).url(forResource: "demo-basic", withExtension: "json", subdirectory: "Fixtures")!
        let raw = try JSONDecoder().decode(JSON.self, from: Data(contentsOf: url))
        return try await Engine.shared.call("core.parseProject", [raw])
    }

    private func waitUntil(_ done: @escaping @MainActor () -> Bool) async {
        for _ in 0..<50 where !done() { try? await Task.sleep(for: .milliseconds(100)) }
    }

    func testLocalPlanSurvivesRestart() async throws {
        let id = "test-local-\(UUID().uuidString.lowercased())"
        let file = URL.applicationSupportDirectory.appending(path: "plans/\(id).json")
        defer { try? FileManager.default.removeItem(at: file) }
        let api = API(server: "https://example.invalid", token: nil, local: true)

        // First start: seed with a project, then edit a cost.
        let a = PlanStore(planId: id, api: api, myUserId: "local", local: true)
        await a.start()
        XCTAssertEqual(a.status, .local)
        let project = try await demo()
        await a.seed(project)
        XCTAssertEqual(a.pending, 0, "local ops are committed right away")
        var edited = try XCTUnwrap(a.project)
        XCTAssertFalse(edited.costs.isEmpty)
        edited.costs[0].amount = 4321
        let costId = edited.costs[0].id
        await a.update(edited)
        XCTAssertEqual(a.pending, 0)
        await a.shutdown()
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path(percentEncoded: false)))

        // Second start: same plan from the file, nothing pending, no network needed.
        let b = PlanStore(planId: id, api: api, myUserId: "local", local: true)
        await b.start()
        await waitUntil { b.project != nil }
        XCTAssertEqual(b.status, .local)
        XCTAssertEqual(b.pending, 0)
        XCTAssertEqual(b.project?.costs.first { $0.id == costId }?.amount, 4321)
        XCTAssertEqual(b.project?.persons.count, project.persons.count)
        XCTAssertNotNil(b.summary)
        await b.shutdown()
    }

    func testLocalApiNeverTouchesTheNetwork() async {
        let api = API(server: "https://example.invalid", token: nil, local: true)
        do {
            _ = try await api.data("/api/me")
            XCTFail("local API must not send requests")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Nur mit Sync-Server verfügbar.")
        }
    }
}
