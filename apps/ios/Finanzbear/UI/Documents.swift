import PhotosUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import VisionKit
#endif

// Paperless documents on any entry (costs, incomes, debts, savings, bookings, fill-ups,
// expenses): thumbnails, QuickLook preview, link from Paperless, upload from Files/Photos/
// the document camera. Counterpart of web/src/components/Documents.tsx.

/// `GET /api/paperless/config`
struct PaperlessConfig: Decodable, Sendable {
    let enabled: Bool
    let publicUrl: String?
    /// Contract terms can be read by AI ("Auslesen").
    let extract: Bool?
}

/// A Paperless document (search hit or upload answer).
struct PaperlessDoc: Decodable, Sendable, Identifiable {
    let id: Int
    let title: String
    let created: String?
}

/// Paperless config per server (loaded once) and thumbnail cache.
@MainActor @Observable
final class PaperlessState {
    static let shared = PaperlessState()

    private var configs: [String: PaperlessConfig] = [:]
    @ObservationIgnored private var loading: Set<String> = []
    @ObservationIgnored var thumbs: [String: PlatformImage] = [:]

    func config(_ api: API) -> PaperlessConfig? { configs[api.server] }

    /// Loads the config of the server unless known (failures are retried next time).
    func load(_ api: API) async {
        guard configs[api.server] == nil, !loading.contains(api.server), api.token != nil else { return }
        loading.insert(api.server)
        defer { loading.remove(api.server) }
        if let c = try? await api.get("/api/paperless/config", as: PaperlessConfig.self) { configs[api.server] = c }
    }
}

@MainActor
enum Paperless {
    /// The document in the Paperless web UI (needs the public URL from the server config).
    static func link(_ config: PaperlessConfig?, _ id: String) -> URL? {
        guard let base = config?.publicUrl, !base.isEmpty else { return nil }
        return URL(string: "\(base.trimmingCharacters(in: CharacterSet(charactersIn: "/")))/documents/\(id)/details")
    }

    static func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "" }

    /// Uploads a file to Paperless (`POST /api/plans/:id/paperless/upload`). The server waits
    /// until Paperless has consumed it (OCR, up to ~90 s); a duplicate returns the existing document.
    static func upload(_ api: API, planId: String, data: Data, filename: String, mime: String, title: String) async throws -> PaperlessDoc {
        if api.local { throw API.Failure.network(String(localized: "Nur mit Sync-Server verfügbar.")) }
        var req = URLRequest(url: api.url("/api/plans/\(planId)/paperless/upload?filename=\(enc(filename))&title=\(enc(title))"), timeoutInterval: 180)
        req.httpMethod = "POST"
        req.setValue("1", forHTTPHeaderField: "x-finanzbear")
        if let token = api.token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        req.setValue(mime, forHTTPHeaderField: "Content-Type")
        req.httpBody = data
        let (body, res): (Data, URLResponse)
        do {
            (body, res) = try await URLSession.shared.data(for: req)
        } catch {
            throw API.Failure.network(error.localizedDescription)
        }
        let status = (res as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let msg = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["error"] as? String
            throw API.Failure.http(status, msg ?? HTTPURLResponse.localizedString(forStatusCode: status))
        }
        return try JSONDecoder().decode(PaperlessDoc.self, from: body)
    }

    /// Photos are downscaled to at most 2000 px and sent as JPEG.
    static func jpeg(_ data: Data) -> Data? { ImageData.jpeg(data) }
    static func jpeg(_ img: PlatformImage) -> Data? { ImageData.jpeg(img) }

    #if os(iOS)
    /// Scanned pages as one PDF (A4, page fitted, JPEG-compressed).
    static func pdf(_ pages: [UIImage]) -> Data {
        let a4 = CGRect(x: 0, y: 0, width: 595, height: 842)
        return UIGraphicsPDFRenderer(bounds: a4).pdfData { ctx in
            for page in pages {
                let img = ImageData.jpeg(page).flatMap(UIImage.init(data:)) ?? page
                let landscape = img.size.width > img.size.height
                let bounds = landscape ? CGRect(x: 0, y: 0, width: a4.height, height: a4.width) : a4
                ctx.beginPage(withBounds: bounds, pageInfo: [:])
                let s = min(bounds.width / img.size.width, bounds.height / img.size.height)
                let size = CGSize(width: img.size.width * s, height: img.size.height * s)
                img.draw(in: CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height))
            }
        }
    }

    static var canScan: Bool {
        VNDocumentCameraViewController.isSupported && Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") != nil
    }
    #else
    /// No document camera on the Mac: the "Scannen" item is hidden.
    static let canScan = false
    #endif

    static func timestamp() -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd-HHmmss"
        return f.string(from: Date())
    }
}

