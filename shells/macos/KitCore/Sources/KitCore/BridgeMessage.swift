import CoreGraphics
import Foundation

/// A macOS privacy permission the shell asks for on first use.
public enum PermissionKind: String, Codable, Sendable, CaseIterable {
    case microphone, screenRecording, accessibility, inputMonitoring
}

/// What a screenshot shows.
public enum CaptureScope: String, Codable, Sendable {
    /// The front app's largest window.
    case window
    /// The display that window is on (the shell's own windows left out).
    case screen
}

/// A message from the page, posted to the one handler:
/// `window.webkit.messageHandlers.app.postMessage({ type, ... })`. See docs/bridge.md.
/// Anything that does not decode is dropped.
public enum InboundMessage: Equatable, Sendable {
    /// `shell.hello`: answered with `shell.info`.
    case hello
    /// `panel.open {open}`: the notch panel grows to the display, or back to the notch.
    case panelOpen(Bool)
    /// `panel.hitRects {rects: [[x, y, w, h]]}`: page points, origin top left.
    case panelHitRects([CGRect])
    /// `permissions.get`: answered with `permissions`.
    case permissionsGet
    /// `permissions.request {kind}`: the system prompt the first time, System Settings after.
    case permissionsRequest(PermissionKind)
    /// `capture.screen {id, scope}`: answered with `capture.result` or `error`.
    case captureScreen(id: String, scope: CaptureScope)
    /// `ax.snapshot {id}`: answered with `ax.result` or `error`.
    case axSnapshot(id: String)
    /// `link.open {url}`: http or https only, opened in the default browser.
    case openLink(URL)

    public static let maxHitRects = 64
    public static let maxIdLength = 64

    public static func decode(_ data: Data) -> InboundMessage? {
        guard let w = try? JSONDecoder().decode(Wire.self, from: data) else { return nil }
        switch w.type {
        case "shell.hello":
            return .hello
        case "panel.open":
            return w.open.map(InboundMessage.panelOpen)
        case "panel.hitRects":
            guard let rects = w.rects, rects.count <= maxHitRects else { return nil }
            var out: [CGRect] = []
            for r in rects {
                guard r.count == 4, r.allSatisfy(\.isFinite), r[2] >= 0, r[3] >= 0 else { return nil }
                out.append(CGRect(x: r[0], y: r[1], width: r[2], height: r[3]))
            }
            return .panelHitRects(out)
        case "permissions.get":
            return .permissionsGet
        case "permissions.request":
            return w.kind.flatMap(PermissionKind.init(rawValue:)).map(InboundMessage.permissionsRequest)
        case "capture.screen":
            guard let id = validId(w.id) else { return nil }
            let scope = w.scope.map { CaptureScope(rawValue: $0) } ?? .window
            return scope.map { .captureScreen(id: id, scope: $0) }
        case "ax.snapshot":
            return validId(w.id).map(InboundMessage.axSnapshot)
        case "link.open":
            guard let s = w.url, let url = URL(string: s), let scheme = url.scheme?.lowercased(),
                  scheme == "http" || scheme == "https", url.host() != nil else { return nil }
            return .openLink(url)
        default:
            return nil
        }
    }

    private static func validId(_ id: String?) -> String? {
        guard let id, !id.isEmpty, id.count <= maxIdLength else { return nil }
        return id
    }

    private struct Wire: Decodable {
        let type: String
        let open: Bool?
        let rects: [[Double]]?
        let kind: String?
        let id: String?
        let scope: String?
        let url: String?
    }
}

/// A message from the shell to the page, delivered as `window.appShell.receive(message)`.
public enum OutboundMessage: Equatable, Sendable {
    /// `shell.info {version, notch: {w, h}, hasNotch}`.
    case info(version: String, notch: CGSize, hasNotch: Bool)
    /// `permissions {state: {kind: "granted" | "ask" | "settings"}}`.
    case permissions([PermissionKind: String])
    /// `capture.result {id, mime, base64, frame: [x, y, w, h], size: [w, h]}`: the JPEG from memory.
    case captured(id: String, jpeg: Data, frame: CGRect, size: CGSize)
    /// `ax.result {id, app, elements, truncated}`.
    case axResult(id: String, app: String, result: AXSnapshotCaps.Result)
    /// `error {id?, code}`: `permission`, `no-window`, `no-display`, `failed`.
    case failed(id: String?, code: String)

    public var type: String {
        switch self {
        case .info: "shell.info"
        case .permissions: "permissions"
        case .captured: "capture.result"
        case .axResult: "ax.result"
        case .failed: "error"
        }
    }

    /// JSON for the page. Non-finite numbers become null (`JSONSafe`).
    public func json() -> Data? {
        var o: [String: Any] = ["type": type]
        switch self {
        case let .info(version, notch, hasNotch):
            o["version"] = version
            o["notch"] = ["w": Double(notch.width), "h": Double(notch.height)]
            o["hasNotch"] = hasNotch
        case let .permissions(state):
            o["state"] = Dictionary(uniqueKeysWithValues: state.map { ($0.key.rawValue, $0.value) })
        case let .captured(id, jpeg, frame, size):
            o["id"] = id
            o["mime"] = "image/jpeg"
            o["base64"] = jpeg.base64EncodedString()
            o["frame"] = [frame.minX, frame.minY, frame.width, frame.height].map(Double.init)
            o["size"] = [Double(size.width), Double(size.height)]
        case let .axResult(id, app, result):
            o["id"] = id
            o["app"] = app
            o["truncated"] = result.truncated
            o["elements"] = result.elements.map { e -> [String: Any] in
                var d: [String: Any] = ["id": e.id, "role": e.role, "label": e.label, "value": e.value,
                                        "secure": e.secure, "depth": e.depth]
                if let f = e.frame { d["frame"] = f }
                return d
            }
        case let .failed(id, code):
            if let id { o["id"] = id }
            o["code"] = code
        }
        return JSONSafe.data(o)
    }
}
