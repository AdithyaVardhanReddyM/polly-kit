import Foundation

/// A modifier the hold-to-talk keys care about. Caps Lock and the like are dropped before here.
public enum HotkeyModifier: String, Codable, Sendable, Hashable {
    case control, fn, shift, option, command
}

/// What the state machine asks the app to do, in order.
public enum HotkeyOutput: String, Codable, Sendable, Equatable {
    case micStart = "mic.start"
    case micStop = "mic.stop"
    case pttDown = "ptt.down"
    case pttUp = "ptt.up"
    case pttCancel = "ptt.cancel"
}

/// One thing that happened, with its time in milliseconds (any steady clock).
public struct HotkeyInput: Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        /// The modifiers down now (a `flagsChanged` event).
        case flags(Set<HotkeyModifier>)
        case keyDown(code: Int, isRepeat: Bool)
        case keyUp(code: Int)
        /// Time passes (the monitor's timer).
        case tick
    }

    public var t: Double
    public var kind: Kind

    public init(t: Double, kind: Kind) {
        self.t = t
        self.kind = kind
    }
}

public struct HotkeyConfig: Sendable, Equatable, Codable {
    public struct Second: Sendable, Equatable, Codable {
        public var code: Int
        public var flags: Set<HotkeyModifier>

        public init(code: Int, flags: Set<HotkeyModifier>) {
            self.code = code
            self.flags = flags
        }
    }

    public var handsFree: Bool
    /// The second hotkey: these modifiers held exactly, plus this key. Nil turns it off.
    public var hotkey2: Second?

    public init(handsFree: Bool = false, hotkey2: Second? = .init(code: 49, flags: [.control, .option])) {
        self.handsFree = handsFree
        self.hotkey2 = hotkey2
    }

    private enum CodingKeys: String, CodingKey { case handsFree, hotkey2 }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        handsFree = try c.decodeIfPresent(Bool.self, forKey: .handsFree) ?? false
        hotkey2 = try c.decodeIfPresent(Second.self, forKey: .hotkey2)
    }
}

/// The hold-to-talk state machine, driven by `Fixtures/hotkey.json`.
///
/// Control + Fn (and nothing else) held for 250 ms starts a turn; the same for the second hotkey
/// (Control + Option + Space). Under 250 ms nothing happens and the microphone never starts. Any
/// other key while held cancels. Three taps of Control toggle hands-free when it is on.
public struct HotkeyState: Sendable, Equatable {
    public enum Mode: Sendable, Equatable { case idle, pending, listening, handsFree, spent }
    enum Source: Sendable, Equatable { case fn, hotkey2 }

    public static let holdMs: Double = 250
    public static let tapMaxMs: Double = 300
    public static let tapWindowMs: Double = 1000
    public static let escapeCode = 53

    public private(set) var mode: Mode = .idle
    private var source: Source = .fn
    private var since: Double = 0
    private var flags: Set<HotkeyModifier> = []
    private var tapStart: Double?
    private var taps: [Double] = []

    public init() {}

    public mutating func step(_ input: HotkeyInput, config: HotkeyConfig = HotkeyConfig()) -> [HotkeyOutput] {
        var out: [HotkeyOutput] = []
        let t = input.t

        // Time passing: a hold that reached 250 ms starts the turn.
        if mode == .pending && t - since >= Self.holdMs {
            mode = .listening
            out += [.micStart, .pttDown]
        }
        let hk2 = config.hotkey2

        switch input.kind {
        case .flags(let f):
            let prev = flags
            flags = f
            switch mode {
            case .idle:
                if f == [.control, .fn] {
                    mode = .pending
                    source = .fn
                    since = t
                    resetTaps()
                } else if config.handsFree && tapFlags(f, prev: prev, t: t) {
                    mode = .handsFree
                    out += [.micStart, .pttDown]
                }
            case .pending, .listening:
                let need: Set<HotkeyModifier> = source == .fn ? [.control, .fn] : (hk2?.flags ?? [])
                if f != need {
                    if !f.isSubset(of: need) {
                        end(cancel: true, next: mode == .pending ? .idle : .spent, out: &out)
                    } else {
                        end(cancel: false, next: .idle, out: &out)
                    }
                }
            case .handsFree:
                if tapFlags(f, prev: prev, t: t) { end(cancel: false, next: .idle, out: &out) }
            case .spent:
                if f.isEmpty { mode = .idle }
            }

        case .keyDown(let code, let isRepeat):
            let isHk2 = hk2 != nil && code == hk2?.code
            switch mode {
            case .idle:
                resetTaps()
                if isHk2, !isRepeat, let hk2, flags == hk2.flags {
                    mode = .pending
                    source = .hotkey2
                    since = t
                }
            case .pending, .listening:
                if !(source == .hotkey2 && isHk2) { end(cancel: true, next: .spent, out: &out) }
            case .handsFree:
                if code == Self.escapeCode { end(cancel: true, next: .idle, out: &out) }
            case .spent:
                break
            }

        case .keyUp(let code):
            if (mode == .pending || mode == .listening), source == .hotkey2, hk2 != nil, code == hk2?.code {
                end(cancel: false, next: .idle, out: &out)
            }

        case .tick:
            break
        }
        return out
    }

    private mutating func end(cancel: Bool, next: Mode, out: inout [HotkeyOutput]) {
        if mode == .listening || mode == .handsFree {
            out += [cancel ? .pttCancel : .pttUp, .micStop]
        }
        mode = next
    }

    private mutating func resetTaps() {
        tapStart = nil
        taps = []
    }

    /// Counts Control taps. True when the third one just finished.
    private mutating func tapFlags(_ f: Set<HotkeyModifier>, prev: Set<HotkeyModifier>, t: Double) -> Bool {
        if f == [.control] {
            tapStart = prev.isEmpty ? t : nil
            return false
        }
        if f.isEmpty, let start = tapStart {
            let quick = t - start <= Self.tapMaxMs
            tapStart = nil
            taps = quick ? taps.filter { t - $0 <= Self.tapWindowMs } + [t] : []
            if taps.count >= 3 {
                taps = []
                return true
            }
            return false
        }
        resetTaps()
        return false
    }
}
