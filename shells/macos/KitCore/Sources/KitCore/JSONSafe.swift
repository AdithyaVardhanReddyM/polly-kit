import Foundation

/// JSON that cannot throw. `JSONSerialization` raises an Objective-C exception (not a Swift
/// error, so `try?` does not catch it) for a number that is infinite or NaN, and some apps report
/// Accessibility frames with an infinite size. Every non-finite number becomes `null` first, and
/// anything else JSON cannot hold gives nil.
public enum JSONSafe {
    public static func clean(_ value: Any) -> Any {
        switch value {
        case let d as Double: return d.isFinite ? d : NSNull()
        case let f as Float: return f.isFinite ? f : NSNull()
        case let g as CGFloat: return g.isFinite ? g : NSNull()
        case let n as NSNumber where CFGetTypeID(n) != CFBooleanGetTypeID():
            return n.doubleValue.isFinite ? n : NSNull()
        case let a as [Any]: return a.map(clean)
        case let o as [String: Any]: return o.mapValues(clean)
        default: return value
        }
    }

    public static func data(_ object: Any) -> Data? {
        let cleaned = clean(object)
        guard JSONSerialization.isValidJSONObject(cleaned) else { return nil }
        return try? JSONSerialization.data(withJSONObject: cleaned)
    }
}
