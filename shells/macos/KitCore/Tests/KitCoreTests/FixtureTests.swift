import CoreGraphics
import Foundation
import XCTest
@testable import KitCore

/// Reads a file from `Tests/KitCoreTests/Fixtures`.
func fixture<T: Decodable>(_ name: String, as type: T.Type = T.self) throws -> T {
    let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
    return try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
}

private struct Cases<C: Decodable>: Decodable { let cases: [C] }

final class RiskGuardTests: XCTestCase {
    private struct Case: Decodable {
        struct Action: Decodable {
            let op: String
            let app: String
            let bundle, label, text, keys: String?
            let secure, point: Bool?
        }
        struct Context: Decodable {
            let appAllowed: Bool?
            let denyApps: [String]?
        }
        let name: String
        let action: Action
        let context: Context
        let expect: String
        let why: String
    }

    func testTheBundledTableLoads() throws {
        XCTAssertNotNil(RiskGuard.rules)
    }

    /// The cases live in the same file as the rules, so the table and its proof cannot drift.
    func testCasesInTheTable() throws {
        let url = try XCTUnwrap(RiskGuard.tableURL)
        let cases = try JSONDecoder().decode(Cases<Case>.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(cases.count, 40)
        for c in cases {
            let a = c.action
            let action = RiskAction(op: a.op, app: a.app, bundle: a.bundle ?? "", label: a.label ?? "",
                                    text: a.text ?? "", keys: a.keys ?? "", secure: a.secure ?? false, point: a.point ?? false)
            let got = RiskGuard.risk(action, RiskContext(appAllowed: c.context.appAllowed ?? false, denyApps: c.context.denyApps ?? []))
            XCTAssertEqual(got.cls.rawValue, c.expect, c.name)
            XCTAssertEqual(got.why, c.why, c.name)
        }
    }

    func testNoTableDeniesEverything() {
        let got = RiskGuard.risk(RiskAction(op: "snapshot"), RiskContext(appAllowed: true), rules: nil)
        XCTAssertEqual(got, RiskResult(cls: .deny, why: "no-table"))
    }

    func testWholeWordsAndKeys() throws {
        let rules = try XCTUnwrap(RiskGuard.rules)
        XCTAssertTrue(RiskGuard.hasDanger("  SEND-now ", rules: rules))
        XCTAssertFalse(RiskGuard.hasDanger("Sender", rules: rules))
        XCTAssertEqual(RiskGuard.normalKeys("⌘Return", rules: rules), ["cmd", "return"])
        for keys in ["a", "cmd+v", "Command+V", "return", "enter"] { XCTAssertTrue(RiskGuard.typesIntoField(keys, rules: rules), keys) }
        for keys in ["cmd+c", "tab", "cmd+a", "escape"] { XCTAssertFalse(RiskGuard.typesIntoField(keys, rules: rules), keys) }
    }
}

final class HotkeyStateTests: XCTestCase {
    private struct Case: Decodable {
        let name: String
        let config: HotkeyConfig?
        let steps: [Step]
        let expect: [HotkeyOutput]
    }

    private struct Step: Decodable {
        let t: Double
        let flags: Set<HotkeyModifier>?
        let key: String?
        let code: Int?
        let `repeat`: Bool?

        var input: HotkeyInput {
            if let flags { return HotkeyInput(t: t, kind: .flags(flags)) }
            if key == "down" { return HotkeyInput(t: t, kind: .keyDown(code: code ?? 0, isRepeat: `repeat` ?? false)) }
            if key == "up" { return HotkeyInput(t: t, kind: .keyUp(code: code ?? 0)) }
            return HotkeyInput(t: t, kind: .tick)
        }
    }

    func testFixtureCases() throws {
        let cases = try fixture("hotkey", as: Cases<Case>.self).cases
        XCTAssertGreaterThan(cases.count, 40)
        for c in cases {
            var state = HotkeyState()
            let config = c.config ?? HotkeyConfig()
            var out: [HotkeyOutput] = []
            for step in c.steps { out += state.step(step.input, config: config) }
            XCTAssertEqual(out, c.expect, c.name)
        }
    }
}

final class AXSnapshotCapsTests: XCTestCase {
    private struct Case: Decodable {
        struct Tree: Decodable {
            let kind: String
            let n, length: Int?
            let msPerNode: Double?
            let secret: String?
        }
        struct Expect: Decodable {
            let elements, maxDepth, maxValueLength: Int
            let truncated: Bool
            let bytesAtMost: Int?
            let valueAbsent: String?
        }
        let name: String
        let tree: Tree
        let expect: Expect
    }

