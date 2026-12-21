import SwiftUI

// "Bank verbinden": one search over both ways to a bank, the app picks the way.
//   - in the FinTS list of the Deutsche Kreditwirtschaft → FinTS (free, no own key, for everyone)
//   - otherwise at Enable Banking and an own application is stored → Enable Banking
//     (server mode: through the server; local mode: from the device)
//   - otherwise: hint (own application, or statement import)
// A bank in both lists shows up as FinTS; the context menu still offers Enable Banking.

// ---------- FinTS bank list (scripts/fints-banks.sh → Resources/fints-banks.json, not in git) ----------

struct FintsBank: Hashable, Sendable {
    let blz: String
    let name: String
    let city: String
    let url: String
    let bic: String
}

enum FintsBanks {
    static let all: [FintsBank] = {
        guard let u = Bundle.main.url(forResource: "fints-banks", withExtension: "json"),
              let data = try? Data(contentsOf: u),
              let rows = try? JSONDecoder().decode([[String]].self, from: data) else { return [] }
        return rows.compactMap { r in r.count >= 5 ? FintsBank(blz: r[0], name: r[1], city: r[2], url: r[3], bic: r[4]) : nil }
    }()
    private static let index: [String: FintsBank] = Dictionary(all.map { ($0.blz, $0) }, uniquingKeysWith: { a, _ in a })

    static var available: Bool { !all.isEmpty }
    /// The FinTS bank of a German IBAN (its BLZ), if the list has it.
    static func forIban(_ iban: String) -> FintsBank? {
        let i = iban.replacingOccurrences(of: " ", with: "").uppercased()
        guard i.hasPrefix("DE"), i.count == 22 else { return nil }
        return byBlz(String(i.dropFirst(4).prefix(8)))
    }
    static func byBlz(_ blz: String) -> FintsBank? { blz.count == 8 ? index[blz] : nil }

    /// BLZ prefix, BIC, or every word in name/place.
    static func search(_ q: String, limit: Int = 30) -> [FintsBank] {
        let t = q.trimmingCharacters(in: .whitespaces)
        guard t.count >= 2 else { return [] }
        if t.allSatisfy(\.isNumber) { return Array(all.filter { $0.blz.hasPrefix(t) }.prefix(limit)) }
        let words = t.lowercased().split(separator: " ").map(String.init)
        let hits = all.filter { b in
            let hay = "\(b.name) \(b.city) \(b.bic)".lowercased()
            return words.allSatisfy { hay.contains($0) }
        }
        // Names that start with the query first (e.g. "ing" → ING before Sparkasse Göttingen).
        let first = words[0]
        return Array(hits.sorted { ($0.name.lowercased().hasPrefix(first) ? 0 : 1, $0.name) < ($1.name.lowercased().hasPrefix(first) ? 0 : 1, $1.name) }.prefix(limit))
    }

    /// For matching names across both lists ("Sparkasse Karlsruhe" = "Sparkasse  Karlsruhe eG").
    static func key(_ name: String) -> String {
        var s = name.lowercased().folding(options: .diacriticInsensitive, locale: Locale(identifier: "de_DE"))
        for suffix in [" eg", " ag", " e.g.", " a.g."] where s.hasSuffix(suffix) { s.removeLast(suffix.count) }
        return s.filter { $0.isLetter || $0.isNumber }
    }
}

// ---------- the sheet ----------

