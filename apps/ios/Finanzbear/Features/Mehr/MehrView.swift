import AVKit
import SwiftUI
import UniformTypeIdentifiers

/// Mehr: everything not in the tab bar – Auslagen, Tanken, Einstellungen, plans, export/import,
/// help video and logout. Counterpart of web/src/components/Hubs.tsx (MoreHub) and PlanSwitcher.tsx.
struct MehrView: View {
    @Environment(AppModel.self) private var model
    var open: (Area) -> Void = { _ in }

    init(open: @escaping (Area) -> Void = { _ in }) {
        self.open = open
    }

    private enum Prompt: Identifiable {
        case rename(PlanInfo)
        var id: String {
            switch self {
            case .rename(let p): "rename:\(p.id)"
            }
        }
    }

    @State private var prompt: Prompt?
    @State private var promptText = ""
    @State private var deleting: PlanInfo?
    @State private var importing = false
    @State private var wizard = false
    @State private var loggingOut = false
    @State private var video = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        List {
            header
            areasSection
            plansSection
            exportSection
            sessionSection
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .pageBackground()
        .navigationTitle("Mehr")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if busy { ProgressView().controlSize(.large).padding(24).background(Theme.surface2, in: .rect(cornerRadius: 16)) } }
        .disabled(busy)
        .alert(String(localized: "Plan umbenennen"), isPresented: Binding(get: { prompt != nil }, set: { if !$0 { prompt = nil } })) {
            TextField("Name", text: $promptText)
            Button("Abbrechen", role: .cancel) { prompt = nil }
            Button(String(localized: "Umbenennen")) { submitPrompt() }
                .disabled(promptText.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .confirmationDialog(
            deleting.map { String(localized: "„\($0.name)“ löschen?") } ?? "",
            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
            titleVisibility: .visible
        ) {
            Button("Plan löschen", role: .destructive) { if let p = deleting { delete(p) } }
            Button("Abbrechen", role: .cancel) { deleting = nil }
        } message: {
            Text(model.local ? String(localized: "Alle Daten des Plans gehen unwiderruflich verloren.") : String(localized: "Alle Daten des Plans gehen für alle Mitglieder unwiderruflich verloren."))
        }
        .confirmationDialog(model.local ? String(localized: "Zum Startbildschirm?") : String(localized: "Auf diesem Gerät abmelden?"), isPresented: $loggingOut, titleVisibility: .visible) {
            Button(model.local ? String(localized: "Zum Startbildschirm") : String(localized: "Abmelden"), role: .destructive) { Task { await model.logout() } }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text(model.local ? String(localized: "Deine Pläne bleiben auf diesem Gerät – „Ohne Konto starten“ öffnet sie wieder.") : String(localized: "Noch nicht synchronisierte Änderungen gehen verloren."))
        }
        .sheet(isPresented: $wizard) { PlanWizard(onCancel: { wizard = false }).formSheet() }
        .fileImporter(isPresented: $importing, allowedContentTypes: KostenplanFile.importTypes) { result in
            switch result {
            case .success(let url): importFile(url)
            case .failure(let e): error = String(localized: "Datei konnte nicht gelesen werden: \(e.localizedDescription)")
            }
        }
        .alert("Fehler", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) { error = nil }
        } message: {
            Text(error ?? "")
        }
        .sheet(isPresented: $video) { HelpVideo(server: model.server).formSheet() }
    }

    // ---------- sections ----------

    private var header: some View {
        Section {
            HStack(spacing: 14) {
                Taler(pose: .wave, size: 64)
                VStack(alignment: .leading, spacing: 3) {
                    Text(model.me.map { String(localized: "Hallo, \($0.name)!") } ?? "finanzbear").font(.headline)
                    Text(model.store?.renamedTo ?? model.currentPlan?.name ?? String(localized: "Kein Plan")).font(.subheadline).foregroundStyle(Theme.muted)
                    if model.offline { Text("Offline – letzter Stand auf diesem Gerät").font(.caption).foregroundStyle(Theme.warn) }
                }
            }
            .padding(.vertical, 4)
            .listRowBackground(Theme.surface)
        }
    }

