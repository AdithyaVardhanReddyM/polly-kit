import AppKit
import Observation

/// App-wide services, created once by the app delegate and shared through the SwiftUI environment.
@MainActor
@Observable
final class AppState {
    let server = ServerProcess()
    let notch = NotchController()
    /// The main window's side of the bridge.
    let bridge: Bridge

    init() {
        bridge = Bridge(notch: notch)
    }

    func toggleNotch() {
        if notch.isShown {
            notch.hide()
        } else if let url = server.pageURL {
            notch.show(pageURL: url)
        }
    }

    func quit() {
        notch.hide()
        server.stop()
        NSApp.terminate(nil)
    }
}
