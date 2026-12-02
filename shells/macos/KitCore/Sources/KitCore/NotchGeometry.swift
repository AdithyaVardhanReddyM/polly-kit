import CoreGraphics

/// Where the notch is on one display, and which display the panel belongs on.
/// All frames are AppKit screen coordinates: points, origin at the bottom left of the primary
/// display, y up. No AppKit types: the app reads `NSScreen` and calls this.
public struct NotchGeometry: Equatable, Sendable {
    /// The pill drawn on a display with no notch (about a 14-inch MacBook's notch).
    public static let pillSize = CGSize(width: 185, height: 32)

    public let hasNotch: Bool
    /// The notch, or the pill: flush with the top edge of the display.
    public let frame: CGRect

    public var size: CGSize { frame.size }

    /// - Parameters:
    ///   - screenFrame: the display's frame.
    ///   - safeAreaTop: `safeAreaInsets.top` (0 with no notch).
    ///   - auxLeftWidth, auxRightWidth: widths of `auxiliaryTopLeftArea` and `auxiliaryTopRightArea`
    ///     (nil when macOS reports none).
    public init(screenFrame: CGRect, safeAreaTop: CGFloat, auxLeftWidth: CGFloat?, auxRightWidth: CGFloat?) {
        if safeAreaTop > 0, let left = auxLeftWidth, let right = auxRightWidth,
           left >= 0, right >= 0, left + right < screenFrame.width {
            hasNotch = true
            // The notch is the gap between the two top areas, so it need not be centred.
            frame = CGRect(x: screenFrame.minX + left,
                           y: screenFrame.maxY - safeAreaTop,
                           width: screenFrame.width - left - right,
                           height: safeAreaTop)
        } else {
            hasNotch = false
            let size = Self.pillSize
            frame = CGRect(x: screenFrame.midX - size.width / 2,
                           y: screenFrame.maxY - size.height,
                           width: size.width,
                           height: size.height)
        }
    }

    /// The panel's frame: the notch while idle, the whole display while open.
    public func panelFrame(screenFrame: CGRect, open: Bool) -> CGRect {
        open ? screenFrame : frame
    }

    /// Which display the panel shows on: the one holding the centre of the focused window, else
    /// the one under the pointer, else the first. An index into `screens`, nil with no displays.
    public static func screenIndex(screens: [CGRect], focusedWindow: CGRect?, pointer: CGPoint) -> Int? {
        guard !screens.isEmpty else { return nil }
        if let w = focusedWindow, !w.isEmpty {
            let centre = CGPoint(x: w.midX, y: w.midY)
            if let i = screens.firstIndex(where: { $0.contains(centre) }) { return i }
        }
        return screens.firstIndex(where: { $0.contains(pointer) }) ?? 0
    }
}
