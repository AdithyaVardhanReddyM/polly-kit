import AppKit
import KitCore
import ScreenCaptureKit

/// One still of the front app's window or its display, as JPEG bytes in memory. It is never
/// written to disk. The app's own windows are left out: a window capture shows only the chosen
/// window, and a display capture excludes every window this process owns.
enum ScreenGrab {
    struct Shot {
        let jpeg: Data
        /// x, y, w, h in global points (top-left origin).
        let frame: CGRect
        /// The picture's size in pixels (positions on it are given in these).
        let size: CGSize
    }

    enum Failure: Error { case noWindow, noDisplay, encode }

    /// The long side of the picture, in pixels.
    static let longSide: CGFloat = 1568

    @MainActor
    static func capture(scope: CaptureScope) async throws -> Shot {
        let pid = FrontApp.current?.processIdentifier
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let own = ProcessInfo.processInfo.processIdentifier
        let windows = content.windows.filter { $0.owningApplication?.processID == pid && $0.windowLayer == 0 }
        let window = windows.max { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }
        let filter: SCContentFilter
        let frame: CGRect
        switch scope {
        case .window:
            guard let window else { throw Failure.noWindow }
            filter = SCContentFilter(desktopIndependentWindow: window)
            frame = window.frame
        case .screen:
            let centre = window.map { CGPoint(x: $0.frame.midX, y: $0.frame.midY) }
            guard let display = content.displays.first(where: { d in centre.map(d.frame.contains) ?? false })
                ?? content.displays.first else { throw Failure.noDisplay }
            let ownWindows = content.windows.filter { $0.owningApplication?.processID == own }
            filter = SCContentFilter(display: display, excludingWindows: ownWindows)
            frame = display.frame
        }
        // Full pixel density, shrunk so the long side fits `longSide`.
        let scale = min(CGFloat(filter.pointPixelScale), longSide / max(frame.width, frame.height, 1))
        let config = SCStreamConfiguration()
        config.width = max(1, Int(frame.width * scale))
        config.height = max(1, Int(frame.height * scale))
        config.showsCursor = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        let rep = NSBitmapImageRep(cgImage: image)
        guard let jpeg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.7]) else { throw Failure.encode }
        return Shot(jpeg: jpeg, frame: frame, size: CGSize(width: image.width, height: image.height))
    }
}
