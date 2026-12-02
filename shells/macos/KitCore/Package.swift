// swift-tools-version: 6.0
import PackageDescription

// The shell's logic with no AppKit and no windows, so it is tested alone: `swift test` here.
let package = Package(
    name: "KitCore",
    platforms: [.macOS("26.0")],
    products: [.library(name: "KitCore", targets: ["KitCore"])],
    targets: [
        // `Fixtures/risk.json` is the risk table itself (rules and cases), read at run time.
        .target(name: "KitCore", resources: [.copy("Fixtures/risk.json")]),
        .testTarget(name: "KitCoreTests", dependencies: ["KitCore"], resources: [.copy("Fixtures")]),
    ]
)
