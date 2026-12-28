import SwiftUI

@main
struct FinanzbearApp: App {
    #if os(iOS)
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    #else
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    #endif
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        #if os(iOS)
        // Sheet titles: 28 pt (type scale), growing with Dynamic Type.
        UINavigationBar.appearance().largeTitleTextAttributes = [.font: UIFontMetrics(forTextStyle: .title1).scaledFont(for: .systemFont(ofSize: 28, weight: .bold))]
        #endif
    }

    var body: some Scene {
        #if os(iOS)
        WindowGroup { root }
        #else
        // One main window (⌘N is "Schnell erfassen", not a new window); settings in their own window (⌘,).
        Window("finanzbear", id: "main") {
            root
                // macOS has no size class by default; the layouts treat the window as regular width.
                .environment(\.horizontalSizeClass, .regular)
                // iOS-style grouped forms (the Mac default is the two-column form).
                .formStyle(.grouped)
                .frame(minWidth: 820, minHeight: 560)
        }
        .defaultSize(width: 1240, height: 820)
        .commands { FinanzbearCommands(model: model) }

        Settings {
            MacSettingsView()
                .environment(model)
                .environment(\.horizontalSizeClass, .regular)
                .formStyle(.grouped)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
        }
        #endif
    }

    private var root: some View {
        RootView()
            .environment(model)
            .preferredColorScheme(.dark)
            .tint(Theme.accent)
            .headerProminence(.increased)
            .task {
                Push.shared.attach(model)
                await model.boot()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    model.store?.reconnect()
                    Inbox.shared.reload()
                    Task { await model.checkStatementFolder() }
                }
            }
            // finanzbear://cost/<id> (Apple-Pay notification "Ändern") → model.pendingOpenCostId.
            .onOpenURL { url in model.open(url) }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        switch model.phase {
        case .loading:
            ZStack {
                AmbientBackground(light: .plus)
                VStack(spacing: 16) {
                    Taler(pose: .wave, size: 120)
                    ProgressView()
                }
            }
        case .login(let message):
            LoginView(message: message)
        case .ready:
            if model.plans.isEmpty { PlanWizard() } else { MainView() }
        }
    }
}
