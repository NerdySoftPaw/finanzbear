import XCTest
@testable import finanzbear

/// FinTS bank list (only in builds made with scripts/fints-banks.sh) and the name matching
/// "Bank verbinden" uses to show a bank once when it is in both lists.
final class BankConnectTests: XCTestCase {
    func testNameKey() {
        XCTAssertEqual(FintsBanks.key("Volksbank Teltow-Fläming eG"), FintsBanks.key("Volksbank Teltow-Flaming"))
        XCTAssertEqual(FintsBanks.key("Sparkasse Karlsruhe"), "sparkassekarlsruhe")
        XCTAssertNotEqual(FintsBanks.key("Sparkasse Karlsruhe"), FintsBanks.key("Sparkasse Köln"))
    }

    func testListLookupAndSearch() throws {
        try XCTSkipUnless(FintsBanks.available, "Build ohne Bankenliste (scripts/fints-banks.sh)")
        XCTAssertEqual(FintsBanks.byBlz("12030000")?.url, "https://fints.dkb.de/fints")
        XCTAssertNil(FintsBanks.byBlz("1203"))
        XCTAssertEqual(FintsBanks.search("ing").first?.name, "ING-DiBa")
        XCTAssertTrue(FintsBanks.search("sparkasse karlsruhe").contains { $0.blz == "66050101" })
        XCTAssertTrue(FintsBanks.search("6605").allSatisfy { $0.blz.hasPrefix("6605") })
        XCTAssertTrue(FintsBanks.search("x").isEmpty)
        XCTAssertTrue(FintsBanks.search("paypal").isEmpty)
        // "Auf FinTS umstellen": the bank from the account's IBAN.
        XCTAssertEqual(FintsBanks.forIban("DE02 1203 0000 0000 2020 51")?.blz, "12030000")
        XCTAssertNil(FintsBanks.forIban("LT121000011101001000"))
    }
}
