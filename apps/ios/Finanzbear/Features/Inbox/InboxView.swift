import QuickLook
import SwiftUI

// Documents shared into finanzbear (share sheet → Paperless) wait in the App Group inbox
// until they are linked to an entry or captured as an expense.

/// The inbox of the App Group, re-read when the app comes to the foreground.
@MainActor
@Observable
final class Inbox {
    static let shared = Inbox()
    private(set) var items: [InboxItem] = InboxFile.load()

    func reload() { items = InboxFile.load() }

    func items(for planId: String?) -> [InboxItem] {
        items.filter { $0.planId == planId }.sorted { $0.added > $1.added }
    }

    func remove(_ item: InboxItem) {
        InboxFile.remove(docId: item.docId, planId: item.planId)
        reload()
    }
}

/// "Neue Dokumente (n) – zuordnen" (for Start); nothing while the inbox is empty.
struct InboxBanner: View {
    @Environment(AppModel.self) private var model
    @State private var open = false

    var body: some View {
        let items = Inbox.shared.items(for: model.selectedPlanId)
        Group {
            if !items.isEmpty {
                Button { open = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "tray.and.arrow.down")
                            .font(.title3)
                            .foregroundStyle(Theme.accent)
                            .frame(width: 36, height: 36)
                            .background(Theme.accent.opacity(0.15), in: .rect(cornerRadius: 10))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Neue Dokumente (\(items.count)) – zuordnen").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                            Text(items.map(\.title).prefix(2).joined(separator: ", ")).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.faint)
                    }
                    .padding(12)
                    .background(Theme.surface, in: .rect(cornerRadius: 14))
                }
                .buttonStyle(.plain)
                .accessibilityHint("Geteilte Dokumente einem Eintrag zuordnen")
            }
        }
        .onAppear { Inbox.shared.reload() }
        .sheet(isPresented: $open) {
            InboxSheet().environment(model).formSheet()
        }
    }
}

/// The list of shared documents; each one opens the assignment.
struct InboxSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let items = Inbox.shared.items(for: model.selectedPlanId)
        NavigationStack {
            List {
                if items.isEmpty {
                    Text("Alles zugeordnet.").foregroundStyle(Theme.muted)
                }
                ForEach(items) { item in
                    NavigationLink {
                        InboxAssignView(item: item)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.title.isEmpty ? String(localized: "Dokument \(item.docId)") : item.title).foregroundStyle(Theme.text)
                            Text(String(localized: "Geteilt am \(Fmt.date(item.added))") + (item.created.map { String(localized: " · Datum \(Fmt.date($0))") } ?? ""))
                                .font(.footnote).foregroundStyle(Theme.muted)
                        }
                    }
                    .swipeActions {
                        Button("Entfernen", role: .destructive) { Inbox.shared.remove(item) }
                    }
                    .listRowBackground(Theme.surface)
                }
                if !items.isEmpty {
                    Section {} footer: {
                        Text("Die Dokumente liegen schon in Paperless. „Entfernen“ nimmt sie nur aus dieser Liste.")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Neue Dokumente")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
            }
            .onChange(of: items.isEmpty) { _, empty in if empty { dismiss() } }
        }
        .presentationBackground(Theme.bg)
    }
}

/// One entry of the plan a document can be linked to.
private struct DocTarget: Identifiable, Hashable {
    /// Kind for `native.linkDocument`.
    let kind: String
    let entityId: String
    let label: String
    let title: String
    let date: String
    let amount: Double?
    var id: String { "\(kind):\(entityId)" }
    var symbol: String {
        switch kind {
        case "cost": "cart"
        case "income": "arrow.up"
        case "debt": "creditcard"
        case "savings": "banknote"
        case "booking": "list.bullet.rectangle"
        case "fuelup": "fuelpump"
        default: "person.2"
        }
    }
}

private func targets(_ p: Project) -> [DocTarget] {
    var out: [DocTarget] = []
    for c in p.costs { out.append(DocTarget(kind: "cost", entityId: c.id, label: c.interval == .once ? String(localized: "Ausgabe") : String(localized: "Fixkosten"), title: c.name, date: c.startDate, amount: c.amount)) }
    for i in p.incomes { out.append(DocTarget(kind: "income", entityId: i.id, label: String(localized: "Einnahme"), title: i.name, date: i.startDate, amount: i.amount)) }
    for d in p.debts { out.append(DocTarget(kind: "debt", entityId: d.id, label: String(localized: "Kredit"), title: d.provider.isEmpty ? d.name : "\(d.name) · \(d.provider)", date: d.firstDueDate, amount: d.amount)) }
    for s in p.savings { out.append(DocTarget(kind: "savings", entityId: s.id, label: String(localized: "Sparen"), title: s.name, date: s.startDate, amount: s.rate)) }
    for b in p.bookings {
        let t = b.payee.isEmpty ? b.purpose : b.payee
        out.append(DocTarget(kind: "booking", entityId: b.id, label: String(localized: "Buchung"), title: t.isEmpty ? String(localized: "Buchung") : t, date: b.date, amount: b.amount))
    }
    for f in p.fuelUps { out.append(DocTarget(kind: "fuelup", entityId: f.id, label: String(localized: "Tanken"), title: f.station.name.isEmpty ? String(localized: "Tanken") : f.station.name, date: f.date, amount: f.amount)) }
    for e in p.expenses { out.append(DocTarget(kind: "expense", entityId: e.id, label: String(localized: "Auslage"), title: e.description.isEmpty ? String(localized: "Auslage") : e.description, date: e.date, amount: e.amount)) }
    return out
}