    private final class Node {
        let value: String
        let secure: Bool
        let kids: [Node]
        init(value: String = "", secure: Bool = false, kids: [Node] = []) {
            self.value = value
            self.secure = secure
            self.kids = kids
        }
    }

    private func build(_ t: Case.Tree) -> Node {
        switch t.kind {
        case "wide", "slow":
            return Node(kids: (0..<(t.n ?? 0)).map { _ in Node() })
        case "deep":
            var node = Node()
            for _ in 0..<(t.n ?? 0) { node = Node(kids: [node]) }
            return node
        case "longValue":
            return Node(kids: [Node(value: String(repeating: "v", count: t.length ?? 0))])
        case "bulk":
            return Node(kids: (0..<(t.n ?? 0)).map { _ in Node(value: String(repeating: "v", count: t.length ?? 0)) })
        case "secure":
            return Node(kids: [Node(value: t.secret ?? "", secure: true)])
        default:
            XCTFail("unknown kind \(t.kind)")
            return Node()
        }
    }

    func testFixtureCases() throws {
        let cases = try fixture("ax_caps", as: Cases<Case>.self).cases
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            var clock = 0.0
            let step = c.tree.msPerNode ?? 0
            let result = AXSnapshotCaps.walk(
                root: build(c.tree),
                children: { $0.kids },
                read: { node in
                    clock += step
                    return .init(role: "AXGroup", label: "", value: node.value, secure: node.secure, frame: nil)
                },
                nowMs: { clock })
            let want = c.expect
            XCTAssertEqual(result.elements.count, want.elements, c.name)
            XCTAssertEqual(result.elements.map(\.depth).max(), want.maxDepth, c.name)
            XCTAssertEqual(result.elements.map { $0.value.unicodeScalars.count }.max(), want.maxValueLength, c.name)
            XCTAssertEqual(result.truncated, want.truncated, c.name)
            let bytes = result.elements.reduce(0) { $0 + $1.label.utf8.count + $1.value.utf8.count }
            XCTAssertLessThanOrEqual(bytes, want.bytesAtMost ?? AXSnapshotCaps.maxBytes, c.name)
            if let secret = want.valueAbsent {
                XCTAssertFalse(result.elements.contains { $0.value.contains(secret) }, c.name)
            }
        }
    }

    func testLabelFallsBackPastEmptyNames() {
        XCTAssertEqual(AXSnapshotCaps.label(title: "Save", description: "Save file", placeholder: nil), "Save")
        XCTAssertEqual(AXSnapshotCaps.label(title: "", description: "Notes", placeholder: nil), "Notes")
        XCTAssertEqual(AXSnapshotCaps.label(title: "", description: nil, placeholder: "Add Notes"), "Add Notes")
        XCTAssertEqual(AXSnapshotCaps.label(title: nil, description: "", placeholder: ""), "")
    }
}

final class NotchGeometryTests: XCTestCase {
    private struct Case: Decodable {
        struct Expect: Decodable {
            let hasNotch: Bool
            let frame: [Double]
        }
        let name: String
        let screen: [Double]
        let safeAreaTop: Double
        let auxLeft, auxRight: Double?
        let expect: Expect
    }

    private func rect(_ a: [Double]) -> CGRect { CGRect(x: a[0], y: a[1], width: a[2], height: a[3]) }

