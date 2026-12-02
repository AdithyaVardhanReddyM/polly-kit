import AppKit
import KitCore
import Observation

/// The notch panel: an `OverlayPanel` holding a transparent web view of the same web UI, loaded
/// with `surface=notch` so the page can draw only the notch. Off until turned on from the menu bar.
@MainActor
@Observable
final class NotchController {
    private(set) var isShown = false
    private var panel: OverlayPanel?
    private var webView: SurfaceWebView?
    private var open = false
    private var screenObserver: NSObjectProtocol?

    func show(pageURL: URL) {
        guard !isShown, let screen = NSScreen.focused else { return }
        let panel = OverlayPanel(screen: screen)
        let bridge = Bridge(notch: self)
        var parts = URLComponents(url: pageURL, resolvingAgainstBaseURL: false)
        let query = (parts?.queryItems ?? []) + [URLQueryItem(name: "surface", value: "notch")]
        parts?.queryItems = query
        let webView = WebSurfaces.makeWebView(url: parts?.url ?? pageURL, panel: true, bridge: bridge)
        panel.contentView = webView
        self.panel = panel
        self.webView = webView
        open = false
        place()
        panel.orderFrontRegardless()
        isShown = true
        screenObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.place() }
        }
    }

    func hide() {
        guard isShown else { return }
        if let screenObserver { NotificationCenter.default.removeObserver(screenObserver) }
        screenObserver = nil
        panel?.stopTracking()
        webView?.teardown()
        panel?.orderOut(nil)
        panel?.contentView = nil
        panel = nil
        webView = nil
        isShown = false
    }

    /// `panel.open`: the whole display while something shows, the notch while idle.
    func setOpen(_ open: Bool) {
        self.open = open
        place()
    }

    /// `panel.hitRects`.
    func setHitRects(_ rects: [CGRect]) {
        panel?.setHitRects(rects)
    }

    private func place() {
        guard let panel, let screen = panel.screen ?? NSScreen.focused else { return }
        let geometry = NotchGeometry(screen: screen)
        panel.place(geometry.panelFrame(screenFrame: screen.frame, open: open))
    }
}

extension NotchGeometry {
    /// The notch (or the pill) of one display.
    init(screen: NSScreen) {
        self.init(screenFrame: screen.frame,
                  safeAreaTop: screen.safeAreaInsets.top,
                  auxLeftWidth: screen.auxiliaryTopLeftArea?.width,
                  auxRightWidth: screen.auxiliaryTopRightArea?.width)
    }
}

extension NSScreen {
    /// The display of the front app's top window, else the one under the pointer, else the first.
    @MainActor
    static var focused: NSScreen? {
        let screens = NSScreen.screens
        guard let primary = screens.first else { return nil }
        var window: CGRect?
        if let pid = FrontApp.current?.processIdentifier,
           let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
            for info in list where (info[kCGWindowOwnerPID as String] as? Int32) == pid && (info[kCGWindowLayer as String] as? Int) == 0 {
                if let dict = info[kCGWindowBounds as String] as? NSDictionary, let quartz = CGRect(dictionaryRepresentation: dict) {
                    // Quartz bounds have a top-left origin; screens are bottom-left.
                    window = CoordinateMap.flip(quartz, primaryHeight: primary.frame.height)
                    break
                }
            }
        }
        let index = NotchGeometry.screenIndex(screens: screens.map(\.frame), focusedWindow: window, pointer: NSEvent.mouseLocation)
        return index.map { screens[$0] }
    }
}

/// The user's front app, never this app.
@MainActor
enum FrontApp {
    private static var last: NSRunningApplication?
    private static var observer: NSObjectProtocol?

    static var current: NSRunningApplication? {
        startWatching()
        let own = ProcessInfo.processInfo.processIdentifier
        if let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != own {
            last = front
            return front
        }
        return last?.isTerminated == false ? last : nil
    }

    /// While this app is in front (the user clicked its window), the app before it still counts.
    private static func startWatching() {
        guard observer == nil else { return }
        observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
        ) { note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            MainActor.assumeIsolated {
                if let app, app.processIdentifier != ProcessInfo.processInfo.processIdentifier { last = app }
            }
        }
    }
}
