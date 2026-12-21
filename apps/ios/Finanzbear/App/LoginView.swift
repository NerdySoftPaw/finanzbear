import SwiftUI

struct LoginView: View {
    @Environment(AppModel.self) private var model
    var message: String?
    @State private var editingServer = false
    @State private var serverText = ""
    @State private var busy = false

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            VStack(spacing: 20) {
                Spacer()
                Taler(pose: .wave, size: 170)
                Text("finanzbear").font(.system(size: 40, weight: .heavy))
                Text("Kosten, Einkommen, Kredite & Raten planen – für dich allein oder als Haushalt.")
                    .font(.callout).foregroundStyle(Theme.muted).multilineTextAlignment(.center).padding(.horizontal, 32)
                if let message {
                    Text(message).font(.footnote).foregroundStyle(Theme.neg).multilineTextAlignment(.center).padding(.horizontal, 32)
                }
                Spacer()
                Button {
                    Task { await model.startLocal() }
                } label: {
                    Text("Ohne Konto starten").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.glassProminent)
                .disabled(busy)
                .macMaxWidth(420)
                .padding(.horizontal, 24)
                Text("Deine Daten bleiben nur auf diesem Gerät.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                Divider().overlay(.white.opacity(0.08)).macMaxWidth(420).padding(.horizontal, 24).padding(.vertical, 6)
                Text("Eigener Sync-Server (z. B. für den ganzen Haushalt)")
                    .font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted)
                if editingServer || model.server.isEmpty {
                    HStack {
                        TextField("https://finanzbear.example.de", text: $serverText)
                            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                            .padding(12).background(Theme.surface, in: .rect(cornerRadius: 12))
                        Button("OK") {
                            model.server = serverText.trimmingCharacters(in: .whitespaces)
                            editingServer = false
                        }.buttonStyle(.bordered)
                    }
                    .macMaxWidth(420)
                    .padding(.horizontal, 24)
                } else {
                    Button {
                        serverText = model.server
                        editingServer = true
                    } label: {
                        Text("Server: \(model.server.replacingOccurrences(of: "https://", with: "")) · ändern").font(.footnote)
                    }
                }
                Button {
                    busy = true
                    Task {
                        await model.login()
                        busy = false
                    }
                } label: {
                    Text(busy ? "Anmelden …" : "Am Server anmelden" as LocalizedStringKey).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.bordered)
                .disabled(busy || !model.server.lowercased().hasPrefix("http"))
                .macMaxWidth(420)
                .padding(.horizontal, 24)
                Link("Datenschutz", destination: URL(string: "https://www.finanzbear.de/datenschutz")!)
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                    .padding(.bottom, 16)
            }
        }
    }
}