    private var areasSection: some View {
        Section {
            NavigationLink { AuslagenView() } label: {
                row("person.2", .accent, "Auslagen", "Wer hat für wen bezahlt", count: Int(model.store?.summary?.ledger.openCount ?? 0))
            }
            NavigationLink { TankenView() } label: {
                row("fuelpump", .warn, "Tanken", "Tankkarten, Karte, Preise")
            }
            NavigationLink { EinstellungenView() } label: {
                row("gearshape", .accent, "Einstellungen", "Ich bin, Personen, Erinnerungen, Verbindungen")
            }
        }
        .listRowBackground(Theme.surface)
    }

    private var plansSection: some View {
        Section {
            ForEach(model.plans, id: \.id) { p in
                Button {
                    model.selectedPlanId = p.id
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.id == model.selectedPlanId ? (model.store?.renamedTo ?? p.name) : p.name).foregroundStyle(Theme.text)
                            Text(p.role == .owner ? String(localized: "Besitzer") : String(localized: "Mitglied")).font(.caption).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        if p.id == model.selectedPlanId { Image(systemName: "checkmark").foregroundStyle(Theme.accent).fontWeight(.semibold) }
                    }
                }
                .swipeActions {
                    if p.role == .owner {
                        Button("Löschen", systemImage: "trash", role: .destructive) { deleting = p }
                    }
                    Button("Umbenennen", systemImage: "pencil") { ask(.rename(p)) }.tint(Theme.accent)
                }
                .contextMenu {
                    Button("Plan umbenennen …", systemImage: "pencil") { ask(.rename(p)) }
                    if p.role == .owner { Button("Plan löschen …", systemImage: "trash", role: .destructive) { deleting = p } }
                }
            }
            Button { wizard = true } label: { Label("Neuer Plan …", systemImage: "plus") }
            if let p = model.currentPlan {
                Button { ask(.rename(p)) } label: { Label("Plan umbenennen …", systemImage: "pencil") }
            }
            Button { importing = true } label: { Label("Plan importieren (.kostenplan) …", systemImage: "square.and.arrow.down") }
        } header: {
            Text("Pläne")
        } footer: {
            Text("Tippen wechselt den Plan. Zum Umbenennen oder Löschen nach links wischen.")
        }
        .listRowBackground(Theme.surface)
    }

    @ViewBuilder
    private var exportSection: some View {
        Section("Export & Hilfe") {
            if let project = model.store?.project {
                let name = PlanExport.planName(model)
                let xlsxName = PlanExport.xlsxName(name, project)
                ShareLink(item: XlsxFile(project: project, name: xlsxName), preview: SharePreview(xlsxName, image: Image(systemName: "tablecells"))) {
                    row("tablecells", .pos, "Excel-Export", "Plan als .xlsx mit Formeln")
                }
                ShareLink(item: KostenplanFile(project: project, name: "\(name).kostenplan"), preview: SharePreview("\(name).kostenplan", image: Image(systemName: "doc"))) {
                    row("square.and.arrow.up", .accent, "Plan exportieren (.kostenplan)", "Sicherung oder Umzug auf einen anderen Server")
                }
            }
            // Streamed from the sync server: not without one.
            if !model.local && !model.server.isEmpty {
                Button { video = true } label: {
                    row("play.rectangle", .accent, "Erklärvideo", "finanzbear in wenigen Minuten")
                }
            }
        }
        .listRowBackground(Theme.surface)
    }

    private var sessionSection: some View {
        Section {
            Button(role: .destructive) { loggingOut = true } label: {
                Label(model.local ? String(localized: "Zum Startbildschirm") : model.me.map { String(localized: "Abmelden (\($0.email))") } ?? String(localized: "Abmelden"), systemImage: "rectangle.portrait.and.arrow.right")
                    .foregroundStyle(Theme.neg)
            }
        }
        .listRowBackground(Theme.surface)
    }

    private func row(_ symbol: String, _ tone: Tone, _ title: LocalizedStringKey, _ sub: LocalizedStringKey, count: Int = 0) -> some View {
        HStack(spacing: 14) {
            ToneTile(symbol: symbol, tone: tone)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                Text(sub).font(.footnote).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 4)
            if count > 0 { CountPill(count: count) }
        }
        .padding(.vertical, 2)
    }

    // ---------- plan actions ----------

    private func ask(_ p: Prompt) {
        if case .rename(let plan) = p { promptText = plan.id == model.selectedPlanId ? (model.store?.renamedTo ?? plan.name) : plan.name }
        prompt = p
    }

    private func submitPrompt() {
        let name = promptText.trimmingCharacters(in: .whitespaces)
        guard let p = prompt, !name.isEmpty else { return }
        prompt = nil
        run {
            switch p {
            case .rename(let plan):
                try await model.renamePlan(plan.id, name: name)
            }
        }
    }

    private func delete(_ p: PlanInfo) {
        deleting = nil
        run {
            try await model.deletePlan(p.id)
        }
    }

    private func importFile(_ url: URL) {
        run { try await model.importPlan(from: url) }
    }

    private func run(_ action: @escaping @MainActor () async throws -> Void) {
        busy = true
        Task {
            defer { busy = false }
            do { try await action() } catch { self.error = error.localizedDescription }
        }
    }
}

