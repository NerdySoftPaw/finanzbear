import SwiftUI

/// Planen: hub for forecast, loans, savings, analysis and the what-if mode ("Planspiel").
/// Counterpart of PlanHub in web/src/components/Hubs.tsx.
struct PlanenView: View {
    @Environment(AppModel.self) private var model
    var open: (Area) -> Void = { _ in }

    @State private var affording = false
    @State private var naming = false
    @State private var newName = ""

    var body: some View {
        Group {
            if let store = model.store, let project = store.project {
                list(store, project, store.summary)
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground()
        .navigationTitle("Planen")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $affording) { AffordSheet().formSheet() }
        .alert("Neues Planspiel", isPresented: $naming) {
            TextField("Name", text: $newName)
            Button("Abbrechen", role: .cancel) {}
            Button("Anlegen") { create(newName) }
        }
    }

    private func list(_ store: PlanStore, _ project: Project, _ s: Summary?) -> some View {
        let debt = s?.debtByOwner.reduce(0) { $0 + $1.amount } ?? 0
        let saved = s?.savingsByOwner.reduce(0) { $0 + $1.amount } ?? 0
        let active = store.scenarios.first { $0.id == store.scenarioId }
        return List {
            Section {
                planspiel(store, active)
            }
            .listRowBackground(active != nil ? Theme.plan.opacity(0.10) : Theme.surface)

            Section {
                NavigationLink { VorhersageView() } label: {
                    HubRow(symbol: "chart.line.uptrend.xyaxis", tone: .accent, title: "Vorhersage",
                           value: s.map { "\(Fmt.money($0.balance)) / Monat" } ?? "…",
                           sub: "Rest diesen Monat · Vorhersage für 12 bis 60 Monate")
                }
                NavigationLink { KrediteView() } label: {
                    HubRow(symbol: "creditcard.and.123", tone: .warn, title: "Kredite & Raten",
                           value: project.debts.isEmpty ? "Keine Kredite" : "\(Fmt.money(debt)) offen",
                           sub: project.debts.isEmpty ? "Kredite, Ratenkäufe, später bezahlen" : "\(project.debts.count) laufend · \(Fmt.money(s?.totalDebt ?? 0)) / Monat")
                }
                NavigationLink { SparenView() } label: {
                    HubRow(symbol: "banknote", tone: .pos, title: "Sparen",
                           value: project.savings.isEmpty ? "Noch kein Sparziel" : Fmt.money(saved),
                           sub: project.savings.isEmpty ? "Notgroschen, Urlaub, Rücklage für Jahreskosten" : "\(project.savings.count) Sparkonten · \(Fmt.money(s?.totalSavings ?? 0)) / Monat")
                }
                NavigationLink { AuswertungView() } label: {
                    HubRow(symbol: "chart.bar.xaxis", tone: .accent, title: "Auswertung", value: nil,
                           sub: "Kategorien, Budgets, Vermögen, Abos, Monatsvergleich, Verlauf, Monatsplan")
                }
            }
            .listRowBackground(Theme.surface)

            Section {
                Button { affording = true } label: {
                    HStack(spacing: 14) {
                        Taler(pose: .think, size: 42)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Kann ich mir das leisten?").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                            Text("Kauf oder Ratenkauf eingeben – Taler rechnet gegen Plan und Kontostand").font(.footnote).foregroundStyle(Theme.muted)
                        }
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.faint)
                    }
                    .padding(.vertical, 4)
                }
            }
            .listRowBackground(Theme.surface)
        }
        .scrollContentBackground(.hidden)
    }

    @ViewBuilder
    private func planspiel(_ store: PlanStore, _ active: ScenarioInfo?) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "flask").font(.headline).foregroundStyle(Theme.plan)
                Text(active.map { "Planspiel: \($0.name)" } ?? "Planspiel").font(.headline).foregroundStyle(Theme.plan)
                Spacer()
                Menu {
                    ForEach(store.scenarios, id: \.id) { sc in
                        Button {
                            Task { await store.setScenario(sc.id == store.scenarioId ? nil : sc.id) }
                        } label: {
                            if sc.id == store.scenarioId { Label(sc.name, systemImage: "checkmark") } else { Text(sc.name) }
                        }
                    }
                    Divider()
                    Button("Neues Planspiel …", systemImage: "plus") {
                        newName = ""
                        naming = true
                    }
                    if active != nil {
                        Button("Planmodus beenden (echte Daten)", systemImage: "xmark.circle") { Task { await store.setScenario(nil) } }
                    }
                } label: {
                    Text(active != nil ? "● Planspiel" : "Planspiel")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .foregroundStyle(active != nil ? Color.black : Theme.plan)
                        .background(active != nil ? Theme.plan : Theme.plan.opacity(0.14), in: .capsule)
                }
            }
            Text(active != nil
                 ? "Echte Daten bleiben unverändert\(active!.changes > 0 ? " · \(Int(active!.changes)) \(active!.changes == 1 ? "Änderung" : "Änderungen")" : "")."
                 : "Was wäre, wenn … Umschuldung, Sondertilgung oder neue Kosten ausprobieren, ohne echte Daten zu ändern.")
                .font(.footnote).foregroundStyle(Theme.muted)
            NavigationLink { PlanspieleView() } label: {
                Text(store.scenarios.isEmpty ? "Planspiele" : "Planspiele verwalten (\(store.scenarios.count))")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.plan)
            }
        }
        .padding(.vertical, 4)
    }

    private func create(_ name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty, let store = model.store, let me = model.me else { return }
        let id = UUID().uuidString.lowercased()
        Task {
            await store.mutate("createScenario", [id, trimmed, me.id])
            await store.setScenario(id)
        }
    }
}

/// One hub row: icon tile, title, key figure, short status.
private struct HubRow: View {
    let symbol: String
    let tone: Tone
    let title: String
    let value: String?
    let sub: String

    var body: some View {
        HStack(spacing: 14) {
            ToneTile(symbol: symbol, tone: tone)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.subheadline.weight(.semibold))
                if let value { Text(value).font(.headline.monospacedDigit()) }
                Text(sub).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
            }
        }
        .padding(.vertical, 4)
    }
}
