import AppKit
import KitCore
import SwiftUI
import WebKit

/// Creates the WKWebViews that show the web UI and wires up the one message handler, `app`.
@MainActor
enum WebSurfaces {
    /// The handler name the page posts to: `window.webkit.messageHandlers.app.postMessage(...)`.
    static let handlerName = "app"

    /// - Parameters:
    ///   - panel: a transparent web view for an overlay panel (the notch), which is never key and
    ///     may sit behind the hardware notch.
    static func makeWebView(url: URL, panel: Bool = false, bridge: Bridge) -> SurfaceWebView {
        let config = WKWebViewConfiguration()
        // The page draws its own text fields: no system Writing Tools or inline predictions over them.
        config.writingToolsBehavior = .none
        config.allowsInlinePredictions = false
        if panel {
            // A panel behind the hardware notch counts as hidden, and WebKit would stop its timers
            // and frames; the page could then never wake up. A panel always runs as if in front.
            config.preferences.inactiveSchedulingPolicy = .none
            // A non-activating panel never gets a user gesture, so playback must not wait for one.
            config.mediaTypesRequiringUserActionForPlayback = []
        }
        let coordinator = Coordinator(bridge: bridge)
        config.userContentController.add(coordinator, name: handlerName)

        let webView = SurfaceWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = coordinator
        webView.uiDelegate = coordinator
        #if DEBUG
        webView.isInspectable = true
        #endif
        if panel {
            // No public API for a transparent WKWebView on macOS.
            webView.setValue(false, forKey: "drawsBackground")
            // The panel is never key, so every click on it is a "first mouse": take it.
            webView.takesFirstMouse = true
        }
        // The content controller retains the coordinator (it is the message handler); the
        // navigation and UI delegates are weak, so they rely on that.
        bridge.attach(webView)
        webView.load(URLRequest(url: url))
        return webView
    }

    /// Only the app's own pages may use the bridge and the microphone: the local server or a
    /// local dev server, never a page the user navigated to.
    static func isLocal(_ origin: WKSecurityOrigin) -> Bool {
        (origin.protocol == "http" || origin.protocol == "https") && ["127.0.0.1", "localhost"].contains(origin.host)
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        private let bridge: Bridge

        init(bridge: Bridge) {
            self.bridge = bridge
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, WebSurfaces.isLocal(message.frameInfo.securityOrigin),
                  let data = JSONSafe.data(message.body), let typed = InboundMessage.decode(data) else { return }
            bridge.handle(typed)
        }

        /// Voice records the microphone in the page. Only the app's own local pages may; macOS
        /// still asks the user once.
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
            decisionHandler(WebSurfaces.isLocal(origin) && type == .microphone ? .grant : .deny)
        }

        /// Links to other sites open in the default browser, not in the app's window.
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
            let local = ["127.0.0.1", "localhost"].contains(url.host() ?? "")
            if local || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
                return decisionHandler(.allow)
            }
            if navigationAction.navigationType == .linkActivated, ["http", "https"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
            decisionHandler(.cancel)
        }

        /// A file input (attach): the system's open panel, as a sheet.
        func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                     initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping @MainActor ([URL]?) -> Void) {
            let panel = NSOpenPanel()
            panel.canChooseFiles = true
            panel.canChooseDirectories = parameters.allowsDirectories
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            if let window = webView.window {
                panel.beginSheetModal(for: window) { response in
                    MainActor.assumeIsolated { completionHandler(response == .OK ? panel.urls : nil) }
                }
            } else {
                completionHandler(panel.runModal() == .OK ? panel.urls : nil)
            }
        }
    }
}

/// The web view of every surface.
final class SurfaceWebView: WKWebView {
    /// Panels act on the first click even though their window is never key.
    var takesFirstMouse = false

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        takesFirstMouse || super.acceptsFirstMouse(for: event)
    }

    /// Removes the message handler (the content controller retains it) before the view goes.
    func teardown() {
        configuration.userContentController.removeScriptMessageHandler(forName: WebSurfaces.handlerName)
    }
}

/// The web UI in a SwiftUI window.
struct WebSurfaceView: NSViewRepresentable {
    let url: URL
    let bridge: Bridge

    func makeNSView(context: Context) -> SurfaceWebView {
        WebSurfaces.makeWebView(url: url, bridge: bridge)
    }

    func updateNSView(_ nsView: SurfaceWebView, context: Context) {
        if nsView.url == nil { nsView.load(URLRequest(url: url)) }
    }

    static func dismantleNSView(_ nsView: SurfaceWebView, coordinator: ()) {
        nsView.teardown()
    }
}