extension View {
    /// Loads the Paperless config (once per server) so `DocumentsSection` knows whether to show up.
    func paperlessPreload() -> some View { modifier(PaperlessPreload()) }
}

private struct PaperlessPreload: ViewModifier {
    @Environment(AppModel.self) private var model
    func body(content: Content) -> some View {
        content.task { await PaperlessState.shared.load(model.api) }
    }
}

// MARK: - Section

/// "Dokumente" form section for any entry with `documents: [String: DocRef]?`: rows with
/// thumbnail (tap = preview, swipe = unlink, context menu = open in Paperless) and the
/// "+ Dokument" menu. Shown only when Paperless is set up and no what-if scenario is active
/// (attach `.paperlessPreload()` to the sheet so the config is known).
struct DocumentsSection: View {
    @Binding var documents: [String: DocRef]?
    /// Search text and upload title (usually the entry's name).
    var suggest: String = ""
    /// Already localized texts (callers pass `String(localized:)` or data).
    var header: String = String(localized: "Dokumente")
    var footer: String?
    /// Label of the extract action (e.g. "Vertragsdaten per KI auslesen"), only offered when
    /// the server can extract (`config.extract`).
    var extractLabel: String = String(localized: "Vertragsdaten per KI auslesen")
    /// Reads data from a linked document into the entry (Fixkosten "Auslesen").
    var extract: ((String) async throws -> Void)?

    @Environment(AppModel.self) private var model
    @State private var previewURL: URL?
    @State private var loadingDoc: String?
    @State private var reading: String?
    @State private var error: String?

    var body: some View {
        let config = PaperlessState.shared.config(model.api)
        if let store = model.store, store.scenarioId == nil, let config, config.enabled {
            section(store.planId, config)
        }
    }

