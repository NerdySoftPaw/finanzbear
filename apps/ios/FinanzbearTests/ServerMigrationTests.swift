import XCTest
@testable import finanzbear

/// The hosted server moved from finanzbear.de to app.finanzbear.de: stored old addresses follow.
final class ServerMigrationTests: XCTestCase {
    func testOldApexBecomesAppDomain() {
        XCTAssertEqual(AppGroup.migrated("https://finanzbear.de"), "https://app.finanzbear.de")
        XCTAssertEqual(AppGroup.migrated("https://finanzbear.de/"), "https://app.finanzbear.de")
        XCTAssertEqual(AppGroup.migrated("https://www.finanzbear.de"), "https://app.finanzbear.de")
    }

    func testAddressWithoutScheme() {
        XCTAssertEqual(AppGroup.migrated("app.finanzbear.de"), "https://app.finanzbear.de")
        XCTAssertEqual(AppGroup.migrated(" app.finanzbear.de/ "), "https://app.finanzbear.de")
        XCTAssertEqual(AppGroup.migrated("finanzbear.de"), "https://app.finanzbear.de")
        XCTAssertEqual(AppGroup.migrated("nas.local:8080"), "https://nas.local:8080")
        XCTAssertEqual(AppGroup.migrated(""), "")
        XCTAssertEqual(AppGroup.migrated("  "), "")
    }

    func testOtherServersStay() {
        XCTAssertEqual(AppGroup.migrated("https://app.finanzbear.de"), "https://app.finanzbear.de")
        XCTAssertEqual(AppGroup.migrated("https://finanzbear.example.org"), "https://finanzbear.example.org")
        XCTAssertEqual(AppGroup.migrated("http://127.0.0.1:8080"), "http://127.0.0.1:8080")
    }
}
