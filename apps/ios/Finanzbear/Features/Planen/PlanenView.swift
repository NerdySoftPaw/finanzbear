import SwiftUI

/// Planen: hub for forecast, loans, savings, analysis and the what-if mode ("Planspiel").
/// Counterpart of PlanHub in web/src/components/Hubs.tsx.
struct PlanenView: View {
    @Environment(AppModel.self) private var model
    var open: (Area) -> Void = { _ in }

    @State private var affording = false
    /// Expected balance per month (core.projection), drawn over the full width.
    @State private var curve: [AccountMood.Point] = []

    var body: some View {
        Group {
            if let store = model.store, let project = store.project {
                page(store, project, store.summary)
                    .task(id: store.revision) { await derive(project) }
            } else {
                ProgressView("Lade Plan …").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .pageBackground(.planning)
        .navigationTitle("Planen")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $affording) { AffordSheet().formSheet() }
    }

    private func page(_ store: PlanStore, _ project: Project, _ s: Summary?) -> some View {
        let debt = s?.debtByOwner.reduce(0) { $0 + $1.amount } ?? 0
        let saved = s?.savingsByOwner.reduce(0) { $0 + $1.amount } ?? 0
        let active = store.scenarios.first { $0.id == store.scenarioId }
        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 0) {
                    HeroHead(label: active.map { String(localized: "Planspiel: \($0.name)") } ?? String(localized: "Vorhersage"), value: s?.balance, color: (s?.balance ?? 0) < 0 ? Theme.neg : Theme.text,
                             sub: (s?.balance ?? 0) < 0 ? String(localized: "fehlen jeden Monat") : String(localized: "bleiben jeden Monat übrig"))
                    if curve.count > 2 {
                        BalanceCurve(past: [], future: curve, color: active != nil ? Theme.plan : Theme.accent)
                            .frame(height: 120).padding(.horizontal, -16).padding(.bottom, -48)
                    } else {
                        Color.clear.frame(height: 16)
                    }
                    HStack(spacing: 8) {
                        NavigationLink { KrediteView() } label: {
                            MetricTile(label: String(localized: "Kredite & Raten"), value: project.debts.isEmpty ? String(localized: "keine") : Fmt.money(debt),
                                       sub: project.debts.isEmpty ? String(localized: "Kredit oder Ratenkauf anlegen") : String(localized: "offen, Rate \(Fmt.money(s?.totalDebt ?? 0))"), color: project.debts.isEmpty ? Theme.text : Theme.warnText)
                        }
                        NavigationLink { SparenView() } label: {
                            MetricTile(label: String(localized: "Sparen"), value: project.savings.isEmpty ? String(localized: "noch nichts") : Fmt.money(saved),
                                       sub: project.savings.isEmpty ? String(localized: "Notgroschen, Urlaub …") : String(localized: "Rate \(Fmt.money(s?.totalSavings ?? 0))"), color: project.savings.isEmpty ? Theme.text : Theme.posText)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .background(.ultraThinMaterial.opacity(0.5), in: .rect(cornerRadius: 24))
                    .buttonStyle(.plain)
                }
                if let active { planBanner(store, active) }
                WideColumns {
                    afford
                    rows(store)
                }
                .padding(.top, 8)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 32)
        }
    }

    private var afford: some View {
        HStack(alignment: .bottom, spacing: 8) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Kann ich mir das leisten?").font(.title3.weight(.semibold))
                Text("Taler rechnet gegen Plan und Kontostand.").font(.footnote).foregroundStyle(Theme.muted)
                Button("Taler fragen") { affording = true }.buttonStyle(.primary(.white)).padding(.top, 8)
            }
            Spacer(minLength: 0)
            Taler(pose: .think, size: 160).padding(.top, -40).padding(.bottom, -8)
        }
        .card()
        .background(LinearGradient(colors: [.clear, Theme.orange.opacity(0.22)], startPoint: .leading, endPoint: .trailing).clipShape(.rect(cornerRadius: 24)))
    }

    private func rows(_ store: PlanStore) -> some View {
        VStack(spacing: 0) {
            NavigationLink { VorhersageView() } label: {
                HubRow(symbol: "chart.line.uptrend.xyaxis", tone: Theme.accent, title: "Vorhersage", sub: String(localized: "Diagramme für 12 bis 60 Monate"))
            }
            Divider().overlay(.white.opacity(0.06))
            NavigationLink { AuswertungView() } label: {
                HubRow(symbol: "chart.bar.xaxis", tone: Theme.accent, title: "Auswertung", sub: String(localized: "Kategorien, Budgets, Verlauf"))
            }
            Divider().overlay(.white.opacity(0.06))
            NavigationLink { PlanspieleView() } label: {
                HubRow(symbol: "flask", tone: Theme.plan, title: "Planspiele", sub: store.scenarios.isEmpty ? String(localized: "Ausprobieren ohne echte Daten") : String(localized: "\(store.scenarios.count) angelegt"))
            }
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 16).padding(.vertical, 4)
        .card(padding: 0)
    }

    private func planBanner(_ store: PlanStore, _ active: ScenarioInfo) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(active.changes > 0 ? "Echte Daten bleiben unverändert · \(Int(active.changes)) Änderungen." : "Echte Daten bleiben unverändert." as LocalizedStringKey).font(.callout)
            Button { Task { await store.setScenario(nil) } } label: { Text("Planmodus beenden").frame(maxWidth: .infinity) }.buttonStyle(.soft(Theme.plan))
        }
        .card()
        .background(Theme.plan.opacity(0.12), in: .rect(cornerRadius: 24))
    }

    private func derive(_ project: Project) async {
        let p: Projection? = try? await Engine.shared.call("core.projection", [project, todayISO(), 24])
        curve = (p?.months ?? []).compactMap { m in m.accountBalance.map { AccountMood.Point(date: "\(m.month)-28", balance: $0) } }
    }
}

/// One hub row: icon tile, title, short status.
private struct HubRow: View {
    let symbol: String
    let tone: Color
    let title: LocalizedStringKey
    let sub: String

    var body: some View {
        HStack(spacing: 16) {
            Image(systemName: symbol).font(.system(size: 18, weight: .medium)).foregroundStyle(tone)
                .frame(width: 40, height: 40).background(tone.opacity(0.15), in: .rect(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(.callout.weight(.medium)).foregroundStyle(Theme.text)
                Text(sub).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.faint)
        }
        .padding(.vertical, 12)
        .contentShape(.rect)
    }
}
