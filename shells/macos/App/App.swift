import SwiftUI

@main
struct PollyKitApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup("PollyKit", id: "main") {
            RootView()
                .environment(appDelegate.state)
                .frame(minWidth: 820, minHeight: 560)
        }
        .defaultSize(width: 1200, height: 800)
        .windowToolbarStyle(.unified)

        MenuBarExtra("PollyKit", systemImage: "square.stack") {
            MenuBarContent().environment(appDelegate.state)
        }
        .menuBarExtraStyle(.menu)
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let state = AppState()

    func applicationDidFinishLaunching(_ notification: Notification) {
        state.server.start()
    }

    func applicationWillTerminate(_ notification: Notification) {
        state.notch.hide()
        state.server.stop()
    }
}

/// The web UI once the server is ready. Status shows in words only when something is wrong.
struct RootView: View {
    @Environment(AppState.self) private var state

    var body: some View {
        switch state.server.state {
        case .running:
            if let url = state.server.pageURL {
                WebSurfaceView(url: url, bridge: state.bridge)
            }
        case .stopped, .starting:
            Color(nsColor: .windowBackgroundColor)
        case .failed(let reason):
            ServerProblemView(reason: reason, log: state.server.logTail) { state.server.restart() }
        }
    }
}

struct ServerProblemView: View {
    let reason: String
    let log: [String]
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(reason).font(.headline)
            Button("Try again", action: retry)
            if !log.isEmpty {
                ScrollView {
                    Text(log.suffix(40).joined(separator: "\n"))
                        .font(.system(.caption, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

struct MenuBarContent: View {
    @Environment(AppState.self) private var state
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Button("Open Window") {
            openWindow(id: "main")
            NSApp.activate()
        }
        Button(state.notch.isShown ? "Hide Notch Panel" : "Show Notch Panel") { state.toggleNotch() }
            .disabled(state.server.pageURL == nil)
        Divider()
        Button("Restart Server") { state.server.restart() }
        Button("Quit PollyKit") { state.quit() }
            .keyboardShortcut("q")
    }
}
