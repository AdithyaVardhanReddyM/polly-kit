import AppKit
import KitCore
import WebKit

/// One web view's side of the JS bridge (docs/bridge.md). The page posts typed messages to the one
/// handler `app` (`InboundMessage`, decoded and checked in KitCore); the shell answers with
/// `OutboundMessage` through `window.appShell.receive(message)`.
///
/// Each feature asks for its permission the first time it is used, never before.
@MainActor
final class Bridge {
    private weak var webView: WKWebView?
    private weak var notch: NotchController?
    private var permissionWatch: Task<Void, Never>?

    init(notch: NotchController?) {
        self.notch = notch
    }

    func attach(_ webView: WKWebView) {
        self.webView = webView
    }

    func handle(_ message: InboundMessage) {
        switch message {
        case .hello:
            let geometry = NSScreen.focused.map(NotchGeometry.init(screen:))
            send(.info(version: Self.version, notch: geometry?.size ?? NotchGeometry.pillSize, hasNotch: geometry?.hasNotch ?? false))
        case .panelOpen(let open):
            notch?.setOpen(open)
        case .panelHitRects(let rects):
            notch?.setHitRects(rects)
        case .permissionsGet:
            send(.permissions(Permissions.snapshot()))
        case .permissionsRequest(let kind):
            Task {
                await Permissions.request(kind)
                send(.permissions(Permissions.snapshot()))
                watchPermissions()
            }
        case let .captureScreen(id, scope):
            capture(id: id, scope: scope)
        case .axSnapshot(let id):
            snapshot(id: id)
        case .openLink(let url):
            NSWorkspace.shared.open(url)
        }
    }

    func send(_ message: OutboundMessage) {
        guard let webView, let data = message.json(), let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.appShell && window.appShell.receive(\(json))")
    }

    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    }

    // MARK: - Features

    /// Screen Recording on first use: the system prompt the first time, System Settings after.
    private func capture(id: String, scope: CaptureScope) {
        guard Permissions.screenRecording else {
            Task { await Permissions.request(.screenRecording, byFeature: true) }
            return send(.failed(id: id, code: "permission"))
        }
        Task {
            do {
                let shot = try await ScreenGrab.capture(scope: scope)
                send(.captured(id: id, jpeg: shot.jpeg, frame: shot.frame, size: shot.size))
            } catch ScreenGrab.Failure.noWindow {
                send(.failed(id: id, code: "no-window"))
            } catch ScreenGrab.Failure.noDisplay {
                send(.failed(id: id, code: "no-display"))
            } catch {
                send(.failed(id: id, code: "failed"))
            }
        }
    }

    /// Accessibility on first use. A read only: this shell performs no actions.
    private func snapshot(id: String) {
        guard Permissions.accessibility else {
            Task { await Permissions.request(.accessibility, byFeature: true) }
            return send(.failed(id: id, code: "permission"))
        }
        guard let read = AXSnapshot.readFrontWindow() else { return send(.failed(id: id, code: "no-window")) }
        send(.axResult(id: id, app: read.app, result: read.result))
    }

    /// After a request the user flips the switch in System Settings: send the states again when
    /// one changes, every second for a minute.
    private func watchPermissions() {
        permissionWatch?.cancel()
        permissionWatch = Task { [weak self] in
            var last = Permissions.snapshot()
            for _ in 0..<60 {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self else { return }
                let now = Permissions.snapshot()
                if now != last {
                    last = now
                    self.send(.permissions(now))
                }
            }
        }
    }
}