    private func section(_ planId: String, _ config: PaperlessConfig) -> some View {
        let docs = (documents ?? [:]).sorted { ($0.value.added ?? "", $0.key) > ($1.value.added ?? "", $1.key) }
        let canExtract = extract != nil && config.extract == true
        return Section {
            ForEach(docs, id: \.key) { id, d in
                Button {
                    Task { await preview(planId, id, title: d.title) }
                } label: {
                    HStack(spacing: 12) {
                        DocThumb(planId: planId, id: id)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: d.title.isEmpty ? String(localized: "Dokument \(id)") : d.title).font(.subheadline).foregroundStyle(Theme.text).lineLimit(2)
                            if let added = d.added { Text("verknüpft am \(Fmt.date(added))").font(.caption).foregroundStyle(Theme.muted) }
                        }
                        Spacer()
                        if loadingDoc == id || reading == id { ProgressView() } else { Image(systemName: "eye").foregroundStyle(Theme.muted) }
                    }
                }
                .disabled(loadingDoc != nil || reading != nil)
                .swipeActions {
                    Button { unlink(id) } label: { Label("Lösen", systemImage: "link.badge.minus") }.tint(Theme.neg)
                }
                .swipeActions(edge: .leading) {
                    if canExtract {
                        Button { Task { await runExtract(id) } } label: { Label("Auslesen", systemImage: "text.viewfinder") }.tint(Theme.accent)
                    }
                }
                .contextMenu {
                    if canExtract {
                        Button { Task { await runExtract(id) } } label: { Label(extractLabel, systemImage: "text.viewfinder") }
                    }
                    if let link = Paperless.link(config, id) {
                        Link(destination: link) { Label("In Paperless öffnen", systemImage: "safari") }
                    }
                    Button(role: .destructive) { unlink(id) } label: { Label("Verknüpfung lösen", systemImage: "link.badge.minus") }
                }
            }
            DocumentAddMenu(planId: planId, suggest: suggest, linked: Set((documents ?? [:]).keys), onLink: link, onError: { error = $0 }) { busy in
                HStack {
                    Label(busy ? "Wird in Paperless verarbeitet …" : "Dokument" as LocalizedStringKey, systemImage: "plus")
                    if busy { Spacer(); ProgressView() }
                }
            }
            .quickLookPreview($previewURL)
            if let error { Text(error).font(.footnote).foregroundStyle(Theme.neg) }
        } header: {
            Text(header)
        } footer: {
            if let footer { Text(footer) }
        }
        .listRowBackground(Theme.surface)
    }

    private func link(_ d: PaperlessDoc) {
        var docs = documents ?? [:]
        docs[String(d.id)] = DocRef(added: todayISO(), title: d.title)
        documents = docs
        error = nil
    }

    private func unlink(_ id: String) {
        var docs = documents ?? [:]
        docs.removeValue(forKey: id)
        documents = docs.isEmpty ? nil : docs
    }

    private func runExtract(_ id: String) async {
        guard let extract else { return }
        reading = id
        error = nil
        defer { reading = nil }
        do { try await extract(id) } catch { self.error = error.localizedDescription }
    }

    /// Downloads the PDF through the server and shows it in QuickLook.
    private func preview(_ planId: String, _ id: String, title: String) async {
        loadingDoc = id
        error = nil
        defer { loadingDoc = nil }
        do {
            let data = try await model.api.data("/api/plans/\(planId)/paperless/\(id)/preview")
            let ext = data.starts(with: [0x25, 0x50, 0x44, 0x46]) ? "pdf" : data.starts(with: [0x89, 0x50, 0x4E, 0x47]) ? "png" : data.starts(with: [0xFF, 0xD8]) ? "jpg" : "pdf"
            let dir = FileManager.default.temporaryDirectory.appending(path: "dokumente-\(id)", directoryHint: .isDirectory)
            try? FileManager.default.removeItem(at: dir)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let raw = title.isEmpty ? "Dokument \(id)" : title
            let safe = String(raw.map { "/\\:?*\"<>|".contains($0) ? "-" : $0 }.prefix(80))
            let url = dir.appending(path: "\(safe).\(ext)")
            try data.write(to: url, options: .atomic)
            previewURL = url
        } catch let err as API.Failure where err.status == 404 {
            error = String(localized: "Erst speichern, dann lässt sich das Dokument anzeigen.")
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Thumbnail

/// Paperless thumbnail of a linked document (`/thumb`); a document icon until loaded or
/// when not available yet (not saved).
struct DocThumb: View {
    let planId: String
    let id: String
    var size: CGFloat = 40
    @Environment(AppModel.self) private var model
    @State private var image: PlatformImage?

    var body: some View {
        Group {
            if let image {
                Image(platformImage: image).resizable().scaledToFill()
            } else {
                Image(systemName: "doc.text").font(.title3).foregroundStyle(Theme.accent)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.accent.opacity(0.12))
            }
        }
        .frame(width: size, height: size)
        .clipShape(.rect(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(.white.opacity(0.07)))
        .task(id: "\(planId)/\(id)") { await load() }
    }

    private func load() async {
        let key = "\(model.api.server)|\(planId)/\(id)"
        if let cached = PaperlessState.shared.thumbs[key] {
            image = cached
            return
        }
        guard let data = try? await model.api.data("/api/plans/\(planId)/paperless/\(id)/thumb"), let img = PlatformImage(data: data) else { return }
        PaperlessState.shared.thumbs[key] = img
        image = img
    }
}

/// Small paperclip with the number of linked documents for list rows (nothing when none).
struct DocCount: View {
    let docs: [String: DocRef]?
    var body: some View {
        let n = docs?.count ?? 0
        if n > 0 {
            HStack(spacing: 1) {
                Image(systemName: "paperclip")
                if n > 1 { Text("\(n)") }
            }
            .font(.caption2)
            .foregroundStyle(Theme.muted)
            .accessibilityLabel("\(n) Dokumente")
        }
    }
}

// MARK: - Add menu

/// "+ Dokument": link from Paperless, upload a file, a photo or a scan. Uploads go to
/// Paperless and the new (or duplicate) document is handed to `onLink`.
struct DocumentAddMenu<MenuLabel: View>: View {
    let planId: String
    var suggest: String = ""
    var linked: Set<String> = []
    let onLink: (PaperlessDoc) -> Void
    var onError: (String?) -> Void = { _ in }
    @ViewBuilder let label: (_ busy: Bool) -> MenuLabel

    @Environment(AppModel.self) private var model
    @State private var searching = false
    @State private var importing = false
    @State private var choosingPhoto = false
    @State private var photo: PhotosPickerItem?
    @State private var scanning = false
    @State private var busy = false

    var body: some View {
        Menu {
            Button { searching = true } label: { Label("Aus Paperless", systemImage: "magnifyingglass") }
            Button { importing = true } label: { Label("Datei", systemImage: "doc") }
            Button { choosingPhoto = true } label: { Label("Foto", systemImage: "photo") }
            if Paperless.canScan {
                Button { scanning = true } label: { Label("Scannen", systemImage: "doc.viewfinder") }
            }
        } label: {
            label(busy)
        }
        .disabled(busy)
        .sheet(isPresented: $searching) {
            NavigationStack {
                PaperlessSearch(planId: planId, suggest: suggest, linked: linked) { d in
                    onLink(d)
                    searching = false
                }
            }
            .presentationBackground(Theme.bg)
            .formSheet()
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf, .image]) { result in
            guard case .success(let url) = result else { return }
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else {
                onError(String(localized: "Datei konnte nicht gelesen werden."))
                return
            }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            let name = url.lastPathComponent
            let title = suggest.isEmpty ? url.deletingPathExtension().lastPathComponent : suggest
            Task { await upload(data, filename: name, mime: mime, title: title) }
        }
        .photosPicker(isPresented: $choosingPhoto, selection: $photo, matching: .images)
        .onChange(of: photo) { _, item in
            guard let item else { return }
            photo = nil
            Task {
                guard let raw = try? await item.loadTransferable(type: Data.self) else {
                    onError(String(localized: "Foto konnte nicht geladen werden."))
                    return
                }
                await upload(Paperless.jpeg(raw) ?? raw, filename: "foto-\(Paperless.timestamp()).jpg", mime: "image/jpeg", title: suggest)
            }
        }
        #if os(iOS)
        .fullScreenCover(isPresented: $scanning) {
            DocumentScanner { pages in
                scanning = false
                guard !pages.isEmpty else { return }
                Task { await upload(Paperless.pdf(pages), filename: "scan-\(Paperless.timestamp()).pdf", mime: "application/pdf", title: suggest) }
            }
            .ignoresSafeArea()
        }
        #endif
    }

    private func upload(_ data: Data, filename: String, mime: String, title: String) async {
        busy = true
        onError(nil)
        defer { busy = false }
        do {
            onLink(try await Paperless.upload(model.api, planId: planId, data: data, filename: filename, mime: mime, title: title))
        } catch {
            onError(error.localizedDescription)
        }
    }
}

// MARK: - Paperless search

/// "Aus Paperless": full-text search (empty = newest documents); already linked ones are ticked.
struct PaperlessSearch: View {
    let planId: String
    let suggest: String
    let linked: Set<String>
    let onPick: (PaperlessDoc) -> Void

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var q: String
    @State private var hits: [PaperlessDoc]?
    @State private var error: String?

    init(planId: String, suggest: String, linked: Set<String>, onPick: @escaping (PaperlessDoc) -> Void) {
        self.planId = planId
        self.suggest = suggest
        self.linked = linked
        self.onPick = onPick
        _q = State(initialValue: suggest)
    }

    var body: some View {
        List {
            if let error {
                Section { Text(error).font(.footnote).foregroundStyle(Theme.neg) }.listRowBackground(Theme.surface)
            }
            Section(q.isEmpty ? "Neueste Dokumente" : "Treffer" as LocalizedStringKey) {
                if let hits {
                    if hits.isEmpty { Text("Nichts gefunden.").foregroundStyle(Theme.muted) }
                    ForEach(hits) { d in
                        let isLinked = linked.contains(String(d.id))
                        Button { onPick(d) } label: {
                            HStack {
                                Text(d.title).foregroundStyle(isLinked ? Theme.muted : Theme.text).lineLimit(2)
                                Spacer()
                                if isLinked { Image(systemName: "checkmark").foregroundStyle(Theme.accent) } else if let c = d.created { Text(Fmt.date(c)).font(.caption).foregroundStyle(Theme.muted) }
                            }
                        }
                        .disabled(isLinked)
                    }
                } else {
                    HStack { Spacer(); ProgressView(); Spacer() }
                }
            }
            .listRowBackground(Theme.surface)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle("Dokument verknüpfen")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $q, placement: .navigationBarDrawer(displayMode: .always), prompt: "In Paperless suchen …")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Schließen") { dismiss() } }
        }
        .task(id: q) {
            try? await Task.sleep(for: .milliseconds(300))
            if Task.isCancelled { return }
            await search()
        }
    }

    private func search() async {
        let query = Paperless.enc(q.trimmingCharacters(in: .whitespaces))
        do {
            hits = try await model.api.get("/api/plans/\(planId)/paperless/search?q=\(query)", as: [PaperlessDoc].self)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Scanner

#if os(iOS)
/// VisionKit document camera; hands back all scanned pages (empty = cancelled).
/// Only offered when `Paperless.canScan` (NSCameraUsageDescription present).
struct DocumentScanner: UIViewControllerRepresentable {
    let done: ([UIImage]) -> Void

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let vc = VNDocumentCameraViewController()
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: VNDocumentCameraViewController, context: Context) {}

    func makeCoordinator() -> DocumentScanCoordinator { DocumentScanCoordinator(done: done) }
}

@MainActor
final class DocumentScanCoordinator: NSObject, @preconcurrency VNDocumentCameraViewControllerDelegate {
    let done: ([UIImage]) -> Void
    init(done: @escaping ([UIImage]) -> Void) { self.done = done }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        done((0..<scan.pageCount).map { scan.imageOfPage(at: $0) })
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { done([]) }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) { done([]) }
}
#endif
