import AppKit
import KitCore

/// Borderless, transparent panel that floats above all apps and Spaces, for the notch.
///
/// Click-through with hit rects: the page reports the rectangles of its visible parts
/// (`panel.hitRects`) and the panel takes the mouse only while the pointer is inside one, so a
/// click anywhere else reaches the app below. The panel never becomes key, so the app below keeps
/// its keyboard focus.
final class OverlayPanel: NSPanel {
    /// Rectangles in page points (origin top left) where the panel takes the mouse.
    private(set) var hitRects: [CGRect] = []

    private var globalMonitor: Any?
    private var localMonitor: Any?
    /// While there are hit rects, the pointer is also checked 30 times a second: once the panel
    /// takes the mouse, moves over it reach neither monitor reliably (the web view's tracking area
    /// works only in a key window), and a stale "inside" would leave the display eating clicks.
    private var pollTimer: Timer?

    init(screen: NSScreen) {
        super.init(contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel],
                   backing: .buffered, defer: false)
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        ignoresMouseEvents = true
        level = .statusBar
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        isReleasedWhenClosed = false
        // A panel hides when its app is not active by default; this one lives over other apps.
        hidesOnDeactivate = false
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    /// Replaces the hit rectangles (an empty list passes every click through).
    func setHitRects(_ rects: [CGRect]) {
        hitRects = rects
        if rects.isEmpty { stopTracking() } else { startTracking() }
        updateMouseTaking()
    }

    /// Moves and resizes the panel: the notch while idle, the whole display while open.
    func place(_ frame: CGRect) {
        guard self.frame != frame else { return }
        setFrame(frame, display: true)
        updateMouseTaking()
    }

    /// Call before closing, so the monitors and the timer go.
    func stopTracking() {
        if let globalMonitor { NSEvent.removeMonitor(globalMonitor) }
        if let localMonitor { NSEvent.removeMonitor(localMonitor) }
        globalMonitor = nil
        localMonitor = nil
        pollTimer?.invalidate()
        pollTimer = nil
        ignoresMouseEvents = true
    }

    private func startTracking() {
        if globalMonitor == nil {
            let events: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged]
            globalMonitor = NSEvent.addGlobalMonitorForEvents(matching: events) { [weak self] _ in
                MainActor.assumeIsolated { self?.updateMouseTaking() }
            }
            localMonitor = NSEvent.addLocalMonitorForEvents(matching: events) { [weak self] event in
                MainActor.assumeIsolated { self?.updateMouseTaking() }
                return event
            }
        }
        if pollTimer == nil {
            let timer = Timer(timeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.updateMouseTaking() }
            }
            RunLoop.main.add(timer, forMode: .common)
            pollTimer = timer
        }
    }

    /// Takes the mouse only while the pointer is inside a hit rect.
    private func updateMouseTaking() {
        let page = CoordinateMap.pagePoint(screen: NSEvent.mouseLocation, panel: frame)
        let inside = hitRects.contains { $0.contains(page) }
        if ignoresMouseEvents == inside { ignoresMouseEvents = !inside }
    }
}
