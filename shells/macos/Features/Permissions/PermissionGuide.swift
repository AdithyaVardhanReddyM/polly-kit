import AppKit
import KitCore
import Observation
import SwiftUI

/// The helper beside System Settings. Accessibility, Screen Recording and Input Monitoring often
/// do not list an app by themselves, so when the user is sent to one of those panes a small card
/// sits at the bottom of the System Settings window with the app's icon to drag into the list and
/// the second step (turn the switch on). It follows the window, hides while System Settings is not
/// in front, says so and goes when the permission is granted, and gives up after five minutes.
@MainActor
final class PermissionGuide {
    static let shared = PermissionGuide()

    @Observable
    final class Model {
        var pane = ""
        var done = false
    }

    private var panel: NSPanel?
    private var timer: Timer?
    private let model = Model()
    private var kind: PermissionKind = .accessibility
    private var openedAt = Date()
    private var lastSeen = Date()
    private var closing = false

    static let settingsBundle = "com.apple.systempreferences"
    private static let size = CGSize(width: 400, height: 150)
    private static let giveUpAfter: TimeInterval = 300

    private static func paneName(_ kind: PermissionKind) -> String? {
        switch kind {
        case .accessibility: "Accessibility"
        case .screenRecording: "Screen & System Audio Recording"
        case .inputMonitoring: "Input Monitoring"
        case .microphone: nil // listed by macOS itself: no drag needed
        }
    }

    func show(kind: PermissionKind) {
        guard let pane = Self.paneName(kind) else { return }
        self.kind = kind
        model.pane = pane
        model.done = false
        closing = false
        openedAt = Date()
        lastSeen = Date()
        if panel == nil { panel = makePanel() }
        timer?.invalidate()
        let t = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
        tick()
    }

    func hide() {
        timer?.invalidate()
        timer = nil
        panel?.orderOut(nil)
        closing = false
    }

    private func tick() {
        guard let panel, !closing else { return }
        if Permissions.snapshot()[kind] == "granted" {
            model.done = true
            closing = true
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(1.6))
                self?.hide()
            }
            return
        }
        if Date().timeIntervalSince(openedAt) > Self.giveUpAfter { return hide() }
        guard let window = Self.settingsWindow() else {
            panel.orderOut(nil)
            // System Settings was closed: the helper goes too.
            if Date().timeIntervalSince(lastSeen) > 4 { hide() }
            return
        }
        lastSeen = Date()
        guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier == Self.settingsBundle else {
            return panel.orderOut(nil)
        }
        panel.setFrame(Self.place(in: window), display: true)
        if !panel.isVisible { panel.orderFrontRegardless() }
    }

    /// System Settings' main window in AppKit coordinates. Window bounds need no Screen Recording
    /// permission (titles would).
    static func settingsWindow() -> CGRect? {
        guard let pid = NSRunningApplication.runningApplications(withBundleIdentifier: settingsBundle).first?.processIdentifier,
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
              let primary = NSScreen.screens.first?.frame else { return nil }
        let rects = list.compactMap { info -> CGRect? in
            guard (info[kCGWindowOwnerPID as String] as? pid_t) == pid, (info[kCGWindowLayer as String] as? Int) == 0,
                  let bounds = info[kCGWindowBounds as String] as? NSDictionary,
                  let r = CGRect(dictionaryRepresentation: bounds), r.width > 300, r.height > 200 else { return nil }
            return CoordinateMap.flip(r, primaryHeight: primary.height)
        }
        return rects.max { $0.width * $0.height < $1.width * $1.height }
    }

    /// Over the bottom of the pane's list, right of the sidebar, inside the window.
    static func place(in window: CGRect) -> CGRect {
        let sidebar = min(260, window.width * 0.31)
        let content = CGRect(x: window.minX + sidebar, y: window.minY, width: window.width - sidebar, height: window.height)
        let w = min(size.width, content.width - 24)
        return CGRect(x: content.midX - w / 2, y: content.minY + 18, width: w, height: size.height)
    }

    private func makePanel() -> NSPanel {
        let panel = NSPanel(contentRect: CGRect(origin: .zero, size: Self.size),
                            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.contentView = NSHostingView(rootView: PermissionGuideView(model: model, close: { [weak self] in self?.hide() }))
        return panel
    }
}

/// The card: the app's icon on a dashed tile to drag into the list, and the two steps.
struct PermissionGuideView: View {
    let model: PermissionGuide.Model
    let close: () -> Void

    private let icon = NSApp.applicationIconImage ?? NSImage()
    private var name: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "the app" }

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            tile
            VStack(alignment: .leading, spacing: 6) {
                Text(model.done ? "\(name) is allowed" : "Drag \(name) into the list")
                    .font(.system(size: 15, weight: .semibold))
                Text(model.done
                     ? "\(model.pane) is on. You can close System Settings."
                     : "Then turn on the switch next to it. Already in the list? Just switch it on.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .frame(height: 128)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(Color(nsColor: .windowBackgroundColor))
                .shadow(color: .black.opacity(0.18), radius: 14, y: 6)
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(.primary.opacity(0.08)))
        )
        .overlay(alignment: .topTrailing) {
            Button(action: close) {
                Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).frame(width: 22, height: 22)
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
            .padding(10)
            .accessibilityLabel("Close")
        }
        .padding(8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    }

    /// A file URL of this app, as Finder would drag it.
    private var tile: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(.secondary.opacity(0.5), style: StrokeStyle(lineWidth: 1.5, dash: model.done ? [] : [5, 4]))
            if model.done {
                Image(systemName: "checkmark").font(.system(size: 26, weight: .bold)).foregroundStyle(.green)
            } else {
                Image(nsImage: icon)
                    .resizable()
                    .frame(width: 56, height: 56)
                    .onDrag { NSItemProvider(object: Bundle.main.bundleURL as NSURL) }
                    .help("Drag into the list in System Settings")
            }
        }
        .frame(width: 84, height: 84)
        .accessibilityLabel(model.done ? "Allowed" : "\(name). Drag into the list in System Settings")
    }
}