/// Pick the entry for one document (search across all entries), or capture it as an expense.
private struct InboxAssignView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let item: InboxItem
    @State private var query = ""
    @State private var expense = false
    @State private var preview: URL?
    @State private var error: String?

    var body: some View {
        let store = model.store
        let what = store?.scenarioId != nil
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.title.isEmpty ? String(localized: "Dokument \(item.docId)") : item.title).font(.headline)
                    if let c = item.created { Text("Datum \(Fmt.date(c))").font(.footnote).foregroundStyle(Theme.muted) }
                }
                if let url = InboxFile.fileURL(item) {
                    Button("Ansehen", systemImage: "eye") { preview = url }
                }
                Button("Als Ausgabe erfassen", systemImage: "cart.badge.plus") { expense = true }
                    .disabled(what || store?.project == nil)
            }
            .listRowBackground(Theme.surface)
            if what {
                Section { Label("Im Planspiel werden keine Dokumente verknüpft – bitte erst zum echten Plan wechseln.", systemImage: "info.circle").font(.footnote).foregroundStyle(Theme.warn) }
            }
            if let error {
                Section { Text(error).font(.footnote).foregroundStyle(Theme.neg) }
            }
            if let project = store?.project, !what {
                Section(query.isEmpty ? String(localized: "Passende Einträge") : String(localized: "Treffer")) {
                    let rows = results(project)
                    if rows.isEmpty { Text("Nichts gefunden.").foregroundStyle(Theme.muted) }
                    ForEach(rows) { t in
                        Button { Task { await link(t) } } label: { row(t) }
                    }
                }
                .listRowBackground(Theme.surface)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle("Zuordnen")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Eintrag suchen")
        .quickLookPreview($preview)
        .sheet(isPresented: $expense) {
            DocumentExpenseSheet(
                docId: item.docId, title: item.title, date: item.created,
                file: InboxFile.fileURL(item), mime: item.mime
            ) { _ in
                expense = false
                Inbox.shared.remove(item)
                dismiss()
            }
            .environment(model)
            .formSheet()
        }
    }

    private func row(_ t: DocTarget) -> some View {
        HStack(spacing: 12) {
            Image(systemName: t.symbol).foregroundStyle(Theme.accent).frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(t.title).foregroundStyle(Theme.text).lineLimit(1)
                Text(verbatim: "\(t.label) · \(Fmt.date(t.date))").font(.footnote).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 8)
            if let a = t.amount { Text(Fmt.money(a)).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted) }
        }
    }

    /// Search: every word must appear in title, kind or amount. Without a search: entries
    /// closest to the document's date (bookings and one-offs around a receipt).
    private func results(_ p: Project) -> [DocTarget] {
        let all = targets(p)
        let words = query.lowercased().split(separator: " ").map(String.init)
        if !words.isEmpty {
            return Array(all.filter { t in
                let hay = "\(t.title) \(t.label) \(t.amount.map { Fmt.number(abs($0)) } ?? "")".lowercased()
                return words.allSatisfy { hay.contains($0) }
            }.sorted { $0.date > $1.date }.prefix(60))
        }
        let ref = day(item.created ?? item.added)
        return Array(all.map { ($0, abs(day($0.date) - ref)) }.sorted { $0.1 < $1.1 }.prefix(20).map(\.0))
    }

    /// "YYYY-MM-DD" → a day number (only for comparing distances).
    private func day(_ iso: String) -> Int {
        let p = iso.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return .max / 2 }
        return p[0] * 372 + p[1] * 31 + p[2]
    }

    private struct Ref: Encodable, Sendable {
        let title: String
        let added: String
    }

    private func link(_ t: DocTarget) async {
        guard let store = model.store, let project = store.project else { return }
        do {
            let next: Project = try await Engine.shared.call("native.linkDocument", [project, t.kind, t.entityId, String(item.docId), Ref(title: item.title, added: todayISO())])
            await store.update(next)
            Inbox.shared.remove(item)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
