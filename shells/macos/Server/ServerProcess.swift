import Foundation
import KitCore
import Observation

/// Spawns and supervises the app server (`apps/server`).
///
/// Contract (docs/contracts.md): env `APP_TOKEN` (per launch) and `APP_PORT=0`; the server binds
/// 127.0.0.1 itself and prints `APP_SERVER_READY port=<n>` on stdout. Every request carries the
/// token. The server stops when the app quits.
@MainActor
@Observable
final class ServerProcess {
    enum State: Equatable {
        case stopped
        case starting
        case running(port: Int)
        case failed(String)
    }

    private(set) var state: State = .stopped
    private(set) var output = ServerOutput()

    /// The last 200 lines of the server's stdout and stderr.
    var logTail: [String] { output.lines }

    let token = ServerProcess.newToken()
    private var process: Process?

    /// The page to load: the server's own address with the token, which the page keeps for the tab.
    var pageURL: URL? {
        guard case .running(let port) = state else { return nil }
        #if DEBUG
        // Debug only: load another origin (a Vite dev server, say) that proxies to this server.
        if let base = ProcessInfo.processInfo.environment["APP_WEB_URL"], !base.isEmpty,
           var parts = URLComponents(string: base) {
            parts.queryItems = [URLQueryItem(name: "token", value: token)]
            return parts.url
        }
        #endif
        return URL(string: "http://127.0.0.1:\(port)/?token=\(token)")
    }

    func start() {
        guard process == nil else { return }
        guard let launch = Self.launchCommand() else {
            state = .failed("No bundled server in this build. Run a Debug build from the repo.")
            return
        }

        let proc = Process()
        proc.executableURL = launch.executable
        proc.arguments = launch.arguments
        proc.currentDirectoryURL = launch.workingDirectory

        var env = ProcessInfo.processInfo.environment
        env["APP_TOKEN"] = token
        env["APP_PORT"] = "0"
        env["PATH"] = Self.searchPath
        proc.environment = env

        let stdout = Pipe()
        let stderr = Pipe()
        proc.standardOutput = stdout
        proc.standardError = stderr
        proc.standardInput = FileHandle.nullDevice

        stdout.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let text = String(decoding: handle.availableData, as: UTF8.self)
            Task { @MainActor in self?.take(text) }
        }
        stderr.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let text = String(decoding: handle.availableData, as: UTF8.self)
            Task { @MainActor in self?.takeLog(text) }
        }
        proc.terminationHandler = { [weak self] p in
            let code = p.terminationStatus
            Task { @MainActor in
                guard let self else { return }
                self.process = nil
                if case .stopped = self.state { return }
                self.state = .failed("The server stopped (exit code \(code)).")
            }
        }

        do {
            state = .starting
            try proc.run()
            process = proc
        } catch {
            state = .failed("Could not start the server: \(error.localizedDescription)")
        }
    }

    /// Stops the server and waits briefly for it, so no stray server or agent outlives the app.
    func stop() {
        state = .stopped
        guard let proc = process else { return }
        process = nil
        proc.terminate()
        let deadline = Date().addingTimeInterval(2)
        while proc.isRunning && Date() < deadline { usleep(20_000) }
        if proc.isRunning { kill(proc.processIdentifier, SIGKILL) }
    }

    func restart() {
        stop()
        output = ServerOutput()
        start()
    }

    // MARK: - Output

    private func take(_ text: String) {
        if let port = output.take(text), state == .starting { state = .running(port: port) }
    }

    private func takeLog(_ text: String) {
        output.take(text, stderr: true)
    }

    // MARK: - Launch

    private struct Launch {
        let executable: URL
        let arguments: [String]
        let workingDirectory: URL
    }

    /// 32 random bytes as hex.
    static func newToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        let ok = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess
        precondition(ok, "no system randomness")
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    /// GUI apps get a minimal PATH; add where developer tools usually live (node, pnpm, agent CLIs).
    static let searchPath: String = {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let extra = ["\(home)/.local/bin", "\(home)/.volta/bin", "\(home)/.bun/bin", "\(home)/.cargo/bin",
                     "\(home)/Library/pnpm", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
        let current = ProcessInfo.processInfo.environment["PATH"]?.split(separator: ":").map(String.init) ?? []
        var seen = Set<String>()
        return (current + extra).filter { seen.insert($0).inserted }.joined(separator: ":")
    }()

    /// Debug builds run the server from source: `node --import tsx apps/server/src/main.ts` in the
    /// repo root (the `AppRepoRoot` Info.plist key, from the `APP_REPO_ROOT` build setting).
    /// shortcut: Release has no bundled server or Node yet; bundle one (e.g. a single executable)
    /// before shipping.
    private static func launchCommand() -> Launch? {
        guard let root = Bundle.main.object(forInfoDictionaryKey: "AppRepoRoot") as? String,
              !root.isEmpty else { return nil }
        let rootURL = URL(fileURLWithPath: root).standardizedFileURL
        let entry = rootURL.appendingPathComponent("apps/server/src/main.ts")
        guard FileManager.default.fileExists(atPath: entry.path), let node = which("node") else { return nil }
        return Launch(executable: node, arguments: ["--import", "tsx", entry.path], workingDirectory: rootURL)
    }

    private static func which(_ tool: String) -> URL? {
        for dir in searchPath.split(separator: ":") {
            let candidate = URL(fileURLWithPath: String(dir)).appendingPathComponent(tool)
            if FileManager.default.isExecutableFile(atPath: candidate.path) { return candidate }
        }
        return nil
    }
}
