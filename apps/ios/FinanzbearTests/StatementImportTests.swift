import XCTest
@testable import finanzbear

/// Automatic statement import in the app engine (JavaScriptCore): CAMT/MT940 parsing,
/// IBAN → account, balance, no duplicates; and the watched statements folder.
@MainActor
final class StatementImportTests: XCTestCase {
    static let camt = #"""
<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>TEST</MsgId><CreDtTm>2026-12-04T08:00:00</CreDtTm></GrpHdr>
    <Stmt>
      <Id>1</Id>
      <Acct><Id><IBAN>DE89 3704 0044 0532 0130 00</IBAN></Id></Acct>
      <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">1000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-01</Dt></Dt></Bal>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">2056.10</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-04</Dt></Dt></Bal>
      <Ntry>
        <Amt Ccy="EUR">54.90</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-02</Dt></BookgDt><ValDt><Dt>2026-12-02</Dt></ValDt>
        <NtryDtls><TxDtls>
          <RltdPties><Cdtr><Pty><Nm>REWE Markt GmbH</Nm></Pty></Cdtr></RltdPties>
          <RmtInf><Ustrd>Kartenzahlung</Ustrd><Ustrd>01.12.2026</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">1200.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-03</Dt></BookgDt>
        <NtryDtls><TxDtls>
          <RltdPties><Dbtr><Pty><Nm>Arbeitgeber AG</Nm></Pty></Dbtr></RltdPties>
          <RmtInf><Ustrd>Gehalt Dezember</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">89.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-04</Dt></BookgDt>
        <NtryDtls><TxDtls>
          <RltdPties><Cdtr><Nm>Stadtwerke</Nm></Cdtr></RltdPties>
          <RmtInf><Ustrd>Abschlag Strom</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">10.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>PDNG</Cd></Sts>
        <BookgDt><Dt>2026-12-04</Dt></BookgDt>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>
"""#
    static let sta = #"""
:20:STARTUMSE
:25:12030000/1020304050
:28C:00001/001
:60F:C261201EUR1000,00
:61:2612021202DR54,90NMSCNONREF
:86:106?00KARTENZAHLUNG?20REWE Markt sagt danke?2101.12.2026?32REWE MARKT GMBH
:61:2612031203CR1200,00NMSCNONREF
:86:166?00GUTSCHRIFT?20Gehalt Dezember?32ARBEITGEBER AG
:62F:C261203EUR2145,10
-
"""#

    private func store(iban: String) async throws -> (PlanStore, URL) {
        let id = "test-stmt-\(UUID().uuidString.lowercased())"
        let s = PlanStore(planId: id, api: API(server: "https://example.invalid", token: nil, local: true), myUserId: "local", local: true)
        await s.start()
        let url = Bundle(for: Self.self).url(forResource: "demo-basic", withExtension: "json", subdirectory: "Fixtures")!
        var p: Project = try await Engine.shared.call("core.parseProject", [try JSONDecoder().decode(JSON.self, from: Data(contentsOf: url))])
        let person = try XCTUnwrap(p.persons.first)
        p.accounts.removeAll { $0.id == person.id }
        p.accounts.append(Account(aliases: nil, archived: nil, balance: nil, balanceDate: nil, bank: "", creditLimit: nil, fundedBy: nil, iban: iban, id: person.id, identifiers: nil, ignoredRecurring: nil, internalPatterns: nil, kind: .giro, name: "", nextMonthFrom: nil, note: "", order: nil, owner: nil, settlementDay: nil, statements: [:]))
        await s.seed(p)
        return (s, URL.applicationSupportDirectory.appending(path: "plans/\(id).json"))
    }

    func testCamtAndMt940InTheAppEngine() async throws {
        let (s, file) = try await store(iban: "DE89370400440532013000")
        defer { try? FileManager.default.removeItem(at: file) }
        let before = s.project!.bookings.count
        let r = try await StatementImport.run([(name: "a.xml", data: Data(Self.camt.utf8))], store: s)
        XCTAssertEqual(r.count, 1)
        XCTAssertEqual(r.first?.format, "camt")
        XCTAssertEqual(r.first?.added, 3)
        XCTAssertTrue(r.first?.balanceSet ?? false)
        XCTAssertEqual(s.project!.bookings.count, before + 3)
        let acc = s.project!.accounts.first { $0.iban == "DE89370400440532013000" }
        XCTAssertEqual(acc?.balance, 2056.1)
        XCTAssertTrue(StatementImport.summary(r).contains("3 neue Buchungen"))

        // Same file again and MT940 of another account: no duplicates, unknown account reported.
        let again = try await StatementImport.run([(name: "a.xml", data: Data(Self.camt.utf8)), (name: "b.sta", data: Data(Self.sta.utf8))], store: s)
        XCTAssertEqual(again.map(\.added), [0, 0])
        XCTAssertEqual(again.map(\.format), ["camt", "mt940"])
        XCTAssertNil(again.last?.account)
        XCTAssertEqual(s.project!.bookings.count, before + 3)
        await s.shutdown()
    }

    func testWatchedFolderImportsOnlyNewFiles() async throws {
        let (s, file) = try await store(iban: "DE89370400440532013000")
        let dir = FileManager.default.temporaryDirectory.appending(path: "fb-stmt-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: file)
            try? FileManager.default.removeItem(at: dir)
            StatementFolder.clear()
        }
        try Data("old".utf8).write(to: dir.appending(path: "old.csv"))
        try StatementFolder.set(dir)
        let nothing = await StatementFolder.scan(store: s)
        XCTAssertNil(nothing, "files already there when the folder was chosen are not imported")
        try Data(Self.camt.utf8).write(to: dir.appending(path: "dezember.xml"))
        let message = await StatementFolder.scan(store: s)
        XCTAssertEqual(message.map { $0.contains("3 neue Buchungen") }, true)
        let second = await StatementFolder.scan(store: s)
        XCTAssertNil(second, "a file is imported once")
        await s.shutdown()
    }
}
