import SwiftUI

struct LoginView: View {
    @Environment(AppModel.self) private var model
    var message: String?
    @State private var editingServer = false
    @State private var serverText = ""
    @State private var busy = false

    private var editing: Bool { editingServer || model.server.isEmpty }

    private func takeServer() {
        model.server = AppGroup.migrated(serverText)
        editingServer = false
    }

    var body: some View {
        ZStack {
            AmbientBackground(light: .plus)
            VStack(spacing: 20) {
                Spacer()
                Taler(pose: .wave, size: 170)
                Text("finanzbear").font(.system(size: 40, weight: .bold)).tracking(-1.2)
                Text("Kosten, Einkommen, Kredite & Raten planen – für dich allein oder als Haushalt.")
                    .font(.callout).foregroundStyle(Theme.muted).multilineTextAlignment(.center).padding(.horizontal, 32)
                if let message {
                    Text(message).font(.footnote).foregroundStyle(Theme.neg).multilineTextAlignment(.center).padding(.horizontal, 32)
                }
                Spacer()
                Button {
                    Task { await model.startLocal() }
                } label: {
                    Text("Ohne Konto starten").font(.callout.weight(.semibold)).frame(maxWidth: .infinity)
                }
                .buttonStyle(.primary)
                .disabled(busy)
                .macMaxWidth(420)
                .padding(.horizontal, 24)
                Text("Deine Daten bleiben nur auf diesem Gerät.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                Divider().overlay(.white.opacity(0.08)).macMaxWidth(420).padding(.horizontal, 24).padding(.vertical, 6)
                Text("Eigener Sync-Server (z. B. für den ganzen Haushalt)")
                    .font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted)
                if editing {
                    HStack {
                        TextField("https://finanzbear.example.de", text: $serverText)
                            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                            .onSubmit(takeServer)
                            .padding(.horizontal, 16).frame(minHeight: 48).background(Theme.glass, in: .capsule).overlay(Capsule().strokeBorder(Theme.glassStroke))
                        Button("OK", action: takeServer).buttonStyle(.soft)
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
                    // Also without tapping OK first.
                    if editing { takeServer() }
                    busy = true
                    Task {
                        await model.login()
                        busy = false
                    }
                } label: {
                    Text(busy ? "Anmelden …" : "Am Server anmelden" as LocalizedStringKey).font(.callout.weight(.semibold)).frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.soft)
                .disabled(busy || AppGroup.migrated(editing ? serverText : model.server).isEmpty)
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