struct BankConnectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// Server mode: the server's Enable Banking (own key stored there).
    let bank: KontenBank

    private struct EbBank: Hashable { let name: String; let country: String }
    private enum Next: Identifiable {
        case fints(FintsBank)
        case eb(EbBank, account: String)
        var id: String {
            switch self {
            case .fints(let b): "f:\(b.blz)"
            case .eb(let b, let a): "e:\(b.country):\(b.name):\(a)"
            }
        }
    }

    @State private var query = ""
    @State private var country = "DE"
    @State private var ebBanks: [EbBank]?
    @State private var ebError: String?
    @State private var pickAccount: EbBank?
    @State private var next: Next?

    private var fintsOn: Bool { Fints.available && FintsBanks.available }
    /// An own Enable Banking application can be used (server: stored there; local: in the keychain).
    private var ebOn: Bool { model.local ? EnableBankingKey.stored : bank.ownKey }

    var body: some View {
        NavigationStack {
            List {
                if let pickAccount {
                    accountPicker(pickAccount)
                } else {
                    results
                }
            }
            .kontenForm()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Bankname oder Bankleitzahl")
            .navigationTitle(pickAccount?.name ?? String(localized: "Bank verbinden"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(pickAccount == nil ? String(localized: "Abbrechen") : String(localized: "Zurück")) { if pickAccount == nil { dismiss() } else { pickAccount = nil } }
                }
            }
            .task(id: country) { await loadEb() }
            .sheet(item: $next, onDismiss: { dismiss() }) { n in
                switch n {
                case .fints(let b): FintsConnectSheet(preset: b).formSheet()
                case .eb(let b, let account):
                    if model.local {
                        EbConnectSheet(planAccount: account, preset: (b.name, b.country)).presentationBackground(Theme.bg).formSheet()
                    } else {
                        KontenConnectSheet(account: account, bank: bank, preset: KontenAspsp(name: b.name, country: b.country)).presentationBackground(Theme.bg).formSheet()
                    }
                }
            }
        }
    }

    // ---------- search results ----------

    @ViewBuilder
    private var results: some View {
        let q = query.trimmingCharacters(in: .whitespaces)
        let fints = fintsOn ? FintsBanks.search(q) : []
        let fintsKeys = Set(fints.map { FintsBanks.key($0.name) })
        let ebAll = filteredEb(q)
        // Same bank in both lists: shown once, as FinTS.
        let eb = ebAll.filter { !fintsKeys.contains(FintsBanks.key($0.name)) }

        if q.count < 2 {
            Section {
                Text(intro).font(.footnote).foregroundStyle(Theme.muted)
            }
            .listRowBackground(Theme.surface)
        }
        if !fints.isEmpty {
            Section {
                ForEach(fints, id: \.self) { b in
                    Button { next = .fints(b) } label: {
                        row(b.name, sub: String(localized: "\(b.city) · BLZ \(b.blz)"), way: "direkt (FinTS)")
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        if let twin = ebAll.first(where: { FintsBanks.key($0.name) == FintsBanks.key(b.name) }) {
                            Button("Stattdessen über Enable Banking", systemImage: "arrow.triangle.branch") { pickAccount = twin }
                        }
                    }
                }
            } header: {
                Text("Direkt per FinTS")
            } footer: {
                Text("Kostenlos und ohne Umweg: finanzbear spricht direkt mit der Bank. Abgerufen wird, wenn die App offen ist.")
            }
            .listRowBackground(Theme.surface)
        }
        if !eb.isEmpty {
            Section {
                ForEach(eb, id: \.self) { b in
                    Button { pickAccount = b } label: { row(b.name, sub: b.country, way: "über Enable Banking") }.buttonStyle(.plain)
                }
            } header: {
                Text("Über Enable Banking")
            } footer: {
                Text(model.local ? String(localized: "Mit deiner eigenen Enable-Banking-Anwendung, beim Öffnen der App abgerufen.") : String(localized: "Mit deiner eigenen Enable-Banking-Anwendung, mehrmals täglich vom Server abgerufen."))
            }
            .listRowBackground(Theme.surface)
        }
        if ebOn {
            Section {
                Picker("Land (Enable Banking)", selection: $country) {
                    ForEach(KontenBank.countries, id: \.code) { c in Text(c.label).tag(c.code) }
                }
                if ebBanks == nil && ebError == nil { ProgressView("Lade Banken …") }
                if let ebError { Text(ebError).font(.footnote).foregroundStyle(Theme.neg) }
            }
            .listRowBackground(Theme.surface)
        }
        if q.count >= 2 && fints.isEmpty && eb.isEmpty {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Keine Bank gefunden.").font(.subheadline.weight(.semibold))
                    Text(ebOn
                         ? String(localized: "Probier einen anderen Namen oder die Bankleitzahl. Ohne Schnittstelle (z. B. viele Kreditkarten) bleibt der Kontoauszug-Import (CSV, CAMT, MT940).")
                         : String(localized: "Banken ohne FinTS (z. B. PayPal, Revolut, Volkswagen Bank) gehen mit einer eigenen, kostenlosen Enable-Banking-Anwendung – oder per Kontoauszug-Import."))
                        .font(.footnote).foregroundStyle(Theme.muted)
                    if !ebOn { Link("Anleitung Enable Banking", destination: BankKeySection.guide).font(.footnote) }
                }
            }
            .listRowBackground(Theme.surface)
        }
    }

    private var intro: String {
        switch (fintsOn, ebOn) {
        case (true, true): String(localized: "Bankname oder Bankleitzahl eingeben. Deutsche Banken verbindet finanzbear direkt per FinTS, alle anderen (z. B. PayPal, Revolut) über deine Enable-Banking-Anwendung.")
        case (true, false): String(localized: "Bankname oder Bankleitzahl eingeben – deutsche Banken verbindet finanzbear direkt per FinTS. Für PayPal, Revolut & Co. brauchst du eine eigene Enable-Banking-Anwendung.")
        case (false, true): String(localized: "Bankname eingeben – verbunden wird über deine Enable-Banking-Anwendung.")
        case (false, false): String(localized: "Für den Abruf brauchst du eine eigene Enable-Banking-Anwendung.")
        }
    }

    private func row(_ name: String, sub: String, way: LocalizedStringKey) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(name).foregroundStyle(Theme.text)
                Text(sub).font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer()
            Text(way).font(.caption2).foregroundStyle(Theme.faint)
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.faint)
        }
        .contentShape(Rectangle())
    }

    // ---------- Enable Banking: which account of the plan ----------

    @ViewBuilder
    private func accountPicker(_ b: EbBank) -> some View {
        let options = (model.store?.project.map { KT.accountOptions($0) } ?? []).filter { o in !linkedAccounts.contains(o.id) }
        Section {
            ForEach(options, id: \.id) { o in
                Button { next = .eb(b, account: o.id) } label: {
                    HStack {
                        Text(o.name).foregroundStyle(Theme.text)
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Theme.faint)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if options.isEmpty { Text("Alle Konten sind schon verbunden.").foregroundStyle(Theme.muted) }
        } header: {
            Text("In welches Konto?")
        } footer: {
            Text("Du meldest dich gleich bei \(b.name) an; danach geht es automatisch zurück zu finanzbear.")
        }
        .listRowBackground(Theme.surface)
    }

    private var linkedAccounts: Set<String> {
        model.local ? Set(EbConnections.load().filter { $0.planId == model.store?.planId }.map(\.planAccount)) : Set(bank.links.map(\.account))
    }

    // ---------- Enable Banking bank list ----------

    private func filteredEb(_ q: String) -> [EbBank] {
        guard q.count >= 2, let all = ebBanks else { return [] }
        let words = q.lowercased().split(separator: " ").map(String.init)
        return Array(all.filter { b in words.allSatisfy { b.name.lowercased().contains($0) } }.prefix(30))
    }

    private func loadEb() async {
        guard ebOn else { return }
        ebBanks = nil
        ebError = nil
        do {
            if model.local {
                struct B: Decodable, Sendable { let name: String; let country: String }
                let list: [B] = try await Engine.shared.callAsync("enablebanking.aspsps", [country])
                ebBanks = list.map { EbBank(name: $0.name, country: $0.country) }
            } else {
                ebBanks = try await bank.aspsps(country).compactMap { a in a.name.map { EbBank(name: $0, country: a.country ?? country) } }
            }
        } catch {
            ebError = error.localizedDescription
        }
    }
}
