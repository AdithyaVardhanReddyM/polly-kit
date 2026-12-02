import AppKit
import ApplicationServices
import KitCore

/// Reads the front app's focused window through `AXSnapshotCaps` (300 elements, depth 12, 200
/// characters a value, 20 KB, 400 ms). Read only: this shell performs no Accessibility actions.
/// Any action added later must pass `RiskGuard` on what the app really sees first.
///
/// The value of a secure text field is never read: the role is checked before `AXValue` is asked
/// for. What comes back is screen text, which is untrusted: whoever shows it to a model must mark
/// it as data, and nobody writes it to disk.
@MainActor
enum AXSnapshot {
    private static let secureRoles: Set<String> = ["AXSecureTextField"]

    struct Read {
        let app: String
        let result: AXSnapshotCaps.Result
    }

    static func readFrontWindow() -> Read? {
        guard let front = FrontApp.current else { return nil }
        let app = AXUIElementCreateApplication(front.processIdentifier)
        AXUIElementSetMessagingTimeout(app, 0.1)
        guard let window = element(app, kAXFocusedWindowAttribute) ?? element(app, kAXMainWindowAttribute) else { return nil }
        return Read(app: front.localizedName ?? "", result: read(window: window))
    }

    static func read(window: AXUIElement) -> AXSnapshotCaps.Result {
        AXUIElementSetMessagingTimeout(window, 0.1)
        let clock = ContinuousClock()
        let origin = clock.now
        return AXSnapshotCaps.walk(
            root: window,
            children: { children($0) },
            read: { node in
                let role = string(node, kAXRoleAttribute) ?? ""
                let secure = isSecure(node)
                let label = AXSnapshotCaps.label(
                    title: string(node, kAXTitleAttribute), description: string(node, kAXDescriptionAttribute),
                    placeholder: string(node, kAXPlaceholderValueAttribute))
                // The value is asked for only when the field is not secure.
                let value = secure ? "" : (string(node, kAXValueAttribute) ?? "")
                return .init(role: role, label: label, value: value, secure: secure, frame: frame(node))
            },
            nowMs: {
                let d = origin.duration(to: clock.now).components
                return Double(d.seconds) * 1000 + Double(d.attoseconds) / 1e15
            })
    }

    // MARK: - AX reads

    static func string(_ element: AXUIElement, _ attribute: String) -> String? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else { return nil }
        return value as? String
    }

    static func element(_ element: AXUIElement, _ attribute: String) -> AXUIElement? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    static func children(_ element: AXUIElement) -> [AXUIElement] {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &value) == .success else { return [] }
        return value as? [AXUIElement] ?? []
    }

    /// x, y, w, h in global points (top-left origin).
    static func frame(_ element: AXUIElement) -> [Double]? {
        var pos: CFTypeRef?
        var size: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &pos) == .success,
              AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &size) == .success,
              let pos, let size,
              CFGetTypeID(pos) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
        var p = CGPoint.zero
        var s = CGSize.zero
        guard AXValueGetValue(pos as! AXValue, .cgPoint, &p), AXValueGetValue(size as! AXValue, .cgSize, &s) else { return nil }
        let f = [Double(p.x), Double(p.y), Double(s.width), Double(s.height)]
        // Some apps report an infinite size; such a frame places nothing.
        return f.allSatisfy(\.isFinite) ? f : nil
    }

    static func isSecure(_ element: AXUIElement) -> Bool {
        let role = string(element, kAXRoleAttribute) ?? ""
        let subrole = string(element, kAXSubroleAttribute) ?? ""
        return secureRoles.contains(role) || secureRoles.contains(subrole)
    }
}