    func testFixtureCases() throws {
        for c in try fixture("notch", as: Cases<Case>.self).cases {
            let g = NotchGeometry(screenFrame: rect(c.screen), safeAreaTop: c.safeAreaTop,
                                  auxLeftWidth: c.auxLeft.map { CGFloat($0) }, auxRightWidth: c.auxRight.map { CGFloat($0) })
            XCTAssertEqual(g.hasNotch, c.expect.hasNotch, c.name)
            XCTAssertEqual(g.frame, rect(c.expect.frame), c.name)
            XCTAssertEqual(g.panelFrame(screenFrame: rect(c.screen), open: true), rect(c.screen), c.name)
            XCTAssertEqual(g.panelFrame(screenFrame: rect(c.screen), open: false), g.frame, c.name)
        }
    }

    func testScreenChoice() {
        let a = CGRect(x: 0, y: 0, width: 1000, height: 800)
        let b = CGRect(x: 1000, y: 0, width: 1000, height: 800)
        XCTAssertEqual(NotchGeometry.screenIndex(screens: [a, b], focusedWindow: CGRect(x: 1100, y: 100, width: 400, height: 300), pointer: .zero), 1)
        XCTAssertEqual(NotchGeometry.screenIndex(screens: [a, b], focusedWindow: nil, pointer: CGPoint(x: 1500, y: 10)), 1)
        XCTAssertEqual(NotchGeometry.screenIndex(screens: [a, b], focusedWindow: .zero, pointer: CGPoint(x: 5000, y: 10)), 0)
        XCTAssertNil(NotchGeometry.screenIndex(screens: [], focusedWindow: nil, pointer: .zero))
    }
}

final class CoordinateMapTests: XCTestCase {
    func testRetinaShotMapsAndRoundTrips() throws {
        let map = try XCTUnwrap(CoordinateMap(imageSize: CGSize(width: 2000, height: 1200),
                                              displayFrame: CGRect(x: 100, y: 50, width: 1000, height: 600)))
        XCTAssertEqual(map.displayPoint(forImagePoint: CGPoint(x: 1000, y: 600)), CGPoint(x: 600, y: 350))
        XCTAssertEqual(map.displayRect(forImageRect: CGRect(x: 200, y: 100, width: 400, height: 200)),
                       CGRect(x: 200, y: 100, width: 200, height: 100))
        let p = CGPoint(x: 733, y: 281)
        let back = map.imagePoint(forDisplayPoint: map.displayPoint(forImagePoint: p))
        XCTAssertEqual(back.x, p.x, accuracy: 1e-9)
        XCTAssertEqual(back.y, p.y, accuracy: 1e-9)
        XCTAssertNil(CoordinateMap(imageSize: .zero, displayFrame: CGRect(x: 0, y: 0, width: 10, height: 10)))
    }

    func testFlips() {
        let r = CGRect(x: 10, y: 100, width: 50, height: 20)
        XCTAssertEqual(CoordinateMap.flip(r, primaryHeight: 900), CGRect(x: 10, y: 780, width: 50, height: 20))
        XCTAssertEqual(CoordinateMap.flip(CoordinateMap.flip(r, primaryHeight: 900), primaryHeight: 900), r)
        let panel = CGRect(x: 600, y: 950, width: 200, height: 32)
        XCTAssertEqual(CoordinateMap.pagePoint(screen: CGPoint(x: 610, y: 980), panel: panel), CGPoint(x: 10, y: 2))
    }
}

final class BridgeMessageTests: XCTestCase {
    private struct Case: Decodable {
        let name: String
        let message: AnyJSON
        let type: String?
    }

