import SwiftUI
import UserNotifications
#if os(macOS)
import AppKit
#endif

/// Real push via APNs: the device token goes to the server (POST /api/push/apns), which sends
/// the same reminders as web push. While this is active, no local reminders are scheduled.
@MainActor
@Observable
final class Push {
    static let shared = Push()

    /// Debug builds talk to the APNs sandbox, TestFlight/App Store builds to production.
    #if DEBUG
    static let env = "sandbox"
    #else
    static let env = "production"
    #endif

    private(set) var token: String?
    /// The server knows this device and can send to it.
    private(set) var active = UserDefaults.standard.bool(forKey: "finanzbear.push.active") {
        didSet { UserDefaults.standard.set(active, forKey: "finanzbear.push.active") }
    }
    private weak var model: AppModel?

    func attach(_ model: AppModel) {
        self.model = model
        if LocalReminders.enabled { start() }
    }

    /// Asks the system for the device token (the answer arrives in the app delegate).
    func start() {
        #if os(iOS)
        UIApplication.shared.registerForRemoteNotifications()
        #else
        NSApplication.shared.registerForRemoteNotifications()
        #endif
    }

    func received(_ deviceToken: Data) {
        token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { await sync() }
    }

    func failed(_ error: Error) {
        print("Push: keine Registrierung –", error.localizedDescription)
    }

    private struct Device: Encodable, Sendable {
        let token: String
        let env: String
        let leadDays: Int
    }
    private struct Registered: Decodable, Sendable { let apns: Bool }

    /// Registers the device (again), e.g. after a lead-days change or a new login.
    func sync() async {
        guard let token, let model, model.phase == .ready, !model.local, LocalReminders.enabled else { return }
        do {
            let r: Registered = try await model.api.send("/api/push/apns", body: Device(token: token, env: Self.env, leadDays: LocalReminders.leadDays))
            active = r.apns
        } catch {
            print("Push: Anmeldung beim Server fehlgeschlagen –", error.localizedDescription)
        }
    }

    private struct Endpoint: Encodable, Sendable { let endpoint: String }

    /// Reminders off or logout: the server stops sending to this device.
    func unregister() async {
        defer { active = false }
        guard let token, let model else { return }
        let _: JSON? = try? await model.api.send("/api/push/unsubscribe", body: Endpoint(endpoint: "apns:\(Self.env):\(token)"))
    }

    private struct Delivered: Decodable, Sendable { let delivered: Int }

    /// "Test senden": through the server, so the whole path is checked.
    func test() async -> String {
        guard let model else { return String(localized: "Nicht angemeldet.") }
        do {
            let r: Delivered = try await model.api.send("/api/push/test")
            return r.delivered > 0 ? String(localized: "Test ist unterwegs.") : String(localized: "Kein Gerät erreicht – Push ist auf dem Server noch nicht eingerichtet.")
        } catch {
            return error.localizedDescription
        }
    }
}

/// Device token callbacks and notifications while the app is open.
#if os(iOS)
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        ApplePayNotification.registerCategory()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        MainActor.assumeIsolated { Push.shared.received(deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        MainActor.assumeIsolated { Push.shared.failed(error) }
    }
}
#else
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
        ApplePayNotification.registerCategory()
    }

    /// One window: closing it quits finanzbear (like the Electron app did).
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func application(_ application: NSApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        MainActor.assumeIsolated { Push.shared.received(deviceToken) }
    }

    func application(_ application: NSApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        MainActor.assumeIsolated { Push.shared.failed(error) }
    }
}
#endif

extension AppDelegate: UNUserNotificationCenterDelegate {
    /// Show reminders as banners even while finanzbear is open.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .list]
    }

    /// Apple-Pay notification: "Ändern" or a tap opens the captured cost (finanzbear://cost/<id>).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        guard response.notification.request.content.categoryIdentifier == ApplePayNotification.category,
              [ApplePayNotification.editAction, UNNotificationDefaultActionIdentifier].contains(response.actionIdentifier),
              let id = info["costId"] as? String else { return }
        await MainActor.run { AppModel.openCost(id) }
    }
}