// ---------- files ----------

/// The plan exports (share sheet in Mehr, Mac menu "Ablage").
@MainActor
enum PlanExport {
    nonisolated static let xlsxType = UTType("org.openxmlformats.spreadsheetml.sheet") ?? .data

    static func planName(_ model: AppModel) -> String {
        model.store?.renamedTo ?? model.currentPlan?.name ?? "finanzbear"
    }

    static func xlsxName(_ plan: String, _ p: Project) -> String {
        let m = Int(p.referenceMonth.suffix(2)) ?? 1
        let months = DateFormatter()
        months.locale = .current
        return "\(plan) \(months.standaloneMonthSymbols[max(0, min(11, m - 1))]) \(p.referenceMonth.prefix(4)).xlsx"
    }

    /// Excel workbook with formulas, generated by the engine.
    static func xlsx(_ project: Project) async throws -> Data {
        let blob: Base64Blob = try await Engine.shared.call("xlsx.export", [project, todayISO()])
        return blob.data
    }

    /// JSON of core.projectToJson (.kostenplan).
    static func kostenplan(_ project: Project) async throws -> Data {
        try await Engine.shared.raw("core.projectToJson", [project])
    }
}

/// Excel export, generated by the engine when the share sheet asks for it.
private struct XlsxFile: Transferable {
    let project: Project
    let name: String

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: PlanExport.xlsxType) { item in
            SentTransferredFile(try ExportDir.write(try await PlanExport.xlsx(item.project), name: item.name))
        }
    }
}

/// The plan as a .kostenplan file (JSON of core.projectToJson).
struct KostenplanFile: Transferable {
    let project: Project
    let name: String

    static let type = UTType(filenameExtension: "kostenplan", conformingTo: .json) ?? .json
    static let importTypes: [UTType] = [type, .json, .data]

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .json) { item in
            SentTransferredFile(try ExportDir.write(try await PlanExport.kostenplan(item.project), name: item.name))
        }
    }
}

private enum ExportDir {
    static func write(_ data: Data, name: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "export", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let safe = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        let url = dir.appending(path: safe)
        try data.write(to: url, options: .atomic)
        return url
    }
}

// ---------- help video ----------

/// The explainer video, streamed from the server (portrait version for phones).
private struct HelpVideo: View {
    let server: String
    @Environment(\.dismiss) private var dismiss
    @State private var player: AVPlayer?

    var body: some View {
        NavigationStack {
            Group {
                if let player {
                    VideoPlayer(player: player)
                } else {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.bg.ignoresSafeArea())
            .navigationTitle("Erklärvideo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
            }
        }
        .task {
            let base = server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            guard let url = URL(string: "\(base)/video/finanzbear-mobile.mp4") else { return }
            let p = AVPlayer(url: url)
            player = p
            p.play()
        }
        .onDisappear { player?.pause() }
    }
}
