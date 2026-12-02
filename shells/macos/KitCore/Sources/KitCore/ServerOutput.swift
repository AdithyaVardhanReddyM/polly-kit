import Foundation

/// Reads the server's stdout: the ready line (`APP_SERVER_READY port=<n>`, docs/contracts.md)
/// and the last 200 log lines. Output arrives in chunks that can split a line, so a partial
/// last line is held until its newline comes.
public struct ServerOutput: Sendable, Equatable {
    public static let readyPrefix = "APP_SERVER_READY port="
    public static let keepLines = 200

    public private(set) var lines: [String] = []
    public private(set) var port: Int?
    private var partial = ""
    private var partialErr = ""

    public init() {}

    /// The port in a ready line, or nil.
    public static func readyPort(_ line: some StringProtocol) -> Int? {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix(readyPrefix), let port = Int(trimmed.dropFirst(readyPrefix.count)),
              (1...65535).contains(port) else { return nil }
        return port
    }

    /// Takes a chunk of output. Returns the port when this chunk finished the first ready line.
    /// stderr goes into the log too, but a ready line only counts on stdout.
    @discardableResult
    public mutating func take(_ chunk: String, stderr: Bool = false) -> Int? {
        let text = (stderr ? partialErr : partial) + chunk
        var parts = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        if stderr { partialErr = parts.removeLast() } else { partial = parts.removeLast() }
        var found: Int?
        for raw in parts {
            let line = raw.hasSuffix("\r") ? String(raw.dropLast()) : raw
            if !stderr, port == nil, let p = Self.readyPort(line) {
                port = p
                found = p
            }
            if !line.isEmpty { lines.append(line) }
        }
        if lines.count > Self.keepLines { lines.removeFirst(lines.count - Self.keepLines) }
        return found
    }
}
