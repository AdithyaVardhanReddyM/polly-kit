import Foundation

/// How careful a desktop action needs to be.
public enum RiskClass: String, Sendable, Equatable, Codable {
    case allow, ask, deny
}

/// One action, as the app itself reads it: the label and the secure flag come from the real
/// element, the bundle from the real front app, never from what the page or the agent claims.
public struct RiskAction: Sendable, Equatable {
    public var op: String
    public var app: String
    public var bundle: String
    public var label: String
    public var text: String
    public var keys: String
    public var secure: Bool
    public var point: Bool

    public init(op: String, app: String = "", bundle: String = "", label: String = "", text: String = "",
                keys: String = "", secure: Bool = false, point: Bool = false) {
        self.op = op; self.app = app; self.bundle = bundle; self.label = label
        self.text = text; self.keys = keys; self.secure = secure; self.point = point
    }
}

public struct RiskContext: Sendable, Equatable {
    /// An action in this app already ran this session (the user allowed the app).
    public var appAllowed: Bool
    public var denyApps: [String]

    public init(appAllowed: Bool = false, denyApps: [String] = []) {
        self.appAllowed = appAllowed
        self.denyApps = denyApps
    }
}

public struct RiskResult: Sendable, Equatable {
    public let cls: RiskClass
    /// A short, stable word. The cases in `risk.json` pin it.
    public let why: String
}

/// The rules part of `Fixtures/risk.json`.
public struct RiskRules: Sendable, Equatable, Decodable {
    public let ops: [String: RiskClass]
    public let danger: [String]
    public let shellApps: Set<String>
    public let shellNames: Set<String>
    public let sendsOnReturn: Set<String>
    public let settingsApps: Set<String>
    public let keyAliases: [String: String]
}

/// `risk(action, context)`: allow, ask or deny, from the table in `Fixtures/risk.json`.
/// Accessibility actions are off in this shell; this is the check any future action must pass
/// on what the app really sees, whatever the server asked for.
public enum RiskGuard {
    private struct File: Decodable { let rules: RiskRules }

    /// The bundled table's file.
    public static var tableURL: URL? { resourceBundle.url(forResource: "risk", withExtension: "json") }

    #if SWIFT_PACKAGE
    static var resourceBundle: Bundle { Bundle.module }
    #else
    /// Built by the Xcode project as a framework: the file sits in the framework's resources.
    private final class Token {}
    static var resourceBundle: Bundle { Bundle(for: Token.self) }
    #endif

    /// The bundled rules, or nil when the file is missing or broken (then every action is denied).
    public static let rules: RiskRules? = {
        guard let url = tableURL, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(File.self, from: data).rules
    }()

    /// a-z and 0-9 runs joined by one space, with a space at both ends.
    static func words(_ text: String) -> String {
        var out: [String] = []
        var cur = ""
        for s in text.lowercased().unicodeScalars {
            if (97...122).contains(s.value) || (48...57).contains(s.value) {
                cur.unicodeScalars.append(s)
            } else if !cur.isEmpty {
                out.append(cur)
                cur = ""
            }
        }
        if !cur.isEmpty { out.append(cur) }
        return " " + out.joined(separator: " ") + " "
    }

    public static func hasDanger(_ label: String, rules: RiskRules) -> Bool {
        let padded = words(label)
        return rules.danger.contains { padded.contains(" \($0) ") }
    }

    public static func normalKeys(_ keys: String, rules: RiskRules) -> [String] {
        keys.replacingOccurrences(of: "⌘", with: "cmd+").replacingOccurrences(of: "↩", with: "return")
            .split(separator: "+", omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .filter { !$0.isEmpty }
            .map { rules.keyAliases[$0] ?? $0 }
    }

    /// A key press that puts something into the focused field: one character, Cmd + V, or Return.
    /// Refused in a secure field like typing.
    public static func typesIntoField(_ keys: String, rules: RiskRules) -> Bool {
        let parts = normalKeys(keys, rules: rules)
        return keys.trimmingCharacters(in: .whitespacesAndNewlines).count == 1 || parts == ["return"]
            || (parts.contains("cmd") && parts.contains("v"))
    }

    static func onDenyList(_ a: RiskAction, _ deny: [String]) -> Bool {
        let denied = Set(deny.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }).subtracting([""])
        let ids = Set([a.app, a.bundle].map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }).subtracting([""])
        if !ids.isDisjoint(with: denied) { return true }
        // An app opened by name has no bundle id yet; the app checks the real one before it opens.
        let flat = String(a.app.lowercased().filter { $0.isLetter || $0.isNumber })
        guard a.bundle.isEmpty, flat.count >= 4 else { return false }
        return denied.contains { $0.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: "-", with: "").contains(flat) }
    }

    public static func risk(_ a: RiskAction, _ c: RiskContext, rules: RiskRules? = RiskGuard.rules) -> RiskResult {
        guard let rules else { return RiskResult(cls: .deny, why: "no-table") }
        guard let cls = rules.ops[a.op] else { return RiskResult(cls: .ask, why: "unknown-op") }
        if cls == .allow { return RiskResult(cls: .allow, why: "read") }
        if onDenyList(a, c.denyApps) { return RiskResult(cls: .deny, why: "deny-app") }
        if a.secure { return RiskResult(cls: .deny, why: "secure-field") }
        let bundle = a.bundle.lowercased()
        if rules.shellApps.contains(bundle) || rules.shellNames.contains(a.app.trimmingCharacters(in: .whitespaces).lowercased()) {
            return RiskResult(cls: .ask, why: "shell")
        }
        if rules.settingsApps.contains(bundle) { return RiskResult(cls: .ask, why: "settings") }
        if (a.op == "click" || a.op == "select") && hasDanger(a.label, rules: rules) {
            return RiskResult(cls: .ask, why: "consequence")
        }
        // A click on something with no label (a point, or an unnamed element) is a guess.
        if a.op == "click" && a.label.isEmpty { return RiskResult(cls: .ask, why: "unseen-target") }
        if a.op == "type", let last = a.text.unicodeScalars.last, last == "\n" || last == "\r",
           rules.sendsOnReturn.contains(bundle) {
            return RiskResult(cls: .ask, why: "sends")
        }
        if a.op == "press" {
            let keys = normalKeys(a.keys, rules: rules)
            if keys.contains("cmd") && ["return", "q", "delete"].contains(where: keys.contains) {
                return RiskResult(cls: .ask, why: "key-consequence")
            }
            if keys == ["return"] && rules.sendsOnReturn.contains(bundle) { return RiskResult(cls: .ask, why: "sends") }
        }
        if !c.appAllowed { return RiskResult(cls: .ask, why: "new-app") }
        return RiskResult(cls: .allow, why: "ok")
    }
}
