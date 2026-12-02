import Foundation

/// The caps on one Accessibility read: 300 elements, depth 12 below the window, 200 characters a
/// value, 20 KB of label and value text, 400 ms. Pure: the reader passes closures, so the same
/// walk runs on a stub tree in the tests (`Fixtures/ax_caps.json`).
public enum AXSnapshotCaps {
    public static let maxElements = 300
    public static let maxDepth = 12
    public static let maxValueChars = 200
    public static let maxBytes = 20 * 1024
    public static let maxBuildMs = 400.0

    public struct Fields: Sendable {
        public var role: String
        public var label: String
        public var value: String
        public var secure: Bool
        /// x, y, w, h in global points.
        public var frame: [Double]?

        public init(role: String, label: String, value: String, secure: Bool, frame: [Double]?) {
            self.role = role
            self.label = label
            self.value = value
            self.secure = secure
            self.frame = frame
        }
    }

    public struct Element: Sendable, Equatable, Codable {
        public let id: String
        public let role: String
        public let label: String
        public let value: String
        public let secure: Bool
        public let frame: [Double]?
        public let depth: Int

        public init(id: String, role: String, label: String, value: String, secure: Bool, frame: [Double]?, depth: Int) {
            self.id = id
            self.role = role
            self.label = label
            self.value = value
            self.secure = secure
            self.frame = frame
            self.depth = depth
        }
    }

    public struct Result: Sendable, Equatable, Codable {
        public let elements: [Element]
        public let truncated: Bool

        public init(elements: [Element], truncated: Bool) {
            self.elements = elements
            self.truncated = truncated
        }
    }

    /// An element's name: its title, else its description, else its placeholder. An empty one
    /// counts as missing, so an empty title does not hide a description.
    public static func label(title: String?, description: String?, placeholder: String?) -> String {
        [title, description, placeholder].lazy.compactMap { $0 }.first { !$0.isEmpty } ?? ""
    }

    /// At most `maxValueChars` characters, counted in Unicode scalars (as JavaScript and Python
    /// code points would be).
    public static func clip(_ text: String) -> String {
        String(String.UnicodeScalarView(text.unicodeScalars.prefix(maxValueChars)))
    }

    /// Depth first, parents before children, stopping at the first cap. `read` is where a real
    /// reader spends its time. A secure field keeps no value, whatever `read` returned.
    public static func walk<N>(
        root: N,
        children: (N) -> [N],
        read: (N) -> Fields,
        nowMs: () -> Double
    ) -> Result {
        let start = nowMs()
        var elements: [Element] = []
        var bytes = 0
        var truncated = false
        var stack: [(N, Int)] = [(root, 0)]
        while let (node, depth) = stack.popLast() {
            if nowMs() - start >= maxBuildMs { truncated = true; break }
            let f = read(node)
            if elements.count >= maxElements { truncated = true; break }
            let secure = f.secure || f.role == "AXSecureTextField"
            let label = clip(f.label)
            let value = secure ? "" : clip(f.value)
            let cost = label.utf8.count + value.utf8.count
            if bytes + cost > maxBytes { truncated = true; break }
            bytes += cost
            elements.append(Element(
                id: "e\(elements.count + 1)", role: clip(f.role), label: label, value: value,
                secure: secure, frame: f.frame?.count == 4 ? f.frame : nil, depth: depth))
            let kids = children(node)
            if depth < maxDepth {
                for kid in kids.reversed() { stack.append((kid, depth + 1)) }
            } else if !kids.isEmpty {
                truncated = true
            }
        }
        return Result(elements: elements, truncated: truncated)
    }

    /// Fewer than 8 labelled elements: a canvas, a game, a video. A picture is needed.
    public static func isThin(_ elements: [Element]) -> Bool {
        elements.filter { !$0.label.isEmpty }.count < 8
    }
}