    /// Keeps a fixture message as raw JSON so it can be fed to the decoder as the page sends it.
    private struct AnyJSON: Decodable {
        let data: Data
        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer().decode([String: JSONValue].self)
            data = try JSONEncoder().encode(value)
        }
    }

    private enum JSONValue: Codable {
        case string(String), number(Double), bool(Bool), array([JSONValue]), object([String: JSONValue]), null
        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            if c.decodeNil() { self = .null }
            else if let b = try? c.decode(Bool.self) { self = .bool(b) }
            else if let n = try? c.decode(Double.self) { self = .number(n) }
            else if let s = try? c.decode(String.self) { self = .string(s) }
            else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
            else { self = .object(try c.decode([String: JSONValue].self)) }
        }
        func encode(to encoder: Encoder) throws {
            var c = encoder.singleValueContainer()
            switch self {
            case .string(let s): try c.encode(s)
            case .number(let n): try c.encode(n)
            case .bool(let b): try c.encode(b)
            case .array(let a): try c.encode(a)
            case .object(let o): try c.encode(o)
            case .null: try c.encodeNil()
            }
        }
    }

    private func name(_ m: InboundMessage) -> String {
        switch m {
        case .hello: "hello"
        case .panelOpen: "panelOpen"
        case .panelHitRects: "panelHitRects"
        case .permissionsGet: "permissionsGet"
        case .permissionsRequest: "permissionsRequest"
        case .captureScreen: "captureScreen"
        case .axSnapshot: "axSnapshot"
        case .openLink: "openLink"
        }
    }

    func testFixtureCases() throws {
        for c in try fixture("bridge", as: Cases<Case>.self).cases {
            XCTAssertEqual(InboundMessage.decode(c.message.data).map(name), c.type, c.name)
        }
    }

    func testTooManyHitRectsAreDropped() {
        let rects = Array(repeating: [0, 0, 1, 1], count: InboundMessage.maxHitRects + 1)
        let data = try! JSONSerialization.data(withJSONObject: ["type": "panel.hitRects", "rects": rects])
        XCTAssertNil(InboundMessage.decode(data))
    }

    func testOutboundJSON() throws {
        let shot = OutboundMessage.captured(id: "c1", jpeg: Data([0xFF, 0xD8]), frame: CGRect(x: 1, y: 2, width: 3, height: 4),
                                            size: CGSize(width: 6, height: 8))
        let o = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(shot.json())) as? [String: Any])
        XCTAssertEqual(o["type"] as? String, "capture.result")
        XCTAssertEqual(o["base64"] as? String, "/9g=")
        XCTAssertEqual(o["frame"] as? [Double], [1, 2, 3, 4])
        // An infinite frame from an app becomes null instead of crashing the encoder.
        let ax = OutboundMessage.axResult(id: "a1", app: "Notes", result: .init(elements: [
            .init(id: "e1", role: "AXGroup", label: "", value: "", secure: false, frame: [0, 0, .infinity, 1], depth: 0),
        ], truncated: false))
        XCTAssertNotNil(ax.json())
        let perms = OutboundMessage.permissions([.microphone: "granted"])
        let p = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(perms.json())) as? [String: Any])
        XCTAssertEqual((p["state"] as? [String: String])?["microphone"], "granted")
    }
}

final class ServerOutputTests: XCTestCase {
    func testReadyLine() {
        XCTAssertEqual(ServerOutput.readyPort("APP_SERVER_READY port=51234"), 51234)
        XCTAssertEqual(ServerOutput.readyPort("APP_SERVER_READY port=51234\r\n"), 51234)
        XCTAssertNil(ServerOutput.readyPort("APP_SERVER_READY port=abc"))
        XCTAssertNil(ServerOutput.readyPort("APP_SERVER_READY port=0"))
        XCTAssertNil(ServerOutput.readyPort("note: APP_SERVER_READY port=1"))
    }

    func testChunksSplitALine() {
        var out = ServerOutput()
        XCTAssertNil(out.take("starting\nAPP_SERVER_RE"))
        XCTAssertEqual(out.take("ADY port=4100\nmore"), 4100)
        XCTAssertNil(out.take("\nAPP_SERVER_READY port=4200\n"), "only the first ready line counts")
        XCTAssertEqual(out.port, 4100)
        XCTAssertEqual(out.lines, ["starting", "APP_SERVER_READY port=4100", "more", "APP_SERVER_READY port=4200"])
    }

    func testAReadyLineOnStderrDoesNotCount() {
        var out = ServerOutput()
        XCTAssertNil(out.take("APP_SERVER_READY port=4100\n", stderr: true))
        XCTAssertNil(out.port)
        XCTAssertEqual(out.lines, ["APP_SERVER_READY port=4100"])
    }

    func testKeepsTheLast200Lines() {
        var out = ServerOutput()
        _ = out.take((1...250).map { "line \($0)" }.joined(separator: "\n") + "\n")
        XCTAssertEqual(out.lines.count, 200)
        XCTAssertEqual(out.lines.first, "line 51")
    }
}
