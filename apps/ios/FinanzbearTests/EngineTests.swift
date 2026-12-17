import XCTest
@testable import finanzbear

/// The engine runs in JavaScriptCore and every result decodes into the generated models.
final class EngineTests: XCTestCase {
    private func fixture(_ name: String) throws -> JSON {
        let url = Bundle(for: Self.self).url(forResource: name, withExtension: "json", subdirectory: "Fixtures")!
        return try JSONDecoder().decode(JSON.self, from: Data(contentsOf: url))
    }

    func testDemoPlansDecode() async throws {
        let e = Engine.shared
        for name in ["demo-basic", "demo-full", "demo-fuel"] {
            let raw = try fixture(name)
            let p: Project = try await e.call("core.parseProject", [raw])
            let today = "2026-11-22"
            let s: Summary = try await e.call("core.compute", [p, today])
            XCTAssertEqual(s.persons.count, p.persons.count, name)
            let _: Projection = try await e.call("core.projection", [p, today, 24])
            let _: AccountLedger = try await e.call("core.accountLedger", [p, "2026-10-01", "2026-11-30", today])
            let _: [Forecast] = try await e.call("core.balanceForecast", [p, today, 60])
            let _: Insights = try await e.call("core.insights", [p, today])
            let _: [Reminder] = try await e.call("core.upcoming", [p, today, 14])
            let _: MonthHealth = try await e.call("core.monthHealth", [p, 2026, 10, today])
            let _: MonthReport = try await e.call("core.monthReport", [p, 2026, 10, today])
            let _: EmergencyFund = try await e.call("core.emergencyFund", [p, today])
            let _: [Subscription] = try await e.call("core.subscriptions", [p, today])
            let _: [NetWorthPoint] = try await e.call("core.netWorth", [p, today, 6, 6])
            let _: Actuals = try await e.call("core.actuals", [p, 2026, 11, today])
            let _: [Expected] = try await e.call("core.expected", [p, "2026-11-01", "2026-11-30"])
            let xlsx: Base64Blob = try await e.call("xlsx.export", [p, today])
            XCTAssertGreaterThan(xlsx.data.count, 5000, name)
            // A Swift round trip of the project does not change it for the engine.
            let s2: Summary = try await e.call("core.compute", [p, today])
            XCTAssertEqual(s, s2, name)
        }
    }

    func testPlanStateRoundTrip() async throws {
        let e = Engine.shared
        let p: Project = try await e.call("core.parseProject", [try fixture("demo-full")])
        let ents: JSON = try await e.call("core.explode", [p])
        let entities = JSON.array(ents.array.enumerated().map { i, x in
            guard case .object(var o) = x else { return x }
            o["createdSeq"] = .number(Double(i + 1)); o["seq"] = .number(Double(i + 1)); o["deleted"] = .bool(false)
            return .object(o)
        })
        try await e.run("plan.new", ["t", 2026, "2026-11"])
        try await e.run("plan.load", ["t", JSON.object(["seq": .number(Double(ents.array.count)), "entities": entities, "outbox": .array([])])])
        var shown: Project = try await e.call("plan.project", ["t"])
        XCTAssertEqual(shown.costs.count, p.costs.count)
        // An edit becomes ops in the outbox.
        shown.costs[0].amount += 10
        let err: String? = try await e.call("plan.update", ["t", shown])
        XCTAssertNil(err)
        let st: JSON = try await e.call("plan.status", ["t"])
        XCTAssertEqual(st["pending"]?.number, 1)
        let after: Project = try await e.call("plan.project", ["t"])
        XCTAssertEqual(after.costs[0].amount, p.costs[0].amount + 10)
    }
}
