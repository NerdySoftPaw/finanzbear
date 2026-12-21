import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Share sheet "finanzbear": PDFs and images from Mail, Files, Photos … go to Paperless
// (POST /api/plans/:id/paperless/upload) and into the inbox of the App Group; the app then
// asks which entry they belong to ("Neue Dokumente – zuordnen").

final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let model = ShareModel(context: extensionContext)
        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        host.didMove(toParent: self)
        Task { await model.prepare() }
    }
}

private let accent = Color(red: 0, green: 0.8, blue: 0.94)
private let maxUpload = 50 * 1024 * 1024
/// The receipt reader takes up to 20 MB – larger files are not kept for it.
private let maxLocalCopy = 20 * 1024 * 1024

/// One shared file, ready for upload.
private struct SharedFile: Sendable {
    let data: Data
    let filename: String
    let mime: String
    var ext: String { mime == "application/pdf" ? "pdf" : "jpg" }
}

private struct DocInfo: Decodable, Sendable {
    let id: Int
    let title: String
    let created: String?
}

private struct Failure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

@MainActor
@Observable
private final class ShareModel {
    enum Phase: Equatable { case loading, ready, sending(String), done(String), failed(String) }

    var phase: Phase = .loading
    var title = ""
    private(set) var files: [SharedFile] = []
    let planName = AppGroup.planName
    private let context: NSExtensionContext?
    private var server = ""
    private var planId = ""
    private var token = ""

    init(context: NSExtensionContext?) {
        self.context = context
    }

    // ---------- start: session, Paperless, attachments ----------

    func prepare() async {
        if AppGroup.local {
            return phase = .failed(String(localized: "Belege an finanzbear senden geht nur mit einem eigenen Sync-Server (mit Paperless). Ohne Konto bleiben deine Daten nur auf dem Gerät."))
        }
        guard let token = Keychain.get(), let planId = AppGroup.planId else {
            return phase = .failed(String(localized: "Du bist nicht angemeldet. Bitte öffne zuerst die finanzbear-App und melde dich an."))
        }
        self.token = token
        self.planId = planId
        server = (AppGroup.server ?? AppGroup.defaultServer).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        do {
            async let loaded = loadAttachments()
            try await checkPaperless()
            files = try await loaded
            guard !files.isEmpty else { throw Failure(message: String(localized: "Hier ist kein PDF und kein Bild dabei, das finanzbear ablegen kann.")) }
            if files.count == 1 { title = Self.baseName(files[0].filename) }
            phase = .ready
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }

    private struct Config: Decodable { let enabled: Bool }

    private func checkPaperless() async throws {
        let (data, status) = try await request("/api/paperless/config")
        if status == 401 { throw Failure(message: String(localized: "Deine Anmeldung ist abgelaufen. Bitte öffne finanzbear und melde dich neu an.")) }
        guard (200..<300).contains(status), let config = try? JSONDecoder().decode(Config.self, from: data) else {
            throw Failure(message: String(localized: "Der finanzbear-Server antwortet nicht richtig (\(status))."))
        }
        if !config.enabled {
            throw Failure(message: String(localized: "Paperless ist auf deinem finanzbear-Server nicht eingerichtet – Dokumente können deshalb nicht abgelegt werden."))
        }
    }

    private func loadAttachments() async throws -> [SharedFile] {
        let providers = (context?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        var out: [SharedFile] = []
        for (i, p) in providers.prefix(10).enumerated() {
            let name = p.suggestedName.map { Self.baseName($0) }.flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Dokument \(i + 1)")
            if p.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
                let data = try await Self.load(p, .pdf)
                out.append(SharedFile(data: data, filename: "\(name).pdf", mime: "application/pdf"))
            } else if p.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                let data = try await Self.load(p, .image)
                // HEIC & co. → JPEG (what Paperless and the receipt reader take), max 3000 px.
                guard let jpeg = Self.jpeg(data) else { continue }
                out.append(SharedFile(data: jpeg, filename: "\(name).jpg", mime: "image/jpeg"))
            }
        }
        if out.contains(where: { $0.data.count > maxUpload }) { throw Failure(message: String(localized: "Die Datei ist zu groß (höchstens 50 MB).")) }
        return out
    }

    private static func load(_ provider: NSItemProvider, _ type: UTType) async throws -> Data {
        try await withCheckedThrowingContinuation { cont in
            _ = provider.loadDataRepresentation(for: type) { data, error in
                if let data { cont.resume(returning: data) } else { cont.resume(throwing: error ?? Failure(message: String(localized: "Datei nicht lesbar"))) }
            }
        }
    }

    private static func jpeg(_ data: Data) -> Data? {
        guard let img = UIImage(data: data) else { return nil }
        let scale = min(1, 3000 / max(img.size.width, img.size.height))
        let size = CGSize(width: img.size.width * scale, height: img.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let out = UIGraphicsImageRenderer(size: size, format: format).image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }
        return out.jpegData(compressionQuality: 0.85)
    }

    private static func baseName(_ name: String) -> String {
        let n = (name as NSString).deletingPathExtension.trimmingCharacters(in: .whitespacesAndNewlines)
        return n.isEmpty ? name : n
    }

    // ---------- send ----------

