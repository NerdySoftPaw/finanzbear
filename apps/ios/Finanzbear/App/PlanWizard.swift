import SwiftUI

/// Set-up for a new plan (web: components/Wizard.tsx): name and number of persons, then
/// their names. Creates an empty project via /api/plans/import and switches to it.
/// Shown when the user has no plan yet, and from "Neuer Plan …".
struct PlanWizard: View {
    @Environment(AppModel.self) private var model
    /// nil: no way back (the user has no plan yet).
    var onCancel: (() -> Void)?

    private enum Step { case plan, names }

    @State private var step = Step.plan
    @State private var planName = String(localized: "Haushalt")
    @State private var count = 2
    @State private var names = ["", ""]
    @State private var busy = false
    @State private var error: String?
    @State private var importing = false
    @FocusState private var focused: Int?

    private static let joint = "Gemeinsam"

    private var trimmed: [String] { names.map { $0.trimmingCharacters(in: .whitespaces) } }
    private var hasDuplicates: Bool {
        trimmed.enumerated().contains { i, n in !n.isEmpty && trimmed.firstIndex(of: n) != i }
    }
    private var hasJoint: Bool { trimmed.contains { $0.lowercased() == Self.joint.lowercased() } }
    private var invalid: Bool { trimmed.contains(where: \.isEmpty) || hasDuplicates || hasJoint }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    Taler(pose: step == .plan ? .wave : .think, size: 110)
                        .padding(.top, 8)
                    Text("Schritt \(step == .plan ? 1 : 2) von 2")
                        .font(.caption.weight(.semibold))
                        .textCase(.uppercase)
                        .tracking(1.2)
                        .foregroundStyle(Theme.accent)
                    Group {
                        switch step {
                        case .plan: planStep
                        case .names: namesStep
                        }
                    }
                    .card(padding: 20)
                    footer
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .pageBackground()
            .navigationTitle("Neuer Plan")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let onCancel {
                    ToolbarItem(placement: .cancellationAction) { Button("Abbrechen", action: onCancel).disabled(busy) }
                } else {
                    ToolbarItem(placement: .barTrailing) {
                        Menu {
                            Button(model.local ? "Zum Startbildschirm" : "Abmelden" as LocalizedStringKey, role: .destructive) { Task { await model.logout() } }
                        } label: {
                            Image(systemName: "person.crop.circle")
                        }
                    }
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: KostenplanFile.importTypes) { result in
                switch result {
                case .success(let url): run { try await model.importPlan(from: url) }
                case .failure(let e): error = String(localized: "Datei konnte nicht gelesen werden: \(e.localizedDescription)")
                }
            }
        }
        .interactiveDismissDisabled(busy || onCancel == nil)
    }

    // ---------- step 1 ----------

    private var planStep: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Name des Plans").font(.subheadline).foregroundStyle(Theme.muted)
                TextField("z. B. Haushalt, WG", text: $planName)
                    .textInputAutocapitalization(.words)
                    .submitLabel(.next)
                    .onSubmit(goNames)
                    .padding(12)
                    .background(Theme.surface2, in: .rect(cornerRadius: 12))
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Wie viele Personen gehören zum Haushalt?").font(.title3.weight(.semibold))
                Text("„Gemeinsam“ wird automatisch für geteilte Kosten angelegt.")
                    .font(.subheadline).foregroundStyle(Theme.muted)
            }
            HStack(spacing: 28) {
                countButton("minus", enabled: count > 1) { count -= 1 }
                Text("\(count)")
                    .font(.system(size: 48, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .frame(minWidth: 60)
                    .contentTransition(.numericText())
                countButton("plus", enabled: count < 10) { count += 1 }
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Personen")
            .accessibilityValue("\(count)")
            .accessibilityAdjustableAction { dir in
                switch dir {
                case .increment: count = min(10, count + 1)
                case .decrement: count = max(1, count - 1)
                @unknown default: break
                }
            }
            Button(action: goNames) {
                Text("Weiter").frame(maxWidth: .infinity)
            }
            .buttonStyle(.glassProminent)
            .controlSize(.large)
            .disabled(planName.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }

    private func countButton(_ symbol: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button {
            withAnimation(.snappy) { action() }
        } label: {
            Image(systemName: symbol)
                .font(.title2.weight(.semibold))
                .frame(width: 52, height: 52)
        }
        .buttonStyle(.glass)
        .buttonBorderShape(.circle)
        .disabled(!enabled)
    }

    private func goNames() {
        guard !planName.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        names = (0..<count).map { $0 < names.count ? names[$0] : "" }
        withAnimation { step = .names }
        focused = 0
    }

    // ---------- step 2 ----------

    private var namesStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Wie heißen die Personen?").font(.title3.weight(.semibold))
            ForEach(names.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: 6) {
                    Text("Person \(i + 1)").font(.subheadline).foregroundStyle(Theme.muted)
                    TextField("Name", text: $names[i])
                        .textInputAutocapitalization(.words)
                        .textContentType(.givenName)
                        .focused($focused, equals: i)
                        .submitLabel(i == names.count - 1 ? .done : .next)
                        .onSubmit { if i < names.count - 1 { focused = i + 1 } else if !invalid { finish() } }
                        .padding(12)
                        .background(Theme.surface2, in: .rect(cornerRadius: 12))
                }
            }
            if hasDuplicates { Text("Jeder Name darf nur einmal vorkommen.").font(.footnote).foregroundStyle(Theme.neg) }
            if hasJoint { Text("„\(Self.joint)“ ist reserviert.").font(.footnote).foregroundStyle(Theme.neg) }
            HStack(spacing: 12) {
                Button {
                    withAnimation { step = .plan }
                } label: {
                    Text("Zurück").frame(maxWidth: .infinity)
                }
                .buttonStyle(.glass)
                .controlSize(.large)
                Button(action: finish) {
                    Group {
                        if busy { Text("Lege an …") } else { Text("Los geht's") }
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .disabled(invalid || busy)
            }
        }
    }

    // ---------- footer ----------

    @ViewBuilder private var footer: some View {
        VStack(spacing: 10) {
            if model.offline {
                Text("Offline – zum Anlegen eines Plans wird eine Verbindung benötigt.")
                    .font(.footnote).foregroundStyle(Theme.warn).multilineTextAlignment(.center)
            }
            if let error {
                Text(error).font(.footnote).foregroundStyle(Theme.neg).multilineTextAlignment(.center)
            }
            Button("oder bestehende .kostenplan-Datei importieren") { importing = true }
                .font(.footnote)
                .disabled(busy)
        }
    }

    // ---------- create ----------

    private func finish() {
        guard !invalid, !busy else { return }
        let today = todayISO()
        let month = String(today.prefix(7))
        let persons: [JSON] = trimmed.map { .object(["id": .string(UUID().uuidString.lowercased()), "name": .string($0)]) }
        var project: [String: JSON] = [
            "version": .number(1),
            "year": .number(Double(today.prefix(4)) ?? 2026),
            "referenceMonth": .string(month),
            "persons": .array(persons),
        ]
        for list in ["costs", "incomes", "debts", "savings", "transfers", "budgets", "expenses", "matches", "fuelCards", "vehicles", "fuelUps", "accounts", "bookings", "rules"] {
            project[list] = .array([])
        }
        let name = planName.trimmingCharacters(in: .whitespaces)
        run { try await model.createPlan(name: name, project: .object(project)) }
    }

    private func run(_ action: @escaping @MainActor () async throws -> Void) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await action()
                onCancel?()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
