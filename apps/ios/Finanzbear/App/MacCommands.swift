#if os(macOS)
import SwiftUI
import UniformTypeIdentifiers

// The Mac app's menu bar, settings window and file panels. The commands only set
// `AppModel.command` (or call the store / model directly); the main window's views own the
// actions: MainView (pages), QuickFab (quick capture), MacFileCommands (import/export).

struct FinanzbearCommands: Commands {
    let model: AppModel

    var body: some Commands {
        // "Ablage": replaces "Neues Fenster" (there is only one main window).
        CommandGroup(replacing: .newItem) {
            Button("Neuer Plan …") { model.showWizard = true }
                .keyboardShortcut("n", modifiers: [.command, .shift])
                .disabled(!model.acceptsCommands)
            Button("Schnell erfassen …") { model.command = .quick(nil) }
                .keyboardShortcut("n", modifiers: .command)
                .disabled(!canCapture)
            Menu("Erfassen") {
                ForEach(QuickAction.available(in: model.store?.project)) { a in
                    Button(a.label) { model.command = .quick(a) }
                }
            }
            .disabled(!canCapture)
        }
        CommandGroup(after: .newItem) {
            Divider()
            Button("Plan importieren (.kostenplan) …") { model.command = .importPlan }
                .disabled(!model.acceptsCommands)
            Button("Plan exportieren (.kostenplan) …") { model.command = .exportPlan }
                .disabled(!canCapture)
            Button("Excel-Export …") { model.command = .exportXlsx }
                .disabled(!canCapture)
        }

        CommandMenu("Gehe zu") {
            ForEach(Array(Area.allCases.enumerated()), id: \.element) { i, a in
                Button(a.title) { model.command = .page(Page(a)) }
                    .keyboardShortcut(KeyEquivalent(Character("\(i + 1)")), modifiers: .command)
                    .disabled(!model.acceptsCommands)
            }
            Divider()
            ForEach(Area.allCases) { a in
                ForEach(Page.children(of: a)) { p in
                    Button(p.title) { model.command = .page(p) }
                        .disabled(!model.acceptsCommands)
                }
            }
        }

        CommandMenu("Planspiel") {
            let store = model.store
            Picker("Planspiel", selection: Binding(
                get: { store?.scenarioId ?? "" },
                set: { id in Task { await store?.setScenario(id.isEmpty ? nil : id) } }
            )) {
                Text("Echte Daten").tag("")
                ForEach(store?.scenarios ?? [], id: \.id) { sc in Text(sc.name).tag(sc.id) }
            }
            .pickerStyle(.inline)
            .disabled(!canCapture)
            Divider()
            Button("Planmodus beenden (echte Daten)") { Task { await store?.setScenario(nil) } }
                .disabled(!canCapture || store?.scenarioId == nil)
            Button("Planspiele verwalten …") { model.command = .page(.planspiele) }
                .disabled(!canCapture)
        }
    }

    /// A plan is loaded in the main window.
    private var canCapture: Bool { model.acceptsCommands && model.store?.project != nil }
}

/// The settings window (⌘,): the same EinstellungenView as in "Mehr".
struct MacSettingsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            if model.phase == .ready, model.store != nil {
                EinstellungenView()
            } else {
                ContentUnavailableView(
                    "Nicht angemeldet",
                    systemImage: "person.crop.circle.badge.questionmark",
                    description: Text("Melde dich im finanzbear-Fenster an, dann findest du hier die Einstellungen.")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.bg)
            }
        }
        .frame(minWidth: 560, idealWidth: 640, minHeight: 520, idealHeight: 760)
    }
}

/// "Ablage" → import/export: the system open/save panels for the main window.
struct MacFileCommands: ViewModifier {
    @Environment(AppModel.self) private var model
    @State private var importing = false
    @State private var exporting = false
    @State private var file: ExportedFile?
    @State private var busy = false
    @State private var error: String?

    func body(content: Content) -> some View {
        content
            .onChange(of: model.command) { _, command in
                switch command {
                case .importPlan:
                    model.command = nil
                    importing = true
                case .exportPlan:
                    model.command = nil
                    export(xlsx: false)
                case .exportXlsx:
                    model.command = nil
                    export(xlsx: true)
                default:
                    break
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: KostenplanFile.importTypes) { result in
                switch result {
                case .success(let url): run { try await model.importPlan(from: url) }
                case .failure(let e): error = String(localized: "Datei konnte nicht gelesen werden: \(e.localizedDescription)")
                }
            }
            .fileExporter(isPresented: $exporting, document: file, contentType: file?.type ?? .json, defaultFilename: file?.name) { result in
                if case .failure(let e) = result { error = String(localized: "Export fehlgeschlagen: \(e.localizedDescription)") }
                file = nil
            }
            .overlay {
                if busy { ProgressView().controlSize(.large).padding(24).background(.ultraThinMaterial, in: .rect(cornerRadius: 24)) }
            }
            .alert("Fehler", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK", role: .cancel) { error = nil }
            } message: {
                Text(error ?? "")
            }
    }

    /// Generates the file (engine), then asks where to save it.
    private func export(xlsx: Bool) {
        guard let project = model.store?.project else { return }
        let plan = PlanExport.planName(model)
        run {
            if xlsx {
                let name = (PlanExport.xlsxName(plan, project) as NSString).deletingPathExtension
                file = ExportedFile(data: try await PlanExport.xlsx(project), type: PlanExport.xlsxType, name: name)
            } else {
                file = ExportedFile(data: try await PlanExport.kostenplan(project), type: KostenplanFile.type, name: plan)
            }
            exporting = true
        }
    }

    private func run(_ action: @escaping @MainActor () async throws -> Void) {
        busy = true
        Task {
            defer { busy = false }
            do { try await action() } catch { self.error = error.localizedDescription }
        }
    }
}

/// Finished export bytes for the save panel.
private struct ExportedFile: FileDocument {
    static let readableContentTypes: [UTType] = []
    let data: Data
    let type: UTType
    let name: String

    init(data: Data, type: UTType, name: String) {
        self.data = data
        self.type = type
        self.name = name
    }

    init(configuration: ReadConfiguration) throws {
        throw CocoaError(.featureUnsupported)
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}
#endif
