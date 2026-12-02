import CoreGraphics

/// Maps between the pixels of a screenshot and display points, and between the two screen
/// coordinate systems (AppKit y up, Quartz and the page y down).
public struct CoordinateMap: Equatable, Sendable {
    /// The image in pixels.
    public let imageSize: CGSize
    /// The display area the image shows, in points (top-left origin, y down).
    public let displayFrame: CGRect

    /// nil when either size is empty: there is nothing to map.
    public init?(imageSize: CGSize, displayFrame: CGRect) {
        guard imageSize.width > 0, imageSize.height > 0, displayFrame.width > 0, displayFrame.height > 0 else { return nil }
        self.imageSize = imageSize
        self.displayFrame = displayFrame
    }

    public func displayPoint(forImagePoint p: CGPoint) -> CGPoint {
        CGPoint(x: displayFrame.minX + p.x * displayFrame.width / imageSize.width,
                y: displayFrame.minY + p.y * displayFrame.height / imageSize.height)
    }

    public func imagePoint(forDisplayPoint p: CGPoint) -> CGPoint {
        CGPoint(x: (p.x - displayFrame.minX) * imageSize.width / displayFrame.width,
                y: (p.y - displayFrame.minY) * imageSize.height / displayFrame.height)
    }

    public func displayRect(forImageRect r: CGRect) -> CGRect {
        let a = displayPoint(forImagePoint: r.origin)
        let b = displayPoint(forImagePoint: CGPoint(x: r.maxX, y: r.maxY))
        return CGRect(x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y)
    }

    /// AppKit screen y (bottom-left origin) to top-left origin, and back: the same flip.
    /// `primaryHeight` is the height of the primary display.
    public static func flipY(_ y: CGFloat, primaryHeight: CGFloat) -> CGFloat { primaryHeight - y }

    public static func flip(_ rect: CGRect, primaryHeight: CGFloat) -> CGRect {
        CGRect(x: rect.minX, y: primaryHeight - rect.maxY, width: rect.width, height: rect.height)
    }

    /// A screen point (AppKit, y up) as a point on a panel's page (origin top left of `panel`).
    public static func pagePoint(screen p: CGPoint, panel: CGRect) -> CGPoint {
        CGPoint(x: p.x - panel.minX, y: panel.maxY - p.y)
    }
}
