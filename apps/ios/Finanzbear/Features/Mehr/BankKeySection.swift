import SwiftUI
import UniformTypeIdentifiers

// "Bankzugang (Enable Banking)": the user's own Enable Banking application (BYOK), stored on
// the server (checked there, encrypted, never shown again). Counterpart of
// web/src/components/BankKeySettings.tsx; server: apps/server/src/bank.ts (/api/me/bank-key).
// The key only passes through this view on its way to the server; nothing is kept on the device.

struct BankKeySection: View {
    static let guide = URL(string: "https://github.com/NerdySoftPaw/finanzbear/blob/main/docs/enable-banking.md")!

    @Environment(AppModel.self) private var model

    private struct Info: Decodable, Sendable {
        let configured: Bool
        let readable: Bool
        let appId: String?
        let updatedAt: Double?
        let redirectUrl: String
    }
    private struct KeyBody: Encodable, Sendable {
        let appId: String
        let key: String
    }

    /// nil: not loaded yet or the server has no bank access (section hidden).
    @State private var info: Info?
    @State private var editing = false
    @State private var appId = ""
    @State private var key = ""
    @State private var importing = false
    @State private var busy = false
    @State private var error: String?
    @State private var confirmRemove = false

    var body: some View {
        Group {
            if let info { section(info) }
        }
        .task { await load() }
    }

    @ViewBuilder
    private func section(_ info: Info) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text("Für den automatischen Abruf von Kontostand und Buchungen (z. B. PayPal, Revolut, Volkswagen Bank, N26) nutzt finanzbear deine eigene, kostenlose Enable-Banking-Anwendung – sie darf nur deine eigenen Konten abrufen.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                Link("Anleitung (ca. 10 Min.)", destination: Self.guide).font(.footnote)
            }
            .padding(.vertical, 4)
            VStack(alignment: .leading, spacing: 4) {
                Text("Redirect-URL für deine Anwendung").font(.caption).foregroundStyle(Theme.muted)
                Text(info.redirectUrl).font(.footnote.monospaced()).textSelection(.enabled)
            }
            .contextMenu {
                Button("Kopieren", systemImage: "doc.on.doc") { copy(info.redirectUrl) }
            }
            Button("Redirect-URL kopieren", systemImage: "doc.on.doc") { copy(info.redirectUrl) }

            if info.configured && !editing {
                VStack(alignment: .leading, spacing: 3) {
                    Label(info.readable ? String(localized: "Hinterlegt") : String(localized: "Hinterlegt, aber nicht mehr lesbar – bitte neu eingeben"),
                          systemImage: info.readable ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(info.readable ? Theme.pos : Theme.warn)
                    if let id = info.appId { Text("App-ID \(id)").font(.caption.monospaced()).foregroundStyle(Theme.muted) }
                    if let t = info.updatedAt { Text("seit \(Fmt.date(todayISO(Date(timeIntervalSince1970: t))))").font(.caption).foregroundStyle(Theme.muted) }
                }
                Button("Ersetzen") { editing = true }
                Button("Entfernen", role: .destructive) { confirmRemove = true }.foregroundStyle(Theme.neg)
            } else {
                TextField("App-ID (Application ID)", text: $appId)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .font(.footnote.monospaced())
                Button(key.isEmpty ? String(localized: "Schlüsseldatei (.pem) wählen") : String(localized: "Schlüssel geladen – andere Datei wählen"), systemImage: "key") { importing = true }
                Button {
                    Task { await save() }
                } label: {
                    if busy { ProgressView() } else { Text("Prüfen & speichern") }
                }
                .disabled(busy || appId.trimmingCharacters(in: .whitespaces).isEmpty || !key.contains("PRIVATE KEY"))
                if info.configured { Button("Abbrechen") { editing = false; key = ""; appId = "" } }
            }
        } header: {
            Text("Bankzugang (Enable Banking)")
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                if info.configured && !editing {
                    EmptyView()
                } else {
                    Text("Der Schlüssel wird einmal geprüft und verschlüsselt auf dem Server gespeichert. Angezeigt wird er nie wieder, auf diesem Gerät bleibt nichts.")
                }
                ErrorText(text: error)
            }
        }
        .listRowBackground(Theme.surface)
        .fileImporter(isPresented: $importing, allowedContentTypes: Self.keyTypes) { result in
            if case .success(let url) = result { readKey(url) }
        }
        .confirmationDialog("Eigenen Enable-Banking-Schlüssel entfernen?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Entfernen", role: .destructive) { Task { await remove() } }
        } message: {
            Text("Deine Bankverbindungen rufen danach nichts mehr ab, bis du wieder einen Schlüssel hinterlegst.")
        }
    }

    private static let keyTypes: [UTType] = [UTType(filenameExtension: "pem"), UTType(filenameExtension: "key"), .plainText, .data].compactMap { $0 }

    private func readKey(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let s = try? String(contentsOf: url, encoding: .utf8), s.contains("PRIVATE KEY") else {
            error = String(localized: "Die Datei enthält keinen privaten Schlüssel (-----BEGIN PRIVATE KEY-----).")
            return
        }
        error = nil
        key = s
        // The file is named after the app id (<uuid>.pem): fill it in when empty.
        let name = url.deletingPathExtension().lastPathComponent
        if appId.isEmpty, UUID(uuidString: name) != nil { appId = name }
    }

    private func copy(_ s: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(s, forType: .string)
        #else
        UIPasteboard.general.string = s
        #endif
    }

    private func load() async {
        guard let i: Info = try? await model.api.get("/api/me/bank-key") else { return }
        info = i
        editing = !i.configured
    }

    private func save() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let _: JSON = try await model.api.send("/api/me/bank-key", method: "PUT", body: KeyBody(appId: appId.trimmingCharacters(in: .whitespaces), key: key))
            key = ""
            appId = ""
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remove() async {
        do {
            let _: JSON = try await model.api.send("/api/me/bank-key", method: "DELETE")
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