    func send() async {
        let base = title.trimmingCharacters(in: .whitespacesAndNewlines)
        var done = 0
        do {
            for (i, f) in files.enumerated() {
                phase = .sending(files.count > 1 ? String(localized: "Dokument \(i + 1) von \(files.count) …") : String(localized: "Wird hochgeladen …"))
                let t = base.isEmpty ? "" : (files.count > 1 ? "\(base) (\(i + 1))" : base)
                var q = URLComponents()
                q.queryItems = [URLQueryItem(name: "filename", value: f.filename), URLQueryItem(name: "title", value: t)]
                let (data, status) = try await request("/api/plans/\(planId)/paperless/upload?\(q.percentEncodedQuery ?? "")", method: "POST", body: f.data, contentType: f.mime)
                if status == 401 { throw Failure(message: String(localized: "Deine Anmeldung ist abgelaufen. Bitte öffne finanzbear und melde dich neu an.")) }
                guard (200..<300).contains(status), let doc = try? JSONDecoder().decode(DocInfo.self, from: data) else {
                    throw Failure(message: Self.errorText(data) ?? String(localized: "Hochladen fehlgeschlagen (\(status))."))
                }
                var local: String?
                if f.data.count <= maxLocalCopy {
                    let name = "\(planId)-\(doc.id).\(f.ext)"
                    if (try? f.data.write(to: InboxFile.filesDir.appending(path: name), options: .atomic)) != nil { local = name }
                }
                InboxFile.append(InboxItem(
                    docId: doc.id, title: doc.title.isEmpty ? (t.isEmpty ? Self.baseName(f.filename) : t) : doc.title,
                    added: Self.today(), planId: planId, created: doc.created, file: local, mime: f.mime
                ))
                done += 1
            }
            phase = .done(done == 1 ? String(localized: "In Paperless abgelegt. Ordne es in finanzbear unter „Neue Dokumente“ zu.") : String(localized: "\(done) Dokumente in Paperless abgelegt. Ordne sie in finanzbear unter „Neue Dokumente“ zu."))
            try? await Task.sleep(for: .seconds(1.6))
            context?.completeRequest(returningItems: nil)
        } catch {
            let prefix = done > 0 ? String(localized: "\(done) von \(files.count) abgelegt. ") : ""
            phase = .failed(prefix + error.localizedDescription)
        }
    }

    func cancel() {
        context?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
    }

    func close() {
        context?.completeRequest(returningItems: nil)
    }

    // ---------- http ----------

    private func request(_ path: String, method: String = "GET", body: Data? = nil, contentType: String? = nil) async throws -> (Data, Int) {
        guard let url = URL(string: server + path) else { throw Failure(message: String(localized: "Ungültige Serveradresse.")) }
        var req = URLRequest(url: url)
        req.httpMethod = method
        // Paperless reads (OCR) the document before the server answers – up to a minute and a half.
        req.timeoutInterval = 150
        req.setValue("1", forHTTPHeaderField: "x-finanzbear")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue(contentType ?? "application/octet-stream", forHTTPHeaderField: "Content-Type")
            req.httpBody = body
        }
        do {
            let (data, res) = try await URLSession.shared.data(for: req)
            return (data, (res as? HTTPURLResponse)?.statusCode ?? 0)
        } catch {
            throw Failure(message: String(localized: "finanzbear-Server nicht erreichbar: \(error.localizedDescription)"))
        }
    }

    private static func errorText(_ data: Data) -> String? {
        (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
    }

    private static func today() -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
}

private struct ShareView: View {
    @Bindable var model: ShareModel

    var body: some View {
        NavigationStack {
            Form {
                switch model.phase {
                case .loading:
                    Section { HStack { ProgressView(); Text("Einen Moment …").foregroundStyle(.secondary) } }
                case .failed(let message):
                    Section {
                        Label(message, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
                    }
                case .done(let message):
                    Section { Label(message, systemImage: "checkmark.circle.fill").foregroundStyle(.green) }
                case .ready, .sending:
                    Section {
                        ForEach(Array(model.files.enumerated()), id: \.offset) { _, f in
                            Label(f.filename, systemImage: f.mime == "application/pdf" ? "doc.richtext" : "photo")
                                .lineLimit(1)
                        }
                    } footer: {
                        if let plan = model.planName { Text("Plan: \(plan)") }
                    }
                    Section {
                        TextField("Titel (optional)", text: $model.title)
                            .disabled(model.phase != .ready)
                    } footer: {
                        Text("Das Dokument landet in Paperless; in finanzbear ordnest du es danach einem Eintrag zu oder erfasst es als Ausgabe.")
                    }
                    if case .sending(let text) = model.phase {
                        Section {
                            HStack(spacing: 12) {
                                ProgressView()
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(text)
                                    Text("Paperless liest das Dokument – das kann bis zu einer Minute dauern.").font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("An finanzbear senden")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if case .failed = model.phase {
                        Button("Schließen") { model.close() }
                    } else {
                        Button("Abbrechen") { model.cancel() }.disabled(isDone)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Senden") { Task { await model.send() } }
                        .disabled(model.phase != .ready)
                }
            }
        }
        .tint(accent)
        .preferredColorScheme(.dark)
    }

    private var isDone: Bool { if case .done = model.phase { true } else { false } }
}
